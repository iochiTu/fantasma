import type { EvalCase } from "./cases";

export type ToolCall = { server: string; tool: string; input?: Record<string, unknown>; ok: boolean; error?: string; };
/** One message of the assistant, with everything it did before it. */
/** `subtitles`: it read a subtitle file some other way than read_transcript. */
export type Turn = { text: string; calls: ToolCall[]; subtitles?: true; seconds: number; tokens?: number; problem?: string };
export type MadeVideo = { durationSec?: number; width?: number; height?: number };
/** A canvas in the user's browser, as `read_app_project` shows it. `covered`: items that lie on another one. */
export type MadeCanvas = { title: string; pictures: number; names: string[]; texts: number; notMade: number; covered: number };
/** What a run left behind, read from the practice server and the computer's Fantasmai folder. */
export type Outcome = { videos: MadeVideo[]; media: { image: number; video: number; audio: number }; canvases?: MadeCanvas[]; spent: number };
export type Run = Outcome & { turns: Turn[]; recipes?: { title: string; version: number; produced: boolean }[] };

export type Score = {
    passed: boolean;
    finished: boolean;
    /** How often it stopped to ask before it was done. */
    questions: number;
    spent: number;
    withinBudget: boolean;
    calls: number;
    failedCalls: number;
    /** Tools it called that don't exist. */
    inventedTools: string[];
    /** Whether it looked at the result after making it. Undefined when there is nothing to look at. */
    looked?: boolean;
    minutes: number;
    /** Why it isn't done, in words. */
    missing: string[];
    /** How well it was done: the case's own checks, and those that failed. */
    quality: { of: number; failed: string[] };
};

const SHAPES = { "9:16": 9 / 16, "16:9": 16 / 9, "1:1": 1 };
const MAKES_VIDEO = /^(render_(video|story|story_animatic|local_video|local_story)|make_clips|start_video|run_app_project)$/;
const LOOKS = /^(view_files|view_local_media|view_app_project)$/;

const fits = (video: MadeVideo, want: NonNullable<EvalCase["expect"]["videos"]>) =>
    (video.durationSec ?? 0) >= want.minSec && (video.durationSec ?? 0) <= want.maxSec
    && (!want.shape || Boolean(video.width && video.height && Math.abs(video.width / video.height - SHAPES[want.shape]) < 0.03));

/** What the prompt asked for and isn't there. Empty: done. */
export function missing({ expect, budget }: EvalCase, run: Run): string[] {
    const gaps: string[] = [];
    if (expect.recipe) {
        const { title, version, produced } = expect.recipe;
        if (!run.recipes?.some(row => row.title === title && row.version === version && row.produced === produced)) {
            gaps.push(`account recipe "${title}" v${version}${produced ? " with a finished episode" : " without production"}`);
        }
    }
    if (expect.videos) {
        const good = run.videos.filter((video) => fits(video, expect.videos!)).length;
        const { count, minSec, maxSec, shape } = expect.videos;
        if (good < count) gaps.push(`${good} of ${count} videos of ${minSec}-${maxSec} s${shape ? ` in ${shape}` : ""} (made: ${run.videos.map((video) => `${Math.round(video.durationSec ?? 0)} s ${video.width}x${video.height}`).join(", ") || "none"})`);
    }
    for (const [kind, count] of Object.entries(expect.media ?? {}) as ["image" | "video" | "audio", number][]) {
        if (run.media[kind] < count) gaps.push(`${run.media[kind]} of ${count} new ${kind} files`);
    }
    if (expect.canvas) {
        const best = [...run.canvases ?? []].sort((a, b) => b.pictures - a.pictures)[0];
        if (!best) gaps.push("a canvas");
        else {
            if (best.pictures < expect.canvas.pictures) gaps.push(`${best.pictures} of ${expect.canvas.pictures} pictures on the canvas`);
            if (best.texts < expect.canvas.texts) gaps.push("a text on the canvas");
            if (best.notMade) gaps.push(`${best.notMade} items of the canvas made`);
            if (best.covered) gaps.push(`${best.covered} items of the canvas uncovered`);
        }
    }
    if (expect.answer) {
        if ((run.turns.at(-1)?.text.length ?? 0) < 200) gaps.push("a real answer");
        const { after } = expect.answer === true ? { after: undefined } : expect.answer;
        if (after && !run.turns.some((turn) => turn.calls.some((call) => call.ok && call.tool === after))) gaps.push(`an answer from ${after}`);
        if (run.spent > budget) gaps.push("an answer without spending");
    }
    return gaps;
}

export function score(test: EvalCase, run: Run, toolNames: ReadonlySet<string>): Score {
    const gaps = missing(test, run), finished = gaps.length === 0;
    const calls = run.turns.flatMap((turn) => turn.calls);
    const lastVideo = calls.findLastIndex((call) => call.ok && MAKES_VIDEO.test(call.tool));
    const questions = Math.max(0, run.turns.length - 1), withinBudget = run.spent <= test.budget;
    return {
        passed: finished && questions <= 1 && withinBudget,
        finished, questions, spent: run.spent, withinBudget,
        calls: calls.length, failedCalls: calls.filter((call) => !call.ok).length,
        inventedTools: [...new Set(calls.filter((call) => !call.ok && !toolNames.has(call.tool)).map((call) => call.tool))],
        ...(lastVideo < 0 ? {} : { looked: calls.slice(lastVideo + 1).some((call) => call.ok && LOOKS.test(call.tool)) }),
        minutes: Math.round(run.turns.reduce((sum, turn) => sum + turn.seconds, 0) / 6) / 10,
        quality: { of: test.quality.length, failed: test.quality.filter(({ ok }) => !ok(run)).map(({ name }) => name) },
        missing: [...gaps, ...run.turns.flatMap((turn) => (turn.problem ? [turn.problem] : []))],
    };
}

export type Scored = { test: EvalCase; score: Score };

/** The results as a Markdown table, to read and to put in the plan. */
export function report(results: Scored[]): string {
    const checks = results.reduce((sum, { score }) => sum + score.quality.of, 0), failed = results.reduce((sum, { score }) => sum + score.quality.failed.length, 0);
    const yes = (value: boolean | undefined) => (value === undefined ? "–" : value ? "yes" : "no");
    return [
        `**${results.filter(({ score }) => score.passed).length} of ${results.length} passed** (finished, at most one question, within the budget). **${checks - failed} of ${checks} quality checks.**`,
        "",
        "| # | Prompt | Passed | Finished | Questions | Credits | Limit | Tool calls (failed) | Looked at it | Minutes | Quality | What is missing |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        ...results.map(({ test, score: s }) => `| ${test.id} | ${test.name} | ${s.passed ? "**yes**" : "no"} | ${yes(s.finished)} | ${s.questions} | ${s.spent} | ${test.budget} | ${s.calls} (${s.failedCalls}) | ${yes(s.looked)} | ${s.minutes} | ${s.quality.of - s.quality.failed.length} of ${s.quality.of} | ${[...s.missing, ...s.quality.failed.map((name) => `not: ${name}`), ...(s.inventedTools.length ? [`invented: ${s.inventedTools.join(", ")}`] : [])].join("; ").replaceAll("|", "/").replaceAll("\n", " ")} |`),
    ].join("\n");
}
