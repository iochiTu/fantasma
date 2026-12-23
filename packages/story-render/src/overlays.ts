/** A picture or video laid over the finished video, under its captions: a see-through title, a chart, a logo. */
export type RenderOverlay = {
    assetId: string;
    /** When it shows, on the finished video's timeline. */
    startSec: number;
    endSec: number;
    /** Videos: where in the file it starts. After its last frame it stays on that frame. */
    trimStartSec?: number;
    /** The part of the frame it fits in, as fractions of the frame (0-1). Default: all of it. It is never stretched or cropped. */
    box?: { x: number; y: number; width: number; height: number };
    /** 0-1. Default 1. */
    opacity?: number;
    /** Fades in and out over this long. Default 0. */
    fadeSec?: number;
};

const EPSILON = 1e-6;

/** How strongly an overlay shows at `timeSec`: 0 outside its time. */
export function overlayOpacity(overlay: RenderOverlay, timeSec: number): number {
    if (timeSec + EPSILON < overlay.startSec || timeSec >= overlay.endSec - EPSILON) return 0;
    const fade = Math.min(overlay.fadeSec ?? 0, (overlay.endSec - overlay.startSec) / 2);
    const edge = fade > 0 ? Math.min(1, (timeSec - overlay.startSec) / fade, (overlay.endSec - timeSec) / fade) : 1;
    return Math.max(0, edge) * (overlay.opacity ?? 1);
}

/** The frames an overlay is on screen for, and the moment of its file each one shows. */
export function overlaySampleTimes(overlay: RenderOverlay, { fps, totalFrames }: { fps: number; totalFrames: number }): number[] {
    const times: number[] = [];
    for (let frame = 0; frame < totalFrames; frame++) {
        const at = frame / fps;
        if (at + EPSILON >= overlay.startSec && at < overlay.endSec - EPSILON) times.push((overlay.trimStartSec ?? 0) + Math.max(0, at - overlay.startSec));
    }
    return times;
}

/** Where an overlay of `width`×`height` goes: whole, in the middle of its box. */
export function overlayRect(overlay: RenderOverlay, width: number, height: number, frame: { width: number; height: number }) {
    const box = overlay.box ?? { x: 0, y: 0, width: 1, height: 1 };
    const [w, h] = [box.width * frame.width, box.height * frame.height];
    const scale = Math.min(w / width, h / height);
    return { x: box.x * frame.width + (w - width * scale) / 2, y: box.y * frame.height + (h - height * scale) / 2, width: width * scale, height: height * scale };
}
