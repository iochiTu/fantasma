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
