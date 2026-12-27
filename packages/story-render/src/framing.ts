/**
 * What of a wide picture a narrower frame shows, over time. Times are the source file's own, so a clip that leaves out
 * pauses or starts later needs no other framing.
 */
export type FramingPart = {
    /** The frame jumps to this part here; the part lasts until the next one. */
    startSec: number;
    /**
     * Where the middle of the frame is, as a share of the picture's width: `[time, x]` pairs in order, straight lines
     * between them, still before the first and after the last. It goes only as near to the edges as the picture reaches.
     */
    path: [atSec: number, x: number][];
    /** Shows the whole picture instead, on a blurred copy of itself. */
    whole?: boolean;
    /** Changed by the user: looking for the speaker again keeps it. */
    byHand?: boolean;
};

/** The whole picture on a blurred copy of itself, all the time. */
export const WHOLE_PICTURE: readonly FramingPart[] = [{ startSec: 0, path: [], whole: true }];

/** Which part is shown at a time of the source file. */
export function framingPartAt(parts: readonly FramingPart[], atSec: number): FramingPart | undefined {
    // Half a thousandth: a frame's time and the cut found on that frame may be rounded differently.
    const next = parts.findIndex(({ startSec }) => startSec > atSec + 0.0005);
    return next < 0 ? parts.at(-1) : parts[Math.max(0, next - 1)];
}

/** Where the middle of the frame is at a time of the source file, or that the whole picture is shown. */
export function framingAt(parts: readonly FramingPart[], atSec: number): { x: number; whole: boolean } {
    const part = framingPartAt(parts, atSec), path = part?.path ?? [];
    const next = path.findIndex(([time]) => time > atSec);
    if (!path.length) return { x: 0.5, whole: Boolean(part?.whole) };
    const [, last] = path.at(-1)!, [firstSec, first] = path[0]!;
    if (next < 0) return { x: last, whole: Boolean(part?.whole) };
    if (next === 0 || atSec < firstSec) return { x: first, whole: Boolean(part?.whole) };
    const [fromSec, from] = path[next - 1]!, [toSec, to] = path[next]!;
    return { x: from + (to - from) * (atSec - fromSec) / (toSec - fromSec), whole: Boolean(part?.whole) };
}

/** Which part of a wide picture to keep (0 left edge, 1 right edge) so that what is at `x` of its width ends up in the middle, as far as the picture reaches. */
export function cropAround(x: number, picture: { width: number; height: number }, frameAspect: number): number {
    const kept = frameAspect * picture.height / picture.width;
    return kept >= 1 ? 0.5 : Math.min(1, Math.max(0, (x - kept / 2) / (1 - kept)));
}

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Size = { width: number; height: number };

/**
 * Fills the frame with a blurred, darker copy of the picture, to lay the whole picture on. The blur comes from making the
 * picture tiny and then larger in steps, since not every browser has canvas filters.
 */
export function createBackdrop({ width, height }: Size): (context: Context, picture: Size, draw: (context: Context, x: number, y: number, width: number, height: number) => void) => void {
    const steps = [48, 24, 12].map((by) => new OffscreenCanvas(Math.max(2, Math.round(width / by)), Math.max(2, Math.round(height / by))).getContext("2d", { alpha: false })!);
    return (context, picture, draw) => {
        const [tiny, ...larger] = steps as [Context, ...Context[]];
        const scale = Math.max(tiny.canvas.width / picture.width, tiny.canvas.height / picture.height) * 1.1, wide = picture.width * scale, high = picture.height * scale;
        for (const step of steps) step.imageSmoothingQuality = "high";
        draw(tiny, (tiny.canvas.width - wide) / 2, (tiny.canvas.height - high) / 2, wide, high);
        let from = tiny;
        for (const step of larger) { step.drawImage(from.canvas, 0, 0, step.canvas.width, step.canvas.height); from = step; }
        context.save();
        context.imageSmoothingQuality = "high";
        context.drawImage(from.canvas, 0, 0, width, height);
        context.fillStyle = "rgba(0, 0, 0, 0.35)";
        context.fillRect(0, 0, width, height);
        context.restore();
    };
}
