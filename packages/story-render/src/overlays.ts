import { STILL_ZOOM } from "@fantasmai/contracts";
import { readTime } from "./schedule";

/** A picture or video laid over the finished video, under its captions: a see-through title, a chart, a logo. */
export type RenderOverlay = {
    assetId: string;
    /** When it shows, on the finished video's timeline. */
    startSec: number;
    endSec: number;
    /** Videos: where in the file it starts. After its last frame it stays on that frame. */
    trimStartSec?: number;
    /** The part of the frame it fits in, as fractions of the frame (0-1). Default: all of it. It is never stretched, and shown whole unless `cover`. */
    box?: { x: number; y: number; width: number; height: number };
    /** Fills its box and loses what sticks out, as a shot in the place of the picture does. */
    cover?: boolean;
    /** Moves slowly closer while it shows, as a still clip does. With `cover`. */
    zoom?: boolean;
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

/** When to read an overlay's file (`readTime`) for each frame it is on screen for. */
export function overlaySampleTimes(overlay: RenderOverlay, { fps, totalFrames }: { fps: number; totalFrames: number }): number[] {
    const times: number[] = [], from = overlay.trimStartSec ?? 0, to = from + overlay.endSec - overlay.startSec;
    for (let frame = 0; frame < totalFrames; frame++) {
        const at = frame / fps;
        if (at + EPSILON >= overlay.startSec && at < overlay.endSec - EPSILON) times.push(readTime(from + Math.max(0, at - overlay.startSec), to));
    }
    return times;
}

/** Whether an overlay hides everything under it at `timeSec`. */
export const overlayHides = (overlay: RenderOverlay, timeSec: number) => Boolean(overlay.cover) && !overlay.box && overlayOpacity(overlay, timeSec) >= 1;

/** Where an overlay of `width`×`height` goes: in the middle of its box, whole, or with `cover` over its edges. */
export function overlayRect(overlay: RenderOverlay, width: number, height: number, frame: { width: number; height: number }, timeSec = overlay.startSec) {
    const box = overlay.box ?? { x: 0, y: 0, width: 1, height: 1 };
    const [w, h] = [box.width * frame.width, box.height * frame.height];
    const zoom = overlay.cover && overlay.zoom ? 1 + STILL_ZOOM * Math.min(1, Math.max(0, (timeSec - overlay.startSec) / (overlay.endSec - overlay.startSec))) : 1;
    const scale = (overlay.cover ? Math.max(w / width, h / height) : Math.min(w / width, h / height)) * zoom;
    return { x: box.x * frame.width + (w - width * scale) / 2, y: box.y * frame.height + (h - height * scale) / 2, width: width * scale, height: height * scale };
}

type Size = { width: number; height: number };
/** Draws an overlay's picture of `size` where it goes. `draw` puts it at a place of the frame. */
export function drawOverlay(context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, overlay: RenderOverlay, size: Size, frame: Size, timeSec: number, draw: (x: number, y: number, width: number, height: number) => void) {
    const rect = overlayRect(overlay, size.width, size.height, frame, timeSec), { box } = overlay;
    context.save();
    context.globalAlpha = overlayOpacity(overlay, timeSec);
    if (overlay.cover && box) {
        context.beginPath();
        context.rect(box.x * frame.width, box.y * frame.height, box.width * frame.width, box.height * frame.height);
        context.clip();
    }
    draw(rect.x, rect.y, rect.width, rect.height);
    context.restore();
}
