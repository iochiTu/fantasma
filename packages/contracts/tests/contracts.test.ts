import { test } from "node:test";
import assert from "node:assert/strict";
import { SUPPORTED_LOCALES, createI18n } from "@fantasmai/i18n";
import {
    API_ERROR_CODES,
    ASPECT_RATIO_KEYS,
    GENERATION_STATUSES,
    SHOT_TRANSITIONS,
    STORY_STEPS,
    aspectRatioSchema,
    generationRequestSchema,
    modelCatalogEntrySchema,
    storyDurationSec,
    storySchema,
    storyShots,
    textCredits,
    videoClipCredits,
} from "../src/index.ts";

test("every enum shown to users has a translation in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
        const i18n = createI18n({ locale });
        for (const code of API_ERROR_CODES) assert.ok(i18n.exists(`errors:${code}`, { fallbackLng: [] }), `${locale}: errors:${code}`);
        for (const status of GENERATION_STATUSES) assert.ok(i18n.exists(`story:status.${status}`, { fallbackLng: [] }), `${locale}: story:status.${status}`);
        for (const step of STORY_STEPS) assert.ok(i18n.exists(`story:steps.${step}`, { fallbackLng: [] }), `${locale}: story:steps.${step}`);
        for (const transition of SHOT_TRANSITIONS) assert.ok(i18n.exists(`story:transition.${transition}`, { fallbackLng: [] }), `${locale}: story:transition.${transition}`);
        for (const aspect of aspectRatioSchema.options) assert.ok(i18n.exists(`story:aspect.${ASPECT_RATIO_KEYS[aspect]}`, { fallbackLng: [] }), `${locale}: story:aspect.${aspect}`);
    }
});

test("generation requests apply defaults and reject bad combinations", () => {
    const image = generationRequestSchema.parse({ kind: "image", modelId: "flux-2-pro", prompt: "  a red fox  " });
    assert.equal(image.kind === "image" && image.prompt, "a red fox");
    assert.equal(image.kind === "image" && image.count, 1);

    const video = generationRequestSchema.safeParse({ kind: "video", modelId: "minimax-h3", prompt: "pan left", durationSec: 6, resolution: "768p", lastFrameAssetId: "a2" });
    assert.equal(video.success, false);
    assert.equal(generationRequestSchema.safeParse({ kind: "image", modelId: "x", prompt: "   " }).success, false);
});

test("story helpers order shots and sum durations", () => {
    const story = storySchema.parse({
        id: "s1", projectId: "p1", title: "Demo", format: "short", aspect: "9:16", targetSec: 30, contentLocale: "en",
        style: {},
        scenes: [
            { id: "b", order: 1, title: "B", shots: [{ id: "b1", order: 0, description: "close-up", durationSec: 5 }] },
            { id: "a", order: 0, title: "A", shots: [
                { id: "a2", order: 1, description: "wide", durationSec: 6 },
                { id: "a1", order: 0, description: "establishing", durationSec: 4, transition: "continue" },
            ] },
        ],
    });
    assert.deepEqual(storyShots(story).map((shot) => shot.id), ["a1", "a2", "b1"]);
    assert.equal(storyDurationSec(story), 15);
    assert.equal(story.step, "idea");
});

test("video clip credits use per-second pricing by resolution", () => {
    const h3 = modelCatalogEntrySchema.parse({
        id: "minimax-h3", displayName: "MiniMax H3", provider: "minimax", capabilities: ["image_to_video_first"], tier: "quality",
        pricing: { unit: "second", creditsByResolution: { "768p": 9, "2k": 15 } }, enabled: true,
    });
    assert.equal(videoClipCredits(h3, 6, "768p"), 54);
    assert.equal(videoClipCredits(h3, 6, "4k"), null);
});

test("text credits use per-token pricing, rounded up to at least one credit", () => {
    const text = modelCatalogEntrySchema.parse({
        id: "text-quality", displayName: "Text", provider: "openrouter", capabilities: ["llm"], tier: "quality",
        pricing: { unit: "token", inputPer1M: 300, outputPer1M: 1500 }, enabled: true,
    });
    assert.equal(textCredits(text, { promptTokens: 10_000, completionTokens: 2_000 }), 6, "3 + 3");
    assert.equal(textCredits(text, { promptTokens: 20, completionTokens: 5 }), 1, "never free");
    assert.equal(textCredits(text, { promptTokens: 10_001, completionTokens: 0 }), 4, "rounded up");
    assert.equal(textCredits({ pricing: { unit: "image", credits: 8 } }, { promptTokens: 1, completionTokens: 1 }), null);
});

test("requests are checked against what the model supports, and priced", async () => {
    const { estimateCredits, requestIssues, requiredCapability, requestAssetIds } = await import("../src/index.ts");
    const flux = modelCatalogEntrySchema.parse({
        id: "flux-2-pro", displayName: "FLUX.2 Pro", provider: "bfl", capabilities: ["text_to_image", "image_edit_multi_ref"], tier: "quality",
        aspectRatios: ["1:1", "16:9", "9:16"], maxReferenceImages: 2, pricing: { unit: "image", credits: 7.5 }, enabled: true,
    });
    const image = generationRequestSchema.parse({ kind: "image", modelId: "flux-2-pro", prompt: "fox", count: 3 });
    assert.deepEqual(requestIssues(flux, image), {});
    assert.equal(estimateCredits(flux, image), 24, "per-image price rounds up, then multiplies by count");
    const tooMany = generationRequestSchema.parse({ kind: "image", modelId: "flux-2-pro", prompt: "fox", referenceAssetIds: ["a", "b", "c"] });
    assert.equal(requiredCapability(tooMany), "image_edit_multi_ref");
    assert.deepEqual(requestIssues(flux, tooMany), { referenceAssetIds: ["too_many"] });

    const h3 = modelCatalogEntrySchema.parse({
        id: "minimax-h3", displayName: "MiniMax H3", provider: "minimax", capabilities: ["text_to_video", "image_to_video_first"], tier: "quality",
        durationsSec: [6, 10], resolutions: ["768p"], aspectRatios: ["16:9"], pricing: { unit: "second", creditsByResolution: { "768p": 12 } }, enabled: true,
    });
    const clip = generationRequestSchema.parse({ kind: "video", modelId: "minimax-h3", prompt: "pan", durationSec: 6, resolution: "768p", firstFrameAssetId: "f1" });
    assert.deepEqual(requestIssues(h3, clip), {});
    assert.equal(estimateCredits(h3, clip), 72);
    assert.deepEqual(requestAssetIds(clip), ["f1"]);
    const bad = generationRequestSchema.parse({ kind: "video", modelId: "minimax-h3", prompt: "pan", durationSec: 8, resolution: "2k", aspectRatio: "9:16", firstFrameAssetId: "f1", lastFrameAssetId: "l1" });
    assert.deepEqual(requestIssues(h3, bad), { modelId: ["unsupported"], aspectRatio: ["unsupported"], durationSec: ["unsupported"], resolution: ["unsupported"] });
    assert.equal(estimateCredits(flux, clip), null, "an image model can't price a clip");
});
