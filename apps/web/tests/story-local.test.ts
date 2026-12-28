import { test } from "node:test";
import assert from "node:assert/strict";
import { storyCreateRequestSchema, storyScriptRequestSchema, storyShots, storyUpdateRequestSchema } from "@fantasmai/contracts";
import {
    LocalStoryError, TAKES_PER_TARGET, addTake, applyOutline, applyScript, applyShotUpdate, applyShots, applyUpdate, createStory, deriveStory, storyFileIds, summarize,
    localFromServer, renameFiles, updateTake, usedFiles, type LocalStory, type LocalTake, type StoryFiles,
} from "../src/cloud/stories/local-model.ts";

const NOW = "2026-12-15T10:00:00.000Z";
let clock = 0;
const at = () => new Date(Date.parse(NOW) + ++clock * 1000).toISOString();

/** Files by id and kind; anything else is gone. */
function files(entries: Record<string, "image" | "video" | "audio">, lengths: Record<string, number> = {}): StoryFiles {
    return { has: (id, kind) => id in entries && (!kind || entries[id] === kind), durationSec: (id) => lengths[id] };
}

const take = (fields: Partial<LocalTake> & Pick<LocalTake, "target" | "targetId">): LocalTake => ({
    id: `tk_${++clock}`, kind: "image", modelId: "m", prompt: "p", status: "succeeded", credits: 2, createdAt: at(), ...fields,
});

/** A story with one scene of two shots and one character, drafted the way the browser applies drafts. */
function drafted(): LocalStory {
    const story = createStory(storyCreateRequestSchema.parse({ idea: "a fox who wants to touch the moon", targetSec: 60 }), { id: "st_1", now: NOW, locale: "en" });
    const outlined = applyOutline(story, {
        title: "The fox", logline: "A fox reaches for the moon.", credits: 0,
        newCast: [{ id: "ch_fox", name: "Fox", description: "A red fox" }],
        newLocations: [{ id: "lo_hill", name: "Hill", description: "A snowy hill" }],
        scenes: [{ id: "sc_1", title: "Night", summary: "The fox looks up.", targetSec: 60, locationId: "lo_hill" }],
    }, at());
    return applyShots(outlined, "sc_1", [
        { id: "sh_1", description: "The fox on the hill", camera: "wide", durationSec: 6, characterIds: ["ch_fox"], voiceover: "Every night…", transition: "cut" },
        { id: "sh_2", description: "The fox jumps", camera: "close", durationSec: 6, characterIds: ["ch_fox"], transition: "continue" },
    ], at());
}

test("a new story starts at version 1 in the request's language, and drafts fill it like the server's", () => {
    const story = drafted();
    assert.equal(story.version, 3, "the outline and the shots are two edits");
    assert.equal(story.title, "The fox");
    assert.equal(story.step, "script");
    assert.equal(story.contentLocale, "en");
    const read = deriveStory(story);
    assert.deepEqual(storyShots(read).map((shot) => [shot.id, shot.order]), [["sh_1", 0], ["sh_2", 1]]);
    assert.equal(read.scenes[0].locationId, "lo_hill");
    assert.deepEqual(read.batches, []);

    // A second outline keeps the cast, title and logline, and adds only places the story lacks.
    const again = applyOutline(story, {
        title: "Other", logline: "Other", credits: 0, newCast: [{ id: "ch_owl", name: "Owl", description: "" }],
        newLocations: [], scenes: [{ id: "sc_2", title: "Dawn", summary: "", targetSec: 30 }],
    }, at());
    assert.deepEqual(again.cast.map((character) => character.id), ["ch_fox"]);
    assert.equal(again.title, "The fox");
    assert.deepEqual(again.scenes.map((scene) => scene.id), ["sc_2"]);
    assert.throws(() => applyShots(story, "sc_nope", [], at()), (error: unknown) => error instanceof LocalStoryError && error.code === "NOT_FOUND");
});

test("a shot's keyframe is the one picked while its file exists, else the newest made; a new keyframe lets go of a picked clip", () => {
    let story = drafted();
    story = addTake(story, take({ target: "shot", targetId: "sh_1", assetId: "kf_old" }));
    story = addTake(story, take({ target: "shot", targetId: "sh_1", assetId: "kf_new" }));
    story = addTake(story, take({ target: "shot", targetId: "sh_1", status: "running", assetId: undefined, jobId: "job_1" }));
    const all = files({ kf_old: "image", kf_new: "image", clip_a: "video", clip_b: "video" }, { clip_b: 5 });
    let shot = storyShots(deriveStory(story, all))[0];
    assert.equal(shot.keyframeAssetId, "kf_new", "the newest finished one");
    assert.deepEqual(shot.takes.map((item) => [item.status, item.selected]), [["running", false], ["succeeded", true], ["succeeded", false]]);
    assert.equal(story.version, 3, "takes don't change the version");

    story = applyShotUpdate(story, "sh_1", { keyframeAssetId: "kf_old" }, all, at());
    assert.equal(story.version, 4);
    assert.equal(storyShots(deriveStory(story, all))[0].keyframeAssetId, "kf_old");
    // Its file gone: back to the newest one, and the take of the deleted file drops out.
    shot = storyShots(deriveStory(story, files({ kf_new: "image" })))[0];
    assert.equal(shot.keyframeAssetId, "kf_new");
    assert.equal(shot.takes.length, 2);

    // A clip made from the keyframe in use is the shot's clip; a picked clip wins until another keyframe is picked.
    story = addTake(story, take({ target: "clip", targetId: "sh_1", kind: "video", assetId: "clip_a", firstFrame: "kf_old", durationSec: 6 }));
    shot = storyShots(deriveStory(story, all))[0];
    assert.deepEqual([shot.clipAssetId, shot.clipSec], ["clip_a", 6]);
    story = applyShotUpdate(story, "sh_1", { clipAssetId: "clip_b" }, all, at());
    shot = storyShots(deriveStory(story, all))[0];
    assert.deepEqual([shot.clipAssetId, shot.clipSec], ["clip_b", 5], "a picked file's length comes from the files");
    story = applyShotUpdate(story, "sh_1", { keyframeAssetId: "kf_new" }, all, at());
    shot = storyShots(deriveStory(story, all))[0];
    assert.equal(shot.clipAssetId, undefined, "clip_a started from another keyframe, and the pick was let go");

    assert.throws(() => applyShotUpdate(story, "sh_1", { keyframeAssetId: "clip_a" }, all, at()),
        (error: unknown) => error instanceof LocalStoryError && error.code === "VALIDATION_FAILED" && Boolean(error.fields?.keyframeAssetId));
});

test("a voice line is the newest reading of the line as it is now, in the voice it should have now", () => {
    let story = drafted();
    story = addTake(story, take({ target: "voice", targetId: "sh_1", kind: "audio", assetId: "v_1", prompt: "Every night…", voice: "calm-woman", durationSec: 2 }));
    const all = files({ v_1: "audio", v_2: "audio" });
    assert.deepEqual([storyShots(deriveStory(story, all))[0].voiceAssetId, storyShots(deriveStory(story, all))[0].voiceSec], ["v_1", 2]);
    story = applyUpdate(story, storyUpdateRequestSchema.parse({ version: story.version, style: { ...story.style, voice: "deep-man" } }), all, at());
    assert.equal(storyShots(deriveStory(story, all))[0].voiceAssetId, undefined, "another voice needs another reading");
    story = applyUpdate(story, storyUpdateRequestSchema.parse({ version: story.version, style: { ...story.style, voice: "calm-woman" } }), all, at());
    assert.equal(storyShots(deriveStory(story, all))[0].voiceAssetId, "v_1", "changing back uses the old one");
});

test("a trim belongs to the clip it was set on; hidden shots and transitions are kept through script edits", () => {
    let story = drafted();
    story = addTake(story, take({ target: "shot", targetId: "sh_1", assetId: "kf" }));
    story = addTake(story, take({ target: "clip", targetId: "sh_1", kind: "video", assetId: "clip_a", firstFrame: "kf", durationSec: 6 }));
    const all = files({ kf: "image", clip_a: "video", clip_b: "video" }, { clip_b: 4 });
    story = applyShotUpdate(story, "sh_1", { clipTrim: { startSec: 1, endSec: 9 }, hidden: true, transition: "crossfade" }, all, at());
    let shot = storyShots(deriveStory(story, all))[0];
    assert.deepEqual(shot.clipTrim, { startSec: 1, endSec: 6 }, "cut to the clip's length");
    assert.equal(shot.hidden, true);
    assert.throws(() => applyShotUpdate(story, "sh_1", { clipTrim: { startSec: 5.8, endSec: 9 } }, all, at()), (error: unknown) => (error as LocalStoryError).fields?.clipTrim?.[0] === "past_end");

    // The script is saved again: the shot keeps its trim and is still left out; its text changes.
    const read = deriveStory(story, all);
    story = applyScript(story, storyScriptRequestSchema.parse({
        version: story.version,
        scenes: read.scenes.map((scene) => ({ ...scene, shots: scene.shots.map((item) => ({ ...item, description: `${item.description}!` })) })),
    }), all, at());
    shot = storyShots(deriveStory(story, all))[0];
    assert.deepEqual([shot.description, shot.hidden, shot.clipTrim?.endSec, shot.transition], ["The fox on the hill!", true, 6, "crossfade"]);

    story = applyShotUpdate(story, "sh_1", { clipAssetId: "clip_b" }, all, at());
    assert.equal(storyShots(deriveStory(story, all))[0].clipTrim, undefined, "another clip plays whole");
});

test("script saves keep known ids, give new ones, and check reference images", () => {
    const story = drafted();
    const all = files({ ref: "image", song: "audio" });
    const saved = applyScript(story, storyScriptRequestSchema.parse({
        version: story.version,
        locations: [{ id: "lo_hill", name: "Hill", description: "A snowy hill" }, { id: "temp-1", name: "Den", description: "Under an oak" }],
        scenes: [
            { id: "sc_1", title: "Night", locationId: "temp-1", shots: [{ id: "sh_2", description: "The fox jumps", durationSec: 6, characterIds: ["ch_fox", "ch_ghost"] }] },
            { title: "Dawn", shots: [{ description: "Sunrise", durationSec: 4 }] },
        ],
    }), all, at());
    const read = deriveStory(saved, all);
    const den = read.locations.find((location) => location.name === "Den")!;
    assert.ok(den.id.startsWith("lo_") && den.id !== "temp-1");
    assert.equal(read.scenes[0].locationId, den.id, "a scene may name a place sent with it");
    assert.deepEqual(read.scenes[0].shots.map((shot) => [shot.id, shot.characterIds]), [["sh_2", ["ch_fox"]]], "sh_1 left out is deleted; unknown cast drops out");
    assert.ok(read.scenes[1].id.startsWith("sc_") && read.scenes[1].shots[0].id.startsWith("sh_"));

    assert.throws(() => applyUpdate(story, storyUpdateRequestSchema.parse({ version: story.version, style: { ...story.style, refAssetIds: ["missing"] } }), all, at()),
        (error: unknown) => (error as LocalStoryError).fields?.["style.refAssetIds"]?.[0] === "not_found");
    assert.throws(() => applyUpdate(story, storyUpdateRequestSchema.parse({ version: story.version, style: { ...story.style, musicAssetId: "ref" } }), all, at()),
        (error: unknown) => Boolean((error as LocalStoryError).fields?.["style.musicAssetId"]));
    const withMusic = applyUpdate(story, storyUpdateRequestSchema.parse({ version: story.version, style: { ...story.style, musicAssetId: "song" }, cast: [{ id: "ch_fox", name: "Fox", refAssetIds: ["ref"], locked: true }] }), all, at());
    assert.equal(deriveStory(withMusic, all).style.musicAssetId, "song");
    // A logo that came with a story of the account stays with it, and drops out with its file.
    const withLogo = applyUpdate(story, storyUpdateRequestSchema.parse({ version: story.version, style: { ...story.style, logoAssetId: "ref", watermark: "@tides" } }), all, at());
    assert.deepEqual([deriveStory(withLogo, all).style.logoAssetId, deriveStory(withLogo, all).style.watermark, deriveStory(withLogo, files({ song: "audio" })).style.logoAssetId], ["ref", "@tides", undefined]);
    assert.ok(storyFileIds(withLogo).includes("ref"));
    assert.throws(() => applyUpdate(story, storyUpdateRequestSchema.parse({ version: story.version, style: { ...story.style, logoAssetId: "song" } }), all, at()),
        (error: unknown) => Boolean((error as LocalStoryError).fields?.["style.logoAssetId"]));
    assert.equal(deriveStory(withMusic, files({ ref: "image" })).style.musicAssetId, undefined, "deleted music drops out");
    assert.deepEqual(deriveStory(withMusic, all).cast[0].refAssetIds, ["ref"]);
    assert.equal(deriveStory(withMusic, all).cast[0].locked, true);
});

test("sheets are selected while they are reference images; spent credits add up as takes finish; old takes are let go", () => {
    let story = drafted();
    const sheet = take({ target: "character", targetId: "ch_fox", status: "running", assetId: undefined, jobId: "job_s" });
    story = addTake(story, sheet);
    story = updateTake(story, sheet.id, { status: "succeeded", assetId: "sheet", jobId: undefined, credits: 4 }, { charged: 4 });
    story = applyUpdate(story, storyUpdateRequestSchema.parse({ version: story.version, cast: [{ id: "ch_fox", name: "Fox", refAssetIds: ["sheet"] }] }), files({ sheet: "image" }), at());
    const read = deriveStory(story, files({ sheet: "image" }));
    assert.deepEqual(read.cast[0].takes.map((item) => [item.assetId, item.selected]), [["sheet", true]]);
    assert.equal(read.spentCredits, 4);

    for (let index = 0; index < TAKES_PER_TARGET * 3; index++) story = addTake(story, take({ target: "shot", targetId: "sh_2", assetId: `k${index}` }));
    story = addTake(story, take({ target: "shot", targetId: "sh_2", status: "running", assetId: undefined, jobId: "job_k" }));
    assert.equal(story.takes.filter((item) => item.target === "shot").length, TAKES_PER_TARGET * 2 + 1, "finished ones beyond twice what is shown go; a running one stays");
    assert.equal(storyShots(deriveStory(story))[1].takes.length, TAKES_PER_TARGET);
    assert.ok(storyFileIds(story).includes("sheet"));

    const row = summarize(story, files({ sheet: "image", k35: "image" }));
    assert.deepEqual([row.sceneCount, row.shotCount, row.durationSec, row.coverAssetId], [1, 2, 12, "k35"]);
});

test("the animatic and the render are the newest of each", () => {
    let story = drafted();
    story = addTake(story, take({ target: "animatic", targetId: story.id, kind: "video", assetId: "a1" }));
    story = addTake(story, take({ target: "animatic", targetId: story.id, kind: "video", status: "running", assetId: undefined, jobId: "job_a" }));
    const read = deriveStory(story);
    assert.equal(read.animatic?.status, "running");
    assert.equal(read.animatic?.selected, true);
    assert.equal(read.render, undefined);
});

test("a phone story is copied with the files it uses, reading the same here", () => {
    // A story as the server returns it: built from a local one, with server file ids.
    let source = drafted();
    source = addTake(source, take({ target: "shot", targetId: "sh_1", assetId: "a_kf" }));
    source = addTake(source, take({ target: "shot", targetId: "sh_1", assetId: "a_kf_unused" }));
    source = addTake(source, take({ target: "voice", targetId: "sh_1", kind: "audio", assetId: "a_line", prompt: "Every night…", voice: "calm-woman", durationSec: 2 }));
    source = addTake(source, take({ target: "clip", targetId: "sh_1", kind: "video", assetId: "a_clip", firstFrame: "a_kf_unused", durationSec: 6 }));
    source = addTake(source, take({ target: "render", targetId: source.id, kind: "video", assetId: "a_render" }));
    const server = files({ a_kf: "image", a_kf_unused: "image", a_line: "audio", a_clip: "video", a_render: "video", a_song: "audio" });
    source = applyShotUpdate(source, "sh_1", { keyframeAssetId: "a_kf_unused", clipAssetId: "a_clip", clipTrim: { startSec: 1, endSec: 5 } }, server, at());
    source = applyUpdate(source, storyUpdateRequestSchema.parse({ version: source.version, style: { ...source.style, musicAssetId: "a_song" } }), server, at());
    const phone = { ...deriveStory(source, server), spentCredits: 9 };

    const used = usedFiles(phone);
    assert.deepEqual(used.sort(), ["a_clip", "a_kf_unused", "a_line", "a_render", "a_song"], "the files in use, not every take");
    const copies = new Map(used.filter((id) => id !== "a_render").map((id) => [id, `local_${id}`]));
    const copy = localFromServer(phone, copies, { id: "st_copy", now: NOW });
    const here = files(Object.fromEntries([...copies.values()].map((id) => [id, id.includes("song") || id.includes("line") ? "audio" : id.includes("clip") ? "video" : "image"])) as Record<string, "image" | "video" | "audio">);
    const read = deriveStory(copy, here);
    const shot = storyShots(read)[0];
    assert.deepEqual([shot.keyframeAssetId, shot.voiceAssetId, shot.voiceSec, shot.clipAssetId, shot.clipSec], ["local_a_kf_unused", "local_a_line", 2, "local_a_clip", 6]);
    assert.deepEqual(shot.clipTrim, { startSec: 1, endSec: 5 });
    assert.equal(read.style.musicAssetId, "local_a_song");
    assert.equal(read.render, undefined, "a file that wasn't copied drops out");
    assert.deepEqual([copy.id, copy.importedFrom, copy.version, read.spentCredits], ["st_copy", "st_1", 1, 9]);
    assert.deepEqual(storyShots(read).map((item) => item.id), ["sh_1", "sh_2"]);
});

test("a story restored from a backup names the files it got here; unfinished takes stay behind", () => {
    let doc = drafted();
    doc = addTake(doc, take({ target: "shot", targetId: "sh_1", assetId: "kf_1" }));
    doc = addTake(doc, take({ target: "clip", targetId: "sh_1", kind: "video", assetId: "clip_1", firstFrame: "kf_1", durationSec: 6 }));
    doc = addTake(doc, take({ target: "shot", targetId: "sh_2", status: "running", jobId: "job_9", assetId: undefined }));
    doc = applyShotUpdate(doc, "sh_1", { clipTrim: { startSec: 0.5, endSec: 4 } }, files({ kf_1: "image", clip_1: "video" }), at());
    const restored = renameFiles(doc, new Map([["kf_1", "new_kf"], ["clip_1", "new_clip"]]), { id: "st_again", now: NOW });
    assert.equal(restored.id, "st_again");
    assert.equal(restored.takes.length, 2, "the running take stays behind");
    assert.ok(restored.takes.every((item) => item.jobId === undefined));
    const shot = storyShots(deriveStory(restored, files({ new_kf: "image", new_clip: "video" })))[0];
    assert.deepEqual([shot.keyframeAssetId, shot.clipAssetId, shot.clipSec], ["new_kf", "new_clip", 6]);
    assert.deepEqual(shot.clipTrim, { startSec: 0.5, endSec: 4 });
});
