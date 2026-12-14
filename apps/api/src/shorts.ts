import { SHORT_LIMITS, shortDraftRequestSchema, shortDraftSchema, snapDuration, textCredits, type ShortDraft, type ShortDraftRequest } from "@fantasmai/contracts";
import { chatUsage } from "@fantasmai/model-gateway";
import type { Catalog } from "./catalog";
import { ApiError } from "./errors";
import type { Moderator } from "./jobs";
import type { UserRow } from "./store";
import type { TextService } from "./text";

/** The text model that drafts shots: the better one, since a weak shot list wastes many clips' worth of credits. */
const DRAFT_MODEL = "text-quality";
const FALLBACK_DURATIONS = [4, 6, 8, 10];

type ShortDeps = { catalog: Catalog; text: TextService; moderator: Moderator };

export function languageName(tag: string): string {
    try {
        return new Intl.DisplayNames(["en"], { type: "language" }).of(tag) ?? tag;
    } catch {
        return tag;
    }
}

/** The instructions for the text model. Prompts stay in English (video models follow it best); captions don't. */
export function draftPrompt(request: ShortDraftRequest & { contentLocale: string }, durations: number[]): string {
    const language = languageName(request.contentLocale);
    const shots = Math.min(SHORT_LIMITS.maxShots, Math.max(SHORT_LIMITS.minShots, Math.round(request.targetSec / 6)));
    return [
        "You are a director of short social videos (TikTok, Reels, Shorts).",
        `Turn the user's idea into a ${request.aspectRatio} video of about ${request.targetSec} seconds, made of ${SHORT_LIMITS.minShots}-${SHORT_LIMITS.maxShots} shots (around ${shots}).`,
        "Reply with JSON only, no prose: {\"title\": string, \"shots\": [{\"prompt\": string, \"caption\": string, \"durationSec\": number}]}.",
        "Rules:",
        "- The first shot is a hook that makes people stop scrolling; the last one lands the point or the punchline.",
        "- prompt: in English, one or two sentences for an AI video model: subject, action, setting, lighting and camera movement.",
        "  Each prompt stands alone: describe recurring characters and places again in full, never \"same as before\". No on-screen text in prompts.",
        `- caption: in ${language}, at most ${SHORT_LIMITS.captionChars} characters, the on-screen line for that shot (story, dialogue or punchline). May be empty.`,
        `- durationSec: one of ${durations.join(", ")}. The total should be close to ${request.targetSec}.`,
        `- title: in ${language}, at most 60 characters.`,
        "Never include real people's names or likenesses, or anything sexual, hateful or violent.",
    ].join("\n");
}

/** The JSON object in a model's reply (fenced or not), checked and tidied: overlong captions cut, extra shots dropped. */
export function parseDraft(reply: string, durations: number[]): ShortDraft | null {
    const start = reply.indexOf("{"), end = reply.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    let json: unknown;
    try {
        json = JSON.parse(reply.slice(start, end + 1));
    } catch {
        return null;
    }
    if (!json || typeof json !== "object") return null;
    const raw = json as { title?: unknown; shots?: unknown };
    const shots = Array.isArray(raw.shots) ? raw.shots.slice(0, SHORT_LIMITS.maxShots).map((shot: Record<string, unknown>) => ({
        prompt: typeof shot?.prompt === "string" ? shot.prompt : "",
        caption: typeof shot?.caption === "string" ? [...shot.caption.trim()].slice(0, SHORT_LIMITS.captionChars).join("") : "",
        durationSec: snapDuration(Number(shot?.durationSec) || 6, durations),
    })) : [];
    const parsed = shortDraftSchema.safeParse({ title: typeof raw.title === "string" ? raw.title.slice(0, 120) : "", shots });
    return parsed.success ? parsed.data : null;
}

export const CAMERAS = ["wide establishing shot", "medium shot", "close-up", "tracking shot", "low-angle shot", "over-the-shoulder shot", "aerial shot", "slow push-in"];

/** Development without a text provider: a draft made from the idea itself, so the rest of the flow can be tried. */
export function mockDraft(request: ShortDraftRequest, durations: number[]): ShortDraft {
    const count = Math.min(SHORT_LIMITS.maxShots, Math.max(SHORT_LIMITS.minShots, Math.round(request.targetSec / 6)));
    const durationSec = snapDuration(request.targetSec / count, durations);
    const idea = request.idea.replace(/\s+/g, " ").trim();
    return {
        title: [...idea].slice(0, 60).join(""),
        shots: Array.from({ length: count }, (_, index) => ({
            prompt: `${CAMERAS[index % CAMERAS.length]}: ${idea}`.slice(0, 1000),
            caption: `Mock caption ${index + 1}`,
            durationSec,
        })),
    };
}

/** Drafts the shots of a short with a text model, charging its tokens like any text request. */
export class ShortService {
    constructor(private readonly deps: ShortDeps) {}

    async draft(user: UserRow, input: unknown, { locale, apiKeyId }: { locale: string; apiKeyId?: string }): Promise<{ draft: ShortDraft; credits: number }> {
        const { catalog, text, moderator } = this.deps;
        const request = shortDraftRequestSchema.parse(input);
        const video = request.videoModelId ? catalog.get(request.videoModelId) : undefined;
        if (request.videoModelId && (!video?.enabled || video.kind !== "video")) throw new ApiError("VALIDATION_FAILED", { videoModelId: ["not_found"] });
        const durations = video?.durationsSec?.length ? video.durationsSec : FALLBACK_DURATIONS;
        const model = catalog.get(DRAFT_MODEL);
        const provider = model?.enabled ? catalog.chat(model.provider) : undefined;
        if (!model || !provider) throw new ApiError("MODEL_UNAVAILABLE");
        if (provider.mode === "mock") {
            if (!(await moderator.checkPrompt(request.idea, user.id, apiKeyId)).allowed) throw new ApiError("MODERATION_BLOCKED");
            return { draft: mockDraft(request, durations), credits: 0 };
        }
        // Check balance / API key room before running prompt moderation so 0-credit accounts cannot burn LLM spend.
        const chat = await text.prepare(user, {
            model: DRAFT_MODEL,
            messages: [
                { role: "system", content: draftPrompt({ ...request, contentLocale: request.contentLocale ?? locale }, durations) },
                { role: "user", content: request.idea },
            ],
            response_format: { type: "json_object" },
            max_tokens: 2000,
        }, { apiKeyId });
        if (!(await moderator.checkPrompt(request.idea, user.id, apiKeyId)).allowed) {
            await text.cancelHold(chat);
            throw new ApiError("MODERATION_BLOCKED");
        }
        const completion = await text.complete(chat);
        const usage = chatUsage(completion);
        const credits = usage ? textCredits(model, usage) ?? 0 : 0;
        const choice = (completion.choices as { message?: { content?: unknown } }[] | undefined)?.[0];
        const draft = parseDraft(typeof choice?.message?.content === "string" ? choice.message.content : "", durations);
        if (!draft) throw new ApiError("PROVIDER_FAILED");
        // The model wrote the prompts and captions; they go through moderation like the user's own words.
        const written = [draft.title, ...draft.shots.flatMap((shot) => [shot.prompt, shot.caption])].filter(Boolean).join("\n");
        if (!(await moderator.checkPrompt(written, user.id, apiKeyId)).allowed) throw new ApiError("MODERATION_BLOCKED");
        return { draft, credits };
    }
}
