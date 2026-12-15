import { z } from "zod";
import { idempotencyKeySchema } from "./agents";
import { aspectRatioSchema, type AspectRatio } from "./catalog";
import { apiErrorCodeSchema } from "./errors";
import { videoGenerationRequestSchema } from "./generation";
import { RENDER_LIMITS, type CaptionCue, type RenderRequestInput } from "./render";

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
    targetSec: z.number().int().min(10).max(RENDER_LIMITS.maxDurationSec).default(30),
    aspectRatio: aspectRatioSchema.default("9:16"),
    /** Language for the title and captions (BCP 47). Default: the request's language. */
    contentLocale: z.string().min(2).max(35).optional(),
    /** The video model the clips will use: shot lengths are snapped to the lengths it can make. */
    videoModelId: z.string().min(1).optional(),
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
