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
    /** Shows two people instead, each in a half of the frame (`splitViews`). */
    split?: SplitPeople;
    /** Changed by the user: looking for the speaker again keeps it. */
    byHand?: boolean;
};

/** One of two people who share the frame. */
export type SplitHalf = {
    /** Where the middle of their half is over time, like a part's own `path`. */
    path: [atSec: number, x: number][];
    /** Where its middle is, as a share of the picture's height. */
    y: number;
    /** How much of the picture's height their half shows. Never so little that it is enlarged more than a whole-height crop. */
    size: number;
};
/** The first is in the upper half, or in the left one of a frame that isn't taller than wide. */
export type SplitPeople = readonly [SplitHalf, SplitHalf];

/** The whole picture on a blurred copy of itself, all the time. */
export const WHOLE_PICTURE: readonly FramingPart[] = [{ startSec: 0, path: [], whole: true }];

/** Which part is shown at a time of the source file. */
export function framingPartAt(parts: readonly FramingPart[], atSec: number): FramingPart | undefined {
    // Half a thousandth: a frame's time and the cut found on that frame may be rounded differently.
    const next = parts.findIndex(({ startSec }) => startSec > atSec + 0.0005);
    return next < 0 ? parts.at(-1) : parts[Math.max(0, next - 1)];
}

/** Where a path is at a time: still before its first point and after its last. */
function along(path: readonly [atSec: number, x: number][], atSec: number): number {
    if (!path.length) return 0.5;
    const next = path.findIndex(([time]) => time > atSec);
    if (next < 0) return path.at(-1)![1];
    if (next === 0) return path[0]![1];
    const [fromSec, from] = path[next - 1]!, [toSec, to] = path[next]!;
    return from + (to - from) * (atSec - fromSec) / (toSec - fromSec);
}

type HalfAt = { x: number; y: number; size: number };
export type FramingAt = { x: number; whole: boolean; split?: readonly [HalfAt, HalfAt] };

/** What the frame shows at a time of the source file: where its middle is, the whole picture, or two people. */
export function framingAt(parts: readonly FramingPart[], atSec: number): FramingAt {
    const part = framingPartAt(parts, atSec), half = ({ path, y, size }: SplitHalf): HalfAt => ({ x: along(path, atSec), y, size });
    return { x: along(part?.path ?? [], atSec), whole: Boolean(part?.whole), ...(part?.split ? { split: [half(part.split[0]), half(part.split[1])] as const } : {}) };
}

/** Which part of a wide picture to keep (0 left edge, 1 right edge) so that what is at `x` of its width ends up in the middle, as far as the picture reaches. */
export function cropAround(x: number, picture: { width: number; height: number }, frameAspect: number): number {
    const kept = frameAspect * picture.height / picture.width;
    return kept >= 1 ? 0.5 : Math.min(1, Math.max(0, (x - kept / 2) / (1 - kept)));
}

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Size = { width: number; height: number };
type Rect = Size & { x: number; y: number };

/** Two people are one above the other in a frame that is taller than wide, and side by side in any other. */
export const isStacked = (frame: Size): boolean => frame.height > frame.width;

/** What each of two people gets: which piece of the picture (`from`), and where in the frame it goes (`to`). */
export function splitViews(split: readonly [HalfAt, HalfAt], picture: Size, frame: Size): { from: Rect; to: Rect }[] {
    const stacked = isStacked(frame), width = stacked ? frame.width : frame.width / 2, height = stacked ? frame.height / 2 : frame.height;
    const inside = (middle: number, length: number, all: number) => Math.min(all - length, Math.max(0, middle * all - length / 2));
    return split.map(({ x, y, size }, index) => {
        const share = Math.min(1, Math.max(size, height / frame.height)), high = Math.min(picture.height * share, picture.width * height / width), wide = high * width / height;
        return {
            from: { x: inside(x, wide, picture.width), y: inside(y, high, picture.height), width: wide, height: high },
            to: { x: stacked ? 0 : index * width, y: stacked ? index * height : 0, width, height },
        };
    });
}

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
