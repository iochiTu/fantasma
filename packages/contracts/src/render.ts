import { z } from "zod";
import { aspectRatioSchema } from "./catalog";

/**
 * Renders (PLAN.md §5, render worker v1): join a user's clips in order, burn in captions and lay a music
 * bed under them, on the server with FFmpeg. The result is a new video asset whose lineage is its clips
 * and music. A render is a job like a generation (kind "render"): it holds credits, can be stopped, and is
 * followed with GET /v1/generations/:id.
 */

/** The model id and provider render jobs are recorded under. */
export const RENDER_MODEL_ID = "render";

export const RENDER_LIMITS = {
    clips: 60,
    captions: 500,
    /** Longest output. Longer stories wait for render worker v2 (streamed uploads). */
    maxDurationSec: 300,
} as const;

export const RENDER_RESOLUTIONS = ["720p", "1080p"] as const;
export const renderResolutionSchema = z.enum(RENDER_RESOLUTIONS);
export type RenderResolution = z.infer<typeof renderResolutionSchema>;

/** Credits per started block of this many output seconds (about 6 credits a minute). */
export const RENDER_SECONDS_PER_CREDIT = 10;

const assetIdSchema = z.string().min(1);
const seconds = z.number().finite().nonnegative();

export const renderClipSchema = z.object({
    assetId: assetIdSchema,
    /** Where in the clip to start, in seconds. Default: its beginning. */
    startSec: seconds.optional(),
    /** Where in the clip to stop, in seconds. Default: its end. */
    endSec: seconds.optional(),
}).refine((clip) => clip.endSec === undefined || clip.endSec > (clip.startSec ?? 0), { message: "END_BEFORE_START", path: ["endSec"] });
export type RenderClip = z.infer<typeof renderClipSchema>;

/** A caption shown from startSec to endSec of the finished video. "\n" breaks the line. */
export const captionCueSchema = z.object({
    text: z.string().trim().min(1).max(300),
    startSec: seconds,
    endSec: seconds,
}).refine((cue) => cue.endSec > cue.startSec, { message: "END_BEFORE_START", path: ["endSec"] });
export type CaptionCue = z.infer<typeof captionCueSchema>;

export const musicBedSchema = z.object({
    /** An audio asset (uploaded MP3, M4A, WAV, AAC or Ogg). It loops if it is shorter than the video. */
    assetId: assetIdSchema,
    /** Music level under the clips' own sound, 0–1. */
    volume: z.number().min(0).max(1).default(0.25),
    /** Where in the track to start, in seconds. */
    startSec: seconds.default(0),
});
export type MusicBed = z.infer<typeof musicBedSchema>;

export const renderRequestSchema = z.object({
    kind: z.literal("render"),
    /** Shown in the library as the video's prompt. */
    title: z.string().trim().max(200).default(""),
    /** Output frame. Clips of another shape are fitted inside it with black bars. Default: the first clip's shape. */
    aspectRatio: aspectRatioSchema.optional(),
    resolution: renderResolutionSchema.default("720p"),
    clips: z.array(renderClipSchema).min(1).max(RENDER_LIMITS.clips),
    /** Keep each clip's own sound (silence for clips without any). */
    clipAudio: z.boolean().default(true),
    captions: z.array(captionCueSchema).max(RENDER_LIMITS.captions).default([]),
    music: musicBedSchema.optional(),
    /** Send a push notification to the user's phones when the job finishes (the phone sets this for jobs worth waiting for). */
    notify: z.boolean().optional(),
});
export type RenderRequest = z.infer<typeof renderRequestSchema>;
export type RenderRequestInput = z.input<typeof renderRequestSchema>;

/** Every asset a render reads (clips, then music), without repeats. Becomes the result's lineage. */
export function renderAssetIds(request: Pick<RenderRequest, "clips" | "music">): string[] {
    return [...new Set([...request.clips.map((clip) => clip.assetId), ...(request.music ? [request.music.assetId] : [])])];
}

/** Seconds of one clip after trimming, given the clip's full length. */
export function renderClipSeconds(clip: RenderClip, clipDurationSec: number): number {
    return Math.max(0, Math.min(clip.endSec ?? clipDurationSec, clipDurationSec) - (clip.startSec ?? 0));
}

/** Length of the finished video, from each clip asset's duration (seconds by asset id). Null if one is unknown. */
export function renderDurationSec(request: Pick<RenderRequest, "clips">, durations: ReadonlyMap<string, number | undefined>): number | null {
    let total = 0;
    for (const clip of request.clips) {
        const duration = durations.get(clip.assetId);
        if (duration === undefined) return null;
        total += renderClipSeconds(clip, duration);
    }
    return total;
}

/** Credits a render of this length holds and charges: one per started RENDER_SECONDS_PER_CREDIT, at least one. */
export function renderCredits(durationSec: number): number {
    return Math.max(1, Math.ceil(durationSec / RENDER_SECONDS_PER_CREDIT - 1e-9));
}

/** Output size in pixels: the short side is the resolution's height. Even numbers, as H.264 needs. */
export function renderSize(aspectRatio: z.infer<typeof aspectRatioSchema>, resolution: RenderResolution): { width: number; height: number } {
    const short = resolution === "1080p" ? 1080 : 720;
    const long = Math.round((short * 16) / 9 / 2) * 2;
    if (aspectRatio === "16:9") return { width: long, height: short };
    if (aspectRatio === "9:16") return { width: short, height: long };
    return { width: short, height: short };
}

/** The supported frame closest to a clip's shape. */
export function nearestAspectRatio(width: number, height: number): z.infer<typeof aspectRatioSchema> {
    const ratio = width / height;
    if (ratio >= 1.33) return "16:9";
    if (ratio <= 0.75) return "9:16";
    return "1:1";
}
