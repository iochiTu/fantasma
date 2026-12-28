import { test } from "node:test";
import assert from "node:assert/strict";
import {
    CAPTION_LOOKS, RETENTION_ADVICE, VIDEO_TEMPLATE_IDS, VIDEO_TEMPLATE_PLANS, VIDEO_TEMPLATES, brandCaptions, brandMark, chooseClips, episodeNote, plannedLength, readableOn, renderSize, retentionReport, seasonPrompt,
    seasonSchema, templateList, templateNote, type ProductionPlan, type RetentionShot,
} from "../src/index.ts";

/** What assistants share with the web's Shorts: templates, openings, series, the check and the user's look (part 5). */

test("every template has a rule short enough for the text model and a line in the guide", () => {
    assert.deepEqual(Object.keys(VIDEO_TEMPLATES).sort(), [...VIDEO_TEMPLATE_IDS].sort());
    const list = templateList();
    for (const id of VIDEO_TEMPLATE_IDS) {
        const note = templateNote(id), plan = VIDEO_TEMPLATE_PLANS[id];
        assert.ok(note.length <= 500, `${id}: ${note.length} characters`);
        assert.ok(plan.shots.length >= 3 && plan.shots.length <= 8, id);
        assert.match(list, new RegExp(`^- ${id} \\(`, "m"));
    }
});

test("the check finds what makes people leave, and nothing in a good video", () => {
    const shot = (id: string, line: string, seconds: number, more: Partial<RetentionShot> = {}): RetentionShot => ({ id, line, seconds, ...more });
    const good = [shot("a", "Bread remembers the hand.", 4), shot("b", "This one rested two days.", 4), shot("c", "Taste what waiting does.", 4)];
    assert.deepEqual(retentionReport({ shots: good, captions: true, music: true, closing: false }), { score: 100, grade: "strong", issues: [] });
    const bad = retentionReport({ shots: [shot("a", "", 7), shot("b", "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen", 4), shot("c", "", 4)], captions: false, music: false, closing: false });
    assert.deepEqual(bad.issues.map(({ code, shotIndex }) => [code, shotIndex]), [["weakHook", 0], ["longShot", 0], ["denseLine", 1], ["missingEnding", 2], ["noCaptions", undefined], ["noMusic", undefined]]);
    assert.equal(bad.grade, "needsWork");
    for (const { code } of bad.issues) assert.ok(RETENTION_ADVICE[code].fix);
    assert.ok(!retentionReport({ shots: [good[0]!, shot("c", "", 4)], captions: true, music: true, closing: true }).issues.length, "a closing card is an ending");
    assert.ok(!retentionReport({ shots: [shot("a", "", 20, { own: true }), good[1]!], captions: true, music: true, closing: false }).issues.length, "the user's own video is as long as it is");
    assert.deepEqual(retentionReport({ shots: [good[0]!, shot("b", "Short line.", 4, { spokenSec: 6 })], captions: true, music: true, closing: false }).issues.map(({ code }) => code), ["denseLine"], "how long it really takes counts");
});

test("a season says what each episode is about, and the last one ends it", () => {
    const episode = (n: number) => ({ title: `T${n}`, hook: `Hook ${n}`, premise: `Premise ${n}`, cliffhanger: `End ${n}` });
    const season = seasonSchema.parse({ title: "The Key", episodes: [episode(1), episode(2)] });
    assert.throws(() => seasonSchema.parse({ title: "x", episodes: [episode(1)] }));
    const second = episodeNote({ season, episode: 2, ending: "Who is there?" });
    for (const part of ["episode 2 of 2", "The Key", "Who is there?", "Hook 2", "Premise 2", "End 2"]) assert.ok(second.includes(part), part);
    assert.match(episodeNote({ episode: 3, ending: "He left." }), /episode 3\. .*He left.*new open question/);
    assert.doesNotMatch(episodeNote({ season, episode: 3 }), /new open question/);
    assert.match(seasonPrompt({ sourceText: "A key", episodeCount: 3, locale: "es" }), /3-episode.*Spanish/s);
});

test("a brand is readable on its color and stands in the same place in every shape", () => {
    assert.deepEqual([readableOn("#FFFFFF"), readableOn("#000000"), readableOn("#F59E0B"), readableOn("#1D4ED8")], ["#000000", "#FFFFFF", "#000000", "#FFFFFF"]);
    assert.equal(brandCaptions(CAPTION_LOOKS, "viral", { colors: { accent: "#123456" } }).highlightColor, "#123456");
    assert.deepEqual(brandCaptions(CAPTION_LOOKS, "viral", undefined), CAPTION_LOOKS.viral);
    for (const aspect of ["9:16", "16:9", "1:1"] as const) {
        const size = renderSize(aspect, "720p"), alone = brandMark(size, false), both = brandMark(size, true);
        assert.deepEqual([alone.handle.x, alone.handle.y], [both.logo.x, both.logo.y], "without a logo the handle takes its place");
        assert.ok(both.handle.y > both.logo.y + both.logo.height && both.handle.y < size.height / 4 && both.logo.x + both.logo.width < size.width / 2);
    }
});

test("the closing card is never made into a clip", () => {
    const shot = (id: string) => ({ id, description: id, camera: "", durationSec: 4, characterIds: [], transition: "cut", keyframeTakes: [], clipTakes: [], voiceTakes: [], keyframeAssetId: "k" });
    const story = { cast: [], locations: [], style: { refAssetIds: [] }, scenes: [{ id: "s", shots: [shot("a"), shot("b"), { ...shot("card"), durationSec: 2.5 }] }] } as unknown as Parameters<typeof chooseClips>[0];
    const plan = { kind: "short", version: "all_clips", sheetIds: [], ownShotIds: [], redo: { pictures: [], clips: [] }, cardShotId: "card" } as const satisfies Partial<ProductionPlan> as unknown as Parameters<typeof chooseClips>[1];
    const video = { id: "v", enabled: true, capabilities: ["image_to_video_first"], tier: "fast", durationsSec: [4, 6], resolutions: ["768p"], aspectRatios: ["9:16"], pricing: { unit: "second", creditsByResolution: { "768p": 12 } } };
    const models = [video] as unknown as Parameters<typeof chooseClips>[2];
    assert.ok(!chooseClips(story, plan, models, { most: Infinity }).includes("card"));
    assert.equal(plannedLength(story, { ...plan, clipShotIds: [] } as unknown as ProductionPlan, models), 10.5);
});
