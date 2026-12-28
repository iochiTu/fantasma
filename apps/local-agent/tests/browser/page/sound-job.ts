import type { RenderRequest } from "@fantasmai/contracts";
import type { RenderSchedule } from "../../../../../packages/story-render/src/schedule";

/** What sound.test.ts gives its page, and what the page answers. */
export type SoundJob = { schedule: RenderSchedule; requests: RenderRequest[]; chapterSec: number };
export type SoundEvent = { type: "alive" } | { type: "compared"; worst: number; loudest: number; atBorders: number } | { type: "done" } | { type: "error"; code: string; message: string };
