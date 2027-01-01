import assert from "node:assert/strict";
import { test } from "node:test";
import type { StorySummary, VideoSummary } from "@fantasmai/contracts";
import { canCopy, chosenProjects, mergeProjects, onlyHere, type Project, type Sources } from "../src/cloud/projects/merge";
import type { ShortProject } from "../src/cloud/shorts/store";
import type { LocalStory } from "../src/cloud/stories/local-model";
import type { Transcript } from "../src/cloud/transcripts/store";

const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}T10:00:00.000Z`;
const video = (n: number, more: Partial<VideoSummary> = {}) => ({ id: `pv_${n}`, storyId: `st_${n}`, title: `Video ${n}`, status: "done", marks: {}, createdAt: day(n), updatedAt: day(n), finished: true, number: 1, ...more }) as VideoSummary;
const story = (id: string, n: number, more: Partial<StorySummary> = {}) => ({ id, title: `Story ${id}`, idea: "", format: "story", updatedAt: day(n), ...more }) as StorySummary;
const short = (id: string, n: number, more: Partial<ShortProject> = {}) => ({ id, title: `Short ${id}`, topic: "", shots: [], renders: [], updatedAt: day(n), ...more }) as unknown as ShortProject;
const local = (id: string, n: number, more: Partial<LocalStory> = {}) => ({ id, title: `Local ${id}`, idea: "", scenes: [], takes: [], updatedAt: day(n), ...more }) as unknown as LocalStory;
const transcript = (id: string, n: number, more: Partial<Transcript> = {}) => ({ id, title: `Talk ${id}`, kind: "video", updatedAt: day(n), ...more }) as Transcript;
const merge = (more: Partial<Sources> = {}) => mergeProjects({ shorts: [], local: [], transcripts: [], canvases: [], talks: [], ...more });
const row = (rows: Project[], key: string) => { const found = rows.find((one) => one.key === key); assert.ok(found, key); return found; };

test("one of every kind is listed, the newest first, with the page that opens it", () => {
    const rows = merge({
        videos: [video(1)], stories: [story("st_1", 1), story("st_a", 2)], shorts: [short("s1", 3)], local: [local("l1", 4)],
        transcripts: [transcript("t1", 5), transcript("t2", 6, { clips: [{ id: "c", startSec: 0, endSec: 9, title: "" }] })],
        canvases: [{ id: "c1", title: "Board", updatedAt: day(7) }], talks: [{ id: "record:9", title: "A cat", count: 2, updatedAt: Date.parse(day(8)) }],
    });
    assert.deepEqual(rows.map(({ kind, path }) => [kind, path]), [
        ["pictures", "/create?session=record%3A9"], ["canvas", "/canvas/c1"], ["clips", "/clipping/t2"], ["transcript", "/transcripts/t1"], ["story", "/stories/l1"], ["short", "/shorts/s1"], ["story", "/made/st_a"], ["video", "/made/st_1"],
    ]);
    assert.equal(onlyHere(rows), 6);
});

test("the versions of a video are one row, and the one that waits for an answer is shown", () => {
    const versions = [video(3, { versionOf: "pv_1", number: 3 }), video(2, { versionOf: "pv_1", number: 2, status: "planned" }), video(1)];
    const [one, ...others] = merge({ videos: versions, stories: [] });
    assert.equal(others.length, 0);
    assert.deepEqual([one!.versions, one!.state, one!.path, one!.parts.length], [3, "plan", "/made/st_2", 3]);
    assert.equal(merge({ videos: versions.filter(({ status }) => status === "done"), stories: [] })[0]!.path, "/made/st_3");
});

test("a project in the account and in this browser is one row; a second copy is still listed", () => {
    const rows = merge({ videos: [video(1)], stories: [story("st_1", 1), story("st_a", 2)], shorts: [short("new", 5, { cloudStoryId: "st_a" }), short("old", 3, { cloudStoryId: "st_a" })], local: [local("l", 4, { importedFrom: "st_1" })] });
    assert.deepEqual(rows.map(({ key, account, browser }) => [key, account, browser]), [["st_a", true, true], ["pv_1", true, true], ["old", true, true]]);
    assert.equal(row(rows, "st_a").path, "/shorts/new");
    assert.equal(row(rows, "pv_1").editor, "/stories/l");
    assert.deepEqual(row(rows, "st_a").parts, [{ in: "short", id: "new" }, { in: "account", id: "st_a" }]);
    assert.equal(onlyHere(rows), 0);
});

test("a copy whose original was deleted is only in this browser, but not while the account is unknown", () => {
    const shorts = [short("s", 1, { cloudStoryId: "st_gone" })];
    assert.equal(merge({ videos: [], stories: [], shorts })[0]!.account, false);
    assert.equal(merge({ shorts })[0]!.account, true, "nothing is said to be lost before the account was read");
});

test("states, filters and search", () => {
    const rows = merge({
        videos: [video(1, { title: "Café opening", marks: { posted: [{ platform: "tiktok", at: day(2) }] } } as Partial<VideoSummary>), video(2, { status: "waiting" }), video(3, { status: "writing" }), video(4, { status: "planned" }), video(5, { status: "failed" })],
        stories: [], shorts: [short("done", 6, { renders: [{ assetId: "a" }] as ShortProject["renders"] }), short("begun", 7)],
    });
    const keys = (filter: Parameters<typeof chosenProjects>[1]["filter"], words = "") => chosenProjects(rows, { filter, words }).map(({ key }) => key);
    assert.deepEqual(keys("needs"), ["pv_4", "pv_2"]);
    assert.deepEqual(keys("making"), ["pv_3"]);
    assert.deepEqual(keys("finished"), ["done", "pv_1"], "a posted video is finished too");
    assert.deepEqual(keys("posted"), ["pv_1"]);
    assert.deepEqual(keys("all", "opening cafe"), ["pv_1"]);
    assert.deepEqual(chosenProjects(rows, { filter: "all", kind: "short", words: "" }).map(({ key }) => key), ["begun", "done"]);
    assert.deepEqual(rows.filter(canCopy).map(({ key }) => key), ["begun", "done"]);
});
