import { test } from "node:test";
import assert from "node:assert/strict";
import {
    BUILTIN_BGM_IDS, CAPTION_LOOKS, PRODUCTION_DEFAULTS, PRODUCTION_KINDS, STORY_LIMITS, chooseClips, clipOrder, clipSecondsFor, clipsToMake, finishedWarnings, naturalShotSeconds,
    picturesToMake, productionOffers, productionPrice, scriptWarnings, sheetsWorthMaking, spokenSeconds, storySchema, styleBibleSchema, warningLines,
    type ModelCatalogEntry, type Shot, type Story,
} from "../src/index.ts";

const models = [
    { id: "pic", kind: "image", displayName: "Pic", enabled: true, tier: "quality", capabilities: ["text_to_image", "image_edit_multi_ref"], maxReferenceImages: 8, aspectRatios: ["9:16"], pricing: { unit: "image", credits: 8 } },
    { id: "vid", kind: "video", displayName: "Vid", enabled: true, tier: "quality", capabilities: ["image_to_video_first"], durationsSec: [4, 6, 8, 10, 15], resolutions: ["768p"], pricing: { unit: "second", creditsByResolution: { "768p": 12 } } },
    { id: "say", kind: "audio", displayName: "Say", enabled: true, tier: "quality", capabilities: ["text_to_speech"], pricing: { unit: "character", creditsPer1k: 15 } },
] as unknown as ModelCatalogEntry[];

const shot = (id: string, more: Partial<Shot> = {}): Shot => ({
    id, order: 0, description: `Picture ${id}`, camera: "", durationSec: 4, characterIds: [], voiceover: "One two three four five six.", transition: "cut", takes: [], voiceTakes: [], clipTakes: [], ...more,
} as Shot);
const story = (shots: Shot[], more: Partial<Story> = {}) => ({ cast: [], locations: [], style: styleBibleSchema.parse({}), scenes: [{ id: "sc_1", order: 0, title: "1", summary: "", shots }], targetSec: 20, aspect: "9:16", ...more }) as unknown as Story;
const plan = (more: object = {}) => ({ kind: "short" as const, version: "some_clips" as const, sheetIds: [], ownShotIds: [], redo: { pictures: [], clips: [] }, ...more });

test("how long a line takes is known well enough to choose a shot's length", () => {
    assert.equal(spokenSeconds(""), 0);
    assert.ok(Math.abs(spokenSeconds("The sea holds enough salt to bury every city.") - 3.3) < 0.2);
    assert.ok(Math.abs(spokenSeconds("海里的盐足够埋掉每一座城市") - 2.9) < 0.3);
    assert.equal(naturalShotSeconds("", [4, 6, 8]), 4);
    assert.equal(naturalShotSeconds("One two three four five six seven eight nine ten eleven twelve.", [4, 6, 8]), 6);
    assert.equal(naturalShotSeconds("word ".repeat(80), [4, 6, 8]), 8);
    assert.equal(clipSecondsFor({ durationSec: 4 }, 5.9, [4, 6, 8]), 8, "a little room after the line");
    assert.equal(clipSecondsFor({ durationSec: 4 }, 30, [4, 6, 8]), null);
});

test("the opening moves first, then the ending, then those between", () => {
    assert.deepEqual(clipOrder(["a", "b", "c", "d", "e"]), ["a", "e", "c", "b", "d"]);
    assert.deepEqual(clipOrder(["a", "b"]), ["a", "b"]);
    assert.deepEqual([...clipOrder(Array.from({ length: 24 }, (_, index) => String(index)))].sort((a, b) => Number(a) - Number(b)).length, 24);
    assert.equal(new Set(clipOrder(Array.from({ length: 24 }, (_, index) => String(index)))).size, 24);
});

test("a price covers every step, and clips never pass the most", () => {
    const s = story(["a", "b", "c", "d", "e", "f"].map((id) => shot(id)));
    const pictures = productionPrice(s, { ...plan(), clipShotIds: [] }, models)!;
    assert.deepEqual([pictures.pictures, pictures.voices, pictures.clips, pictures.sheets], [48, 6, 0, 0]);
    assert.ok(pictures.joining >= 6);
    assert.equal(pictures.total, 54 + pictures.joining);
    assert.deepEqual(chooseClips(s, plan(), models, { most: 1000 }), ["a", "f"], "a third of them");
    assert.deepEqual(chooseClips(s, plan(), models, { most: pictures.total + 50 }), ["a"]);
    assert.deepEqual(chooseClips(s, plan(), models, { most: pictures.total }), []);
    assert.equal(chooseClips(s, plan({ version: "all_clips" }), models, { most: Infinity }).length, 6);
    assert.deepEqual(chooseClips(s, plan({ version: "pictures" }), models, { most: 1000, animate: ["c"] }), ["c"]);
    assert.ok(!chooseClips(s, plan({ version: "all_clips" }), models, { most: Infinity, still: ["a"] }).includes("a"));
    for (const most of [0, 60, 100, 150, 200, 300]) {
        const clipShotIds = chooseClips(s, plan({ version: "all_clips" }), models, { most });
        assert.ok(!clipShotIds.length || productionPrice(s, { ...plan(), clipShotIds }, models)!.total <= most);
    }
    const offers = productionOffers(s, plan(), models);
    assert.deepEqual(offers.map((offer) => [offer.version, offer.clips]), [["pictures", 0], ["some_clips", 2], ["all_clips", 6]]);
    assert.equal(productionPrice(s, { ...plan(), clipShotIds: [] }, models.filter((model) => model.id !== "pic")), null);
    assert.deepEqual(chooseClips(s, plan(), models.filter((model) => model.id !== "vid"), { most: 1000 }), [], "no video model: still a video");
});

test("only what is missing or asked for again is made", () => {
    const s = story([shot("a", { keyframeAssetId: "a_1", voiceAssetId: "a_2", voiceSec: 2 }), shot("b", { clipAssetId: "a_3", clipSec: 6 }), shot("c", { hidden: true }), shot("d")]);
    assert.deepEqual(picturesToMake(s, plan()).map((item) => item.id), ["d"]);
    assert.deepEqual(picturesToMake(s, plan({ redo: { pictures: ["a"], clips: [] } })).map((item) => item.id), ["a", "d"]);
    assert.deepEqual(picturesToMake(s, plan({ ownShotIds: ["d"] })), []);
    assert.deepEqual(clipsToMake(s, { ...plan(), clipShotIds: ["d", "b", "a"] }).map((item) => item.id), ["d", "a"]);
    assert.deepEqual(clipsToMake(s, { ...plan({ redo: { pictures: [], clips: ["b"] } }), clipShotIds: ["b"] }).map((item) => item.id), ["b"]);
    const person = (id: string, refAssetIds: string[] = []) => ({ id, name: id, description: "", refAssetIds, locked: false, takes: [] });
    const cast = story([shot("a", { characterIds: ["mia", "tom", "bob"] }), shot("b", { characterIds: ["mia", "tom"] })], { cast: [person("mia"), person("tom", ["a_9"]), person("bob")] as unknown as Story["cast"] });
    assert.deepEqual(sheetsWorthMaking(cast), ["mia"], "in several shots and without a picture to follow");
});

test("weak scripts and finished videos with faults are named", () => {
    const slow = story([shot("a", { voiceover: "word ".repeat(26) }), shot("b", { voiceover: "Narrator.", dialogue: "Mia: Hi." }), shot("c", { voiceover: "word ".repeat(60) })]);
    const found = scriptWarnings(slow, { ...plan(), clipShotIds: [] }, models).join(" ");
    assert.match(found, /opening is slow.*Shot 3: the line takes more than 15 s.*Shot 2: narrator and dialogue/);
    assert.deepEqual(scriptWarnings(story(["a", "b", "c", "d", "e"].map((id) => shot(id))), { ...plan(), clipShotIds: [] }, models), []);
    assert.match(scriptWarnings(story([shot("a")]), { ...plan(), clipShotIds: [] }, models).join(" "), /about 4 s, not the 20 s/);
    const done = warningLines(finishedWarnings(story([shot("a"), shot("b", { keyframeAssetId: "a_1", voiceAssetId: "a_2", clipAssetId: "a_3", clipSec: 4, voiceSec: 6 }), shot("c", { keyframeAssetId: "a_1" })]), 40)).join(" ");
    assert.match(done, /Shot 1: no picture.*Shots 1 and 3: the line is only a caption.*Shot 2: the end of the line is cut off.*lasts 40 s; 20 s/);
});

test("a plan that is too long says which shots can't be shorter, and why", () => {
    const why = (shots: Shot[], targetSec: number, more: object = {}, clipShotIds: string[] = []) => scriptWarnings(story(shots, { targetSec }), { ...plan(more), clipShotIds }, models).at(-1)!;
    const five = ["a", "b", "c", "d", "e"].map((id) => shot(id));
    assert.equal(why(five, 15), "It will last about 20 s, not the 15 s asked for. All 5 shots can't be shorter: 4 s is the least a shot lasts, whatever durationSec says. "
        + "At most 4 of the 5 shots fit in 15 s: take out the others (remove: true) and move what matters in their lines to those that stay.");
    assert.equal(why(five, 15, {}, ["a", "e"]), why(five, 15), "AI clips are no shorter");
    assert.deepEqual(scriptWarnings(story(five.slice(0, 4), { targetSec: 15 }), { ...plan(), clipShotIds: [] }, models), [], "and what it says fits, fits");

    const wordy = "One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen.";
    const mixed = why([shot("a"), shot("b", { durationSec: 10 }), shot("c", { voiceover: wordy }), shot("d", { clipAssetId: "a_1", clipSec: 15 })], 15);
    assert.match(mixed, /Shot 2 can be shorter: durationSec becomes the nearest of 4, 6, 8, 10, 15\. Shot 4 plays a video: .*startSec.* Shot 3 can't be shorter than its line: say it in fewer words\. Shot 1 can't be shorter: 4 s/);
    assert.doesNotMatch(mixed, /At most/, "with shorter lines and parts all of them fit");
    assert.match(why([shot("a", { voiceover: wordy }), shot("b", { voiceover: wordy })], 5, {}, ["a"]), /All 2 shots can't be shorter than their lines.*At most 1 of the 2 shots/);
    const own = why(five, 12, { ownShotIds: ["b", "c"] });
    assert.match(own, /Shots 2 and 3 play the user's files: they count as at least 4 s here, .* Shots 1, 4 and 5 can't be shorter/);
    assert.doesNotMatch(own, /At most/, "three pictures and two short parts of files fit");
    assert.match(why(five, 60), /Add shots or lines\.$/);
});

test("every kind has defaults the app knows and can make", () => {
    for (const kind of PRODUCTION_KINDS) {
        const defaults = PRODUCTION_DEFAULTS[kind];
        assert.ok(defaults.targetSec >= STORY_LIMITS.minTargetSec && defaults.targetSec <= STORY_LIMITS.maxTargetSec);
        assert.ok(BUILTIN_BGM_IDS.includes(defaults.music) && defaults.captions in CAPTION_LOOKS);
        assert.equal(styleBibleSchema.parse({ preset: defaults.stylePreset }).preset, defaults.stylePreset);
    }
    assert.ok(storySchema);
});
