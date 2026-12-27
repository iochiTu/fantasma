import assert from "node:assert/strict";
import test from "node:test";
import { clipPublishItem, type ClipVideo } from "../src/cloud/clipping/post";
import type { Clip } from "../src/cloud/transcripts/store";

const said = (text: string, startSec: number, endSec: number) => ({ text, startSec, endSec });
const video = { language: "es", sentences: [said("Antes.", 0, 4), said("Los precios bajos asustan.", 10, 14), said("Nadie se fía.", 20, 24), said("Después.", 30, 34)] };
const clip: Clip & { assetId: string } = { id: "c1", startSec: 9.8, endSec: 24.2, title: "Precios bajos", reason: "A surprising claim", assetId: "a1" };
const vertical: ClipVideo = { width: 1080, height: 1920, metadata: { durationSec: 14.4 } };

test("a finished clip is offered with its own words, in the language spoken", () => {
    const item = clipPublishItem(video, clip, vertical);
    assert.deepEqual(item.about, { aspectRatio: "9:16", title: "Precios bajos", topic: "A surprising claim", captions: ["Los precios bajos asustan.", "Nadie se fía."] });
    assert.equal(item.locale, "es");
    assert.deepEqual(item.videos, [{ id: "a1", assetId: "a1", aspectRatio: "9:16", resolution: "1080p", durationSec: 14.4 }]);
    assert.deepEqual(item.draft, { platform: "tiktok", title: "Precios bajos", description: "", hashtags: "", discloseAi: false });
});

test("the platform and size follow the video's shape", () => {
    const of = (width: number, height: number) => { const { draft, videos } = clipPublishItem(video, clip, { width, height }); return [draft.platform, videos[0]!.aspectRatio, videos[0]!.resolution]; };
    assert.deepEqual(of(1280, 720), ["youtube", "16:9", "720p"]);
    assert.deepEqual(of(1080, 1080), ["instagram", "1:1", "1080p"]);
    assert.deepEqual(of(720, 1280), ["tiktok", "9:16", "720p"]);
});

test("the AI note follows the video until the user decides, and what was written stays", () => {
    const generated: ClipVideo = { ...vertical, metadata: { hasAiMedia: true } }, written = { ...clip, post: { hashtags: "#precios" } };
    assert.equal(clipPublishItem(video, written, generated).draft.discloseAi, true);
    assert.equal(clipPublishItem(video, written, vertical).draft.discloseAi, false);
    assert.equal(clipPublishItem(video, { ...clip, post: { discloseAi: false } }, generated).draft.discloseAi, false);
    assert.equal(clipPublishItem(video, written, vertical).draft.hashtags, "#precios");
});

test("a clip without a title goes by its first words, and long titles fit a post", () => {
    assert.equal(clipPublishItem(video, { ...clip, title: "" }, vertical).draft.title, "Los precios bajos asustan.");
    assert.equal(clipPublishItem(video, { ...clip, title: "x".repeat(150) }, vertical).draft.title.length, 100);
});

test("subtitles are timed to what the video plays", () => {
    const starts = (metadata?: ClipVideo["metadata"]) => clipPublishItem(video, clip, { ...vertical, metadata }).captions().map(({ text, startSec }) => [text, Math.round(startSec * 10) / 10]);
    assert.deepEqual(starts(), [["Los precios bajos asustan.", 0.2], ["Nadie se fía.", 10.2]]);
    assert.deepEqual(starts({ parts: [{ startSec: 9.8, endSec: 14.2 }, { startSec: 19.8, endSec: 24.2 }] }), [["Los precios bajos asustan.", 0.2], ["Nadie se fía.", 4.6]]);
});
