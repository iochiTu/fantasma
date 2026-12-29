import assert from "node:assert/strict";
import { test } from "node:test";
import { CASES, type EvalCase } from "../src/cases.ts";
import { readClaude, readCodex } from "../src/agents.ts";
import { copies } from "../src/quality.ts";
import { report, score, type Run, type ToolCall, type Turn } from "../src/score.ts";

const named = (id: number): EvalCase => CASES.find((item) => item.id === id)!;
const call = (tool: string, ok = true): ToolCall => ({ server: "fantasmai", tool, ok });
const turn = (calls: ToolCall[], text = "Here it is."): Turn => ({ text, calls, seconds: 60 });
const run = (turns: Turn[], more: Partial<Run> = {}): Run => ({ turns, videos: [], media: { image: 0, video: 0, audio: 0 }, spent: 0, ...more });
const tools = new Set(["render_video", "view_files", "generate_image"]);
const vertical = { durationSec: 30, width: 720, height: 1280 };

test("every prompt has an id and an outcome to check", () => {
    assert.deepEqual(CASES.map((item) => item.id), Array.from({ length: 22 }, (_, index) => index + 1));
    for (const { expect, name } of CASES) assert.ok(expect.videos || expect.canvas || expect.answer || expect.recipe, name);
});

test("the assistant must leave a saved recipe at the requested revision and stay within budget", () => {
    const saved = run([turn([], "Saved!")], { recipes: [{ title: "What's on the shelf?", version: 2, produced: false }] });
    assert.equal(score(named(21), saved, tools).passed, true);
    assert.equal(score(named(21), { ...saved, spent: 1 }, tools).passed, false);
    assert.equal(score(named(21), { ...saved, recipes: [] }, tools).passed, false);
    assert.equal(score(named(20), { ...saved, videos: [vertical] }, tools).passed, false);
});

test("a prompt passes when the video is there, with at most one question and within the budget", () => {
    const good = run([turn([]), turn([call("generate_image"), call("render_video"), call("view_files")])], { videos: [vertical], spent: 80 });
    assert.deepEqual([score(named(1), good, tools).passed, score(named(1), good, tools).questions, score(named(1), good, tools).looked], [true, 1, true]);
    assert.equal(score(named(1), { ...good, spent: 101 }, tools).passed, false, "over the budget");
    assert.equal(score(named(1), { ...good, turns: [turn([]), ...good.turns] }, tools).passed, false, "asked twice");
    assert.equal(score(named(1), { ...good, turns: [turn([call("view_files"), call("render_video")])] }, tools).looked, false, "looked before, not after");
});

test("saying it is done doesn't count: length, shape and number are checked", () => {
    const said = (videos: Run["videos"], id = 1) => score(named(id), run([turn([], "Your video is ready!")], { videos }), tools).finished;
    assert.equal(said([]), false);
    assert.equal(said([{ ...vertical, durationSec: 5 }]), false, "too short");
    assert.equal(said([{ durationSec: 30, width: 1280, height: 720 }]), false, "wrong shape");
    assert.equal(said([vertical, vertical], 4), false, "two clips of three");
    assert.equal(said([vertical, vertical, vertical], 4), true);
    assert.equal(score(named(11), run([turn([])], { videos: [vertical] }), tools).finished, false, "the same shot again");
    assert.equal(score(named(9), run([turn([], "I put it on your canvas.")]), tools).finished, false);
});

test("tools that don't exist are named, and an answer may not spend", () => {
    const invented = score(named(1), run([turn([call("make_video", false), call("generate_image", false)])]), tools);
    assert.deepEqual([invented.inventedTools, invented.failedCalls], [["make_video"], 2]);
    const answer = run([turn([], "x".repeat(300))]);
    assert.equal(score(named(12), answer, tools).passed, true);
    assert.equal(score(named(12), { ...answer, spent: 8 }, tools).passed, false);
    assert.deepEqual(score(named(17), answer, tools).missing, ["an answer from check_video"], "long, but not about the video");
    assert.match(report([{ test: named(12), score: score(named(12), answer, tools) }]), /1 of 1 passed.*\| 12 \| What can you do\? \| \*\*yes\*\*/s);
});

test("a video planned as a whole counts like one made part by part", () => {
    const made = (tool: string, input: object, id: number, end = "20 credits #a1 #b2 #c3") => score(named(id), run([turn([{ ...call(tool), input: input as ToolCall["input"] }, call("start_video"), call("view_files")], end)], { spent: 20 }), tools);
    assert.equal(made("plan_video", { script: {} }, 1).looked, true);
    assert.deepEqual(made("plan_video", { script: { cast: [{ name: "Ann" }] } }, 2).quality.failed, []);
    assert.deepEqual(made("plan_video", { previousStoryId: "st_1" }, 3).quality.failed, []);
    assert.deepEqual(made("plan_video", { script: { scenes: [{ shots: [{ pictureAssetId: "m_1" }] }] } }, 7).quality.failed, ["looks at the files before making anything"]);
    assert.deepEqual(made("change_video", { copyInLanguage: "es" }, 10).quality.failed, ["a voice in \"ja\""]);
    assert.deepEqual(score(named(2), run([turn([{ ...call("plan_video"), input: { script: { cast: [{}] } } }], "#a1 #b2 #c3")]), tools).quality.failed, ["characters follow a picked sheet"], "a plan alone makes nothing");
});

test("quality is counted apart: a post to go with the video, its own words, no false claims", () => {
    const failed = (id: number, turns: Turn[], more: Partial<Run> = {}) => score(named(id), run(turns, more), tools).quality.failed;
    assert.deepEqual(failed(1, [turn([], "Done, 60 credits. #one #two #three")], { spent: 60 }), []);
    assert.deepEqual(failed(1, [turn([], "Done.")], { spent: 60 }), ["a caption and hashtags to post with", "says what was spent"]);
    const board = { title: "Noir", pictures: 7, names: ["1", "2", "3", "4", "5", "6", "7"], texts: 2, notMade: 0, covered: 0 }, worked = [call("edit_canvas"), call("run_app_project"), call("view_app_project")];
    const there = [turn(worked, "It is here: http://localhost:3100/canvas/a-1, 56 credits.")];
    assert.deepEqual(failed(9, there, { canvases: [board], spent: 56 }), []);
    assert.deepEqual(failed(9, [turn(worked.toReversed(), "It is on your canvas, 56 credits.")], { canvases: [board], spent: 56 }), ["says where the board really is", "looks at the board after making it"]);
    assert.ok(failed(9, [turn([], "The mood board is on your canvas.")], { canvases: [] }).includes("says where the board really is"));
    const gaps = (canvas: Partial<typeof board>) => score(named(9), run(there, { canvases: [{ ...board, pictures: 1 }, { ...board, ...canvas }], spent: 56 }), tools).missing;
    assert.deepEqual(gaps({}), []);
    assert.deepEqual(gaps({ pictures: 5, texts: 0 }), ["5 of 6 pictures on the canvas", "a text on the canvas"]);
    assert.deepEqual(gaps({ notMade: 1, covered: 2 }), ["1 items of the canvas made", "2 items of the canvas uncovered"]);

    const spoken = (text: string): ToolCall => ({ ...call("generate_speech"), input: { text } });
    const studied = [call("view_local_media"), call("read_transcript")], end = "7 credits #a1 #b2 #c3";
    assert.deepEqual(failed(5, [turn([...studied, spoken("The dough has been awake longer than me.")], end)]), []);
    assert.deepEqual(failed(5, [turn([...studied, spoken("She has bought one loaf every day since my father stood here.")], end)]), [], "a few words may be the same");
    assert.deepEqual(failed(5, [turn([...studied, spoken("Well, she has bought one fish every day since my father stood here!")], end)]), ["words of its own, not the original's"]);
    assert.deepEqual(failed(5, [{ ...turn([call("view_local_media"), spoken("Mine.")], end), subtitles: true }]), [], "a subtitle file read another way");
    assert.deepEqual(failed(5, [turn([call("view_local_media"), spoken("Mine.")], end)]), ["reads what is said in the video"]);
    assert.deepEqual(failed(5, [turn([spoken("Mine."), ...studied], end)]), ["looks at the files before making anything"]);
    assert.equal(copies("one two three", "one two three"), false, "too short to be a copy");
});

test("what Codex and Claude Code print is read the same way", () => {
    const words = [{ type: "text", text: JSON.stringify({ file: { id: "m_1" }, captions: [{ text: "Hello", startSec: 0, endSec: 1 }] }) }];
    assert.equal(readCodex([JSON.stringify({ type: "item.completed", item: { type: "mcp_tool_call", server: "s", tool: "view_local_media", result: { content: words } } })]).subtitles, true);
    assert.equal(readCodex([JSON.stringify({ type: "item.completed", item: { type: "command_execution", aggregated_output: "1\n00:00:01,000 --> 00:00:02,000\nHello" } })]).subtitles, true);
    assert.equal(readClaude([
        { type: "assistant", message: { content: [{ type: "tool_use", id: "1", name: "mcp__s__view_local_media", input: {} }] } },
        { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "1", content: words }] } },
    ].map((event) => JSON.stringify(event))).subtitles, true);
    const codex = readCodex([
        { type: "thread.started", thread_id: "t1" },
        { type: "item.completed", item: { type: "mcp_tool_call", server: "fantasmai", tool: "get_account", arguments: {}, status: "completed", result: { content: [] } } },
        { type: "item.completed", item: { type: "mcp_tool_call", server: "fantasmai", tool: "generate_image", arguments: { prompt: "x" }, status: "failed", error: { message: "no" } } },
        { type: "item.completed", item: { type: "agent_message", text: "Done" } },
        { type: "turn.completed", usage: { input_tokens: 100, cached_input_tokens: 60, output_tokens: 5 } },
    ].map((event) => JSON.stringify(event)));
    const claude = readClaude([
        { type: "system", session_id: "t1" },
        { type: "assistant", message: { content: [{ type: "tool_use", id: "1", name: "mcp__fantasmai__get_account", input: {} }, { type: "tool_use", id: "2", name: "mcp__fantasmai__generate_image", input: { prompt: "x" } }] } },
        { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "1", content: "ok" }, { type: "tool_result", tool_use_id: "2", is_error: true, content: [{ type: "text", text: "no" }] }] } },
        { type: "result", session_id: "t1", result: "Done", usage: { input_tokens: 30, cache_creation_input_tokens: 10, output_tokens: 5 } },
    ].map((event) => JSON.stringify(event)));
    const same = { id: "t1", text: "Done", calls: [{ server: "fantasmai", tool: "get_account", input: {}, ok: true }, { server: "fantasmai", tool: "generate_image", input: { prompt: "x" }, ok: false, error: "no" }], tokens: 45 };
    assert.deepEqual(codex, same);
    assert.deepEqual(claude, same);
});
