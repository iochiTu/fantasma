import {
    SHORT_LIMITS, estimateCredits, isFinishedStatus, requestIssues, shortBatchCancelSchema, shortBatchRequestSchema, shortDraftRequestSchema, shortDraftSchema, snapDuration, textCredits,
    type ApiErrorCode, type ShortDraft, type ShortDraftRequest,
} from "@fantasmai/contracts";
import { chatUsage } from "@fantasmai/model-gateway";
import type { Catalog } from "./catalog";
import { ApiError } from "./errors";
import type { JobService, Moderator } from "./jobs";
import type { PushService } from "./push";
import type { ShortBatchClipRow, ShortBatchRow, Store, UserRow } from "./store";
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

/** Errors that stop a whole batch: no other clip would start either. Clips already started go on. */
const BATCH_STOPPERS: ApiErrorCode[] = ["INSUFFICIENT_CREDITS", "MODEL_UNAVAILABLE", "ACCOUNT_SUSPENDED", "API_KEY_LIMIT_REACHED"];
/**
 * `startAttempts`: unexpected start failures (the database was unreachable, say) a clip waits through before it gives
 * up (SHORT_CLIP_START_ATTEMPTS).
 */
type ShortBatchDeps = { store: Store; catalog: Catalog; jobs: JobService; startAttempts: number; push?: Pick<PushService, "shortBatchFinished">; log?: Pick<Console, "error"> };

/**
 * A Short Story's clips, started on the server (PLAN.md §6.2): the phone submits every waiting shot once and may close;
 * the job runner starts the clips as the account's running-job limit allows and pushes when they have all finished.
 * Each clip is an ordinary video job, charged as it starts, whose Idempotency-Key is the shot's request key.
 */
export class ShortBatchService {
    constructor(private readonly deps: ShortBatchDeps) {}

    /**
     * Accepts a batch after checking every clip (model, length, resolution) and that the account can pay for all the
     * clips not already started. A repeated Idempotency-Key returns the batch it made, if it named the same clips.
     */
    async start(user: UserRow, input: unknown, { idempotencyKey }: { idempotencyKey?: string }): Promise<{ batch: ShortBatchRow; existing: boolean }> {
        const { store, catalog } = this.deps;
        const request = shortBatchRequestSchema.parse(input);
        if (idempotencyKey) {
            const earlier = await store.shortBatchByIdempotencyKey(user.id, idempotencyKey);
            if (earlier) return { batch: sameClips(earlier, request.clips.map((clip) => clip.key)), existing: true };
        }
        await catalog.refresh();
        let credits = 0;
        let unpaid = 0;
        const fields: Record<string, string[]> = {};
        for (const [index, clip] of request.clips.entries()) {
            const model = catalog.get(clip.request.modelId);
            if (!model?.enabled || model.kind !== "video") throw new ApiError("MODEL_UNAVAILABLE");
            for (const [field, issues] of Object.entries(requestIssues(model, clip.request))) fields[`clips.${index}.request.${field}`] = issues;
            const cost = estimateCredits(model, clip.request);
            if (cost === null) throw new ApiError("MODEL_UNAVAILABLE");
            credits += cost;
            // A clip already started with this key (an earlier batch, or an older app) is paid for: it won't start again.
            if (!(await store.jobByIdempotencyKey(user.id, clip.key))) unpaid += cost;
        }
        if (Object.keys(fields).length) throw new ApiError("VALIDATION_FAILED", fields);
        if ((await store.balance(user.id)).available < unpaid) throw new ApiError("INSUFFICIENT_CREDITS");
        const { batch, existing } = await store.createShortBatch({
            userId: user.id, idempotencyKey, title: request.title, credits, notify: request.notify,
            clips: request.clips.map((clip): ShortBatchClipRow => ({ key: clip.key, request: clip.request, status: "waiting" })),
        });
        if (existing) return { batch: sameClips(batch, request.clips.map((clip) => clip.key)), existing };
        await this.advanceBatches();
        return { batch: (await store.shortBatch(user.id, batch.id)) ?? batch, existing };
    }

    /** The batch a submission's Idempotency-Key made, so a phone that never got the answer can still find (and stop) it. */
    async byKey(user: UserRow, key: string): Promise<ShortBatchRow> {
        const batch = await this.deps.store.shortBatchByIdempotencyKey(user.id, key);
        if (!batch) throw new ApiError("NOT_FOUND");
        return batch;
    }

    async get(user: UserRow, batchId: string): Promise<ShortBatchRow> {
        const batch = await this.deps.store.shortBatch(user.id, batchId);
        if (!batch) throw new ApiError("NOT_FOUND");
        return batch;
    }

    /**
     * Stops a batch: clips not started yet are dropped. With stopStarted, started ones still running are stopped like
     * any job (finished outputs are kept and charged; the rest of each hold is returned); otherwise they finish.
     */
    async cancel(user: UserRow, batchId: string, input: unknown): Promise<ShortBatchRow> {
        const { store, jobs, log } = this.deps;
        const { stopStarted } = shortBatchCancelSchema.parse(input);
        const result = await store.cancelShortBatch(user.id, batchId);
        if (!result) throw new ApiError("NOT_FOUND");
        if (!stopStarted) return result.batch;
        const started = await store.jobsByIds(user.id, result.batch.clips.flatMap((clip) => (clip.jobId ? [clip.jobId] : [])));
        for (const job of started) {
            if (isFinishedStatus(job.status)) continue;
            await jobs.cancel(job.id, user.id).catch((error) => log?.error("[shorts] couldn't stop a clip", { batchId, jobId: job.id, error }));
        }
        return result.batch;
    }

    private advancing: Promise<void> | null = null;
    private advanceAgain = false;

    /** Moves every running batch forward; serialized so overlapping calls (ticks, finished jobs) never start a clip twice. */
    advanceBatches(): Promise<void> {
        if (this.advancing) {
            this.advanceAgain = true;
            return this.advancing;
        }
        this.advancing = (async () => {
            do {
                this.advanceAgain = false;
                for (const batch of await this.deps.store.runningShortBatches()) {
                    await this.advanceBatch(batch).catch((error) => this.deps.log?.error("[shorts] batch advance failed", { batchId: batch.id, error }));
                }
            } while (this.advanceAgain);
        })().finally(() => {
            this.advancing = null;
        });
        return this.advancing;
    }

    private async advanceBatch(batch: ShortBatchRow): Promise<void> {
        const { store, jobs, push, log } = this.deps;
        const user = await store.getUser(batch.userId);
        const clips = batch.clips.map((clip) => ({ ...clip }));
        let stopped: ApiErrorCode | undefined;
        if (!user || user.deletedAt || user.suspendedAt) {
            stopped = "ACCOUNT_SUSPENDED";
        } else {
            for (const clip of clips) {
                if (clip.status !== "waiting") continue;
                try {
                    const { job } = await jobs.create(user, clip.request, { idempotencyKey: clip.key });
                    Object.assign(clip, { status: "started", jobId: job.id, attempts: undefined });
                } catch (error) {
                    if (error instanceof ApiError) {
                        if (error.code === "RATE_LIMITED") break; // the account's running jobs are full: the next finished one makes room
                        if (BATCH_STOPPERS.includes(error.code)) {
                            stopped = error.code;
                            break;
                        }
                        // Only this clip can't be made (moderation, a model limit…): say why and go on with the others.
                        Object.assign(clip, { status: "failed", errorCode: error.code });
                        continue;
                    }
                    clip.attempts = (clip.attempts ?? 0) + 1;
                    log?.error("[shorts] couldn't start a clip", { batchId: batch.id, attempts: clip.attempts, error });
                    if (clip.attempts >= this.deps.startAttempts) Object.assign(clip, { status: "failed", errorCode: "INTERNAL" });
                    break; // try again on the next tick
                }
            }
        }
        if (stopped) for (const clip of clips) if (clip.status === "waiting") Object.assign(clip, { status: "failed", errorCode: stopped });

        const started = await store.jobsByIds(batch.userId, clips.flatMap((clip) => (clip.jobId ? [clip.jobId] : [])));
        const finished = !clips.some((clip) => clip.status === "waiting") && started.every((job) => isFinishedStatus(job.status));
        const succeeded = started.filter((job) => job.status === "succeeded").length;
        const status = !finished ? "running" : succeeded ? "completed" : "failed";
        const errorCode = stopped ?? batch.errorCode;
        if (status === batch.status && errorCode === batch.errorCode && JSON.stringify(clips) === JSON.stringify(batch.clips)) return;
        const updated = await store.updateShortBatch(batch.id, { clips, status, errorCode });
        if (updated && finished && batch.notify && push) {
            void push.shortBatchFinished({ userId: batch.userId, batchId: batch.id, title: batch.title, done: succeeded, total: clips.length, failed: clips.length - succeeded });
        }
    }
}

/** The batch an Idempotency-Key made, when this request names the same clips; a different request reusing the key fails. */
function sameClips(batch: ShortBatchRow, keys: string[]): ShortBatchRow {
    if (batch.clips.length !== keys.length || batch.clips.some((clip, index) => clip.key !== keys[index])) throw new ApiError("IDEMPOTENCY_KEY_REUSED");
    return batch;
}
