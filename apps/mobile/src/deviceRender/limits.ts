import type { RenderResolution } from "@fantasmai/contracts";

/**
 * The longest render (seconds of video) a phone makes itself, per resolution; longer ones go to the server.
 * From the real-phone checks, which ran the renderer in the Claude app's web view, holding every file in memory: an
 * iPhone 16 Pro (iOS 18.7) and a Galaxy S26 rendered a 300 s story at 720p in 62 s and 47 s, and at 1080p in 151 s
 * and 90 s. The app's renders hold less (files are read as their shots start, and the video is saved in pieces).
 */
export const DEVICE_RENDER_LIMITS: Record<RenderResolution, number> = {
    "720p": 300,
    "1080p": 300,
};

/** Whether a render of this length and resolution is one the phone may make itself. */
export function withinDeviceRenderLimits(resolution: RenderResolution, durationSec: number): boolean {
    return durationSec > 0 && durationSec <= DEVICE_RENDER_LIMITS[resolution];
}
