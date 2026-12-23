import assert from "node:assert/strict";
import test from "node:test";
import { clipSoundPlays, isOwnScene, keepOwnScenes, ownFootage, voiceReads, withFootage } from "../src/cloud/shorts/footage";
import { recordShotMedia, selectTake } from "../src/cloud/shorts/shot-takes";
import { newShortShot } from "../src/cloud/shorts/store";

const voiced = { voiceoverEnabled: true };
const clip = { assetId: "mine", durationSec: 30.04 };

test("the user's own video keeps its sound among silent AI clips, and the AI voice skips it", () => {
    const mine = { ...withFootage(voiced, newShortShot("video"), clip), caption: "Hi, I'm Ana" };
    assert.deepEqual([mine.durationSec, mine.visualStatus, mine.footage], [30, "done", { assetId: "mine", sound: true }]);
    assert.deepEqual([clipSoundPlays(voiced, mine), voiceReads(voiced, mine)], [true, false]);
    const ai = newShortShot("video", 5, { caption: "Then the magic starts", localAssetId: "ai" });
    assert.deepEqual([clipSoundPlays(voiced, ai), voiceReads(voiced, ai)], [false, true]);

    const silenced = { ...mine, footage: { assetId: "mine", sound: false } };
    assert.deepEqual([clipSoundPlays(voiced, silenced), voiceReads(voiced, silenced)], [false, true]);
    assert.equal(clipSoundPlays({ voiceoverEnabled: false }, silenced), false, "off stays off without an AI voice");
    assert.equal(clipSoundPlays({ voiceoverEnabled: false }, ai), true);
});

test("a video put under a narrated line leaves the narration on", () => {
    const shot = withFootage(voiced, newShortShot("video", 5, { caption: "Three quick habits" }), clip);
    assert.deepEqual([shot.footage?.sound, voiceReads(voiced, shot), isOwnScene(shot)], [false, true, false]);
    assert.equal(withFootage({ voiceoverEnabled: false }, newShortShot("video", 5, { caption: "Three quick habits" }), clip).footage?.sound, true);
    const swapped = withFootage(voiced, { ...shot, footage: { assetId: "mine", sound: true } }, { assetId: "second" });
    assert.deepEqual(swapped.footage, { assetId: "second", sound: true }, "another take of it keeps the choice");
});

test("a generated clip in its place is an ordinary clip, until the video is picked again", () => {
    const empty = newShortShot("video");
    const mine = recordShotMedia(empty, withFootage(voiced, empty, clip));
    const made = recordShotMedia(mine, { ...mine, localAssetId: "ai", durationSec: 5 });
    assert.deepEqual([ownFootage(made), clipSoundPlays(voiced, made)], [undefined, false]);
    const back = recordShotMedia(made, selectTake(made, made.takes!.find((take) => take.assetId === "mine")!));
    assert.deepEqual([clipSoundPlays(voiced, back), back.durationSec], [true, 30]);
});

test("a new script keeps the user's own scenes: the opening first, the others after it", () => {
    const own = (assetId: string) => withFootage(voiced, newShortShot("video"), { assetId, durationSec: 10 });
    const ids = (shots: { localAssetId?: string; caption: string }[]) => shots.map((shot) => shot.localAssetId ?? shot.caption);
    const fresh = [newShortShot("video", 5, { caption: "new 1" }), newShortShot("video", 5, { caption: "new 2" })];
    assert.deepEqual(ids(keepOwnScenes([own("a"), newShortShot("video", 5, { caption: "old" }), own("b")], fresh)), ["a", "new 1", "new 2", "b"]);
    assert.deepEqual(ids(keepOwnScenes([own("a")], fresh)), ["a", "new 1", "new 2"]);
    assert.deepEqual(ids(keepOwnScenes([], fresh)), ["new 1", "new 2"]);
});
