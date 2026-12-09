import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { nearestAspectRatio, renderAssetIds, renderClipSeconds, renderSize, type CaptionCue, type RenderRequest, type StillMotion } from "@fantasmai/contracts";
import { CONTENT_TYPE_EXTENSIONS } from "./blobs";
import type { AssetRow } from "./store";

/**
 * Render worker v1 (PLAN.md §5): joins clips and stills (held with a slow zoom), lays voice lines over them,
 * burns in captions and mixes in a music bed with FFmpeg.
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
}

/** A render that failed. Retryable ones (the process was killed, storage hiccups) start over; others fail the job. */
export class RenderError extends Error {
    readonly retryable: boolean;
    constructor(message: string, { retryable = false }: { retryable?: boolean } = {}) {
        super(message);
        this.retryable = retryable;
    }
}

export const RENDER_FPS = 30;
const SAMPLE_RATE = 48_000;
/** Each step's audio, as one format, so the steps join without clicks. */
const AUDIO_FORMAT = `aresample=${SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`;
const QUIET = ["-hide_banner", "-nostdin", "-loglevel", "error", "-y"];
/** Written to every render's metadata: the video is AI-generated. */
export const AI_GENERATED_TAG = "AI-generated with Fantasmai";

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
    output: string;
    /** The input is an image, held for durationSec and moved like this. */
    still?: StillMotion;
    /** An audio file (a voice line) played from the start over the segment's sound, cut off at its end. */
    voice?: string;
};

/** How far a still pushes in over its time on screen (zoom_in): 10%, slow enough to read as a camera move. */
const STILL_ZOOM = 0.1;

/** Fits a picture inside w×h: scaled down or up, black bars, never cropped. */
const fit = (width: number, height: number) =>
    `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`;

/**
 * Step 1, once per clip: trim it (or hold a still), fit it inside the output frame (black bars, never cropped),
 * set one frame rate and one audio format, and mix in its voice line, so the segments can be joined without
 * surprises. Each clip gets its own process, which keeps memory flat however many clips there are.
 */
export function segmentArgs({ input, startSec, durationSec, audio, width, height, output, still, voice }: SegmentSpec): string[] {
    const duration = ffSeconds(durationSec);
    let video: string;
    if (still === "zoom_in") {
        // The Ken Burns push: zoompan on a picture twice the output size, so the slow zoom doesn't step pixel by pixel.
        const frames = Math.max(1, Math.round(durationSec * RENDER_FPS));
        video = `[0:v]${fit(width * 2, height * 2)},zoompan=z='1+${STILL_ZOOM}*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`
            + `:d=1:s=${width}x${height}:fps=${RENDER_FPS},setsar=1,format=yuv420p,trim=duration=${duration},setpts=PTS-STARTPTS[v]`;
    } else {
        video = `[0:v]${fit(width, height)},fps=${RENDER_FPS},format=yuv420p,`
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

export type FinalSpec = {
    /** The concat list naming the segments, in order. */
    list: string;
    durationSec: number;
    /** An ASS file to burn in. */
    captions?: string;
    music?: { input: string; startSec: number; volume: number };
    output: string;
};

/**
 * Step 2: join the segments, burn in the captions and lay the music under the clips' sound (looped if it is
 * shorter, faded in and out). Encoded once more as H.264/AAC with the index up front, so it plays while it
 * downloads.
 */
export function finalArgs({ list, durationSec, captions, music, output }: FinalSpec): string[] {
    const duration = ffSeconds(durationSec);
    const video = captions ? `[0:v]subtitles=filename=${captions}[v]` : "[0:v]null[v]";
    let sound = "[0:a]anull[a]";
    if (music) {
        const fade = Math.min(2, durationSec / 4);
        sound = `[1:a]${AUDIO_FORMAT},atrim=duration=${duration},asetpts=PTS-STARTPTS,volume=${music.volume.toFixed(3)},`
            + `afade=t=in:d=${ffSeconds(Math.min(0.5, fade))},afade=t=out:st=${ffSeconds(Math.max(0, durationSec - fade))}:d=${ffSeconds(fade)}[m];`
            + "[0:a][m]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]";
    }
    return [
        ...QUIET,
        "-f", "concat", "-safe", "0", "-i", list,
        ...(music ? ["-stream_loop", "-1", "-ss", ffSeconds(music.startSec), "-i", music.input] : []),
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
        .replace(/\r?\n/g, "\\N");
}

/**
 * Captions as an ASS subtitle file sized to the output: bold white text with a dark outline, centred near the
 * bottom, higher up on portrait video so it clears the app buttons that TikTok, Reels and Shorts draw there.
 */
export function captionsToAss(cues: CaptionCue[], { width, height, font, durationSec }: { width: number; height: number; font: string; durationSec: number }): string {
    const size = Math.round(Math.min(width, height) * 0.06);
    const outline = Math.max(2, Math.round(size * 0.08));
    const marginV = Math.round(height * (height > width ? 0.16 : 0.08));
    const marginH = Math.round(width * 0.07);
    const lines = [...cues]
        .filter((cue) => cue.startSec < durationSec)
        .sort((a, b) => a.startSec - b.startSec)
        .map((cue) => `Dialogue: 0,${assTime(cue.startSec)},${assTime(Math.min(cue.endSec, durationSec))},Default,,0,0,0,,${assText(cue.text)}`);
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
        `Style: Default,${font.replace(/,/g, " ")},${size},&H00FFFFFF,&H00FFFFFF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,${outline},1,2,${marginH},${marginH},${marginV},1`,
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
        ...lines,
        "",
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

/** Runs a tool in `cwd`; rejects with the end of its error output. Aborting kills it. */
function run(command: string, args: string[], { cwd, signal, stdout = false }: { cwd: string; signal: AbortSignal; stdout?: boolean }): Promise<string> {
    return new Promise((resolve, reject) => {
        if (signal.aborted) return reject(new RenderError("aborted"));
        const child = spawn(command, args, { cwd, stdio: ["ignore", stdout ? "pipe" : "ignore", "pipe"] });
        let out = "", err = "";
        child.stdout?.on("data", (chunk: Buffer) => { out += chunk.toString(); });
        child.stderr!.on("data", (chunk: Buffer) => { err = (err + chunk.toString()).slice(-4000); });
        const abort = () => child.kill("SIGKILL");
        signal.addEventListener("abort", abort, { once: true });
        child.on("error", (error) => {
            signal.removeEventListener("abort", abort);
            reject(new RenderError(`${path.basename(command)}: ${error.message}`));
        });
        child.on("close", (code, killedBy) => {
            signal.removeEventListener("abort", abort);
            if (code === 0) return resolve(out);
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

    constructor({ ffmpeg, ffprobe, captions, maxConcurrent = 1, font = "Noto Sans CJK SC", tmpDir = os.tmpdir() }: Tools & { captions: boolean; maxConcurrent?: number; font?: string; tmpDir?: string }) {
        this.tools = { ffmpeg, ffprobe };
        this.captions = captions;
        this.maxConcurrent = maxConcurrent;
        this.font = font;
        this.tmpDir = tmpDir;
    }

    async probe(file: string, cwd: string, signal: AbortSignal): Promise<Probe> {
        const out = await run(this.tools.ffprobe, ["-v", "error", "-print_format", "json", "-show_entries", "format=duration:stream=codec_type,width,height,duration", file], { cwd, signal, stdout: true });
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
            const durationSec = clips.reduce((sum, clip) => sum + clip.durationSec, 0);

            for (const [index, clip] of clips.entries()) {
                await run(this.tools.ffmpeg, segmentArgs({
                    input: clip.file, startSec: clip.startSec, durationSec: clip.durationSec,
                    audio: request.clipAudio && clip.probe.hasAudio, width, height, output: `seg-${index}.mp4`, still: clip.still, voice: clip.voice,
                }), { cwd: dir, signal });
            }
            await writeFile(path.join(dir, "segments.txt"), clips.map((_, index) => `file 'seg-${index}.mp4'\n`).join(""));

            const captions = request.captions.length ? "captions.ass" : undefined;
            if (captions) await writeFile(path.join(dir, captions), captionsToAss(request.captions, { width, height, font: this.font, durationSec }));
            const music = request.music && files.get(request.music.assetId);
            if (music && !music.probe.hasAudio) throw new RenderError("the music file has no sound");

            await run(this.tools.ffmpeg, finalArgs({
                list: "segments.txt", durationSec, captions,
                music: music && request.music ? { input: music.file, startSec: request.music.startSec, volume: request.music.volume } : undefined,
                output: "out.mp4",
            }), { cwd: dir, signal });
            const bytes = new Uint8Array(await readFile(path.join(dir, "out.mp4")));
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
