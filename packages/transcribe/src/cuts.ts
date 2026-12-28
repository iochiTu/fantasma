import type { TimeRange } from "./pauses";

/** What the speech page is asked to look for without any model: where a video's shots change. */
export type CutsJob = { find: "cuts"; /** Only these parts of a long file, in order. */ parts?: TimeRange[] };
/** `cuts`: when each shot after the first begins. `marks`: of its pictures, to know them again (pictureMark in contracts). */
export type CutsResult = { durationSec: number; width: number; height: number; cuts: number[]; marks: string[] };
