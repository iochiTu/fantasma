import { test } from "node:test";
import assert from "node:assert/strict";
import { imageGenerationRequestSchema, requestIssues, videoGenerationRequestSchema, type ModelCatalogEntry } from "@fantasmai/contracts";
import { closestAspectRatio, generationCredits, imageRequest, resolutionLines, videoRequest, type VideoOptions } from "../src/cloud/generation-options.ts";

// The launch catalog's models, as GET /v1/models describes them (apps/api/src/catalog.ts).
const flux: ModelCatalogEntry = {
    id: "flux-2-pro", displayName: "FLUX.2 Pro", provider: "bfl", capabilities: ["text_to_image", "image_edit_multi_ref"], tier: "quality",
    aspectRatios: ["1:1", "16:9", "9:16"], maxReferenceImages: 8, pricing: { unit: "image", credits: 8 }, enabled: true,
};
const h3: ModelCatalogEntry = {
    id: "minimax-h3", displayName: "MiniMax H3", provider: "minimax", tier: "quality",
    capabilities: ["text_to_video", "image_to_video_first", "image_to_video_first_last", "reference_to_video"],
    durationsSec: [4, 6, 8, 10, 15], resolutions: ["768p", "2k"], aspectRatios: ["16:9", "9:16", "1:1"], maxReferenceImages: 9,
    pricing: { unit: "second", creditsByResolution: { "768p": 12, "2k": 20 } }, enabled: true,
};

test("aspect ratios map to the closest one the model has", () => {
    assert.equal(closestAspectRatio(["16:9"], flux.aspectRatios), "16:9");
    assert.equal(closestAspectRatio([undefined, "1024x1536"], flux.aspectRatios), "9:16", "2:3 portrait");
    assert.equal(closestAspectRatio(["3:2"], flux.aspectRatios), "16:9");
    assert.equal(closestAspectRatio(["auto", undefined], flux.aspectRatios), "1:1", "auto means square");
    assert.equal(closestAspectRatio(["21:9"], ["1:1"]), "1:1");
});

test("resolutions are compared by their vertical lines", () => {
    assert.deepEqual(["720p", "1080p", "2k", "4K", "?"].map(resolutionLines), [720, 1080, 1440, 2880, 0]);
});

test("image requests stay within the model's limits", () => {
    const request = imageRequest(flux, "a fox", ["a_1"], { ratio: "9:16", count: 15 });
    assert.deepEqual(request, { kind: "image", modelId: "flux-2-pro", prompt: "a fox", referenceAssetIds: ["a_1"], aspectRatio: "9:16", count: 4 });
    assert.equal(imageRequest(flux, "a fox", [], { count: 0 }).count, 1);
    for (const built of [request, imageRequest(flux, "a fox", [], { size: "1536x1024", count: 2 })]) {
        assert.deepEqual(requestIssues(flux, imageGenerationRequestSchema.parse(built)), {});
    }
});

test("video requests pick the nearest length and resolution, and frames or references", () => {
    const options: VideoOptions = { seconds: "12", size: null, resolution: "1080p", ratio: "9:16", generateAudio: true, mode: "frames" };
    const text = videoRequest(h3, "waves", [], options);
    assert.deepEqual(text, { kind: "video", modelId: "minimax-h3", prompt: "waves", aspectRatio: "9:16", durationSec: 10, resolution: "768p", generateAudio: true, referenceAssetIds: [] });
    assert.equal(videoRequest(h3, "waves", [], { ...options, resolution: "4k", seconds: "20" }).resolution, "2k");
    assert.equal(videoRequest(h3, "waves", [], { ...options, seconds: "20" }).durationSec, 15);

    const first = videoRequest(h3, "she turns", ["a_1"], options);
    assert.deepEqual([first.firstFrameAssetId, first.lastFrameAssetId, first.referenceAssetIds], ["a_1", undefined, []]);
    const both = videoRequest(h3, "she turns", ["a_1", "a_2"], options);
    assert.deepEqual([both.firstFrameAssetId, both.lastFrameAssetId], ["a_1", "a_2"]);
    const many = videoRequest(h3, "a montage", ["a_1", "a_2", "a_3"], options);
    assert.deepEqual([many.firstFrameAssetId, many.referenceAssetIds], [undefined, ["a_1", "a_2", "a_3"]], "3+ images can't be frames");
    const references = videoRequest(h3, "in this style", ["a_1"], { ...options, mode: "reference" });
    assert.deepEqual([references.firstFrameAssetId, references.referenceAssetIds], [undefined, ["a_1"]]);

    for (const built of [text, first, both, many, references]) {
        assert.deepEqual(requestIssues(h3, videoGenerationRequestSchema.parse(built)), {}, JSON.stringify(built));
    }
});

test("the estimate by the generate button matches what the jobs will hold", () => {
    assert.equal(generationCredits(flux, { kind: "image", count: 1 }), 8);
    assert.equal(generationCredits(flux, { kind: "image", count: 6 }), 48, "one job per image, so no per-job cap");
    assert.equal(generationCredits(h3, { kind: "video", seconds: "6", resolution: "720p" }), 72, "6 s at 768p");
    assert.equal(generationCredits(h3, { kind: "video", seconds: "12", resolution: "1080p" }), 120, "nearest: 10 s at 768p");
    assert.equal(generationCredits(h3, { kind: "video", seconds: "15", resolution: "1440p" }), 300, "15 s at 2k");
    assert.equal(generationCredits(h3, { kind: "image", count: 1 }), null, "a video model can't price images");
});
