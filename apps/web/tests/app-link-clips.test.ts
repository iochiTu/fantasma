import assert from "node:assert/strict";
import { test } from "node:test";
import { appCommandInputs } from "@fantasmai/contracts";
import { editClips, lookChange, madeWithAi, readLines, undoneClips, viewClip, viewLook } from "../src/cloud/app-link/clip-edits";
import { CommandProblem } from "../src/cloud/app-link/problem";
import type { Look } from "../src/cloud/clipping/look";
import type { Transcript } from "../src/cloud/transcripts/store";

const LOOK: Look = { aspectRatio: "9:16", framing: "follow", twoPeople: "turns", resolution: "1080p", preset: "viral", hookTitle: "auto", removePauses: false };
const sentences = Array.from({ length: 20 }, (_, index) => ({ text: `Line ${index} about tee`, startSec: index * 10 + 1, endSec: index * 10 + 9 }));
const video = (more: Partial<Transcript> = {}): Transcript => ({ id: "v", title: "Talk", kind: "video", durationSec: 200, language: "en", quality: "fast", sentences, createdAt: "", updatedAt: "", ...more });
let made = 0;
const edit = (from: Transcript, input: Record<string, unknown>) => editClips(from, appCommandInputs.edit_clips.parse({ id: "clips/v", ...input }), { newId: () => `n${++made}`, twoPeople: "turns", hookTitle: true });
const problem = (issue: string, field: string) => (error: unknown) => error instanceof CommandProblem && error.issue === issue && error.field === field;

test("clips are cut on whole sentences, new ones first and in the order given", () => {
    const next = edit(video({ clips: [{ id: "old", startSec: 1, endSec: 9, title: "Old" }] }), { clips: [{ startSec: 22, endSec: 48, title: "A" }, { startSec: 100.5, endSec: 130.5, title: "B", exactTimes: true, why: "Because" }] });
    assert.deepEqual(next.clips!.map(({ title }) => title), ["A", "B", "Old"]);
    const [a, b] = next.clips!;
    assert.ok(a!.startSec <= 21 && a!.startSec > 19 && a!.endSec >= 49 && a!.endSec < 51, `${a!.startSec}-${a!.endSec}`);
    assert.deepEqual([b!.startSec, b!.endSec, b!.reason], [100.5, 130.5, "Because"]);
});

test("a wrong clip is refused with its place", () => {
    for (const [clip, issue, field] of [
        [{ startSec: 1, endSec: 20 }, "missing", "clips.0.title"], [{ startSec: 1, title: "x" }, "missing", "clips.0.endSec"], [{ startSec: 300, endSec: 320, title: "x" }, "past_end", "clips.0.startSec"],
        [{ startSec: 50, endSec: 40, title: "x" }, "too_short", "clips.0.endSec"], [{ id: "none", title: "x" }, "no_such_clip", "clips.0.id"],
    ] as const) assert.throws(() => edit(video(), { clips: [clip] }), problem(issue, field));
    assert.throws(() => edit(video({ durationSec: 2000, sentences: [] }), { clips: [{ startSec: 0, endSec: 400, title: "x" }] }), problem("too_long", "clips.0.endSec"));
    assert.throws(() => edit(video(), { corrections: [{ line: 99, text: "x" }] }), problem("no_such_line", "corrections.0.line"));
});

test("a finished video is forgotten only when its clip no longer looks like it", () => {
    const from = video({ clips: [{ id: "c", startSec: 1, endSec: 29, title: "T", assetId: "file" }, { id: "d", startSec: 101, endSec: 129, title: "D", assetId: "other" }] });
    assert.equal(edit(from, { clips: [{ id: "c", why: "Better words" }] }).clips![0]!.assetId, "file");
    assert.equal(edit(from, { clips: [{ id: "c", title: "New" }] }).clips![0]!.assetId, undefined);
    const fixed = edit(from, { corrections: [{ line: 1, text: "Line 1 about tea" }] });
    assert.deepEqual([fixed.sentences[1]!.text, fixed.corrected, fixed.clips!.map(({ assetId }) => assetId)], ["Line 1 about tea", true, [undefined, "other"]]);
});

test("the speaker or both people are shown for a part or all of a clip", () => {
    const pair = { startSec: 10, endSec: 20, people: [{ path: [[10, 0.2]], y: 0.5, size: 0.7 }, { path: [[10, 0.8]], y: 0.5, size: 0.7 }], turns: [] };
    const clip = { id: "c", startSec: 1, endSec: 29, title: "T", framing: { startSec: 1, endSec: 29, parts: [{ startSec: 1, path: [[1, 0.3]] }], pairs: [pair] } };
    const from = video({ clips: [clip as never] });
    const both = edit(from, { clips: [{ id: "c", shows: "both" }] }).clips![0]!;
    assert.ok(both.framing!.parts.some((part) => part.split && part.startSec === 10));
    assert.ok(edit(from, { clips: [{ id: "c", shows: "whole" }] }).clips![0]!.framing!.parts.every((part) => part.whole));
    assert.throws(() => edit(from, { clips: [{ id: "c", shows: "both", atSec: 5 }] }), problem("no_two_people", "clips.0.shows"));
});

test("a long transcript is read in parts, or by its words", () => {
    const first = readLines(sentences, {}, 200), second = readLines(sentences, { fromSec: first.nextFromSec }, 100_000);
    assert.equal(first.lines.length + second.lines.length, sentences.length);
    assert.match(first.lines[0]!, /^0 \[1-9\] Line 0/);
    assert.deepEqual(readLines(sentences, { find: "LINE 7" }, 1000).lines.length, 1);
});

test("the look has the assistant's names and the page's own", () => {
    const look = { ...LOOK, ...lookChange({ frame: "blur", captions: "off", title: "low" }) };
    assert.deepEqual([look.framing, look.preset, look.hookTitle, look.aspectRatio], ["whole", "off", "low", "9:16"]);
    assert.deepEqual([viewLook(look).frame, viewLook(look).captions, viewLook(look).title], ["blur", "off", "low"]);
    const shown = viewClip(video(), { id: "c", startSec: 1, endSec: 29, title: "T", assetId: "gone" }, LOOK, () => false);
    assert.equal(shown.credits, 3);
});

test("undo takes back clips and words, gives an old video back and keeps what the user changed", () => {
    const before = video({ clips: [{ id: "c", startSec: 1, endSec: 29, title: "T", assetId: "file" }] });
    const after = edit(before, { clips: [{ id: "c", title: "New" }, { startSec: 100, endSec: 130, title: "Added" }], corrections: [{ line: 1, text: "Tea" }] });
    const back = undoneClips(before, after, after);
    assert.deepEqual([back.clips!.map(({ title, assetId }) => [title, assetId]), back.sentences[1]!.text, back.corrected], [[["T", "file"]], "Line 1 about tee", undefined]);
    const now = { ...after, sentences: after.sentences.map((line, index) => (index === 2 ? { ...line, text: "Mine" } : line)), clips: after.clips!.map((clip) => (clip.title === "Added" ? { ...clip, title: "Mine" } : clip)) };
    const kept = undoneClips(before, after, now);
    assert.deepEqual([kept.clips!.map(({ title }) => title), kept.sentences[1]!.text, kept.sentences[2]!.text], [["Mine", "T"], "Line 1 about tee", "Mine"]);
});

test("clips of the user's own footage aren't marked as made with AI", () => {
    const made = [undefined, { durationSec: 65 }, { source: "canvas", nodeId: "n" }, { source: "canvas", nodeId: "n", prompt: "A fox" }, { story: "s", job: "j" }, { serverAssetId: "a" }, { transcriptId: "t", hasAiMedia: false }];
    assert.deepEqual(made.map(madeWithAi), [false, false, false, true, true, true, false]);
});
