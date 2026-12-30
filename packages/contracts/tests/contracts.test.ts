import { test } from "node:test";
import assert from "node:assert/strict";
import { SUPPORTED_LOCALES, createI18n } from "@fantasmai/i18n/resources";
import {
    API_ERROR_CODES,
    ASPECT_RATIO_KEYS,
    GENERATION_STATUSES,
    RENDER_LIMITS,
    SHOT_TRANSITIONS,
    STORY_STEPS,
    aspectRatioSchema,
    crossfadeSec,
    feedItemTopic,
    renderDurationSec,
    renderTimeline,
    storyMinuteCredits,
    storyTimeline,
    generationRequestSchema,
    modelCatalogEntrySchema,
    pushDataSchema,
    storyDurationSec,
    storySchema,
    storyShots,
    textCredits,
    unseenFeedItems,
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

test("a clip says whether its own sound is heard, else the render does", async () => {
    const { clipSoundOn, renderRequestSchema } = await import("../src/render.ts");
    const heard = (clipAudio?: boolean) => {
        const request = renderRequestSchema.parse({ kind: "render", clipAudio, clips: [{ assetId: "a" }, { assetId: "b", sound: true }, { assetId: "c", sound: false }] });
        return request.clips.map((clip) => clipSoundOn(request, clip));
    };
    assert.deepEqual(heard(), [true, true, false]);
    assert.deepEqual(heard(false), [false, true, false]);
});

test("renders: length from trimmed clips, one credit per started 10 s, output sizes", async () => {
    const { nearestAspectRatio, renderAssetIds, renderCredits, renderDurationSec, renderRequestSchema, renderSize } = await import("../src/render.ts");
    const request = renderRequestSchema.parse({
        kind: "render",
        clips: [{ assetId: "a" }, { assetId: "b", startSec: 2, endSec: 5 }, { assetId: "a", endSec: 99 }],
        music: { assetId: "m" },
    });
    assert.deepEqual([request.resolution, request.clipAudio, request.music?.volume, request.title], ["720p", true, 0.25, ""]);
    assert.deepEqual(renderAssetIds(request), ["a", "b", "m"]);
    assert.equal(renderDurationSec(request, new Map([["a", 6], ["b", 10]])), 6 + 3 + 6, "a trim past the end stops at the end");
    assert.equal(renderDurationSec(request, new Map([["a", 6]])), null, "unknown length");
    assert.deepEqual([renderCredits(0.4), renderCredits(10), renderCredits(10.01), renderCredits(60)], [1, 1, 2, 6]);
    assert.deepEqual(renderSize("9:16", "720p"), { width: 720, height: 1280 });
    assert.deepEqual(renderSize("16:9", "1080p"), { width: 1920, height: 1080 });
    assert.deepEqual(renderSize("1:1", "720p"), { width: 720, height: 720 });
    assert.deepEqual([nearestAspectRatio(1920, 1080), nearestAspectRatio(720, 1280), nearestAspectRatio(1000, 1100)], ["16:9", "9:16", "1:1"]);
    assert.equal(renderRequestSchema.safeParse({ kind: "render", clips: [{ assetId: "a", startSec: 4, endSec: 3 }] }).success, false);
    const styled = renderRequestSchema.parse({
        kind: "render",
        clips: [{ assetId: "a" }],
        captionStyle: { position: "top", size: "large", color: "#FFE600" },
    });
    assert.deepEqual(styled.captionStyle, { position: "top", size: "large", color: "#FFE600", outlineColor: "#101010" });
});

test("shorts: lengths snap to what the model makes; captions follow the clips; the render joins them", async () => {
    const { shortCaptions, shortRenderRequest, snapDuration } = await import("../src/shorts.ts");
    const { renderRequestSchema } = await import("../src/render.ts");
    assert.deepEqual([snapDuration(5, [4, 6, 8]), snapDuration(7, [10, 4, 6]), snapDuration(99, [4, 6]), snapDuration(3, [])], [6, 6, 6, 3]);
    const clips = [
        { assetId: "a", durationSec: 6, caption: "Once upon a time" },
        { assetId: "b", durationSec: 4, caption: "  " },
        { assetId: "c", durationSec: 5.5, caption: "The end" },
    ];
    assert.deepEqual(shortCaptions(clips), [
        { text: "Once upon a time", startSec: 0.1, endSec: 5.85 },
        { text: "The end", startSec: 10.1, endSec: 15.35 },
    ]);
    const render = renderRequestSchema.parse(shortRenderRequest({ title: "Fox", aspectRatio: "9:16", clips, captions: true, musicAssetId: "m" }));
    assert.deepEqual(render.clips.map((clip) => clip.assetId), ["a", "b", "c"]);
    assert.equal(render.captions.length, 2);
    assert.deepEqual(render.music, { assetId: "m", volume: 1, startSec: 0, duck: false });
    assert.equal(render.clipAudio, false);
    assert.deepEqual(renderRequestSchema.parse(shortRenderRequest({ title: "Fox", aspectRatio: "9:16", clips, captions: false })).captions, []);
});

test("render timelines: a crossfade overlaps two clips by up to half a second; cost per finished minute", () => {
    assert.equal(crossfadeSec(6, 6), 0.5);
    assert.equal(crossfadeSec(6, 0.6), 0.3, "never more than half the shorter clip");
    const timeline = renderTimeline([{}, { crossfade: true }, {}, { crossfade: true }], [6, 4, 2, 0.8]);
    assert.deepEqual(timeline.overlaps, [0, 0.5, 0, 0.4]);
    assert.equal(timeline.durationSec, 12.8 - 0.9);
    assert.deepEqual(renderTimeline([{ crossfade: true }], [3]).overlaps, [0], "the first clip has nothing to dissolve from");
    assert.equal(renderDurationSec({ clips: [{ assetId: "a" }, { assetId: "b", durationSec: 2, crossfade: true }] }, new Map([["a", 4]])), 5.5);
    assert.equal(storyMinuteCredits(450, 90), 300);
    assert.equal(storyMinuteCredits(450, 0), null);
});

test("story timelines: start times, crossfade overlaps, trims and left-out shots", () => {
    const story = storySchema.parse({
        id: "s1", title: "T", format: "short", aspect: "16:9", targetSec: 30, contentLocale: "en", style: {},
        scenes: [{ id: "a", order: 0, title: "A", shots: [
            { id: "a1", order: 0, description: "", durationSec: 4, keyframeAssetId: "k1", clipAssetId: "c1", clipSec: 6, clipTrim: { startSec: 1, endSec: 9 }, voiceover: "Hi", voiceAssetId: "v1", voiceSec: 1 },
            { id: "a2", order: 1, description: "", durationSec: 4, keyframeAssetId: "k2", hidden: true },
            { id: "a3", order: 2, description: "", durationSec: 4, keyframeAssetId: "k3", transition: "crossfade" },
            { id: "a4", order: 3, description: "", durationSec: 4 },
        ] }],
    });
    const timeline = storyTimeline(story, { clips: true });
    assert.deepEqual(timeline.entries.map((entry) => [entry.shotId, entry.kind, entry.startSec, entry.seconds, entry.overlapSec]),
        [["a1", "clip", 0, 5, 0], ["a3", "still", 4.5, 4, 0.5]]);
    assert.deepEqual(timeline.entries[0]!.trim, { startSec: 1, endSec: 6 }, "kept inside the clip");
    assert.deepEqual([timeline.durationSec, timeline.hidden, timeline.skipped], [8.5, 1, 1]);
    assert.equal(storyTimeline(story, { clips: false }).entries[0]!.kind, "still", "the animatic holds keyframes");
});

test("a notification opens only a screen of the app, never another site or app", () => {
    const opens = (path: string) => pushDataSchema.safeParse({ jobId: "j1", status: "succeeded", path }).success;
    for (const path of ["/asset/a_0f8e2a6c-1b2d-4c3e-9f00-123456789abc", "/story/st_1", "/short-story"]) assert.ok(opens(path), path);
    for (const path of ["https://evil.example/", "//evil.example/x", "/\\evil.example", "fantasmai://asset/a_1", "/asset/../../x", "/asset/a_1?x=1", "/asset/a_1#x", "", "/", "/a//b", "javascript:alert(1)"]) {
        assert.ok(!opens(path), path);
    }
    assert.ok(pushDataSchema.safeParse({ jobId: "j1", status: "failed" }).success, "no path just opens the app");
});

test("loudnessGainDb and browser render schemas", async () => {
    const { browserRenderFinishRequestSchema, browserRenderSettleResponseSchema, browserRenderStartRequestSchema, browserRenderStartResponseSchema, loudnessGainDb, peaksPass } = await import("../src/render.ts");
    assert.equal(loudnessGainDb({ integrated: -22, truePeak: -10 }), 6);
    assert.equal(loudnessGainDb({ integrated: -26, truePeak: -5 }), 10, "a short peak doesn't hold it back");
    assert.equal(loudnessGainDb({ integrated: -30, truePeak: 0 }), 10.5, "but no peak is turned down by more than 12 dB");
    assert.deepEqual([peaksPass(-5, 10), peaksPass(-12, 10), peaksPass(1, -2)], [true, false, true]);
    assert.equal(loudnessGainDb({ integrated: -50, truePeak: -45 }), 20, "clamped at +20 dB");
    assert.equal(loudnessGainDb({ integrated: 0, truePeak: 0 }), -16);
    assert.equal(loudnessGainDb({ integrated: -65, truePeak: -60 }), 0, "silence stays untouched");
    assert.equal(loudnessGainDb({ integrated: -Infinity, truePeak: -Infinity }), 0);

    const start = browserRenderStartRequestSchema.parse({ durationSec: 12.5 });
    assert.deepEqual(start, { durationSec: 12.5, resolution: "720p", title: "", target: "render" });
    assert.equal(browserRenderStartRequestSchema.safeParse({ durationSec: 0 }).success, false);
    assert.equal(browserRenderStartRequestSchema.safeParse({ durationSec: RENDER_LIMITS.maxDurationSec + 1 }).success, false);
    assert.ok(browserRenderStartResponseSchema.safeParse({ render: { id: "br_1", credits: 2, expiresAt: "2026-12-15T12:00:00.000Z" } }).success);
    assert.ok(browserRenderFinishRequestSchema.safeParse({}).success);
    assert.ok(browserRenderSettleResponseSchema.safeParse({ render: { id: "br_1", status: "succeeded", chargedCredits: 2 } }).success);
});

test("story drafting prompts, parsers and buildOutlineDraft", async () => {
    const {
        buildOutlineDraft, languageName, parseScript, parseShots, sceneCountFor, scriptPrompt, shotCountFor, shotsPrompt,
    } = await import("../src/story-prompts.ts");

    assert.equal(typeof languageName("en"), "string");
    assert.deepEqual([sceneCountFor(30), sceneCountFor(600), shotCountFor(1), shotCountFor(1000)], [1, 15, 1, 24]);

    const context = {
        title: "", idea: "A fox visits the moon", logline: "", aspect: "16:9" as const, targetSec: 60, contentLocale: "en",
        style: { preset: "cinematic", palette: "", lighting: "", lens: "", negative: "", refAssetIds: [] },
        cast: [{ id: "ch_existing", name: "Fox", description: "Red fur" }],
        locations: [{ id: "lo_hill", name: "Snowy Hill", description: "Quiet hill" }],
        scenes: [{ id: "sc_1", order: 0, title: "Night", summary: "Fox looks up", targetSec: 30, locationId: "lo_hill" }],
    };

    const sysScript = scriptPrompt(context);
    assert.match(sysScript, /Fox: Red fur/);
    assert.match(sysScript, /Snowy Hill: Quiet hill/);
    assert.equal(parseScript("not json", 60), null);
    assert.equal(parseScript(JSON.stringify({ scenes: [] }), 60), null);

    const parsedScript = parseScript("```json\n" + JSON.stringify({
        title: "Moon Fox",
        logline: "A fox journeys upward.",
        cast: [{ name: "Ignored", description: "cast already present" }],
        locations: [{ name: " snowy hill ", description: "dup" }, { name: "Crater", description: "Dusty crater" }],
        scenes: [{ title: "Departure", summary: "Fox leaves hill", targetSec: 30, location: "SNOWY HILL" }, { title: "Arrival", summary: "Lands", targetSec: 30, location: "Crater" }],
    }) + "\n```", 60);
    assert.ok(parsedScript);
    const outline = buildOutlineDraft(context, parsedScript, 0);
    assert.equal(outline.newCast.length, 0);
    assert.deepEqual(outline.newLocations.map((l) => l.name), ["Crater"]);
    assert.equal(outline.scenes[0]!.locationId, "lo_hill");
    assert.equal(outline.scenes[1]!.locationId, outline.newLocations[0]!.id);
    assert.equal(outline.credits, 0);

    const sysShots = shotsPrompt(context, context.scenes[0]!, [4, 6, 8], "slow pan");
    assert.match(sysShots, /slow pan/);
    assert.equal(parseShots(JSON.stringify({ shots: [{ description: "  " }] }), [6], context.cast), null);
    const parsedShots = parseShots(JSON.stringify({
        shots: [{ description: "Fox gazes", camera: "wide", durationSec: 5, characters: ["FOX", "Unknown"], dialogue: "Fox: Hello", transition: "crossfade" }],
    }), [4, 6, 8], context.cast);
    assert.ok(parsedShots);
    assert.deepEqual(parsedShots[0]!.characterIds, ["ch_existing"]);
    assert.equal(parsedShots[0]!.durationSec, 6);
    assert.equal(parsedShots[0]!.transition, "crossfade");
});

test("a published item suggests its topic, else its title, and an update only a topic of its own", () => {
    assert.equal(feedItemTopic({ kind: "news", title: "Moon landing", topic: "Why we go back to the Moon" }), "Why we go back to the Moon");
    assert.equal(feedItemTopic({ kind: "trend", title: "Moon landing", topic: "" }), "Moon landing");
    assert.equal(feedItemTopic({ kind: "update", title: "New voices", topic: "" }), "");
    assert.equal(feedItemTopic({ kind: "update", title: "New voices", topic: "Try the new voices" }), "Try the new voices");
});

test("published items count as new until something as recent has been shown", () => {
    const items = [{ id: "b", publishedAt: "2026-12-16T12:00:00.000Z" }, { id: "a", publishedAt: "2026-12-15T12:00:00.000Z" }];
    const unseen = (seen: string) => unseenFeedItems(items, seen).map((item) => item.id);
    assert.deepEqual(unseen(""), ["b", "a"]);
    assert.deepEqual(unseen("2026-12-15T12:00:00.000Z"), ["b"]);
    assert.deepEqual(unseen("2026-12-16T12:00:00.000Z"), []);
});
