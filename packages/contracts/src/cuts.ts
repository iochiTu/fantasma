/**
 * Where a video's shots begin, from small copies of its frames. The same in the browser on the user's computer (packages/transcribe,
 * the local app) and on our server, which gets the frames from FFmpeg.
 */

/** How much the picture changed from one frame to the next (0 to 1), at the later one's time. */
export type FrameChange = { atSec: number; change: number };

/** A change this large may be a cut. */
const MAY_BE_CUT = 0.045;
/** Where the picture stands still a smaller one may be: the same person in the same room, a little nearer. */
const MAY_BE_JUMP = 0.025;
const STANDS_ALONE = 10;
/** How much of the time around a change says what is usual there. */
const AROUND_SEC = 0.5;
/** A cut stands out from the frames around it this many times. Pans, shakes and flicker change many frames in a row alike. */
const STANDS_OUT = 4;
/** A fade or a fast pan changes several frames in a row; a cut changes one, or two in a video that was converted. */
const IN_A_ROW = 0.5;
/** Stop motion and slow screen recordings move in jerks: this many changes about as large within a second to either side aren't cuts. */
const JERKS = 8;
const JERKS_SEC = 1;

const middleOf = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;
const large = (change: number, usual: number) => change > MAY_BE_CUT || (change > MAY_BE_JUMP && change > usual * STANDS_ALONE);

/** Whether the last change may turn out to be a cut, before the frames after it are known. In a pan or a chase every frame changes much, so it has to stand out here too, only less. */
export function mayBeCut(changes: readonly FrameChange[]): boolean {
    const { atSec, change } = changes.at(-1)!;
    if (change <= MAY_BE_JUMP) return false;
    const before: number[] = [];
    for (let at = changes.length - 2; at >= 0 && changes[at]!.atSec >= atSec - AROUND_SEC; at--) before.push(changes[at]!.change);
    const usual = middleOf(before);
    return large(change, usual) && change > usual * STANDS_OUT / 2;
}

/** Which changes are cuts: a large one, all at once, between frames that hardly change. */
export function findCuts(changes: readonly FrameChange[]): number[] {
    const cuts: { atSec: number; change: number; index: number }[] = [];
    let from = 0;
    changes.forEach(({ atSec, change }, index) => {
        while (changes[from]!.atSec < atSec - AROUND_SEC) from++;
        if (change < MAY_BE_JUMP) return;
        const around: number[] = [];
        for (let at = from; at < changes.length && changes[at]!.atSec <= atSec + AROUND_SEC; at++) if (at !== index) around.push(changes[at]!.change);
        // Another cut close by isn't what is usual there, so the middle value is used, not the average.
        const usual = middleOf(around);
        if (!large(change, usual) || change <= usual * STANDS_OUT) return;
        const next = [-2, -1, 1, 2].filter((step) => (changes[index + step]?.change ?? 0) > change * IN_A_ROW);
        if (next.length > 1) return;
        let jerks = 0;
        for (const step of [-1, 1]) for (let at = index + step; changes[at] && Math.abs(changes[at]!.atSec - atSec) <= JERKS_SEC; at += step) if (changes[at]!.change > change * IN_A_ROW) jerks++;
        if (jerks >= JERKS) return;
        const last = cuts.at(-1);
        // The two halves of one cut. A flash is two real ones: the picture goes, and comes back.
        if (last && index - last.index === 1 && Math.min(last.change, change) < Math.max(last.change, change) * 0.8) {
            if (change > last.change) cuts[cuts.length - 1] = { atSec, change, index };
        } else cuts.push({ atSec, change, index });
    });
    return cuts.map(({ atSec }) => atSec);
}

/** Frames are compared at this size, in color. */
export const SMALL_FRAME = { width: 32, height: 18 } as const;

/** Dissolves are looked for in frames this far apart. */
const KEEP_SEC = 0.08;
/** Half of how long a dissolve or a fade may take. */
const HALF_DISSOLVE_SEC = [0.24, 0.4, 0.64, 0.96];
/** The pictures before and after a dissolve differ at least this much… */
const DISSOLVED = 0.08;
/** …its middle is this close to half of each, as a share of that… */
const BLENDED = 0.22;
/** …and before and after it the picture changes at most this fast, compared with during it. */
const CALM = 0.5;
const STILL = 0.006;
/** After a flash the picture is back within this time. */
const FLASH_SEC = 0.4;
const SAME_AGAIN = 0.35;
/** Two dissolves this close are one: out to black, and in again. */
const ONE_FADE_SEC = 1.6;
/** Nothing in a black picture is lighter than this (0 to 255). */
const BLACK = 14;

const difference = (a: Uint8Array, b: Uint8Array) => {
    let sum = 0;
    for (let index = 0; index < a.length; index++) sum += Math.abs(a[index]! - b[index]!);
    return sum / a.length / 255;
};
const round = (seconds: number) => Math.round(seconds * 100) / 100;

/** A picture mark is taken this often, and sparser in a long video. */
/** A new mark once the picture has changed this much, so that a moving shot has several and a still one has one. */
const MARK_CHANGE = 0.02;

/** Reads a video's frames in order, each SMALL_FRAME large, and says where its shots change. */
export class CutFinder {
    private readonly changes: FrameChange[] = [];
    /** A gray copy of every frame, and of them the ones KEEP_SEC apart. */
    private readonly grays: Uint8Array[] = [];
    private readonly kept: { atSec: number; gray: Uint8Array }[] = [];
    private before?: Uint8Array;
    private readonly looks: string[] = [];

    /** `channels`: 3 for RGB, 4 for RGBA. */
    constructor(private readonly channels: 3 | 4) {}

    add(atSec: number, frame: ArrayLike<number>): void {
        const count = SMALL_FRAME.width * SMALL_FRAME.height, { channels, before } = this, colors = new Uint8Array(count * 3);
        for (let pixel = 0; pixel < count; pixel++) for (let color = 0; color < 3; color++) colors[pixel * 3 + color] = frame[pixel * channels + color]!;
        this.changes.push({ atSec, change: before ? difference(before, colors) : 0 });
        this.before = colors;
        const mark = pictureMark(colors, 3), last = this.looks.at(-1);
        if (mark && (!last || markDistance(mark, last) > MARK_CHANGE)) this.looks.push(mark);
        const gray = halfGray(colors);
        this.grays.push(gray);
        if (atSec - (this.kept.at(-1)?.atSec ?? -1) >= KEEP_SEC - 0.004) this.kept.push({ atSec, gray });
    }

    /** Marks of its pictures, without the plain ones, at most `most` spread over all of it. */
    marks(most = MAX_PICTURE_MARKS): string[] {
        const step = Math.max(1, Math.ceil(this.looks.length / most));
        return [...new Set(this.looks.filter((_, index) => index % step === 0))];
    }

    /** When each shot after the first begins, in seconds; for a dissolve, its middle. */
    cuts(): number[] {
        const hard = this.withoutFlashes(findCuts(this.changes));
        const soft = this.dissolves(hard).filter((atSec) => !hard.some((cut) => Math.abs(cut - atSec) < 0.6));
        return [...hard, ...soft].sort((a, b) => a - b).map(round);
    }

    /** The first frame at or after a moment. */
    private indexAt(atSec: number): number {
        let low = 0, high = this.changes.length;
        while (low < high) { const middle = (low + high) >> 1; if (this.changes[middle]!.atSec < atSec) low = middle + 1; else high = middle; }
        return low;
    }

    /** A camera's flash or a white frame changes everything twice, and then the picture is the one from before. */
    private withoutFlashes(cuts: number[]): number[] {
        const flash = new Set<number>();
        cuts.forEach((cut, index) => {
            const back = cuts[index + 1];
            if (flash.has(index) || back === undefined || back - cut > FLASH_SEC) return;
            const at = this.indexAt(cut), before = this.grays[at - 1], during = this.grays[at], after = this.grays[this.indexAt(back)];
            if (before && during && after && difference(before, after) < difference(before, during) * SAME_AGAIN) flash.add(index).add(index + 1);
        });
        return cuts.filter((_, index) => !flash.has(index));
    }

    /** Where one picture turns slowly into another. In its middle it is half of each, which no pan or zoom is. */
    private dissolves(hard: readonly number[]): number[] {
        const { kept } = this, step = kept.length > 1 ? (kept.at(-1)!.atSec - kept[0]!.atSec) / (kept.length - 1) : KEEP_SEC;
        const found: number[] = [];
        for (let middle = 1; middle < kept.length - 1; middle++) {
            let best = 0;
            for (const half of HALF_DISSOLVE_SEC) {
                const reach = Math.max(2, Math.round(half / step)), rest = Math.max(2, Math.round(0.24 / step));
                const from = kept[middle - reach], to = kept[middle + reach], earlier = kept[Math.max(0, middle - reach - rest)], later = kept[Math.min(kept.length - 1, middle + reach + rest)];
                if (!from || !to || !earlier || !later || hard.some((cut) => cut > earlier.atSec && cut <= later.atSec)) continue;
                const across = difference(from.gray, to.gray);
                if (across < DISSOLVED || across <= best) continue;
                const calm = Math.max(STILL, across * CALM * rest / (2 * reach));
                if (difference(earlier.gray, from.gray) > calm || difference(to.gray, later.gray) > calm) continue;
                if (blendError(from.gray, to.gray, kept[middle]!.gray) < across * BLENDED) best = across;
            }
            if (best) found.push(kept[middle]!.atSec);
        }
        const groups: number[][] = [];
        for (const atSec of found) if (atSec - (groups.at(-1)?.at(-1) ?? -Infinity) < 0.3) groups.at(-1)!.push(atSec); else groups.push([atSec]);
        const cuts: number[] = [];
        let last = -Infinity;
        for (const group of groups) {
            const atSec = (group[0]! + group.at(-1)!) / 2;
            if (atSec - last < ONE_FADE_SEC) cuts[cuts.length - 1] = (last + atSec) / 2; else cuts.push(atSec);
            last = atSec;
        }
        return cuts.map((atSec) => this.blackNear(atSec) ?? atSec);
    }

    /** A fade through black changes shots where it is black, however long each side of it takes. */
    private blackNear(atSec: number): number | undefined {
        const black = this.kept.filter((frame) => Math.abs(frame.atSec - atSec) <= ONE_FADE_SEC / 2 && frame.gray.every((value) => value <= BLACK));
        return black.length ? (black[0]!.atSec + black.at(-1)!.atSec) / 2 : undefined;
    }
}

/** How far a picture is from being half of two others. */
function blendError(from: Uint8Array, to: Uint8Array, middle: Uint8Array): number {
    let sum = 0;
    for (let index = 0; index < middle.length; index++) sum += Math.abs(middle[index]! - (from[index]! + to[index]!) / 2);
    return sum / middle.length / 255;
}

/** Half as wide and high, in gray. */
function halfGray(colors: Uint8Array): Uint8Array {
    const { width, height } = SMALL_FRAME, half = new Uint8Array((width / 2) * (height / 2));
    for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) {
        let sum = 0;
        for (const pixel of [y * width + x, y * width + x + 1, (y + 1) * width + x, (y + 1) * width + x + 1]) sum += colors[pixel * 3]! * 0.3 + colors[pixel * 3 + 1]! * 0.59 + colors[pixel * 3 + 2]! * 0.11;
        half[(y / 2) * (width / 2) + x / 2] = sum / 4;
    }
    return half;
}

// ── Whether a picture was copied ─────────────────────────────────────────────

const HALF = { width: SMALL_FRAME.width / 2, height: SMALL_FRAME.height / 2 };
const ACROSS = (HALF.width - 1) * HALF.height, DOWN = HALF.width * (HALF.height - 1);
/** One part of a picture is lighter than the next by at least this (0 to 255), or they count as alike. */
const LIGHTER = 4;
/** A picture with less in it than this looks like too many others. */
const LEAST_DETAIL = 0.16;
/** Marks that differ in fewer places than this are of the same picture: made smaller, or saved again (at most 0.045 apart; unrelated plain ones come as near as 0.09). */
const SAME_PICTURE = 0.055;
export const MAX_PICTURE_MARKS = 800;

/**
 * A mark of a picture given SMALL_FRAME large: which of its parts are lighter than the ones beside and below them. The picture can't
 * be made from it. Null for one too plain to tell from others.
 */
export function pictureMark(frame: ArrayLike<number>, channels: 3 | 4): string | null {
    const gray = new Float64Array(HALF.width * HALF.height);
    for (let y = 0; y < SMALL_FRAME.height; y++) for (let x = 0; x < SMALL_FRAME.width; x++) {
        const at = (y * SMALL_FRAME.width + x) * channels;
        gray[(y >> 1) * HALF.width + (x >> 1)]! += (frame[at]! * 0.3 + frame[at + 1]! * 0.59 + frame[at + 2]! * 0.11) / 4;
    }
    let bits = "", light = 0, dark = 0;
    const compare = (a: number, b: number) => {
        const lighter = a > b + LIGHTER;
        if (lighter) light++; else if (b > a + LIGHTER) dark++;
        bits += lighter ? "1" : "0";
    };
    for (let y = 0; y < HALF.height; y++) for (let x = 0; x < HALF.width - 1; x++) compare(gray[y * HALF.width + x]!, gray[y * HALF.width + x + 1]!);
    for (let y = 0; y < HALF.height - 1; y++) for (let x = 0; x < HALF.width; x++) compare(gray[y * HALF.width + x]!, gray[(y + 1) * HALF.width + x]!);
    if (light < (ACROSS + DOWN) * LEAST_DETAIL / 2 || dark < (ACROSS + DOWN) * LEAST_DETAIL / 2) return null;
    return bits.match(/.{1,4}/g)!.map((four) => parseInt(four.padEnd(4, "0"), 2).toString(16)).join("");
}

const ONES = Array.from({ length: 16 }, (_, value) => value.toString(2).replaceAll("0", "").length);
/** How differently two pictures look, from 0 (the same) to 1; unrelated ones are at about 0.3. */
export function markDistance(a: string, b: string): number {
    if (a.length !== b.length) return 1;
    let differ = 0;
    for (let index = 0; index < a.length; index++) differ += ONES[parseInt(a[index]!, 16) ^ parseInt(b[index]!, 16)]!;
    return differ / (ACROSS + DOWN);
}
export const isSamePicture = (mark: string, marks: readonly string[]) => marks.some((other) => markDistance(mark, other) < SAME_PICTURE);
