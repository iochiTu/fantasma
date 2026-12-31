import { z } from "zod";
import { idempotencyKeySchema } from "./agents";
import { aspectRatioSchema, type AspectRatio } from "./catalog";
import { apiErrorCodeSchema } from "./errors";
import { videoGenerationRequestSchema } from "./generation";
import { SERVER_RENDER_LIMITS, renderTimeline, type CaptionCue, type RenderRequestInput } from "./render";

/**
 * Short Story (PLAN.md §6.2): an idea becomes 3–8 shots drafted by a text model, each shot becomes one clip,
 * and a render joins the clips with each shot's caption and optional music. The phone keeps the shot list;
 * the server drafts it (POST /v1/shorts/draft), makes the clips (a clip batch, /v1/shorts/batches) and renders (/v1/renders).
 */

export const SHORT_LIMITS = { minShots: 3, maxShots: 8, captionChars: 90, ideaChars: 1000 } as const;
/** Target lengths offered for a short, in seconds. */
export const SHORT_TARGETS_SEC = [15, 30, 45, 60] as const;

export const shortShotSchema = z.object({
    /** What the clip shows, written for the video model: subject, action, setting, camera. */
    prompt: z.string().trim().min(1).max(1000),
    /** The on-screen line for this shot, in the content language. Empty for none. */
    caption: z.string().trim().max(SHORT_LIMITS.captionChars).default(""),
    durationSec: z.number().positive().max(30),
});
export type ShortShot = z.infer<typeof shortShotSchema>;

export const shortDraftRequestSchema = z.object({
    idea: z.string().trim().min(1).max(SHORT_LIMITS.ideaChars),
    targetSec: z.number().int().min(10).max(SERVER_RENDER_LIMITS.maxDurationSec).default(30),
    aspectRatio: aspectRatioSchema.default("9:16"),
    /** Language for the title and captions (BCP 47). Default: the request's language. */
    contentLocale: z.string().min(2).max(35).optional(),
    /** The video model the clips will use: shot lengths are snapped to the lengths it can make. */
    videoModelId: z.string().min(1).optional(),
    /** Optional visual and narrative style direction for the short script. */
    style: z.string().trim().max(200).optional(),
});
export type ShortDraftRequest = z.infer<typeof shortDraftRequestSchema>;

export const shortDraftSchema = z.object({
    title: z.string().trim().max(120).default(""),
    shots: z.array(shortShotSchema).min(SHORT_LIMITS.minShots).max(SHORT_LIMITS.maxShots),
});
export type ShortDraft = z.infer<typeof shortDraftSchema>;

/** POST /v1/shorts/draft */
export const shortDraftResponseSchema = z.object({
    draft: shortDraftSchema,
    /** Credits the draft cost (text model tokens). */
    credits: z.number().int().nonnegative(),
});

/**
 * A short's clips, started by the server a few at a time (the account's running-job limit) so the phone can close.
 * Each clip carries the shot's own request key: a clip already started with that key (or by an earlier batch) is
 * never started again, so a resubmission after a lost connection can't pay twice. The final render stays the user's call.
 */
export const shortBatchClipRequestSchema = z.object({
    /** The shot's request key; it becomes the clip job's Idempotency-Key. */
    key: idempotencyKeySchema,
    request: videoGenerationRequestSchema,
});

/** POST /v1/shorts/batches (with its own Idempotency-Key, so a retried submission returns the same batch). */
export const shortBatchRequestSchema = z.object({
    /** The short's title, for the notification. */
    title: z.string().trim().max(200).default(""),
    clips: z.array(shortBatchClipRequestSchema).min(1).max(SHORT_LIMITS.maxShots)
        .refine((clips) => new Set(clips.map((clip) => clip.key)).size === clips.length, { message: "DUPLICATE_KEY" }),
    /** Push to the user's phones when every clip has finished. */
    notify: z.boolean().default(true),
});
export type ShortBatchRequestInput = z.input<typeof shortBatchRequestSchema>;

/** POST /v1/shorts/batches/:id/cancel: waiting clips are always dropped; stopStarted also stops the clips still being made. */
export const shortBatchCancelSchema = z.object({ stopStarted: z.boolean().default(false) });
export type ShortBatchCancelInput = z.input<typeof shortBatchCancelSchema>;

export const SHORT_BATCH_STATUSES = ["running", "completed", "canceled", "failed"] as const;
export const shortBatchStatusSchema = z.enum(SHORT_BATCH_STATUSES);
export type ShortBatchStatus = z.infer<typeof shortBatchStatusSchema>;
/** waiting: not started yet; started: its job exists (follow it by jobId); failed / canceled: never started. */
export const SHORT_BATCH_CLIP_STATUSES = ["waiting", "started", "failed", "canceled"] as const;
export const shortBatchClipStatusSchema = z.enum(SHORT_BATCH_CLIP_STATUSES);
export type ShortBatchClipStatus = z.infer<typeof shortBatchClipStatusSchema>;

export const shortBatchSchema = z.object({
    id: z.string(),
    /** running until every clip has started and finished (or failed to start); then completed, or failed when none worked. */
    status: shortBatchStatusSchema,
    /** Why the batch stopped starting clips (INSUFFICIENT_CREDITS, MODEL_UNAVAILABLE…). Clips already started go on. */
    errorCode: apiErrorCodeSchema.optional(),
    /** What the clips cost in all when the batch was accepted (each clip is charged as its own job). */
    credits: z.number().int().nonnegative(),
    clips: z.array(z.object({
        key: z.string(),
        status: shortBatchClipStatusSchema,
        jobId: z.string().optional(),
        errorCode: apiErrorCodeSchema.optional(),
    })),
    createdAt: z.string(),
    updatedAt: z.string(),
    finishedAt: z.string().optional(),
});
export type ShortBatch = z.infer<typeof shortBatchSchema>;
export const shortBatchResponseSchema = z.object({ batch: shortBatchSchema });

/** The allowed length closest to `seconds` (the longer one on a tie). */
export function snapDuration(seconds: number, allowed: readonly number[]): number {
    if (!allowed.length) return seconds;
    return [...allowed].sort((a, b) => a - b).reduce((best, value) => (Math.abs(value - seconds) <= Math.abs(best - seconds) ? value : best));
}

/** A shot with its finished clip: the asset and its real length (which may differ from what was asked). */
export type ShortClip = { assetId: string; durationSec: number; caption: string };

/** Each shot's caption on the finished video's timeline, ending a moment before the next shot starts. */
export function shortCaptions(clips: readonly Pick<ShortClip, "durationSec" | "caption">[]): CaptionCue[] {
    const cues: CaptionCue[] = [];
    let start = 0;
    for (const clip of clips) {
        const text = clip.caption.trim();
        const end = start + clip.durationSec;
        if (text && clip.durationSec > 0.4) cues.push({ text, startSec: round(start + 0.1), endSec: round(end - 0.15) });
        start = end;
    }
    return cues;
}

const round = (value: number) => Math.round(value * 100) / 100;

export function languageName(tag: string): string {
    try {
        return new Intl.DisplayNames(["en"], { type: "language" }).of(tag) ?? tag;
    } catch {
        return tag;
    }
}

/** What every script of ours keeps to: people sell with these videos. */
export const FACTS_RULE = "About a product, a business or a real event use only the facts given: invent no price, number, review or discount, and let nobody claim to have bought, used or tried something themselves unless the user said so.";

export const SHORT_CAMERAS = [
    "wide establishing shot",
    "medium shot",
    "close-up",
    "tracking shot",
    "low-angle shot",
    "over-the-shoulder shot",
    "aerial shot",
    "slow push-in",
] as const;

/** The instructions for the text model. Prompts stay in English (video models follow it best); captions don't. */
export function shortDraftPrompt(request: ShortDraftRequest & { contentLocale: string }, durations: readonly number[]): string {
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
        ...(request.style?.trim() ? [`- Visual & narrative style: ${request.style.trim()}.`] : []),
        `- ${FACTS_RULE}`,
        "Never include real people's names or likenesses, or anything sexual, hateful or violent.",
    ].join("\n");
}

/** The JSON object in a model's reply (fenced or not), checked and tidied: overlong captions cut, extra shots dropped. */
export function parseShortDraft(reply: string, durations: readonly number[]): ShortDraft | null {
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

/** Development without a text provider: a draft made from the idea itself, so the rest of the flow can be tried. */
export function mockShortDraft(request: ShortDraftRequest, durations: readonly number[]): ShortDraft {
    const count = Math.min(SHORT_LIMITS.maxShots, Math.max(SHORT_LIMITS.minShots, Math.round(request.targetSec / 6)));
    const durationSec = snapDuration(request.targetSec / count, durations);
    const idea = request.idea.replace(/\s+/g, " ").trim();
    return {
        title: [...idea].slice(0, 60).join(""),
        shots: Array.from({ length: count }, (_, index) => ({
            prompt: `${SHORT_CAMERAS[index % SHORT_CAMERAS.length]}: ${idea}`.slice(0, 1000),
            caption: `Mock caption ${index + 1}`,
            durationSec,
        })),
    };
}

/** Captions positioned on the finished render timeline, accounting for crossfade overlaps between clips. */
export function shortTimelineCaptions(clips: readonly { durationSec: number; caption: string; crossfade?: boolean; captionAtSec?: number; captionSec?: number }[]): CaptionCue[] {
    if (!clips.length) return [];
    const timeline = renderTimeline(
        clips.map((clip) => ({ crossfade: clip.crossfade })),
        clips.map((clip) => clip.durationSec),
    );
    const cues: CaptionCue[] = [];
    let start = 0;
    for (let index = 0; index < clips.length; index++) {
        const duration = clips[index]!.durationSec;
        const overlapIn = timeline.overlaps[index] ?? 0;
        const clipStart = Math.max(0, start - overlapIn);
        const clipEnd = clipStart + duration;
        const text = clips[index]!.caption.trim();
        if (text && duration > 0.4) {
            const at = clips[index]!.captionAtSec ?? clipStart + 0.1;
            const startSec = round(at);
            const endSec = round(Math.min(timeline.durationSec, at + (clips[index]!.captionSec ?? duration - 0.25)));
            if (endSec > startSec) cues.push({ text, startSec, endSec });
        }
        start = clipEnd;
    }
    return cues;
}

/**
 * The render that turns a short's clips into the finished video. The clips are made without sound,
 * so the music is the whole soundtrack and plays at full volume.
 */
export function shortRenderRequest({ title, aspectRatio, clips, captions, musicAssetId }: {
    title: string;
    aspectRatio: AspectRatio;
    clips: readonly ShortClip[];
    captions: boolean;
    musicAssetId?: string;
}): RenderRequestInput {
    return {
        kind: "render",
        title: title.slice(0, 200),
        aspectRatio,
        clips: clips.map((clip) => ({ assetId: clip.assetId })),
        clipAudio: false,
        captions: captions ? shortCaptions(clips) : [],
        ...(musicAssetId ? { music: { assetId: musicAssetId, volume: 1 } } : {}),
    };
}
