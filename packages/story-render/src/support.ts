import { RENDER_FPS } from "@fantasmai/contracts";
import { Quality, canEncodeAudio, canEncodeVideo } from "mediabunny";

export const RENDER_AUDIO_SAMPLE_RATE = 48_000;
export const RENDER_AUDIO_BITRATE = 160_000;

export class BrowserRenderUnsupportedError extends Error {
    constructor(message = "This browser cannot encode H.264 and AAC video.") {
        super(message);
        this.name = "BrowserRenderUnsupportedError";
    }
}

/** H.264 profiles to try, best first: High, Main, Constrained Baseline. */
const AVC_PROFILES = ["6400", "4d00", "4200"] as const;

/** The level a render of this size needs at 30 fps: 3.1 up to 720p, 4.0 above. */
function avcLevel(width: number, height: number): string {
    return width * height > 1280 * 720 ? "28" : "1f";
}

const codecCache = new Map<string, Promise<string | null>>();

/** How long a test encode may take before the profile counts as not working. */
const PROBE_TIMEOUT_MS = 3_000;
/** Frames in a test encode: enough to pass the point where a broken encoder stops (after 4–7 frames). */
const PROBE_FRAMES = 10;

/**
 * Whether the encoder really returns frames for `codec`: some engines say a profile is supported and then never
 * output anything (H.264 High in an iOS Simulator app's WebView), which would stall a render forever.
 */
async function encodesFrames(codec: string, width: number, height: number): Promise<boolean> {
    if (typeof VideoFrame === "undefined" || typeof OffscreenCanvas === "undefined") return false;
    let outputs = 0;
    let failed = false;
    let encoder: VideoEncoder | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        encoder = new VideoEncoder({ output: () => { outputs++; }, error: () => { failed = true; } });
        encoder.configure({ codec, width, height, bitrate: width * height * 4, framerate: RENDER_FPS });
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext("2d");
        if (!ctx) return false;
        for (let i = 0; i < PROBE_FRAMES; i++) {
            ctx.fillStyle = `rgb(${(i * 25) % 256}, ${(i * 15) % 256}, 90)`;
            ctx.fillRect(0, 0, width, height);
            const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1_000_000) / RENDER_FPS) });
            encoder.encode(frame, { keyFrame: i === 0 });
            frame.close();
        }
        const flushed = await Promise.race([
            encoder.flush().then(() => true, () => false),
            new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), PROBE_TIMEOUT_MS); }),
        ]);
        return flushed && !failed && outputs >= PROBE_FRAMES;
    } catch {
        return false;
    } finally {
        clearTimeout(timer);
        try { encoder?.close(); } catch { /* already closed */ }
    }
}

/**
 * The H.264 codec string this engine can encode at the given size, trying High, then Main, then Baseline, or null
 * when it can encode none. Software encoders (Android emulators, some desktop browsers) often lack the High profile
 * that Mediabunny picks by default, and some engines claim a profile they can't encode, so each is tried for real.
 */
export function pickAvcCodec(width: number, height: number): Promise<string | null> {
    const key = `${width}x${height}`;
    const cached = codecCache.get(key);
    if (cached) return cached;
    const pick = (async () => {
        if (typeof VideoEncoder === "undefined") return null;
        const level = avcLevel(width, height);
        for (const profile of AVC_PROFILES) {
            const fullCodecString = `avc1.${profile}${level}`;
            const ok = await canEncodeVideo("avc", {
                width, height, frameRate: RENDER_FPS, quality: new Quality("high"), fullCodecString,
            }).catch(() => false);
            if (ok && await encodesFrames(fullCodecString, width, height)) return fullCodecString;
        }
        return null;
    })();
    codecCache.set(key, pick);
    return pick;
}

const supportCache = new Map<string, Promise<boolean>>();

/**
 * Whether this engine can run the WebCodecs / OffscreenCanvas / OfflineAudioContext render worker at the given
 * output size (H.264 video + stereo 48 kHz AAC audio).
 */
export function checkBrowserRenderSupport({ width = 1280, height = 720 }: { width?: number; height?: number } = {}): Promise<boolean> {
    const key = `${width}x${height}`;
    const cached = supportCache.get(key);
    if (cached) return cached;

    const check = (async (): Promise<boolean> => {
        if (
            typeof Worker === "undefined"
            || typeof OffscreenCanvas === "undefined"
            || typeof VideoEncoder === "undefined"
            || typeof AudioEncoder === "undefined"
            || typeof OfflineAudioContext === "undefined"
        ) {
            return false;
        }
        try {
            const [video, audio] = await Promise.all([
                pickAvcCodec(width, height),
                canEncodeAudio("aac", {
                    numberOfChannels: 2,
                    sampleRate: RENDER_AUDIO_SAMPLE_RATE,
                    quality: new Quality({ bitrate: RENDER_AUDIO_BITRATE }),
                }),
            ]);
            return video !== null && audio;
        } catch {
            return false;
        }
    })();

    supportCache.set(key, check);
    return check;
}
