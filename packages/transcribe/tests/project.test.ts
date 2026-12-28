import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClippingContent } from "@fantasmai/contracts";
import { mergedProject } from "../src/project.ts";

const line = (text: string, index: number) => ({ text, startSec: index * 10, endSec: index * 10 + 9 });
const base: ClippingContent = {
    title: "Talk", durationSec: 30, language: "en", quality: "fast", createdAt: "2026-12-01T10:00:00.000Z", sentences: ["one", "two", "three"].map(line),
    clips: [{ id: "a", startSec: 0, endSec: 9, title: "A" }, { id: "b", startSec: 10, endSec: 19, title: "B" }],
};
const withLine = (project: ClippingContent, index: number, text: string): ClippingContent => ({ ...project, sentences: project.sentences.map((item, at) => (at === index ? { ...item, text } : item)) });

test("two devices' changes both stay, and where they meet mine does", () => {
    const theirs = withLine({ ...base, title: "Their talk", clips: [{ ...base.clips[0]!, title: "Theirs", reason: "why" }, base.clips[1]!, { id: "c", startSec: 20, endSec: 29, title: "C" }] }, 0, "uno");
    const mine = withLine({ ...base, clips: [{ ...base.clips[0]!, title: "Mine" }, { ...base.clips[1]!, endSec: 29 }] }, 2, "tres");
    const merged = mergedProject(theirs, base, mine);
    assert.equal(merged.title, "Their talk");
    assert.deepEqual(merged.sentences.map(({ text }) => text), ["uno", "two", "tres"]);
    assert.deepEqual(merged.clips.map(({ id, title, endSec, reason }) => [id, title, endSec, reason]), [["a", "Mine", 9, "why"], ["b", "B", 29, undefined], ["c", "C", 29, undefined]]);
});

test("a clip removed on one side goes, unless the other changed it", () => {
    const gone = { ...base, clips: [base.clips[0]!] }, retitled = { ...base, clips: [base.clips[0]!, { ...base.clips[1]!, title: "Better" }] };
    assert.deepEqual(mergedProject(gone, base, base).clips.map(({ id }) => id), ["a"]);
    assert.deepEqual(mergedProject(base, base, gone).clips.map(({ id }) => id), ["a"]);
    assert.deepEqual(mergedProject(gone, base, retitled).clips.map(({ title }) => title), ["A", "Better"]);
});

test("lines heard again on one side replace the others", () => {
    const again = { ...base, sentences: ["one two", "three"].map(line) };
    assert.equal(mergedProject(again, base, base).sentences.length, 2);
    assert.equal(mergedProject(base, base, again).sentences.length, 2);
    assert.deepEqual(mergedProject(base, base, base), base);
});
