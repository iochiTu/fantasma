import assert from "node:assert/strict";
import { test } from "node:test";
import { appCommandInputs } from "@fantasmai/contracts";
import { CommandProblem } from "../src/cloud/app-link/problem";
import { ownFootage } from "../src/cloud/shorts/footage";
import { editShort, missingIn, undoneShort, viewShort, withOldPictures, type ShortEditTools, type ShortFile } from "../src/cloud/app-link/short-edits";
import { recordShotMedia } from "../src/cloud/shorts/shot-takes";
import { makeShortProject, type ShortProject } from "../src/cloud/shorts/store";

const FILES: ShortFile[] = [{ id: "mine", kind: "video", title: "Mine", durationSec: 12 }, { id: "photo", kind: "image", title: "Photo" }, { id: "song", kind: "audio", title: "Song" }];
const tools: ShortEditTools = { files: new Map(FILES.map((file) => [`file/${file.id}`, file])), music: { id: "built-in", kind: "audio", title: "Upbeat" } };
const edit = (project: ShortProject, input: Record<string, unknown>) => { const { id: _, ...rest } = appCommandInputs.edit_short.parse({ id: "short/x", ...input }); return editShort(project, rest, tools); };
const problem = (issue: string, field: string) => (error: unknown) => error instanceof CommandProblem && error.issue === issue && error.field === field;
const facts = (running = false) => ({ file: (id: string) => (id === "gone" ? undefined : { durationSec: 5 }), running, pictureCredits: () => 10, lineCredits: () => 1 });

const start = () => edit(makeShortProject("en"), { title: "Tea", shots: [{ shows: "A cup of tea", says: "Stop drinking cold tea." }, { shows: "Steam rises", picture: "still", seconds: 3 }] });
/** With a clip and a still made. */
const made = () => { const project = start(); return { ...project, shots: project.shots.map((shot, index) => recordShotMedia(shot, { ...shot, localAssetId: `m${index + 1}`, visualStatus: "done" })) }; };

test("shots are written, changed, added and removed by id, and nothing else moves", () => {
    const project = start(), [first, second] = project.shots;
    assert.deepEqual([first!.visualKind, second!.visualKind, second!.durationSec, project.scriptMode], [project.visualSource === "ai-image" ? "image" : "video", "image", 3, "manual"]);
    const next = edit(project, { shots: [{ id: second!.id, says: "Do this." }, { shows: "A smile" }], captions: "karaoke", voice: "friendly-man", music: "upbeat" });
    assert.equal(next.shots[0], first, "a shot that isn't named is the same");
    assert.deepEqual([next.shots.length, next.shots[1]!.caption, next.shots[2]!.prompt, next.bgm?.assetId, next.captionsEnabled], [3, "Do this.", "A smile", "built-in", true]);
    assert.equal(edit(next, { removeShots: [first!.id] }).shots.length, 2);
    assert.deepEqual(edit(next, { mode: "replace_all", shots: [{ id: second!.id }] }).shots.map(({ id }) => id), [second!.id]);
});

test("a wrong edit changes nothing and says where it is wrong", () => {
    const project = start(), { id } = project.shots[0]!;
    assert.throws(() => edit(project, { shots: [{ id: "nope", says: "x" }] }), problem("no_such_shot", "shots.0.id"));
    assert.throws(() => edit(project, { shots: [{ seconds: 4 }] }), problem("missing", "shots.0.shows"));
    assert.throws(() => edit(project, { shots: [{ id, keepSound: true }] }), problem("own_video_only", "shots.0.keepSound"));
    assert.throws(() => edit(project, { shots: [{ id, trim: { startSec: 0, endSec: 2 } }] }), problem("not_a_video", "shots.0.trim"));
    assert.throws(() => edit(project, { shots: [{ id, file: "file/song" }] }), problem("no_such_file", "shots.0.file"));
    assert.throws(() => edit(project, { people: [{ name: "Mia" }] }), problem("missing", "people.0.files"));
});

test("the user's own video goes in a shot, and another take can be picked again", () => {
    const project = made(), { id } = project.shots[0]!;
    const own = edit(project, { shots: [{ id, file: "file/mine", trim: { startSec: 1, endSec: 5 } }] }).shots[0]!;
    assert.deepEqual([own.localAssetId, own.footage?.assetId, own.clipTrim], ["mine", "mine", { startSec: 1, endSec: 5 }]);
    assert.throws(() => edit(project, { shots: [{ id, file: "file/mine", trim: { startSec: 1, endSec: 15 } }] }), problem("past_end", "shots.0.trim"));
    const back = editShort({ ...project, shots: [own, project.shots[1]!] }, { shots: [{ id, file: "file/m1" }] }, { files: new Map([["file/m1", { id: "m1", kind: own.takes!.find((take) => take.assetId === "m1")!.kind as "video", title: "Take" }]]) }).shots[0]!;
    assert.deepEqual([back.localAssetId, ownFootage(back)], ["m1", undefined]);
});

test("reading says what is missing, what failed and what sounds wrong", () => {
    const project = start(), missing = missingIn(project, facts());
    assert.equal(missing.pictures.length + missing.clips.length, 2);
    const view = viewShort({ ...made(), voiceoverEnabled: true }, facts());
    assert.deepEqual(view.missing, { pictures: 0, voices: 1, clips: 0 });
    assert.equal(view.missingCredits.voices, 1);
    assert.equal(view.shots[0]!.file, "file/m1");
    const long = { ...made(), voiceoverEnabled: true };
    long.shots = [{ ...long.shots[0]!, visualKind: "video", voiceLocalAssetId: "v", voiceDurationSec: 9 }];
    assert.match(viewShort(long, facts()).shots[0]!.problem ?? "", /cut off/);
    const failed = { ...project, shots: [{ ...project.shots[0]!, visualStatus: "failed" as const, visualError: "Refused" }] };
    assert.equal(viewShort(failed, facts()).shots[0]!.failed, "Refused");
});

test("undo keeps the user's words, and a shot made again shows its old picture without losing the new one", () => {
    const before = made(), { id } = before.shots[0]!, after = edit(before, { title: "New", shots: [{ id, says: "New line." }, { shows: "Added" }] });
    const now = { ...after, shots: after.shots.map((shot, index) => (index === 1 ? { ...shot, prompt: "The user's" } : shot)) };
    const back = undoneShort(before, after, now);
    assert.deepEqual([back.title, back.shots.map((shot) => shot.caption || shot.prompt)], ["Tea", ["Stop drinking cold tea.", "The user's"]]);

    // The line was read anew for the assistant's words: with the old words the old reading is back.
    const read = { ...before, shots: before.shots.map((shot) => (shot.id === id ? { ...shot, voiceLocalAssetId: "v1", voiceText: shot.caption } : shot)) }, changed = edit(read, { shots: [{ id, says: "New line." }] });
    const heard = { ...changed, shots: changed.shots.map((shot) => (shot.id === id ? { ...shot, voiceLocalAssetId: "v2", voiceText: "New line." } : shot)) };
    assert.deepEqual([undoneShort(read, changed, heard).shots[0]!.voiceLocalAssetId, undoneShort(read, changed, heard).shots[0]!.voiceText], ["v1", "Stop drinking cold tea."]);

    const again = { ...before, shots: before.shots.map((shot) => (shot.id === id ? recordShotMedia(shot, { ...shot, localAssetId: "m9" }) : shot)) };
    const restored = withOldPictures(again, before.shots, new Map([[id, "m9"]])).shots[0]!;
    assert.equal(restored.localAssetId, "m1");
    assert.ok(restored.takes!.some((take) => take.assetId === "m9"));
    const picked = { ...again, shots: again.shots.map((shot) => (shot.id === id ? { ...shot, localAssetId: "own" } : shot)) };
    assert.equal(withOldPictures(picked, before.shots, new Map([[id, "m9"]])).shots[0]!.localAssetId, "own", "the user picked another since");
});
