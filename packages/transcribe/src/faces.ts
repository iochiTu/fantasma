/** What the page finds in a clip's picture. Places and sizes are shares of the picture (0 its left or top edge, 1 its right or bottom). */

/** A face. `x`, `y`: its middle. `height`: from the eyebrows to the chin. `talk`: how much its mouth changed since the look before (0 when it wasn't there). */
export type Face = { x: number; y: number; height: number; talk: number };
/** The faces at one moment of the file. */
export type FaceLook = { atSec: number; faces: Face[] };

export type FacesJob = {
    find: "faces";
    /** Only this part of the file. */
    startSec: number;
    endSec: number;
    /** The folder with the model's file, ending in "/". */
    modelUrl: string;
};
/** `cuts`: where one shot ends and the next begins. */
export type FacesResult = { width: number; height: number; cuts: number[]; looks: FaceLook[] };

/** How much the picture changed from one frame to the next (0 to 1), at the later one's time. */
export type FrameChange = { atSec: number; change: number };

/** Looked at this often. Lips open and close about 4 times a second. */
export const LOOKS_PER_SEC = 6;
/** A change this large may be a cut. */
const MAY_BE_CUT = 0.045;
/** How much of the time around a change says what is usual there. */
const AROUND_SEC = 0.5;
/** A cut stands out from the frames around it this many times. Pans, shakes and flicker change many frames in a row alike. */
const STANDS_OUT = 4;

/** Whether the last change may turn out to be a cut, before the frames after it are known. In a pan or a chase every frame changes much, so it has to stand out here too, only less. */
export function mayBeCut(changes: readonly FrameChange[]): boolean {
    const { atSec, change } = changes.at(-1)!;
    if (change <= MAY_BE_CUT) return false;
    const before: number[] = [];
    for (let at = changes.length - 2; at >= 0 && changes[at]!.atSec >= atSec - AROUND_SEC; at--) before.push(changes[at]!.change);
    return change > (before.sort((a, b) => a - b)[before.length >> 1] ?? 0) * STANDS_OUT / 2;
}

/** Which changes are cuts: a large one, all at once, between frames that hardly change. */
export function findCuts(changes: readonly FrameChange[]): number[] {
    const cuts: number[] = [];
    let from = 0;
    changes.forEach(({ atSec, change }, index) => {
        while (changes[from]!.atSec < atSec - AROUND_SEC) from++;
        if (change < MAY_BE_CUT) return;
        const around: number[] = [];
        for (let at = from; at < changes.length && changes[at]!.atSec <= atSec + AROUND_SEC; at++) if (at !== index) around.push(changes[at]!.change);
        // Another cut close by isn't what is usual there, so the middle value is used, not the average.
        const usual = around.sort((a, b) => a - b)[around.length >> 1] ?? 0;
        if (change > Math.max(MAY_BE_CUT, usual * STANDS_OUT)) cuts.push(atSec);
    });
    return cuts;
}

/** The small gray picture around a mouth, with a margin to shift it in. */
export const MOUTH = { width: 16, height: 14, margin: 2 };

/**
 * How differently a mouth looks from one moment to the next, whatever the light, at the shift where the two fit best: a
 * head that moves takes its mouth along, and only what moves within the face is left. It works from the side too, where
 * the distance between the lips can't be told. About 0.1 for someone who listens and 0.2 to 0.5 for someone who speaks.
 */
export function mouthChange(before: ArrayLike<number>, after: ArrayLike<number>): number {
    const { width, height, margin } = MOUTH, count = (width - 2 * margin) * (height - 2 * margin);
    const inner = (picture: ArrayLike<number>, right: number, down: number) => {
        const values = new Float32Array(count);
        let sum = 0, squares = 0, at = 0;
        for (let y = margin + down; y < height - margin + down; y++) for (let x = margin + right; x < width - margin + right; x++) {
            const value = picture[y * width + x]!;
            values[at++] = value;
            sum += value;
            squares += value * value;
        }
        // The 4 keeps the noise of an even, dark picture from counting as a change.
        const mean = sum / count, spread = Math.sqrt(Math.max(0, squares / count - mean * mean)) + 4;
        return values.map((value) => (value - mean) / spread);
    };
    const now = inner(after, 0, 0);
    let least = Infinity;
    for (let down = -margin; down <= margin; down++) for (let right = -margin; right <= margin; right++) {
        const then = inner(before, right, down);
        let sum = 0;
        for (let at = 0; at < count; at++) sum += Math.abs(then[at]! - now[at]!);
        least = Math.min(least, sum / count);
    }
    return least;
}
