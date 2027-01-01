import assert from "node:assert/strict";
import test from "node:test";
import { madeAddress, madeIdSchema, storyRecordSchema, type Asset, type GenerationJob, type StoryRecord } from "@fantasmai/contracts";
import { fileName, linksUntil, madeOfJob, madeOfStory } from "../src/cloud/made/made";

const at = "2026-12-28T10:00:00.000Z", now = Date.parse(at);
const asset = (id: string, kind: Asset["kind"] = "image", more: Partial<Asset> = {}): Asset => ({ id, kind, contentType: kind === "video" ? "video/mp4" : "image/png", url: `https://files.example/${id}`, urlExpiresAt: at, bytes: 1, source: "generated", parentAssetIds: [], createdAt: at, ...more });
const job = (more: Partial<GenerationJob>) => ({ id: "job_1", kind: "image", status: "succeeded", modelId: "m", prompt: "", heldCredits: 0, progress: { done: 1, total: 1 }, results: [], parentAssetIds: [], createdAt: at, updatedAt: at, ...more }) as GenerationJob;
const take = (status: string, assetId?: string, more = {}) => ({ id: "tk_1", jobId: "job_1", status, assetId, createdAt: at, ...more });
const story = (more: Record<string, unknown> = {}, shot: Record<string, unknown> = {}): StoryRecord => ({
    id: "st_1", title: "Salt", idea: "The sea", updatedAt: at, batches: [], assets: { a_p: asset("a_p"), a_h: asset("a_h"), a_v: asset("a_v", "video") },
    scenes: [{ shots: [{ keyframeAssetId: "a_p", takes: [], voiceTakes: [], clipTakes: [], ...shot }, { keyframeAssetId: "a_h", hidden: true, takes: [], voiceTakes: [], clipTakes: [] }] }], ...more,
}) as unknown as StoryRecord;

test("an address holds one id of something made, and nothing else", () => {
    assert.equal(madeAddress("https://app.example/", "st_1-a"), "https://app.example/made/st_1-a");
    for (const good of ["a_0b-1", "job_x1", "st_9"]) assert.ok(madeIdSchema.safeParse(good).success, good);
    for (const bad of ["", "pv_1", "a_../../me", "a_1?x=1", "story/1", "m_1"]) assert.ok(!madeIdSchema.safeParse(bad).success, bad);
    assert.ok(storyRecordSchema);
});

test("a job shows its results, or why there are none", () => {
    assert.deepEqual(madeOfJob(job({ results: [asset("a_1")] })), { files: [asset("a_1")], pictures: [] });
    assert.deepEqual([madeOfJob(job({ status: "running" })).making, madeOfJob(job({ status: "running" })).note], [true, "making"]);
    assert.deepEqual([madeOfJob(job({ status: "failed" })).note, madeOfJob(job({ status: "canceled" })).note], ["failed", "canceled"]);
    assert.equal(madeOfJob(job({ kind: "render", render: { on: "device" } })).note, "onDevice");
});

test("a story shows its pictures as they are made, and then its video", () => {
    const early = madeOfStory(story(), now + 60_000);
    assert.deepEqual([early.pictures.map(({ id }) => id), early.files, early.making, early.note], [["a_p"], [], true, "making"], "a hidden shot isn't shown");
    const done = madeOfStory(story({ render: take("succeeded", "a_v") }), now + 60_000);
    assert.deepEqual([done.files.map(({ id }) => id), done.making, done.note, done.title], [["a_v"], undefined, undefined, "Salt"]);
    const again = madeOfStory(story({ render: take("succeeded", "a_v") }, { takes: [take("running")] }), now + 60_000);
    assert.deepEqual([again.files.length, again.making, again.note], [1, true, "making"], "the old video stays while a shot is made again");
    assert.equal(madeOfStory(story(), now + 3_600_000).note, "noVideo", "nobody works on it any more");
    assert.equal(madeOfStory(story({ render: take("succeeded", undefined, { renderedOn: "device" }) }), now + 3_600_000).note, "onDevice");
});

test("a story nobody has begun to make isn't being made, and Fantasmai can finish it", () => {
    const bare = { keyframeAssetId: undefined, takes: [], voiceTakes: [], clipTakes: [] };
    const written = madeOfStory(story({ scenes: [{ shots: [bare, bare] }] }), now + 60_000);
    assert.deepEqual([written.making, written.note, written.finish], [undefined, "noVideo", true]);
    assert.equal(madeOfStory(story(), now + 60_000).finish, true, "also with some of its pictures");
    assert.equal(madeOfStory(story({ render: take("succeeded", "a_v") }), now).finish, undefined, "it has its video");
    assert.equal(madeOfStory(story({}, { takes: [take("running")] }), now).finish, undefined, "something is being made");
    assert.equal(madeOfStory(story({ scenes: [] }), now).finish, undefined, "nothing is written");
});

test("links are renewed before they run out, and downloads have safe names", () => {
    assert.equal(linksUntil({ files: [asset("a_1", "image", { urlExpiresAt: "2026-12-28T11:00:00.000Z" })], pictures: [asset("a_2")] }), now);
    assert.equal(fileName(asset("a_1", "video"), "Salt: why / how?"), "Salt why how.mp4");
    assert.equal(fileName(asset("a_1", "image", { contentType: "image/jpeg", prompt: "../a red\nbike" })), ".. a red bike.jpg");
    assert.equal(fileName(asset("a_1")), "Fantasmai.png");
});
