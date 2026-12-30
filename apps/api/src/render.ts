import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
    AI_GENERATED_TAG, CutFinder, brandMark, LIMIT_RELEASE_SEC, LOUDNESS_LUFS, MAX_PICTURE_MARKS, RENDER_FPS, SMALL_FRAME, STILL_ZOOM, TRUE_PEAK_DB, peaksPass, captionWordSpans, clipSoundOn, defaultHighlightColor, loudnessGainDb, nearestAspectRatio, renderAssetIds, renderClipSeconds, renderSize,
    renderTimeline, type CaptionCue, type CaptionPosition, type CaptionSize, type CaptionStyle, type FrameMode, type RenderRequest, type StillMotion,
} from "@fantasmai/contracts";
import { drawPictureArgs, logoScale, type DrawnPicture } from "./cards";
import { CONTENT_TYPE_EXTENSIONS } from "./blobs";
import type { AssetRow } from "./store";

/**
 * Render worker v1 (PLAN.md §5): joins clips and stills (held with a slow zoom), cut or dissolving into each other,
 * lays voice lines over them, burns in captions, mixes in a music bed (ducked under the voice lines when asked) and
 * levels the sound to one loudness, with FFmpeg.
 * It runs inside the API's job runner (jobs.ts), one render at a time per server by default; a separate
 * worker fleet can take it over later without changing the API, because all state is in the job rows.
 */

export type RenderInput = {
    request: RenderRequest;
    /** Every asset the request names, already checked to belong to the job's user. */
    assets: ReadonlyMap<string, AssetRow>;
    read(asset: AssetRow): Promise<Uint8Array>;
};

export type RenderedVideo = { bytes: Uint8Array; width: number; height: number; durationSec: number };

export interface Renderer {
    /** Renders one server runs at once. */
    readonly maxConcurrent: number;
    /** Whether captions can be burned in (FFmpeg built with libass). */
    readonly captions: boolean;
    render(input: RenderInput, signal: AbortSignal): Promise<RenderedVideo>;
    /**
     * Reads a generated file's real length and size (ffprobe), so its asset records what was made rather than
     * what was asked for. Null (or no method) when it can't tell: the provider's numbers are kept.
     */
    measure?(bytes: Uint8Array, contentType: string, signal: AbortSignal): Promise<Probe | null>;
    /**
     * The last frame of a video as a JPEG, so the next shot of a story can start exactly where this one ends. Null (or
     * no method) when it can't be read.
     */
    lastFrame?(bytes: Uint8Array, contentType: string, signal: AbortSignal): Promise<Frame | null>;
    /** A scaled WebP still from an image or the first frame of a video. */
    posterFrame?(bytes: Uint8Array, contentType: string, signal: AbortSignal): Promise<Uint8Array | null>;
    /**
     * JPEG stills (at most MODERATION_FRAME_SIZE px on the long side) at these seconds of a video, in order: what a
     * finished render (moderationFrameTimes) or a generated clip (clipModerationFrameTimes) is moderated on. Times past
     * the end give no still.
     */
    sampleFrames?(bytes: Uint8Array, contentType: string, times: number[], signal: AbortSignal): Promise<Uint8Array[]>;
    /** When each shot of a video begins, and marks to know its pictures by (contracts cuts.ts). Null when it can't be read. */
    findCuts?(bytes: Uint8Array, contentType: string, signal: AbortSignal): Promise<{ durationSec: number; width: number; height: number; cuts: number[]; marks: string[] } | null>;
    /** Small stills of a video, `columns` beside each other, in one JPEG `width` pixels wide. Null when there are none. */
    stillSheet?(bytes: Uint8Array, contentType: string, sheet: { times: number[]; columns: number; width: number }, signal: AbortSignal): Promise<Uint8Array | null>;
    /** Draws a picture with words in it (cards.ts) as a PNG: a closing card, a cover. Missing, or null, when it can't. */
    drawPicture?(drawn: DrawnPicture, files: { picture?: PictureFile; logo?: PictureFile }, signal: AbortSignal): Promise<Uint8Array | null>;
    /** A picture as small as frames are compared (SMALL_FRAME, RGB). Null when it can't be read. */
    smallPicture?(bytes: Uint8Array, contentType: string, signal: AbortSignal): Promise<Uint8Array | null>;
    /**
     * Reads a video already on this server's disk (a phone's upload, never read whole into memory): its length and
     * size, JPEG stills at the seconds `times` picks for that length (as sampleFrames) and a WebP poster (as
     * posterFrame). Null when it isn't a video FFmpeg can read.
     */
    inspectVideoFile?(file: string, times: (durationSec: number) => number[], signal: AbortSignal): Promise<VideoFileInspection | null>;
}

export type PictureFile = { bytes: Uint8Array; contentType: string };
export type VideoFileInspection = { probe: Probe; frames: Uint8Array[]; poster: Uint8Array | null };

/** Most stills a video is moderated on, and how far apart they are at most until then: in a finished render, and in a generated clip. */
export const MODERATION_FRAMES = 12;
const MODERATION_FRAME_EVERY_SEC = 5;
const CLIP_MODERATION_FRAME_EVERY_SEC = 1;
/** Long side of a moderation still: enough for a vision model to judge, small enough to send twelve in one request. */
export const MODERATION_FRAME_SIZE = 768;

/**
 * When to take the stills a finished render is moderated on: one per MODERATION_FRAME_EVERY_SEC, at most
 * MODERATION_FRAMES, each in the middle of its stretch so none lands on a cut or the black edges. Every picture in a
 * render was moderated when it was made or uploaded, and its captions and title as text, so the stills only check what
 * the render put together; sending the whole file would hold several times its size in memory (base64, JSON).
 */
export function moderationFrameTimes(durationSec: number): number[] {
    return spreadFrameTimes(durationSec, MODERATION_FRAME_EVERY_SEC);
}

/** The same for a clip a provider made: closer together, since nothing in it has been checked before. */
export function clipModerationFrameTimes(durationSec: number): number[] {
    return spreadFrameTimes(durationSec, CLIP_MODERATION_FRAME_EVERY_SEC);
}

function spreadFrameTimes(durationSec: number, everySec: number): number[] {
    const length = Math.max(0, durationSec);
    const count = Math.min(MODERATION_FRAMES, Math.max(1, Math.ceil(length / everySec)));
    return Array.from({ length: count }, (_, index) => Math.round(((index + 0.5) * length * 1000) / count) / 1000);
}

export type Frame = { bytes: Uint8Array; width: number; height: number };

/** A render that failed. Retryable ones (the process was killed, storage hiccups) start over; others fail the job. */
export class RenderError extends Error {
    readonly retryable: boolean;
    constructor(message: string, { retryable = false }: { retryable?: boolean } = {}) {
        super(message);
        this.retryable = retryable;
    }
}

export { AI_GENERATED_TAG, RENDER_FPS, loudnessGainDb };
const SAMPLE_RATE = 48_000;
/** Each step's audio, as one format, so the steps join without clicks. */
const AUDIO_FORMAT = `aresample=${SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`;
/** Works on four times the samples, since the peaks may be between them. `level=0`: FFmpeg would turn everything up afterwards. */
const LIMITER = `aresample=${SAMPLE_RATE * 4},alimiter=limit=${(10 ** (TRUE_PEAK_DB / 20)).toFixed(4)}:attack=5:release=${LIMIT_RELEASE_SEC * 1000}:level=0:latency=1,aresample=${SAMPLE_RATE}`;
const QUIET = ["-hide_banner", "-nostdin", "-loglevel", "error", "-y"];

/** Seconds for FFmpeg's command line: plain decimals, never exponent notation. */
export function ffSeconds(value: number): string {
    return (Math.round(value * 1000) / 1000).toFixed(3);
}

export type SegmentSpec = {
    input: string;
    startSec: number;
    durationSec: number;
    /** Use the clip's own sound; otherwise (or when it has none) the segment is silent. */
    audio: boolean;
    width: number;
    height: number;
    frameMode?: FrameMode;
    output: string;
    /** The input is an image, held for durationSec and moved like this. */
    still?: StillMotion;
    /** An audio file (a voice line) played from the start over the segment's sound, cut off at its end. */
    voice?: string;
};

/** Fits a picture inside w×h: scaled down or up, black bars, never cropped. */
const fit = (width: number, height: number) =>
    `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`;

/** Fills w×h by scaling up and center-cropping to the exact output size. */
const fill = (width: number, height: number) =>
    `scale=${width}:${height}:force_original_aspect_ratio=increase:force_divisible_by=2,crop=${width}:${height},setsar=1`;

/**
 * Step 1, once per clip: trim it (or hold a still), fit or center-crop it to the output frame,
 * set one frame rate and one audio format, and mix in its voice line, so the segments can be joined without
 * surprises. Each clip gets its own process, which keeps memory flat however many clips there are.
 */
export function segmentArgs({ input, startSec, durationSec, audio, width, height, frameMode, output, still, voice }: SegmentSpec): string[] {
    const duration = ffSeconds(durationSec);
    const frame = frameMode === "fill" ? fill : fit;
    let video: string;
    if (still === "zoom_in") {
        // The Ken Burns push: zoompan on a picture twice the output size, so the slow zoom doesn't step pixel by pixel.
        const frames = Math.max(1, Math.round(durationSec * RENDER_FPS));
        video = `[0:v]${frame(width * 2, height * 2)},zoompan=z='1+${STILL_ZOOM}*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`
            + `:d=1:s=${width}x${height}:fps=${RENDER_FPS},setsar=1,format=yuv420p,trim=duration=${duration},setpts=PTS-STARTPTS[v]`;
    } else {
        video = `[0:v]${frame(width, height)},fps=${RENDER_FPS},format=yuv420p,`
            // A video track a little shorter than its file holds its last frame to the full length (a still, all of it).
            + `tpad=stop_mode=clone:stop_duration=${still ? duration : 1},trim=duration=${duration},setpts=PTS-STARTPTS[v]`;
    }
    const base = audio && !still
        ? `[0:a]${AUDIO_FORMAT},apad,atrim=duration=${duration},asetpts=PTS-STARTPTS`
        : `anullsrc=r=${SAMPLE_RATE}:cl=stereo,atrim=duration=${duration}`;
    const sound = voice
        ? `${base}[base];[1:a]${AUDIO_FORMAT},apad,atrim=duration=${duration},asetpts=PTS-STARTPTS[line];`
            + "[base][line]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]"
        : `${base}[a]`;
    const source = still
        ? (still === "zoom_in" ? ["-loop", "1", "-framerate", String(RENDER_FPS), "-t", duration, "-i", input] : ["-i", input])
        : ["-ss", ffSeconds(startSec), "-t", duration, "-i", input];
    return [
        ...QUIET,
        ...source,
        ...(voice ? ["-i", voice] : []),
        "-filter_complex", `${video};${sound}`,
        "-map", "[v]", "-map", "[a]",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p", "-r", String(RENDER_FPS),
        "-c:a", "aac", "-b:a", "192k", "-ar", String(SAMPLE_RATE), "-ac", "2",
        "-t", duration, output,
    ];
}

export type CrossfadeSpec = {
    /** Segments made by segmentArgs, in order, with their lengths. */
    inputs: { file: string; durationSec: number }[];
    /** How much each input overlaps the one before it (overlaps[0] is ignored). */
    overlaps: number[];
    output: string;
};

/**
 * Step 1b, for each run of segments that dissolve into each other: one segment made of the run, each picture fading
 * into the next (xfade) while its sound crossfades (acrossfade). Runs are usually two or three shots, so only a few
 * inputs are open at once, and the rest of the story is still joined without re-encoding twice.
 */
export function crossfadeArgs({ inputs, overlaps, output }: CrossfadeSpec): string[] {
    const filters: string[] = [];
    let video = "[0:v]";
    let audio = "[0:a]";
    let end = inputs[0]!.durationSec;
    for (let index = 1; index < inputs.length; index += 1) {
        const overlap = overlaps[index] ?? 0;
        const last = index === inputs.length - 1;
        const v = last ? "[v]" : `[v${index}]`;
        const a = last ? "[a]" : `[a${index}]`;
        filters.push(`${video}[${index}:v]xfade=transition=fade:duration=${ffSeconds(overlap)}:offset=${ffSeconds(end - overlap)}${v}`);
        filters.push(`${audio}[${index}:a]acrossfade=d=${ffSeconds(overlap)}:c1=tri:c2=tri${a}`);
        end += inputs[index]!.durationSec - overlap;
        video = v;
        audio = a;
    }
    return [
        ...QUIET,
        ...inputs.flatMap((input) => ["-i", input.file]),
        "-filter_complex", filters.join(";"),
        "-map", "[v]", "-map", "[a]",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p", "-r", String(RENDER_FPS),
        "-c:a", "aac", "-b:a", "192k", "-ar", String(SAMPLE_RATE), "-ac", "2",
        "-t", ffSeconds(end), output,
    ];
}

/** The last frame of a video as a JPEG: each decoded frame of the final half second overwrites the file, so the last one stays. */
export function lastFrameArgs(input: string, output: string): string[] {
    return [...QUIET, "-sseof", "-0.5", "-i", input, "-an", "-update", "1", "-q:v", "2", output];
}

/** One still at `seconds` as a JPEG scaled to fit MODERATION_FRAME_SIZE; seeking before the input keeps it to a short decode. */
/** A WebP still at most 640 px across from an image or a video's first frame: the Library's preview. */
export function posterArgs(input: string, output: string): string[] {
    return [...QUIET, "-i", input, "-frames:v", "1", "-vf", "scale='min(640,iw)':'min(640,ih)':force_original_aspect_ratio=decrease", "-c:v", "libwebp", output];
}

export function sampleFrameArgs(input: string, seconds: number, output: string): string[] {
    const size = MODERATION_FRAME_SIZE;
    return [
        ...QUIET, "-ss", ffSeconds(seconds), "-i", input, "-an", "-frames:v", "1",
        "-vf", `scale='min(${size},iw)':'min(${size},ih)':force_original_aspect_ratio=decrease`, "-update", "1", "-q:v", "4", output,
    ];
}

const SMALL_PICTURES = `scale=${SMALL_FRAME.width}:${SMALL_FRAME.height}:flags=area`;
const SMALL_BYTES = SMALL_FRAME.width * SMALL_FRAME.height * 3;
/** Often enough to place a cut within a twentieth of a second. */
const CUT_FPS = 25;

/** Reads loudnorm's measurement (print_format=json) from FFmpeg's error output. */
export function parseLoudness(stderr: string): { integrated: number; truePeak: number } | null {
    const start = stderr.lastIndexOf("{");
    const end = stderr.lastIndexOf("}");
    if (start < 0 || end < start) return null;
    try {
        const json = JSON.parse(stderr.slice(start, end + 1)) as { input_i?: string; input_tp?: string };
        if (json.input_i === undefined) return null;
        return { integrated: Number(json.input_i), truePeak: Number(json.input_tp) };
    } catch {
        return null;
    }
}

export type FinalSpec = {
    /** The concat list naming the segments, in order. */
    list: string;
    durationSec: number;
    /** An ASS file to burn in. */
    captions?: string;
    music?: { input: string; startSec: number; atSec?: number; volume: number; duck?: boolean };
    audioCues?: { input: string; atSec: number; volume: number }[];
    /** The user's logo, and its box in the frame (brandMark). */
    logo?: { input: string; x: number; y: number; width: number; height: number };
    output: string;
    /** Only measure the loudness of the mix, with `level` and `limit` if given (no picture, nothing written; read it with parseLoudness). */
    measure?: boolean;
    /** The gain from loudnessGainDb applied to the mix. Default: the mix as it is. */
    level?: number;
    /** Turn down for a moment the peaks that `level` takes past TRUE_PEAK_DB (peaksPass). */
    limit?: boolean;
};

/**
 * Step 2: join the segments, burn in the captions and lay the music under the clips' sound (looped if it is
 * shorter, faded in and out; with `duck`, pushed down by the clips' sound through a sidechain compressor), and turn the
 * mix to LOUDNESS_LUFS with the gain a measuring run of the same mix found (two passes: a one-pass loudnorm pumps, and
 * fails on silence), with short peaks limited, as `limiterCurve` in story-render does. Encoded once more as H.264/AAC with the index up front, so it plays while it
 * downloads.
 */
export function finalArgs({ list, durationSec, captions, music, audioCues = [], logo, output, measure, level, limit }: FinalSpec): string[] {
    const duration = ffSeconds(durationSec);
    const words = captions ? `subtitles=filename=${captions}` : "null";
    // The logo is one picture, which stays for as long as the video lasts.
    const video = logo
        ? `[${1 + (music ? 1 : 0) + audioCues.filter((cue) => cue.atSec < durationSec && cue.volume).length}:v]${logoScale(logo)}[logo];[0:v][logo]overlay=x=${logo.x}:y=${logo.y}:eof_action=repeat,${words}[v]`
        : `[0:v]${words}[v]`;
    const LEVEL = [
        level ? `volume=${level.toFixed(2)}dB` : "",
        limit ? LIMITER : "",
        measure ? `loudnorm=I=${LOUDNESS_LUFS}:TP=${TRUE_PEAK_DB}:LRA=11:print_format=json` : "",
    ].filter(Boolean).join(",") || "anull";
    const delay = (at: number) => at ? `,adelay=${Math.round(at * 1000)}:all=1` : "";
    const cues = audioCues.filter((cue) => cue.atSec < durationSec && cue.volume);
    const foreground = cues.length ? "[foreground]" : "[0:a]";
    const positioned = cues.length ? cues.map((cue, i) =>
        `[${i + (music ? 2 : 1)}:a]${AUDIO_FORMAT},asetpts=PTS-STARTPTS,volume=${cue.volume.toFixed(3)}${delay(cue.atSec)}[cue${i}];`
    ).join("") + `[0:a]${cues.map((_, i) => `[cue${i}]`).join("")}amix=inputs=${cues.length + 1}:duration=first:dropout_transition=0:normalize=0[foreground];` : "";
    let sound = `${foreground}${LEVEL}[a]`;
    if (music) {
        const at = music.atSec ?? 0;
        const fade = Math.min(2, (durationSec - at) / 4);
        const bed = `[1:a]${AUDIO_FORMAT},atrim=duration=${ffSeconds(durationSec - at)},asetpts=PTS-STARTPTS,volume=${music.volume.toFixed(3)}${delay(at)},`
            + `afade=t=in:st=${ffSeconds(at)}:d=${ffSeconds(Math.min(0.5, fade))},afade=t=out:st=${ffSeconds(Math.max(0, durationSec - fade))}:d=${ffSeconds(fade)}`;
        sound = music.duck
            // The clips' sound is split: one copy is mixed, the other only drives the compressor on the music.
            ? `${foreground}asplit=2[clips][key];${bed}[bed];[bed][key]sidechaincompress=threshold=0.015:ratio=8:attack=20:release=400[m];`
                + `[clips][m]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,${LEVEL}[a]`
            : `${bed}[m];${foreground}[m]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,${LEVEL}[a]`;
    }
    sound = positioned + sound;
    const inputs = [
        "-f", "concat", "-safe", "0", "-i", list,
        ...(music ? ["-stream_loop", "-1", "-ss", ffSeconds(music.startSec), "-i", music.input] : []),
        ...cues.flatMap((cue) => ["-i", cue.input]),
    ];
    if (measure) {
        // loudnorm prints its measurement at the info level; nothing else is needed from this run.
        return ["-hide_banner", "-nostdin", "-nostats", "-loglevel", "info", ...inputs, "-filter_complex", sound, "-map", "[a]", "-vn", "-t", duration, "-f", "null", "-"];
    }
    return [
        ...QUIET,
        ...inputs,
        ...(logo ? ["-i", logo.input] : []),
        "-filter_complex", `${video};${sound}`,
        "-map", "[v]", "-map", "[a]",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-profile:v", "high", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "160k",
        // Machine-readable AI disclosure in the file itself (the apps also label it on screen).
        "-metadata", `comment=${AI_GENERATED_TAG}`,
        "-movflags", "+faststart", "-t", duration, output,
    ];
}

function assTime(seconds: number): string {
    const cs = Math.max(0, Math.round(seconds * 100));
    const h = Math.floor(cs / 360_000), m = Math.floor(cs / 6000) % 60, s = Math.floor(cs / 100) % 60;
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
}

/** Caption text as ASS dialogue: line breaks become \N, and nothing the user wrote can act as a style tag. */
export function assText(text: string): string {
    return text.trim()
        .replace(/\\/g, "\\​")
        .replace(/\{/g, "｛").replace(/\}/g, "｝")
        // A lone carriage return ends an ASS line too, so it could start an event or section of its own.
        .replace(/\r\n?|\n/g, "\\N");
}

const CAPTION_SIZE_FACTORS: Record<CaptionSize, number> = { small: 0.045, medium: 0.06, large: 0.075 };
const ASS_ALIGNMENTS: Record<CaptionPosition, number> = { bottom: 2, center: 5, top: 8 };

/** Converts `#RRGGBB` to ASS `&H00BBGGRR` color notation. */
export function hexToAssColor(hex: string): string {
    const clean = hex.replace("#", "").toUpperCase();
    return `&H00${clean.slice(4, 6)}${clean.slice(2, 4)}${clean.slice(0, 2)}`;
}

/**
 * Captions as an ASS subtitle file sized to the output: bold white text with a dark outline, centred near the
 * bottom, higher up on portrait video so it clears the app buttons that TikTok, Reels and Shorts draw there.
 */
export function captionsToAss(cues: CaptionCue[], { width, height, font, durationSec, style, watermark, hasLogo = false }: { width: number; height: number; font: string; durationSec: number; style?: Partial<CaptionStyle>; watermark?: string; hasLogo?: boolean }): string {
    const factor = CAPTION_SIZE_FACTORS[style?.size ?? "medium"];
    const size = Math.round(Math.min(width, height) * factor);
    const outline = Math.max(2, Math.round(size * 0.08));
    const marginV = Math.round(height * (height > width ? 0.16 : 0.08));
    const marginH = Math.round(width * 0.07);
    const baseHex = style?.color ?? "#FFFFFF";
    const highlightHex = style?.highlightColor ?? defaultHighlightColor(baseHex);
    const baseAss = hexToAssColor(baseHex);
    const highlightAss = hexToAssColor(highlightHex);
    const outlineColor = hexToAssColor(style?.outlineColor ?? "#101010");
    const alignment = ASS_ALIGNMENTS[style?.position ?? "bottom"];
    const animation = style?.animation ?? "none";

    const primaryColor = animation === "karaoke" ? highlightAss : baseAss;
    const secondaryColor = animation === "karaoke" ? baseAss : "&H00FFFFFF";

    const sorted = [...cues]
        .filter((cue) => cue.startSec < durationSec && Math.min(cue.endSec, durationSec) > cue.startSec)
        .sort((a, b) => a.startSec - b.startSec);

    const lines: string[] = [];
    for (const cue of sorted) {
        const cueEnd = Math.min(cue.endSec, durationSec);
        if (animation === "none") {
            lines.push(`Dialogue: 0,${assTime(cue.startSec)},${assTime(cueEnd)},Default,,0,0,0,,${assText(cue.text)}`);
            continue;
        }
        const spans = captionWordSpans({ ...cue, endSec: cueEnd });
        if (!spans.length) continue;
        if (animation === "karaoke") {
            const spokenEnd = cue.startSec + (cue.spokenSec ?? Infinity);
            const kText = spans.map((span) => {
                const prefix = span.lineBreakBefore ? "\\N" : span.leadingSpace ? " " : "";
                const cs = Math.max(1, Math.round((Math.min(span.endSec, spokenEnd) - span.startSec) * 100));
                return `${prefix}{\\kf${cs}}${assText(span.text)}`;
            }).join("");
            lines.push(`Dialogue: 0,${assTime(cue.startSec)},${assTime(cueEnd)},Default,,0,0,0,,${kText}`);
            continue;
        }
        for (let activeIdx = 0; activeIdx < spans.length; activeIdx++) {
            const active = spans[activeIdx]!;
            const start = Math.max(0, active.startSec);
            const end = Math.min(durationSec, active.endSec);
            if (end <= start) continue;
            const spanTag = animation === "pop"
                ? `{\\c${highlightAss}&\\fscx116\\fscy116}`
                : `{\\c${highlightAss}&\\b1}`;
            const lineText = spans.map((span, idx) => {
                const prefix = span.lineBreakBefore ? "\\N" : span.leadingSpace ? " " : "";
                const safe = assText(span.text);
                return idx === activeIdx ? `${prefix}${spanTag}${safe}{\\r}` : `${prefix}${safe}`;
            }).join("");
            lines.push(`Dialogue: 0,${assTime(start)},${assTime(end)},Default,,0,0,0,,${lineText}`);
        }
    }

    const cleanWatermark = watermark?.trim();
    const wmSize = Math.max(16, Math.round(Math.min(width, height) * 0.03));
    const { x: wmMarginL, y: wmMarginV } = brandMark({ width, height }, hasLogo).handle;
    const wmOutline = Math.max(2, Math.round(wmSize * 0.1));
    const wmStyleLine = cleanWatermark
        ? [`Style: Watermark,${font.replace(/,/g, " ")},${wmSize},&H38FFFFFF,&H38FFFFFF,&H44101010,&H00000000,-1,0,0,0,100,100,0,0,1,${wmOutline},1,7,${wmMarginL},${wmMarginL},${wmMarginV},1`]
        : [];
    if (cleanWatermark) {
        lines.push(`Dialogue: 1,0:00:00.00,${assTime(durationSec)},Watermark,,0,0,0,,${assText(cleanWatermark)}`);
    }

    return [
        "[Script Info]",
        "ScriptType: v4.00+",
        `PlayResX: ${width}`,
        `PlayResY: ${height}`,
        "WrapStyle: 0",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        `Style: Default,${font.replace(/,/g, " ")},${size},${primaryColor},${secondaryColor},${outlineColor},&H80000000,-1,0,0,0,100,100,0,0,1,${outline},1,${alignment},${marginH},${marginH},${marginV},1`,
        ...wmStyleLine,
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
        ...lines,
        "",
    ].join("\n");
}

/** libass counts a font's whole line as its size, about 1.4 times what is meant by the size of its letters. */
const ASS_LINE = 1.36;

/** The words of a drawn picture as an ASS file: each block centred on its height, its lines broken where cards.ts broke them. */
export function pictureToAss({ width, height, words }: DrawnPicture, font: string): string {
    const name = font.replace(/,/g, " ");
    const styles = words.map(({ size, color, outline, box }, index) => {
        const edge = box ? size * 0.42 : outline?.width ?? 0;
        return `Style: W${index},${name},${Math.round(size * ASS_LINE)},${hexToAssColor(color)},${hexToAssColor(color)},${hexToAssColor(box ?? outline?.color ?? "#000000")},&H80000000,-1,0,0,0,100,100,0,0,${box ? 3 : 1},${edge.toFixed(1)},0,5,0,0,0,1`;
    });
    return [
        "[Script Info]", "ScriptType: v4.00+", `PlayResX: ${width}`, `PlayResY: ${height}`, "WrapStyle: 2", "ScaledBorderAndShadow: yes", "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        ...styles, "",
        "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
        ...words.map(({ text, y }, index) => `Dialogue: ${index},0:00:00.00,0:00:10.00,W${index},,0,0,0,,{\\an5\\pos(${Math.round(width / 2)},${Math.round(y)})}${assText(text)}`), "",
    ].join("\n");
}

export type Probe = { durationSec: number; hasVideo: boolean; hasAudio: boolean; width?: number; height?: number };

type ProbeJson = { format?: { duration?: string }; streams?: { codec_type?: string; width?: number; height?: number; duration?: string }[] };

/** Reads ffprobe's JSON: the video track's length when there is one (a file's length includes its audio). */
export function parseProbe(json: ProbeJson): Probe {
    const streams = json.streams ?? [];
    const video = streams.find((stream) => stream.codec_type === "video");
    const seconds = (value?: string) => (value && Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : undefined);
    return {
        durationSec: seconds(video?.duration) ?? seconds(json.format?.duration) ?? 0,
        hasVideo: Boolean(video),
        hasAudio: streams.some((stream) => stream.codec_type === "audio"),
        width: video?.width,
        height: video?.height,
    };
}

type Tools = { ffmpeg: string; ffprobe: string };

/**
 * Every input FFmpeg reads is a file in its working folder, written from the user's own uploads and results. Some formats
 * name other resources (an HLS or DASH playlist its segments, an SDP file its RTP streams), and older FFmpeg builds read a
 * file as such a format whatever its name (the API image's Debian bookworm ships FFmpeg 5.1), so a crafted "audio" upload
 * could make the server request internal addresses. Each input may only use the file protocol, which the resources it
 * opens inherit. And a picture above MAX_INPUT_PIXELS isn't decoded: a file's size says nothing about that (a one-color PNG
 * of 750 KB took 1 GB of memory).
 */
export function safeInputs(args: readonly string[]): string[] {
    return args.flatMap((arg) => arg === "-i" ? ["-protocol_whitelist", "file", "-max_pixels", String(MAX_INPUT_PIXELS), "-i"] : [arg]);
}

/** 8000 × 8000: more than an 8K frame or a 50-megapixel photo. */
const MAX_INPUT_PIXELS = 64_000_000;
/** Previews made at once; more wait their turn, so a burst of uploads can't use up the memory. */
const MAX_POSTERS = 2;

/** Runs a tool in `cwd`, its inputs limited to local files of a sane size (safeInputs); rejects with the end of its error output. Aborting kills it. */
function run(command: string, args: string[], { cwd, signal, stdout = false, stderr = false, onData }: { cwd: string; signal: AbortSignal; stdout?: boolean; stderr?: boolean; /** Gets what it writes to stdout as it comes. */ onData?: (chunk: Buffer) => void }): Promise<string> {
    return new Promise((resolve, reject) => {
        if (signal.aborted) return reject(new RenderError("aborted"));
        const child = spawn(command, safeInputs(args), { cwd, stdio: ["ignore", stdout || onData ? "pipe" : "ignore", "pipe"] });
        let out = "", err = "";
        child.stdout?.on("data", onData ?? ((chunk: Buffer) => { out += chunk.toString(); }));
        child.stderr!.on("data", (chunk: Buffer) => { err = (err + chunk.toString()).slice(-4000); });
        const abort = () => child.kill("SIGKILL");
        signal.addEventListener("abort", abort, { once: true });
        child.on("error", (error) => {
            signal.removeEventListener("abort", abort);
            reject(new RenderError(`${path.basename(command)}: ${error.message}`));
        });
        child.on("close", (code, killedBy) => {
            signal.removeEventListener("abort", abort);
            if (code === 0) return resolve(stderr ? err : out);
            // Killed from outside (out of memory, a deploy): worth another try. A non-zero exit is about the input.
            const message = `${path.basename(command)} ${killedBy ? `killed (${killedBy})` : `exited with ${code}`}: ${err.trim().split("\n").slice(-3).join(" | ")}`;
            reject(new RenderError(message, { retryable: Boolean(killedBy) && !signal.aborted }));
        });
    });
}

export class FfmpegRenderer implements Renderer {
    readonly maxConcurrent: number;
    readonly captions: boolean;
    private readonly tools: Tools;
    private readonly font: string;
    private readonly tmpDir: string;
    private posters = 0;
    private readonly posterQueue: (() => void)[] = [];

    constructor({ ffmpeg, ffprobe, captions, maxConcurrent = 1, font = "Noto Sans CJK SC", tmpDir = os.tmpdir() }: Tools & { captions: boolean; maxConcurrent?: number; font?: string; tmpDir?: string }) {
        this.tools = { ffmpeg, ffprobe };
        this.captions = captions;
        this.maxConcurrent = maxConcurrent;
        this.font = font;
        this.tmpDir = tmpDir;
    }

    async probe(file: string, cwd: string, signal: AbortSignal): Promise<Probe> {
        const out = await run(this.tools.ffprobe, ["-v", "error", "-print_format", "json", "-show_entries", "format=duration:stream=codec_type,width,height,duration", "-i", file], { cwd, signal, stdout: true });
        return parseProbe(JSON.parse(out) as ProbeJson);
    }

    async measure(bytes: Uint8Array, contentType: string, signal: AbortSignal): Promise<Probe | null> {
        const dir = await mkdtemp(path.join(this.tmpDir, "fantasmai-probe-"));
        try {
            const file = `in.${CONTENT_TYPE_EXTENSIONS[contentType] ?? "bin"}`;
            await writeFile(path.join(dir, file), bytes);
            const probe = await this.probe(file, dir, signal);
            return probe.durationSec > 0 ? { ...probe, durationSec: Math.round(probe.durationSec * 100) / 100 } : null;
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    }

    async lastFrame(bytes: Uint8Array, contentType: string, signal: AbortSignal): Promise<Frame | null> {
        const dir = await mkdtemp(path.join(this.tmpDir, "fantasmai-frame-"));
        try {
            const file = `in.${CONTENT_TYPE_EXTENSIONS[contentType] ?? "bin"}`;
            await writeFile(path.join(dir, file), bytes);
            await run(this.tools.ffmpeg, lastFrameArgs(file, "last.jpg"), { cwd: dir, signal });
            const frame = await this.probe("last.jpg", dir, signal);
            if (!frame.width || !frame.height) return null;
            return { bytes: new Uint8Array(await readFile(path.join(dir, "last.jpg"))), width: frame.width, height: frame.height };
        } catch (error) {
            if (signal.aborted) throw error;
            return null;
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    }

    async posterFrame(bytes: Uint8Array, contentType: string, signal: AbortSignal): Promise<Uint8Array> {
        // A place is handed on to the next in line, so the count only drops when no one waits.
        if (this.posters >= MAX_POSTERS) await new Promise<void>((resolve) => this.posterQueue.push(resolve));
        else this.posters++;
        try {
            return await this.makePoster(bytes, contentType, signal);
        } finally {
            const next = this.posterQueue.shift();
            if (next) next();
            else this.posters--;
        }
    }

    private async makePoster(bytes: Uint8Array, contentType: string, signal: AbortSignal): Promise<Uint8Array> {
        const dir = await mkdtemp(path.join(this.tmpDir, "fantasmai-thumb-"));
        try {
            const file = `in.${CONTENT_TYPE_EXTENSIONS[contentType] ?? "bin"}`;
            await writeFile(path.join(dir, file), bytes);
            await run(this.tools.ffmpeg, posterArgs(file, "thumb.webp"), { cwd: dir, signal });
            return await readFile(path.join(dir, "thumb.webp"));
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    }

    async sampleFrames(bytes: Uint8Array, contentType: string, times: number[], signal: AbortSignal): Promise<Uint8Array[]> {
        const dir = await mkdtemp(path.join(this.tmpDir, "fantasmai-frames-"));
        try {
            const file = `in.${CONTENT_TYPE_EXTENSIONS[contentType] ?? "bin"}`;
            await writeFile(path.join(dir, file), bytes);
            // Past the last frame FFmpeg writes nothing, and newer versions exit with an error, so those times are skipped.
            const { durationSec } = await this.probe(file, dir, signal);
            const frames: Uint8Array[] = [];
            for (const [index, seconds] of times.entries()) {
                if (durationSec && seconds >= durationSec) continue;
                const output = `frame-${index}.jpg`;
                await run(this.tools.ffmpeg, sampleFrameArgs(file, seconds, output), { cwd: dir, signal });
                const still = await readFile(path.join(dir, output)).catch(() => null);
                if (still?.length) frames.push(still);
            }
            return frames;
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    }

    /** Writes the file to a folder of its own and works on it there. */
    private async onDisk<T>(bytes: Uint8Array, contentType: string, work: (file: string, dir: string) => Promise<T>): Promise<T> {
        const dir = await mkdtemp(path.join(this.tmpDir, "fantasmai-study-"));
        try {
            const file = `in.${CONTENT_TYPE_EXTENSIONS[contentType] ?? "bin"}`;
            await writeFile(path.join(dir, file), bytes);
            return await work(file, dir);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    }

    findCuts(bytes: Uint8Array, contentType: string, signal: AbortSignal) {
        return this.onDisk(bytes, contentType, async (file, dir) => {
            const probe = await this.probe(file, dir, signal).catch((error: unknown) => { if (signal.aborted) throw error; return null; });
            if (!probe?.hasVideo || !probe.width || !probe.height || !(probe.durationSec > 0)) return null;
            const finder = new CutFinder(3);
            let rest: Buffer = Buffer.alloc(0), frames = 0;
            await run(this.tools.ffmpeg, [...QUIET, "-threads", "2", "-i", file, "-an", "-sn", "-vf", `fps=${CUT_FPS},${SMALL_PICTURES}`, "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], { cwd: dir, signal, onData: (chunk) => {
                rest = rest.length ? Buffer.concat([rest, chunk]) : chunk;
                let at = 0;
                for (; at + SMALL_BYTES <= rest.length; at += SMALL_BYTES) finder.add(frames++ / CUT_FPS, rest.subarray(at, at + SMALL_BYTES));
                rest = rest.subarray(at);
            } });
            return { durationSec: probe.durationSec, width: probe.width, height: probe.height, cuts: finder.cuts(), marks: finder.marks(MAX_PICTURE_MARKS) };
        });
    }

    stillSheet(bytes: Uint8Array, contentType: string, { times, columns, width }: { times: number[]; columns: number; width: number }, signal: AbortSignal) {
        return this.onDisk(bytes, contentType, async (file, dir) => {
            let taken = 0;
            const size = `scale=${2 * Math.round(width / columns / 2)}:-2`;
            for (const seconds of times) {
                const still = `still-${String(taken).padStart(3, "0")}.jpg`;
                await run(this.tools.ffmpeg, [...QUIET, "-ss", ffSeconds(seconds), "-i", file, "-an", "-frames:v", "1", "-vf", size, "-update", "1", "-q:v", "3", still], { cwd: dir, signal }).catch((error: unknown) => { if (signal.aborted) throw error; });
                if (await stat(path.join(dir, still)).then((made) => made.size > 0, () => false)) taken++;
            }
            if (!taken) return null;
            await run(this.tools.ffmpeg, [...QUIET, "-i", "still-%03d.jpg", "-vf", `tile=${columns}x${Math.ceil(taken / columns)}`, "-frames:v", "1", "-update", "1", "-q:v", "4", "sheet.jpg"], { cwd: dir, signal });
            return readFile(path.join(dir, "sheet.jpg"));
        });
    }

    async drawPicture(drawn: DrawnPicture, { picture, logo }: { picture?: PictureFile; logo?: PictureFile }, signal: AbortSignal): Promise<Uint8Array | null> {
        // Without libass there would be a card without its words.
        if (!this.captions) return null;
        const dir = await mkdtemp(path.join(this.tmpDir, "fantasmai-picture-"));
        try {
            const put = async (name: string, file: PictureFile | undefined) => {
                if (!file) return undefined;
                const at = `${name}.${CONTENT_TYPE_EXTENSIONS[file.contentType] ?? "bin"}`;
                await writeFile(path.join(dir, at), file.bytes);
                return at;
            };
            const files = { picture: await put("picture", picture), logo: await put("logo", logo) };
            await writeFile(path.join(dir, "words.ass"), pictureToAss(drawn, this.font));
            await run(this.tools.ffmpeg, [...QUIET, ...drawPictureArgs(drawn, { ...files, words: "words.ass", output: "out.png" })], { cwd: dir, signal });
            return await readFile(path.join(dir, "out.png"));
        } catch (error) {
            if (signal.aborted) throw error;
            return null;
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    }

    smallPicture(bytes: Uint8Array, contentType: string, signal: AbortSignal) {
        return this.onDisk(bytes, contentType, async (file, dir) => {
            const parts: Buffer[] = [];
            await run(this.tools.ffmpeg, [...QUIET, "-i", file, "-frames:v", "1", "-vf", SMALL_PICTURES, "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], { cwd: dir, signal, onData: (chunk) => parts.push(chunk) }).catch((error: unknown) => { if (signal.aborted) throw error; });
            const pixels = Buffer.concat(parts);
            return pixels.length === SMALL_BYTES ? new Uint8Array(pixels) : null;
        });
    }

    async inspectVideoFile(file: string, times: (durationSec: number) => number[], signal: AbortSignal): Promise<VideoFileInspection | null> {
        const dir = await mkdtemp(path.join(this.tmpDir, "fantasmai-inspect-"));
        const input = path.resolve(file);
        try {
            let probe: Probe;
            try {
                probe = await this.probe(input, dir, signal);
            } catch (error) {
                if (signal.aborted) throw error;
                return null;
            }
            if (!probe.hasVideo || !(probe.durationSec > 0)) return null;
            const frames: Uint8Array[] = [];
            for (const [index, seconds] of times(probe.durationSec).entries()) {
                if (seconds >= probe.durationSec) continue;
                const output = `frame-${index}.jpg`;
                await run(this.tools.ffmpeg, sampleFrameArgs(input, seconds, output), { cwd: dir, signal });
                const still = await readFile(path.join(dir, output)).catch(() => null);
                if (still?.length) frames.push(still);
            }
            const poster = await run(this.tools.ffmpeg, posterArgs(input, "thumb.webp"), { cwd: dir, signal })
                .then(() => readFile(path.join(dir, "thumb.webp")))
                .catch((error: unknown) => {
                    if (signal.aborted) throw error;
                    return null;
                });
            return { probe: { ...probe, durationSec: Math.round(probe.durationSec * 100) / 100 }, frames, poster: poster?.length ? poster : null };
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    }

    async render({ request, assets, read }: RenderInput, signal: AbortSignal): Promise<RenderedVideo> {
        const dir = await mkdtemp(path.join(this.tmpDir, "fantasmai-render-"));
        try {
            // Inputs: each asset once, under a plain name (FFmpeg runs in this folder, so no paths need escaping).
            const files = new Map<string, { file: string; probe: Probe }>();
            for (const [index, id] of renderAssetIds(request).entries()) {
                const asset = assets.get(id);
                if (!asset) throw new RenderError(`input asset ${id} is gone`);
                const file = `in-${index}.${CONTENT_TYPE_EXTENSIONS[asset.contentType] ?? "bin"}`;
                await writeFile(path.join(dir, file), await read(asset));
                files.set(id, { file, probe: await this.probe(file, dir, signal) });
            }

            const clips = request.clips.map((clip, index) => {
                const { file, probe } = files.get(clip.assetId)!;
                const isStill = assets.get(clip.assetId)?.kind === "image";
                if (!probe.hasVideo || (!isStill && !probe.durationSec)) throw new RenderError(`clip ${index} has no video`);
                if (isStill && !probe.width) throw new RenderError(`still ${index} is too large to read`);
                const durationSec = renderClipSeconds(clip, isStill ? undefined : probe.durationSec);
                if (durationSec === null) throw new RenderError(`still ${index} has no length`);
                if (durationSec < 0.1) throw new RenderError(`clip ${index} is empty after trimming`);
                const voice = clip.voiceAssetId ? files.get(clip.voiceAssetId) : undefined;
                if (voice && !voice.probe.hasAudio) throw new RenderError(`the voice line of clip ${index} has no sound`);
                return {
                    file, probe, startSec: isStill ? 0 : clip.startSec ?? 0, durationSec,
                    still: isStill ? clip.motion ?? "zoom_in" : undefined, voice: voice?.file,
                };
            });
            const first = clips[0].probe;
            const aspect = request.aspectRatio ?? nearestAspectRatio(first.width ?? 16, first.height ?? 9);
            const { width, height } = renderSize(aspect, request.resolution);
            const timeline = renderTimeline(request.clips, clips.map((clip) => clip.durationSec));
            const durationSec = timeline.durationSec;

            for (const [index, clip] of clips.entries()) {
                await run(this.tools.ffmpeg, segmentArgs({
                    input: clip.file, startSec: clip.startSec, durationSec: clip.durationSec,
                    audio: clipSoundOn(request, request.clips[index]) && clip.probe.hasAudio, width, height, frameMode: request.frameMode, output: `seg-${index}.mp4`, still: clip.still, voice: clip.voice,
                }), { cwd: dir, signal });
            }
            // Runs of segments that dissolve into each other become one segment each; cuts join as they are.
            const parts: string[] = [];
            for (let index = 0; index < clips.length;) {
                let end = index + 1;
                while (end < clips.length && timeline.overlaps[end]! > 0) end += 1;
                if (end - index === 1) parts.push(`seg-${index}.mp4`);
                else {
                    const output = `run-${index}.mp4`;
                    await run(this.tools.ffmpeg, crossfadeArgs({
                        inputs: clips.slice(index, end).map((clip, offset) => ({ file: `seg-${index + offset}.mp4`, durationSec: clip.durationSec })),
                        overlaps: timeline.overlaps.slice(index, end),
                        output,
                    }), { cwd: dir, signal });
                    parts.push(output);
                }
                index = end;
            }
            await writeFile(path.join(dir, "segments.txt"), parts.map((file) => `file '${file}'\n`).join(""));

            // A logo that can't be read is left out: the video matters more.
            const mark = request.logoAssetId ? files.get(request.logoAssetId) : undefined, logo = mark?.probe.width ? { input: mark.file, ...brandMark({ width, height }, true).logo } : undefined;
            const captions = (request.captions.length || (request.watermark?.trim() && this.captions)) ? "captions.ass" : undefined;
            if (captions) await writeFile(path.join(dir, captions), captionsToAss(request.captions, { width, height, font: this.font, durationSec, style: request.captionStyle, watermark: request.watermark, hasLogo: Boolean(logo) }));
            const music = request.music && files.get(request.music.assetId);
            if (music && !music.probe.hasAudio) throw new RenderError("the music file has no sound");

            const final = {
                list: "segments.txt", durationSec, captions, logo,
                music: music && request.music && (request.music.atSec ?? 0) < durationSec
                    ? { input: music.file, startSec: request.music.startSec, atSec: request.music.atSec, volume: request.music.volume, duck: request.music.duck } : undefined,
                audioCues: request.audioCues?.map((cue) => {
                    const audio = files.get(cue.assetId);
                    if (!audio?.probe.hasAudio) throw new RenderError("the audio cue has no sound");
                    return { input: audio.file, atSec: cue.atSec, volume: cue.volume };
                }),
                output: "out.mp4",
            };
            const measure = async (level?: number) =>
                parseLoudness(await run(this.tools.ffmpeg, finalArgs({ ...final, measure: true, level, limit: level !== undefined }), { cwd: dir, signal, stderr: true }));
            const measured = await measure();
            let level = measured ? loudnessGainDb(measured) : 0;
            const limit = () => Boolean(measured && peaksPass(measured.truePeak, level));
            // A bang counts for much of the loudness: once it is turned down, the rest may go up a little more (`levelling` in story-render).
            for (let round = 0; measured && limit() && round < 2; round++) {
                const limited = await measure(level);
                const next = limited ? loudnessGainDb({ integrated: limited.integrated - level, truePeak: measured.truePeak }) : level;
                if (Math.abs(next - level) < 0.5) break;
                level = next;
            }
            await run(this.tools.ffmpeg, finalArgs({ ...final, level, limit: limit() }), { cwd: dir, signal });
            // The Buffer as read (it is a Uint8Array): copying it would hold a long render in memory twice.
            const bytes = await readFile(path.join(dir, "out.mp4"));
            const result = await this.probe("out.mp4", dir, signal);
            return { bytes, width, height, durationSec: Math.round((result.durationSec || durationSec) * 100) / 100 };
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    }
}

/**
 * FFmpeg from FFMPEG_PATH / FFPROBE_PATH, else the ones on PATH. Null when it isn't installed: the API then
 * refuses renders (MODEL_UNAVAILABLE) and everything else works as before. RENDER_CONCURRENCY sets renders per
 * server (default 1); RENDER_CAPTION_FONT the caption font (default Noto Sans CJK SC, which covers Latin and CJK).
 */
export function ffmpegRendererFromEnv(env: NodeJS.ProcessEnv): { renderer: FfmpegRenderer; version: string } | null {
    const ffmpeg = env.FFMPEG_PATH || "ffmpeg";
    const ffprobe = env.FFPROBE_PATH || (env.FFMPEG_PATH ? path.join(path.dirname(env.FFMPEG_PATH), "ffprobe") : "ffprobe");
    const version = spawnSync(ffmpeg, ["-hide_banner", "-version"], { encoding: "utf8" });
    if (version.status !== 0 || spawnSync(ffprobe, ["-version"]).status !== 0) return null;
    const filters = spawnSync(ffmpeg, ["-hide_banner", "-filters"], { encoding: "utf8" }).stdout ?? "";
    const concurrency = Number.parseInt(env.RENDER_CONCURRENCY ?? "", 10);
    return {
        renderer: new FfmpegRenderer({
            ffmpeg, ffprobe,
            captions: /\ssubtitles\s/.test(filters),
            maxConcurrent: Number.isFinite(concurrency) && concurrency > 0 ? concurrency : 1,
            font: env.RENDER_CAPTION_FONT || undefined,
        }),
        version: version.stdout.split("\n")[0]?.replace(/^ffmpeg version /, "").split(" ")[0] ?? "?",
    };
}
