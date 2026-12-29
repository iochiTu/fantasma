import assert from "node:assert/strict";
import { test } from "node:test";
import { storyCreateRequestSchema, storyScriptRequestSchema } from "@fantasmai/contracts";
import { planStory, undoneStory, withFiles, withOldTakes } from "../src/cloud/app-link/story-edits";
import { addTake, applyScript, applyShotUpdate, createStory, deriveStory, type LocalStory, type LocalTake } from "../src/cloud/stories/local-model";

const NOW = "2026-12-15T10:00:00.000Z", FILES = { has: () => true };
let clock = 0;
const take = (fields: Partial<LocalTake> & Pick<LocalTake, "target" | "targetId">): LocalTake => ({ id: `tk_${++clock}`, kind: "image", modelId: "m", prompt: "p", status: "succeeded", credits: 2, createdAt: new Date(Date.parse(NOW) + clock * 1000).toISOString(), ...fields });
const shot = (id: string, description: string, more = {}) => ({ id, description, camera: "", durationSec: 5, characterIds: [], ...more });
const script = (doc: LocalStory, shots: ReturnType<typeof shot>[]) => applyScript(doc, storyScriptRequestSchema.parse({ version: doc.version, scenes: [{ id: doc.scenes[0]?.id, title: "One", summary: "", shots }] }), FILES, NOW);
function written() {
    const doc = script(createStory(storyCreateRequestSchema.parse({ idea: "a tea house" }), { id: "st_1", now: NOW, locale: "en" }), [{ ...shot("", "A door"), id: undefined as never }, { ...shot("", "A cup", { voiceover: "Warm." }), id: undefined as never }]);
    return { doc, ids: doc.scenes[0]!.shots.map(({ id }) => id) as [string, string] };
}

test("file ids are renamed wherever a story names files, with the place for a refusal", async () => {
    const places: string[] = [];
    const renamed = await withFiles({ style: { refAssetIds: ["file/a"], musicAssetId: "file/m" }, cast: [{ id: "c", refAssetIds: ["a_1"] }], keyframeAssetId: "file/k", clipTrim: null }, (id, field, kind) => { places.push(`${field} ${kind}`); return id.replace("file/", ""); });
    assert.deepEqual(renamed, { style: { refAssetIds: ["a"], musicAssetId: "m" }, cast: [{ id: "c", refAssetIds: ["a_1"] }], keyframeAssetId: "k", clipTrim: null });
    assert.deepEqual(places.sort(), ["cast.0.refAssetIds.0 image", "keyframeAssetId image", "style.musicAssetId audio", "style.refAssetIds.0 image"]);
});

test("everything missing is made in order, and one shot can be made again by itself", () => {
    const { doc, ids: [door, cup] } = written();
    const all = planStory(deriveStory(doc, FILES), undefined, undefined);
    assert.deepEqual(all.jobs.map(({ id, after }) => [id, after]), [[`${door}:pictures`, undefined], [`${door}:clips`, `${door}:pictures`], [`${cup}:pictures`, `${door}:pictures`], [`${cup}:voices`, undefined], [`${cup}:clips`, `${cup}:pictures`]]);
    assert.equal(all.video, true);
    assert.equal(all.jobs.find(({ id }) => id === `${cup}:pictures`)!.anyway, true, "it follows the scene's first picture, and is drawn without it too");
    let made = doc;
    for (const id of [door, cup]) made = addTake(addTake(made, take({ target: "shot", targetId: id, assetId: `k-${id}` })), take({ target: "clip", targetId: id, kind: "video", assetId: `c-${id}`, firstFrame: `k-${id}` }));
    made = addTake(made, take({ target: "voice", targetId: cup, kind: "audio", assetId: "v", prompt: "Warm.", voice: "calm-woman" }));
    assert.deepEqual(planStory(deriveStory(made, FILES), undefined, undefined).jobs, []);
    assert.deepEqual(planStory(deriveStory(made, FILES), [cup], undefined).jobs.map(({ id, after }) => [id, after]), [[`${cup}:pictures`, undefined], [`${cup}:clips`, `${cup}:pictures`]]);
    assert.equal(planStory(deriveStory(made, FILES), [door, cup], ["pictures"]).jobs[1]!.after, `${door}:pictures`, "both again: the second follows the new first");
    assert.deepEqual(planStory(deriveStory(doc, FILES), undefined, ["pictures", "video"]).jobs.map(({ kind }) => kind), ["pictures", "pictures"]);
});

test("a shot that goes on from the one before waits for its clip and needs no picture", () => {
    const { doc, ids: [door, cup] } = written();
    const on = deriveStory(applyShotUpdate(doc, cup, { transition: "continue" }, FILES, NOW), FILES);
    assert.deepEqual(planStory(on, undefined, ["pictures", "clips"]).jobs.map(({ id, after }) => [id, after]), [[`${door}:pictures`, undefined], [`${door}:clips`, `${door}:pictures`], [`${cup}:clips`, `${door}:clips`]]);
    assert.deepEqual(planStory(on, undefined, ["pictures"]).jobs.map(({ id }) => id), [`${door}:pictures`, `${cup}:pictures`]);
});

test("undo brings back a removed shot with what was made for it, and the user's words stay", () => {
    const { doc, ids: [door, cup] } = written(), before = addTake(doc, take({ target: "shot", targetId: cup, assetId: "k" }));
    const after = script(before, [shot(door, "A red door")]);
    assert.equal(after.takes.length, 0);
    const back = undoneStory(before, after, after);
    assert.deepEqual([back.scenes[0]!.shots.map(({ id }) => id), back.scenes[0]!.shots[0]!.description, back.takes.length], [[door, cup], "A door", 1]);
    assert.ok(back.version > after.version);
    const now = script(after, [shot(door, "My own door")]);
    assert.equal(undoneStory(before, after, now).scenes[0]!.shots[0]!.description, "My own door");
});

test("a shot made again goes back to its old picture and clip, unless the user picked another since", () => {
    const { doc, ids: [door] } = written();
    const now = applyShotUpdate(applyShotUpdate(doc, door, { keyframeAssetId: "k2" }, FILES, NOW), door, { clipAssetId: "c2" }, FILES, NOW);
    const was = new Map([[door, { picture: "k1", clip: "c1" }]]), made = new Map([[door, { picture: "k2", clip: "c2" }]]);
    const back = withOldTakes(now, was, made, new Map()).scenes[0]!.shots[0]!;
    assert.deepEqual([back.keyframeAssetId, back.clipAssetId], ["k1", "c1"]);
    const picked = applyShotUpdate(now, door, { clipAssetId: "mine" }, FILES, NOW);
    assert.equal(withOldTakes(picked, was, made, new Map()).scenes[0]!.shots[0]!.clipAssetId, "mine");
});
