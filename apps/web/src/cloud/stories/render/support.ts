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

const supportCache = new Map<string, Promise<boolean>>();

/**
 * Whether this browser can run the WebCodecs / OffscreenCanvas / OfflineAudioContext render worker at the given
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
                canEncodeVideo("avc", { width, height, frameRate: RENDER_FPS, quality: new Quality("high") }),
                canEncodeAudio("aac", {
                    numberOfChannels: 2,
                    sampleRate: RENDER_AUDIO_SAMPLE_RATE,
                    quality: new Quality({ bitrate: RENDER_AUDIO_BITRATE }),
                }),
            ]);
            return video && audio;
        } catch {
            return false;
        }
    })();

    supportCache.set(key, check);
    return check;
}
