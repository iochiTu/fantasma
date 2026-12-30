import { z } from "zod";
import { assetSchema } from "./assets";
import { aspectRatioSchema } from "./catalog";
import { generationJobSchema } from "./generation";

/**
 * Renders (PLAN.md §5, render worker v1): join a user's clips in order, burn in captions and lay a music
 * bed under them, on the server with FFmpeg. A clip may also be a still image held for a while with a slow
 * zoom, and each clip may carry a voice line laid over it: a story's animatic is keyframes and voice lines
 * joined this way. Clips may dissolve into each other (crossfade), music may duck under the clips' own sound, and the
 * finished sound is levelled to one loudness (LOUDNESS_LUFS). The result is a new video asset whose lineage is its clips, voice lines and music. A render is a job like a generation (kind "render"): it holds credits, can be stopped, and is
 * followed with GET /v1/generations/:id.
 */

/** The model id and provider render jobs are recorded under. */
export const RENDER_MODEL_ID = "render";
/** The provider name recorded for renders completed in the user's browser. */
export const BROWSER_RENDER_PROVIDER = "browser";
/** How long a browser render credit hold stays open before releasing automatically. */
export const BROWSER_RENDER_HOLD_TTL_MS = 2 * 60 * 60 * 1000;

export const RENDER_FPS = 30;
/** How far a still pushes in over its time on screen (zoom_in): 10%, slow enough to read as a camera move. */
export const STILL_ZOOM = 0.1;
/** Written to every render's metadata: the video is AI-generated. */
export const AI_GENERATED_TAG = "AI-generated with Fantasmai";

/** The largest video there is: made on the user's computer (the web app, or the local app), which mixes long ones in chapters. */
export const RENDER_LIMITS = {
    clips: 300,
    captions: 2000,
    /** More than the 20 minutes a video may be planned for (STORY_LIMITS.maxTargetSec), so that slow voices don't push one over it. */
    maxDurationSec: 1500,
} as const;
/** What our server makes, and so what a phone can have made without a computer; also the length of a Short. */
export const SERVER_RENDER_LIMITS = {
    clips: 60,
    captions: 500,
    maxDurationSec: 300,
} as const;
/** The longest video used as one part of another: an upload, one studied on the server, a clip made with code. */
export const MAX_CLIP_SEC = 300;

/** Whether our server can make a video of this size. A larger one is made on the user's computer. */
export const fitsServer = ({ durationSec, clips, captions = 0 }: { durationSec: number; clips: number; captions?: number }): boolean =>
    durationSec <= SERVER_RENDER_LIMITS.maxDurationSec && clips <= SERVER_RENDER_LIMITS.clips && captions <= SERVER_RENDER_LIMITS.captions;

export const RENDER_RESOLUTIONS = ["720p", "1080p"] as const;
export const renderResolutionSchema = z.enum(RENDER_RESOLUTIONS);
export type RenderResolution = z.infer<typeof renderResolutionSchema>;

/** The loudness every render's sound is levelled to (integrated LUFS, as streaming services and social apps play). */
export const LOUDNESS_LUFS = -16;
/** Highest true peak a levelled render may reach, in dBTP. */
export const TRUE_PEAK_DB = -1.5;
/** Most a render's sound is turned up or down to reach LOUDNESS_LUFS. */
export const MAX_GAIN_DB = 20;
/** Most a peak is turned down for a moment, so that one bang doesn't keep the whole video quiet. More would be heard as pumping. */
export const MAX_LIMIT_DB = 12;
/** How long a peak that was turned down takes to be back at full volume, at most. */
export const LIMIT_RELEASE_SEC = 0.2;

/**
 * The gain that brings a measured mix to LOUDNESS_LUFS. Peaks it takes past TRUE_PEAK_DB have to be limited to that (`peaksPass`),
 * by MAX_LIMIT_DB at most, so a mix with even higher ones stays quieter. A silent (or nearly silent) mix is left as it is: there is
 * nothing to level, and turning silence up only finds noise.
 */
export function loudnessGainDb({ integrated, truePeak }: { integrated: number; truePeak: number }): number {
    if (!Number.isFinite(integrated) || integrated < -60) return 0;
    const gain = Math.min(LOUDNESS_LUFS - integrated, Number.isFinite(truePeak) ? TRUE_PEAK_DB + MAX_LIMIT_DB - truePeak : 0);
    return Math.round(Math.max(-MAX_GAIN_DB, Math.min(MAX_GAIN_DB, gain)) * 100) / 100;
}

/** Whether a mix has peaks past TRUE_PEAK_DB once it is turned up or down by `gainDb`. */
export const peaksPass = (truePeak: number, gainDb: number): boolean => truePeak + gainDb > TRUE_PEAK_DB;

/** How long a crossfade overlaps the two clips, at most (less when a clip is shorter than twice this). */
export const CROSSFADE_SEC = 0.5;

/** Credits per started block of this many output seconds (about 6 credits a minute). */
export const RENDER_SECONDS_PER_CREDIT = 10;

const assetIdSchema = z.string().min(1);
const seconds = z.number().finite().nonnegative();

/** How a still moves while it is held: a slow push in (Ken Burns), or not at all. */
export const STILL_MOTIONS = ["zoom_in", "none"] as const;
export const stillMotionSchema = z.enum(STILL_MOTIONS);
export type StillMotion = z.infer<typeof stillMotionSchema>;

export const renderClipSchema = z.object({
    /** A video, or an image shown as a still for `durationSec`. */
    assetId: assetIdSchema,
    /** Where in the clip to start, in seconds. Default: its beginning. Videos only. */
    startSec: seconds.optional(),
    /** Where in the clip to stop, in seconds. Default: its end. Videos only. */
    endSec: seconds.optional(),
    /** How long a still is shown. Required for images, not allowed for videos. */
    durationSec: z.number().finite().positive().max(60).optional(),
    /** How a still moves. Default: zoom_in. */
    motion: stillMotionSchema.optional(),
    /**
     * An audio asset (a voice line) played from the clip's start over its own sound. It is cut off where the
     * clip ends, so the clip should be at least as long as the line.
     */
    voiceAssetId: assetIdSchema.optional(),
    /** Whether this clip's own sound is heard. Left out: as `clipAudio` says for the whole render. Videos only. */
    sound: z.boolean().optional(),
    /** Dissolve from the previous clip into this one, overlapping them by crossfadeSec(). Ignored on the first clip. */
    crossfade: z.boolean().optional(),
}).refine((clip) => clip.endSec === undefined || clip.endSec > (clip.startSec ?? 0), { message: "END_BEFORE_START", path: ["endSec"] });
export type RenderClip = z.infer<typeof renderClipSchema>;

/** A caption shown from startSec to endSec of the finished video. "\n" breaks the line. */
export const captionCueSchema = z.object({
    text: z.string().trim().min(1).max(300),
    startSec: seconds,
    endSec: seconds,
    /** How long its words take to say, when a voice reads them: animated captions follow it instead of the time on screen. */
    spokenSec: z.number().finite().positive().optional(),
    /** When each word is really said, for captions of recorded speech. `at` is where the word starts in `text`. Animated captions follow it. */
    words: z.array(z.object({ at: z.number().int().nonnegative(), startSec: seconds, endSec: seconds })).max(300).optional(),
}).refine((cue) => cue.endSec > cue.startSec, { message: "END_BEFORE_START", path: ["endSec"] });
export type CaptionCue = z.infer<typeof captionCueSchema>;

export const CAPTION_POSITIONS = ["bottom", "center", "top"] as const;
export const captionPositionSchema = z.enum(CAPTION_POSITIONS);
export type CaptionPosition = z.infer<typeof captionPositionSchema>;

export const CAPTION_SIZES = ["small", "medium", "large"] as const;
export const captionSizeSchema = z.enum(CAPTION_SIZES);
export type CaptionSize = z.infer<typeof captionSizeSchema>;

export const CAPTION_ANIMATIONS = ["none", "karaoke", "pop", "highlight"] as const;
export const captionAnimationSchema = z.enum(CAPTION_ANIMATIONS);
export type CaptionAnimation = z.infer<typeof captionAnimationSchema>;

const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export function defaultHighlightColor(textColor?: string): string {
    return (textColor ?? "#FFFFFF").toUpperCase() === "#FFE600" ? "#FFFFFF" : "#FFE600";
}

/** Visual styling for burned-in subtitles. Defaults match the classic centered white text with dark outline. */
export const captionStyleSchema = z.object({
    position: captionPositionSchema.default("bottom"),
    size: captionSizeSchema.default("medium"),
    color: hexColorSchema.default("#FFFFFF"),
    outlineColor: hexColorSchema.default("#101010"),
    animation: captionAnimationSchema.optional(),
    highlightColor: hexColorSchema.optional(),
});
export type CaptionStyle = z.infer<typeof captionStyleSchema>;
export type CaptionStyleInput = z.input<typeof captionStyleSchema>;

/** The caption looks the web's Shorts studio offers and the agents' guide names. */
export const CAPTION_LOOKS = {
    viral: { position: "center", size: "large", color: "#FFFFFF", outlineColor: "#101010", animation: "pop", highlightColor: "#FFE600" },
    karaoke: { position: "bottom", size: "large", color: "#FFFFFF", outlineColor: "#101010", animation: "karaoke", highlightColor: "#38BDF8" },
    drama: { position: "bottom", size: "medium", color: "#FFFFFF", outlineColor: "#101010", animation: "highlight", highlightColor: "#FFE600" },
    minimal: { position: "bottom", size: "small", color: "#FFFFFF", outlineColor: "#1E293B", animation: "none" },
} as const satisfies Record<string, CaptionStyle>;

export type CaptionWordSpan = {
    text: string;
    startSec: number;
    endSec: number;
    leadingSpace: boolean;
    lineBreakBefore: boolean;
};

const HAS_CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/;
const TRAILING_PUNCT = /^[，。！？、；：…,.!?;:）」』】》]$/;
const END_PAUSE_PUNCT = /[.!?。！？]$/;
const MID_PAUSE_PUNCT = /[,;:，、；：]$/;
const STRIP_PUNCT = /[.,!?;:，。！？、；：…"'()（）]/g;

/**
 * Splits a timed caption cue into rhythmic word/beat spans for karaoke, pop, and highlight rendering. With `spokenSec` the
 * words keep pace with the voice: the last one stays lit until the caption goes, and words a cut-off voice never reaches stay unlit.
 * With `words` each is lit when it is really said.
 */
export function captionWordSpans(cue: Pick<CaptionCue, "text" | "startSec" | "endSec" | "spokenSec" | "words">): CaptionWordSpan[] {
    const lines = cue.text.trim().replace(/\r\n?|\n/g, "\n").split("\n").map((line) => line.trim()).filter(Boolean);
    if (!lines.length) return [];

    const raw: { text: string; leadingSpace: boolean; lineBreakBefore: boolean }[] = [];

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
        const words = lines[lineIdx]!.split(/\s+/).filter(Boolean);
        let firstOnLine = true;

        const pushToken = (text: string, leadingSpace: boolean) => {
            raw.push({ text, leadingSpace, lineBreakBefore: lineIdx > 0 && firstOnLine });
            firstOnLine = false;
        };

        for (let wordIdx = 0; wordIdx < words.length; wordIdx++) {
            const word = words[wordIdx]!;
            const spaceBeforeChunk = wordIdx > 0;
            if (!HAS_CJK.test(word)) {
                pushToken(word, spaceBeforeChunk);
                continue;
            }
            const chars = [...word];
            let usedChunkSpace = false;
            let i = 0;
            while (i < chars.length) {
                const ch = chars[i]!;
                if (TRAILING_PUNCT.test(ch)) {
                    if (raw.length && !firstOnLine) raw[raw.length - 1]!.text += ch;
                    else {
                        pushToken(ch, spaceBeforeChunk && !usedChunkSpace);
                        usedChunkSpace = true;
                    }
                    i += 1;
                    continue;
                }
                if (HAS_CJK.test(ch)) {
                    let beat = ch;
                    i += 1;
                    if (i < chars.length && HAS_CJK.test(chars[i]!) && !TRAILING_PUNCT.test(chars[i]!)) {
                        beat += chars[i]!;
                        i += 1;
                    }
                    while (i < chars.length && TRAILING_PUNCT.test(chars[i]!)) {
                        beat += chars[i]!;
                        i += 1;
                    }
                    pushToken(beat, spaceBeforeChunk && !usedChunkSpace);
                    usedChunkSpace = true;
                    continue;
                }
                let latin = "";
                while (i < chars.length && !HAS_CJK.test(chars[i]!) && !TRAILING_PUNCT.test(chars[i]!)) {
                    latin += chars[i]!;
                    i += 1;
                }
                while (i < chars.length && TRAILING_PUNCT.test(chars[i]!)) {
                    latin += chars[i]!;
                    i += 1;
                }
                if (latin) {
                    pushToken(latin, spaceBeforeChunk && !usedChunkSpace);
                    usedChunkSpace = true;
                }
            }
        }
    }

    if (!raw.length) return [];
    if (cue.words?.length) {
        const { text, words } = cue;
        let place = 0, earliest = cue.startSec;
        const starts = raw.map((token, idx) => {
            const at = Math.max(place, text.indexOf(token.text, place)), index = Math.max(0, words.filter((word) => word.at <= at).length - 1);
            place = at + token.text.length;
            const word = words[index]!, next = words[index + 1]?.at ?? text.length;
            // Two letters lit together may start in the middle of a word.
            const said = word.startSec + (word.endSec - word.startSec) * Math.min(1, Math.max(0, at - word.at) / Math.max(1, next - word.at));
            return earliest = idx === 0 ? cue.startSec : Math.min(cue.endSec, Math.max(earliest, said));
        });
        return raw.map((token, idx) => ({ ...token, startSec: starts[idx]!, endSec: starts[idx + 1] ?? cue.endSec }));
    }
    const weights = raw.map((token) => {
        const spokenLen = [...token.text.replace(STRIP_PUNCT, "")].length;
        const pause = END_PAUSE_PUNCT.test(token.text) ? 0.8 : MID_PAUSE_PUNCT.test(token.text) ? 0.4 : 0;
        return Math.max(1, spokenLen) + pause;
    });
    const totalWeight = weights.reduce((sum, w) => sum + w, 0);
    const totalSec = Math.max(0.01, cue.spokenSec ?? cue.endSec - cue.startSec);
    let cursor = cue.startSec;

    return raw.map((token, idx) => {
        const startSec = idx === 0 ? cue.startSec : cursor;
        const endSec = idx === raw.length - 1 ? cue.endSec : Math.min(cue.endSec, startSec + (totalSec * weights[idx]!) / totalWeight);
        cursor = endSec;
        return { ...token, startSec, endSec };
    });
}

/** One-shot audio on the finished timeline, independent of shot boundaries. */
export const audioCueSchema = z.object({
    assetId: assetIdSchema,
    atSec: seconds,
    volume: z.number().min(0).max(1),
});
export type AudioCue = z.infer<typeof audioCueSchema>;

export const musicBedSchema = z.object({
    /** An audio asset (uploaded MP3, M4A, WAV, AAC or Ogg). It loops if it is shorter than the video. */
    assetId: assetIdSchema,
    /** Music level under the clips' own sound, 0–1. */
    volume: z.number().min(0).max(1).default(0.25),
    /** Where in the track to start, in seconds. */
    startSec: seconds.default(0),
    atSec: seconds.optional(),
    /** Turn the music down while the clips' own sound (a voice line) plays, and back up in between. */
    duck: z.boolean().default(false),
});
export type MusicBed = z.infer<typeof musicBedSchema>;

/**
 * Where a render may run. `server`: FFmpeg on the API. `device`: the user's own open web app, which keeps the video in
 * its Library; the render waits for one. `auto`: a connected web app that renders for agents, else the server.
 */
export const RENDER_PLACES = ["auto", "device", "server"] as const;
export const renderPlaceSchema = z.enum(RENDER_PLACES);
export type RenderPlace = z.infer<typeof renderPlaceSchema>;

export const FRAME_MODES = ["fit", "fill"] as const;
export const frameModeSchema = z.enum(FRAME_MODES);
export type FrameMode = z.infer<typeof frameModeSchema>;

export const renderRequestSchema = z.object({
    kind: z.literal("render"),
    /** Shown in the library as the video's prompt. */
    title: z.string().trim().max(200).default(""),
    /** Output frame. Clips of another shape are fitted inside it with black bars by default, or center-cropped with "fill". */
    aspectRatio: aspectRatioSchema.optional(),
    frameMode: frameModeSchema.optional(),
    resolution: renderResolutionSchema.default("720p"),
    clips: z.array(renderClipSchema).min(1).max(RENDER_LIMITS.clips),
    /** Keep each clip's own sound (silence for clips without any). A clip's `sound` goes before it. */
    clipAudio: z.boolean().default(true),
    captions: z.array(captionCueSchema).max(RENDER_LIMITS.captions).default([]),
    captionStyle: captionStyleSchema.optional(),
    /** Optional handle/brand watermark burned into the safe top-left corner. */
    watermark: z.string().trim().max(60).optional(),
    /** A small picture (an image asset) in the same corner, above the watermark (brandMark). */
    logoAssetId: z.string().min(1).max(100).optional(),
    music: musicBedSchema.optional(),
    audioCues: z.array(audioCueSchema).optional(),
    /** Send a push notification to the user's phones when the job finishes (the phone sets this for jobs worth waiting for). */
    notify: z.boolean().optional(),
    /** Where to render it. Left out: `auto` for an API key or connected app, `server` for the user's own session. */
    renderOn: renderPlaceSchema.optional(),
});
export type RenderRequest = z.infer<typeof renderRequestSchema>;
export type RenderRequestInput = z.input<typeof renderRequestSchema>;

/** Whether a clip's own sound is heard in the render. */
export function clipSoundOn(request: Pick<RenderRequest, "clipAudio">, clip: Pick<RenderClip, "sound"> | undefined): boolean {
    return clip?.sound ?? request.clipAudio;
}

/** Every asset a render reads (clips, then voice lines, then music, sounds and the logo), without repeats. Becomes the result's lineage. */
export function renderAssetIds(request: Pick<RenderRequest, "clips" | "music" | "audioCues" | "logoAssetId">): string[] {
    return [...new Set([
        ...request.clips.map((clip) => clip.assetId),
        ...request.clips.flatMap((clip) => (clip.voiceAssetId ? [clip.voiceAssetId] : [])),
        ...(request.music ? [request.music.assetId] : []),
        ...(request.audioCues ?? []).map((cue) => cue.assetId),
        ...(request.logoAssetId ? [request.logoAssetId] : []),
    ])];
}

/** Seconds of one clip in the output: a still's `durationSec`, or a video's length after trimming, given its full length. */
export function renderClipSeconds(clip: RenderClip, clipDurationSec: number | undefined): number | null {
    if (clip.durationSec !== undefined) return clip.durationSec;
    if (clipDurationSec === undefined) return null;
    return Math.max(0, Math.min(clip.endSec ?? clipDurationSec, clipDurationSec) - (clip.startSec ?? 0));
}

/** How long two clips of these lengths overlap when the second dissolves into the first. */
export function crossfadeSec(previousSec: number, nextSec: number): number {
    return Math.max(0, Math.min(CROSSFADE_SEC, previousSec / 2, nextSec / 2));
}

/**
 * Seconds each clip takes, and how much each overlaps the one before it (0 for a cut; the first is always 0). The
 * finished video is the sum of the seconds less the sum of the overlaps.
 */
export function renderTimeline(clips: Pick<RenderClip, "crossfade">[], seconds: number[]): { seconds: number[]; overlaps: number[]; durationSec: number } {
    const overlaps = clips.map((clip, index) => (index > 0 && clip.crossfade ? crossfadeSec(seconds[index - 1]!, seconds[index]!) : 0));
    const durationSec = seconds.reduce((sum, value) => sum + value, 0) - overlaps.reduce((sum, value) => sum + value, 0);
    return { seconds, overlaps, durationSec };
}

/** Length of the finished video, from each clip asset's duration (seconds by asset id). Null if a video's is unknown. */
export function renderDurationSec(request: Pick<RenderRequest, "clips">, durations: ReadonlyMap<string, number | undefined>): number | null {
    const seconds: number[] = [];
    for (const clip of request.clips) {
        const value = renderClipSeconds(clip, durations.get(clip.assetId));
        if (value === null) return null;
        seconds.push(value);
    }
    return renderTimeline(request.clips, seconds).durationSec;
}

/**
 * Credits a render of this length costs when the user's own device makes it (the browser, the phone, or an agent's render
 * a connected web app makes): one per started RENDER_SECONDS_PER_CREDIT, at least one.
 */
export function renderCredits(durationSec: number): number {
    return Math.max(1, Math.ceil(durationSec / RENDER_SECONDS_PER_CREDIT - 1e-9));
}

/** A render made on our servers (FFmpeg) costs this many times what the user's own device pays (renderCredits). */
export const SERVER_RENDER_CREDIT_MULTIPLIER = 2;

/** Credits a render of this length costs when our servers make it. */
export function serverRenderCredits(durationSec: number): number {
    return renderCredits(durationSec) * SERVER_RENDER_CREDIT_MULTIPLIER;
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

// ── Browser renders ──────────────────────────────────────────────────────────

export const browserRenderStartRequestSchema = z.object({
    durationSec: z.number().finite().positive().max(RENDER_LIMITS.maxDurationSec),
    resolution: renderResolutionSchema.default("720p"),
    title: z.string().trim().max(200).default(""),
    target: z.enum(["animatic", "render"]).default("render"),
    /** Which app renders it, so usage can tell them apart. */
    client: z.enum(["web", "phone"]).optional(),
    /**
     * The server story it renders (the phone's stories; the web's stay in the browser): the uploaded video becomes
     * that story's take.
     */
    storyId: z.string().min(1).max(100).optional(),
    /** The user's server files it uses (clips, stills, voice lines, music): the uploaded video's lineage. */
    parentAssetIds: z.array(z.string().min(1).max(100)).max(RENDER_LIMITS.clips * 2 + 1).optional(),
});
export type BrowserRenderStartRequest = z.infer<typeof browserRenderStartRequestSchema>;
export type BrowserRenderStartRequestInput = z.input<typeof browserRenderStartRequestSchema>;

export const browserRenderStartResponseSchema = z.object({
    render: z.object({
        id: z.string(),
        credits: z.number().int().positive(),
        expiresAt: z.string(),
    }),
});
export type BrowserRenderStartResponse = z.infer<typeof browserRenderStartResponseSchema>;

export const browserRenderFinishRequestSchema = z.object({
    durationSec: z.number().finite().positive().max(RENDER_LIMITS.maxDurationSec).optional(),
});
export type BrowserRenderFinishRequest = z.infer<typeof browserRenderFinishRequestSchema>;

export const browserRenderSettleResponseSchema = z.object({
    render: z.object({
        id: z.string(),
        status: z.enum(["succeeded", "canceled"]),
        chargedCredits: z.number().int().nonnegative(),
    }),
});
export type BrowserRenderSettleResponse = z.infer<typeof browserRenderSettleResponseSchema>;

/** Largest MP4 POST /v1/assets/video takes: the user's own, or one an agent made with code. It lasts at most MAX_CLIP_SEC. */
export const UPLOAD_VIDEO_MAX_BYTES = 200 * 1024 * 1024;

/** POST /v1/assets/video as JSON: a public link to an MP4 instead of the file itself. */
export const videoImportSchema = z.object({ url: z.string().url().max(2048), name: z.string().trim().max(200).optional() });

/**
 * Largest video a phone may upload from a render it made (PUT /v1/renders/browser/:id/file): a 300 s 1080p render
 * is about 150–410 MB, depending on the phone's encoder.
 */
export const DEVICE_RENDER_UPLOAD_MAX_BYTES = 600 * 1024 * 1024;

// ── Agents' renders made by the user's open web app ──────────────────────────

/** A random id each browser keeps for itself, to say which one claimed a render. */
export const renderDeviceIdSchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

/** GET /v1/events?renderDevice=&renderMax=: this web app renders for the user's agents while the stream is open. */
export const renderDeviceQuerySchema = z.object({ renderDevice: renderDeviceIdSchema, renderMax: renderResolutionSchema.default("720p") });

/** POST /v1/renders/device/:id/claim, /progress and /finish. */
export const deviceRenderRequestSchema = z.object({ deviceId: renderDeviceIdSchema });
export type DeviceRenderRequest = z.infer<typeof deviceRenderRequestSchema>;

/** Why a web app gives a render back: it can't encode it, the render failed, or the page is closing. */
export const DEVICE_RELEASE_REASONS = ["unsupported", "failed", "closing"] as const;
/** POST /v1/renders/device/:id/release */
export const deviceRenderReleaseSchema = deviceRenderRequestSchema.extend({ reason: z.enum(DEVICE_RELEASE_REASONS).default("failed") });
export type DeviceRenderRelease = z.infer<typeof deviceRenderReleaseSchema>;

/** A claimed render: what to make, its files (with fresh links, kinds and sizes), and how long it may go without a report. */
export const deviceRenderClaimResponseSchema = z.object({
    job: generationJobSchema,
    request: renderRequestSchema,
    assets: z.array(assetSchema),
    leaseSec: z.number().int().positive(),
});
export type DeviceRenderClaimResponse = z.infer<typeof deviceRenderClaimResponseSchema>;
