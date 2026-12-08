import { z } from "zod";
import { aspectRatioSchema, type AspectRatio } from "./catalog";
import { RENDER_LIMITS, type CaptionCue, type RenderRequestInput } from "./render";

/**
 * Short Story (PLAN.md §6.2): an idea becomes 3–8 shots drafted by a text model, each shot becomes one clip,
 * and a render joins the clips with each shot's caption and optional music. The phone keeps the shot list;
 * the server drafts it (POST /v1/shorts/draft), makes the clips (/v1/generations) and renders (/v1/renders).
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
