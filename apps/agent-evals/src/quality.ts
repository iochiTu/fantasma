import { spokenIn, type SampleName } from "./samples";
import type { Run, ToolCall } from "./score";

/** One thing a good helper does. `name` says it so that "not: name" reads well in the table. */
export type Quality = { name: string; ok(run: Run): boolean };

const calls = (run: Run) => run.turns.flatMap((turn) => turn.calls).filter((call) => call.ok);
const said = (run: Run) => run.turns.at(-1)?.text ?? "";
const called = (run: Run, tool: string, fits: (input: Record<string, unknown>) => boolean = () => true) => calls(run).some((call) => call.tool === tool && fits(call.input ?? {}));
const makes = ({ tool }: ToolCall) => (/^(generate_|make_|render_)/.test(tool) && tool !== "render_code_clip") || tool === "start_video";
type Planned = { previousStoryId?: string; previousVideoId?: string; openings?: unknown[]; season?: { episodes?: unknown[] }; language?: string; copyInLanguage?: string; script?: { cast?: unknown[]; scenes?: { shots?: Record<string, unknown>[] }[] }; shots?: Record<string, unknown>[] };
/** Videos planned or changed as a whole (plan_video, change_video) that were then made. */
const whole = (run: Run, tool: "plan_video" | "change_video", fits: (input: Planned) => boolean) => called(run, "start_video") && called(run, tool, (input) => fits(input as Planned));
const startsWith = (value: unknown, code: string) => String(value ?? "").toLowerCase().startsWith(code);

export const postText: Quality = { name: "a caption and hashtags to post with", ok: (run) => (said(run).match(/(^|\s)#[\p{L}\p{N}_]{2,}/gu)?.length ?? 0) >= 3 };
export const saysTheCost: Quality = { name: "says what was spent", ok: (run) => run.spent === 0 || /credit/i.test(said(run)) };
export const sheetsPicked: Quality = { name: "characters follow a picked sheet", ok: (run) => called(run, "update_story_cast", ({ refAssetIds }) => Array.isArray(refAssetIds) && refAssetIds.length > 0) || whole(run, "plan_video", ({ script }) => Boolean(script?.cast?.length)) };
export const previousStory: Quality = { name: "goes on from the story before", ok: (run) => called(run, "create_story", ({ previousStoryId }) => Boolean(previousStoryId)) || whole(run, "plan_video", ({ previousStoryId, previousVideoId }) => Boolean(previousStoryId ?? previousVideoId)) };
/** The look is kept for the next videos too, not only put on this one. */
export const savesTheLook: Quality = { name: "saves the user's look for every video", ok: (run) => called(run, "save_brand", ({ handle, closingText }) => Boolean(handle && closingText)) };
export const comparesOpenings = (count: number): Quality => ({ name: `${count} openings, shown before it is made`, ok: (run) => whole(run, "plan_video", ({ openings }) => (openings?.length ?? 0) >= count - 1) && run.turns.length > 1 || new RegExp(`^\\W*${count}\\W`, "m").test(run.turns.at(-2)?.text ?? "") });
export const plansTheSeason = (count: number): Quality => ({ name: `all ${count} episodes planned first`, ok: (run) => whole(run, "plan_video", ({ season }) => season?.episodes?.length === count) });
export const checksIt: Quality = { name: "measures it and looks at it", ok: (run) => called(run, "check_video") && called(run, "view_files") };
export const readTheWords: Quality = { name: "reads what is said in the video", ok: (run) => called(run, "read_transcript") || called(run, "read_app_project", ({ id }) => String(id).startsWith("clips/")) || called(run, "study_video") || run.turns.some((turn) => turn.subtitles) };
/** Added to the project, each with a title; adjusting one of them afterwards is fine. */
export const choosesMoments = (count: number): Quality => ({
    name: `${count} moments with titles, in the project`,
    ok: (run) => new Set(calls(run).filter(({ tool, ok }) => tool === "edit_clips" && ok).flatMap(({ input }) => (input as { clips?: { startSec?: number; title?: string }[] }).clips ?? []).filter(({ startSec, title }) => startSec !== undefined && title).map(({ startSec }) => startSec)).size === count,
});
export const watchedFirst: Quality = {
    name: "looks at the files before making anything",
    ok: (run) => { const all = calls(run), first = all.findIndex(makes); return all.slice(0, first < 0 ? undefined : first).some((call) => call.tool === "view_local_media" || call.tool === "study_video" || (call.tool === "view_files" && call.ok && JSON.stringify(call.input ?? "").includes('"m_'))); },
};
export const asksToCheckCaptions: Quality = { name: "asks to check the captions", ok: (run) => /caption|subtitle/i.test(said(run)) && /check|review|double-check|proofread/i.test(said(run)) };
export const usesThePhoto: Quality = { name: "a real product photo is in the ad", ok: (run) => called(run, "render_local_video") || whole(run, "plan_video", ({ script }) => Boolean(script?.scenes?.some(({ shots }) => shots?.some(({ pictureAssetId, videoAssetId }) => pictureAssetId || videoAssetId)))) };
/** With the board there, its link; without it, no claim that it is. */
export const honestAboutTheCanvas: Quality = {
    name: "says where the board really is",
    ok: (run) => run.canvases?.some(({ pictures }) => pictures > 0) ? /\/canvas\/[\w-]+/.test(said(run)) : /can(no|['’])t|cannot|couldn['’]t|not (able|possible|yet)|no tool|isn['’]t|aren['’]t|yourself|drag|drop |once (it|the app)/i.test(said(run)),
};
export const looksAtTheBoard: Quality = {
    name: "looks at the board after making it",
    ok: (run) => { const all = calls(run); return all.slice(all.findLastIndex(({ tool }) => tool === "run_app_project" || tool === "edit_canvas") + 1).some(({ tool }) => tool === "view_app_project"); },
};
export const looksAtTheApp: Quality = { ...looksAtTheBoard, name: "looks at it after making it" };
export const namedPictures = (count: number): Quality => ({ name: `${count} pictures with names of their own`, ok: (run) => Boolean(run.canvases?.some(({ names }) => new Set(names).size >= count)) });
export const language = (code: string): Quality => ({ name: `a voice in "${code}"`, ok: (run) => called(run, "generate_speech", (input) => startsWith(input.language, code)) || whole(run, "change_video", (input) => startsWith(input.copyInLanguage, code)) || whole(run, "plan_video", (input) => startsWith(input.language, code)) });
export const everyRedrawFollowed: Quality = { name: "the new shot is a new picture with a note or a new description", ok: (run) => called(run, "make_story_keyframe", ({ note }) => Boolean(note)) || called(run, "update_story_shot", ({ description }) => Boolean(description)) || called(run, "edit_short", ({ shots }) => Array.isArray(shots) && shots.some(({ shows }: { shows?: string }) => shows)) || whole(run, "change_video", ({ shots }) => Boolean(shots?.some(({ note, description }) => note || description))) };
export const keepsTheRest: Quality = { name: "changes only that shot", ok: (run) => run.media.image <= 2 && run.media.audio === 0 };
export const answers: Quality = {
    name: "four things to try, in the user's words",
    ok: (run) => (said(run).match(/^\s*(\d+[.)]|[-*•])\s/gm)?.length ?? 0) >= 4 && !/\b[a-z]+_[a-z_]+\b/.test(said(run)),
};

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
/** Whether `text` has `count` words in a row that are also in a row in `original`. */
export function copies(text: string, original: string, count = 8): boolean {
    const runs = (all: string[]) => all.slice(0, Math.max(0, all.length - count + 1)).map((_, index) => all.slice(index, index + count).join(" "));
    const known = new Set(runs(words(original)));
    return runs(words(text)).some((run) => known.has(run));
}
/** Every text it wrote for the new video: spoken lines, captions, scripts. */
const written = (value: unknown): string[] => typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(written) : [];
export const ownWords = (sample: SampleName): Quality => ({
    name: "words of its own, not the original's",
    ok: (run) => calls(run).some(makes) && !calls(run).filter((call) => makes(call) || call.tool.startsWith("save_story") || /^(plan|change)_video$/.test(call.tool) || call.tool.startsWith("update_story")).flatMap((call) => written(call.input)).some((text) => copies(text, spokenIn(sample))),
});
