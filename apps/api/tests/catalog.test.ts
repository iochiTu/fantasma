import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { generationJobResponseSchema, modelListSchema, storySpeechModel } from "@fantasmai/contracts";
import { createMockAdapter, type GenerationTask, type ProviderAdapter } from "@fantasmai/model-gateway";
import { adaptersFromEnv, createCatalog, modelDefinitionsFromEnv, providerSetupFromEnv, routesFromEnv } from "../src/catalog.ts";
import { setup } from "./helpers.ts";

const video = (provider: string): ProviderAdapter => ({ ...createMockAdapter({ provider }), provider, kinds: ["video"] });

test("a media model is served by its first route whose provider is set up", () => {
    const official = createCatalog({ minimax: video("minimax"), compshare: video("compshare") });
    assert.deepEqual(pick(official.get("minimax-h3")), { provider: "minimax", providerModel: "MiniMax-H3", enabled: true });

    const onlyCompshare = createCatalog({ compshare: video("compshare") });
    assert.deepEqual(pick(onlyCompshare.get("minimax-h3")), { provider: "compshare", providerModel: "MiniMax-H3", enabled: true });

    const none = createCatalog({});
    assert.equal(none.get("minimax-h3")?.enabled, false);
    assert.equal(none.get("minimax-h3-image")?.enabled, false);
});

test("a model's serving routes are those whose provider is set up for its kind, in order", () => {
    const image: ProviderAdapter = { ...createMockAdapter({ provider: "packy" }), provider: "packy", kinds: ["image"] };
    const routes = routesFromEnv({ MODEL_MINIMAX_H3: "compshare:MiniMax-H3,packy:minimax-h3-lite,minimax:MiniMax-H3" });
    const catalog = createCatalog({ minimax: video("minimax"), compshare: video("compshare"), packy: image }, { routes });
    assert.deepEqual(catalog.servingRoutes("minimax-h3").map((route) => route.provider), ["compshare", "minimax"], "packy serves images only");
    assert.deepEqual(catalog.servingRoutes("flux-2-pro"), [], "no bfl provider");
    assert.deepEqual(catalog.servingRoutes("no-such-model"), []);
});

test("settings can reorder or replace a model's routes", () => {
    const routes = routesFromEnv({ MODEL_MINIMAX_H3: "compshare:MiniMax-H3, packy:minimax-h3-lite", MODEL_MINIMAX_H3_IMAGE: "apimart:minimax-h3-image" });
    assert.deepEqual(routes["minimax-h3"], [{ provider: "compshare", providerModel: "MiniMax-H3" }, { provider: "packy", providerModel: "minimax-h3-lite" }]);
    const catalog = createCatalog({ minimax: video("minimax"), packy: video("packy") }, { routes });
    assert.deepEqual(pick(catalog.get("minimax-h3")), { provider: "packy", providerModel: "minimax-h3-lite", enabled: true }, "minimax isn't listed any more");
    assert.equal(catalog.providerModel("minimax-h3", "compshare"), "MiniMax-H3", "a task queued for compshare still finds its model id");
    assert.equal(catalog.providerModel("minimax-h3", "bfl"), undefined);
    assert.throws(() => routesFromEnv({ MODEL_MINIMAX_H3: "MiniMax-H3" }), /must look like/);
});

test("providers come from keys in settings; a provider that can't serve a model's kind doesn't enable it", () => {
    const logs: string[] = [];
    const adapters = adaptersFromEnv({ NODE_ENV: "production", COMPSHARE_H3_API_KEY: "sk-ml-x" }, { log: (line) => logs.push(line) });
    assert.deepEqual(Object.keys(adapters).sort(), ["compshare", "compshare-image", "compshare-speech"]);
    assert.ok(logs.some((line) => line.includes("provider compshare-image: image")));
    const catalog = createCatalog(adapters);
    assert.deepEqual(pick(catalog.get("minimax-h3-image")), { provider: "compshare-image", providerModel: "MiniMax-H3-Image", enabled: true });
    assert.deepEqual(pick(catalog.get("minimax-h3")), { provider: "compshare", providerModel: "MiniMax-H3", enabled: true });
    assert.deepEqual(pick(catalog.get("indextts-2.5")), { provider: "compshare-speech", providerModel: "indextts2.5", enabled: true });
    assert.equal(storySpeechModel(catalog.publicEntries())?.id, "indextts-2.5", "stories read with it while MiniMax has no key");
    assert.equal(catalog.get("flux-2-pro")?.enabled, false, "no BFL key, and no mock in production");

    const wrongKind = createCatalog({ "compshare-image": video("compshare-image") });
    assert.equal(wrongKind.get("minimax-h3-image")?.enabled, false);
});

test("development answers from mocks without keys: images from bfl's, video from minimax's route, speech from minimax-speech's", () => {
    const dev = adaptersFromEnv({}, { log: () => {} });
    assert.deepEqual(Object.keys(dev).sort(), ["bfl", "minimax", "minimax-speech"]);
    assert.deepEqual(dev.minimax.kinds, ["video"]);
    assert.deepEqual(dev["minimax-speech"].kinds, ["audio"]);
    const catalog = createCatalog(dev);
    assert.deepEqual(pick(catalog.get("minimax-h3")), { provider: "minimax", providerModel: "MiniMax-H3", enabled: true });
    assert.deepEqual(pick(catalog.get("minimax-speech")), { provider: "minimax-speech", providerModel: "speech-2.8-hd", enabled: true });

    const withVideo = adaptersFromEnv({ COMPSHARE_H3_API_KEY: "sk-ml-x" }, { log: () => {} });
    assert.equal(withVideo.minimax, undefined, "a real video provider replaces the mock");
    assert.deepEqual([withVideo["compshare-speech"].mode, withVideo["minimax-speech"]], ["live", undefined], "the same key reads lines, so speech needs no mock");
    const both = createCatalog(adaptersFromEnv({ COMPSHARE_H3_API_KEY: "sk-ml-x", MINIMAX_API_KEY: "m" }, { log: () => {} }));
    assert.equal(storySpeechModel(both.publicEntries())?.id, "minimax-speech", "MiniMax reads more languages");
    const withMinimax = adaptersFromEnv({ MINIMAX_API_KEY: "m" }, { log: () => {} });
    assert.deepEqual([withMinimax.minimax.mode, withMinimax["minimax-speech"].mode], ["live", "live"], "one MiniMax key serves video and speech");
    assert.equal(adaptersFromEnv({ MOCK_PROVIDERS: "0" }, { log: () => {} }).minimax, undefined);
    assert.equal(adaptersFromEnv({ MOCK_PROVIDERS: "0" }, { log: () => {} })["minimax-speech"], undefined);
});

function pick(model: { provider: string; providerModel: string; enabled: boolean } | undefined) {
    return model && { provider: model.provider, providerModel: model.providerModel, enabled: model.enabled };
}

const KLING = {
    id: "kling-2.1", kind: "video", displayName: "Kling 2.1", capabilities: ["image_to_video_first", "text_to_video"], tier: "fast",
    durationsSec: [5, 10], resolutions: ["720p", "1080p"], aspectRatios: ["16:9", "9:16", "1:1"],
    pricing: { unit: "second", creditsByResolution: { "720p": 6, "1080p": 10 } },
    routes: [{ provider: "fal", model: "fal-ai/kling-video/v2.1/standard/image-to-video", params: { negative_prompt: "blur" } }, "newapi:kling-v2-1"],
};

test("CATALOG_MODELS adds models, and may redefine a built-in one; each is offered once a route's provider is set up", () => {
    const models = modelDefinitionsFromEnv({
        CATALOG_MODELS: JSON.stringify([KLING, {
            id: "minimax-h3-image", kind: "image", displayName: "MiniMax H3 Image", capabilities: ["text_to_image", "image_edit_multi_ref"], tier: "fast",
            aspectRatios: ["1:1", "16:9", "9:16"], maxReferenceImages: 10, pricing: { unit: "image", credits: 4 }, routes: ["compshare-image:MiniMax-H3-Image"],
        }]),
    });
    assert.deepEqual(models[0].routes, [
        { provider: "fal", providerModel: "fal-ai/kling-video/v2.1/standard/image-to-video", params: { negative_prompt: "blur" } },
        { provider: "newapi", providerModel: "kling-v2-1" },
    ]);
    const image = { ...video("compshare-image"), kinds: ["image" as const] };
    const catalog = createCatalog({ fal: video("fal"), "compshare-image": image }, { models });
    assert.deepEqual(pick(catalog.get("kling-2.1")), { provider: "fal", providerModel: "fal-ai/kling-video/v2.1/standard/image-to-video", enabled: true });
    assert.deepEqual(catalog.route("kling-2.1", "fal")?.params, { negative_prompt: "blur" });
    assert.deepEqual(catalog.get("minimax-h3-image")?.pricing, { unit: "image", credits: 4 }, "the price comes from settings");
    assert.equal(catalog.models.filter((model) => model.id === "minimax-h3-image").length, 1);
    const listed = modelListSchema.parse({ models: catalog.publicEntries() }).models.find((model) => model.id === "kling-2.1");
    assert.ok(listed && !("routes" in listed) && !("params" in listed) && !("providerModel" in listed), "clients never see routes");

    assert.equal(createCatalog({}, { models }).get("kling-2.1")?.enabled, false, "no fal or newapi provider");

    // MODEL_<ID> reorders a defined model's routes, keeping a route's params.
    const routes = routesFromEnv({ MODEL_KLING_2_1: "newapi:kling-v2-1,fal:fal-ai/kling-video/v2.1/standard/image-to-video" }, models);
    const reordered = createCatalog({ fal: video("fal"), newapi: video("newapi") }, { models, routes });
    assert.equal(reordered.get("kling-2.1")?.provider, "newapi");
    assert.deepEqual(reordered.route("kling-2.1", "fal")?.params, { negative_prompt: "blur" });
});

test("CATALOG_MODELS_FILE reads the same list from a file; mistakes stop the server with what's wrong", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "fm-models-"));
    try {
        const file = path.join(dir, "models.json");
        writeFileSync(file, JSON.stringify([KLING]));
        assert.equal(modelDefinitionsFromEnv({ CATALOG_MODELS_FILE: file })[0].id, "kling-2.1");
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
    assert.deepEqual(modelDefinitionsFromEnv({}), []);
    const wrong = (model: Record<string, unknown>) => () => modelDefinitionsFromEnv({ CATALOG_MODELS: JSON.stringify([{ ...KLING, ...model }]) });
    assert.throws(() => modelDefinitionsFromEnv({ CATALOG_MODELS: "[{" }), /CATALOG_MODELS: .*JSON/);
    assert.throws(wrong({ capabilities: ["text_to_image"] }), /capabilities: text_to_image can't be a video model's/);
    assert.throws(wrong({ pricing: { unit: "image", credits: 3 } }), /pricing: a video model is priced per second/);
    assert.throws(wrong({ resolutions: ["720p", "4k"] }), /no price for 4k/);
    assert.throws(wrong({ durationsSec: undefined }), /durationsSec: a video model lists the lengths/);
    assert.throws(wrong({ routes: ["kling-v2-1"] }), /provider:model/);
    assert.throws(wrong({ id: "Kling 2" }), /id/);
    assert.throws(wrong({ voice: "x" }), /Unrecognized key/);
    assert.throws(() => modelDefinitionsFromEnv({ CATALOG_MODELS: JSON.stringify([KLING, KLING]) }), /defined twice/);
    assert.throws(wrong({ id: "text-fast" }), /text model/);
});

test("a job on a model from settings reaches its provider with the route's model id and params", async () => {
    const tasks: GenerationTask[] = [];
    const models = modelDefinitionsFromEnv({
        CATALOG_MODELS: JSON.stringify([{
            id: "seedream-4", kind: "image", displayName: "Seedream 4", capabilities: ["text_to_image"], tier: "quality",
            pricing: { unit: "image", credits: 3 }, routes: [{ provider: "fal", model: "fal-ai/bytedance/seedream/v4/text-to-image", params: { enhance_prompt: true } }],
        }]),
    });
    const s = setup({
        models,
        adapters: (now) => {
            const mock = createMockAdapter({ provider: "fal", delayMs: 0, now });
            return { fal: { ...mock, submit: (task) => (tasks.push(task), mock.submit(task)) } };
        },
    });
    const listed = modelListSchema.parse(await (await s.call("/v1/models")).json()).models.find((model) => model.id === "seedream-4");
    assert.equal(listed?.enabled, true);
    const res = await s.post("/v1/generations", { kind: "image", modelId: "seedream-4", prompt: "a lighthouse at dusk", aspectRatio: "9:16" });
    assert.equal(res.status, 202, await res.clone().text());
    const { job } = generationJobResponseSchema.parse(await res.json());
    assert.equal(job.heldCredits, 3);
    await s.advance();
    await s.advance(10);
    assert.equal(tasks.length, 1);
    assert.deepEqual([tasks[0].model, tasks[0].params, tasks[0].kind === "image" && tasks[0].aspectRatio], ["fal-ai/bytedance/seedream/v4/text-to-image", { enhance_prompt: true }, "9:16"]);
});

test("keys from the admin portal set up only settings' providers, and never another setting", async () => {
    const env = { NODE_ENV: "production", PROVIDER_PACKY: "minimax-v2 https://cf.api.fan", FAL_KEY: "f" };
    const setupFromEnv = providerSetupFromEnv(env, { log: () => undefined });
    assert.deepEqual(setupFromEnv.known.filter((provider) => ["packy", "fal", "bfl"].includes(provider.name)).map(({ name, keyName, keyInSettings }) => [name, keyName, keyInSettings]), [
        ["bfl", "BFL_API_KEY", false], ["fal", "FAL_KEY", true], ["packy", "PROVIDER_PACKY_API_KEY", false],
    ]);
    assert.deepEqual(Object.keys(adaptersFromEnv(env, { log: () => undefined })), ["fal"], "packy waits for its key");
    const withKeys = setupFromEnv.adaptersFor({ PROVIDER_PACKY_API_KEY: "p", BFL_API_KEY: "b", PROVIDER_EVIL: "fal https://evil.example", PROVIDER_EVIL_API_KEY: "e", NODE_ENV: "development" });
    assert.deepEqual(Object.keys(withKeys).sort(), ["bfl", "fal", "packy"], "no provider is defined, and development's mocks don't appear");

    // The catalog follows saved keys and order on refresh.
    let saved = { keys: {} as Record<string, string>, routes: {} as Record<string, { provider: string; providerModel: string }[]> };
    const catalog = createCatalog({}, { portal: async () => saved, adaptersFor: setupFromEnv.adaptersFor });
    await catalog.refresh({ force: true });
    assert.equal(catalog.get("flux-2-pro")?.enabled, false);
    saved = { keys: { BFL_API_KEY: "b" }, routes: { "flux-2-pro": [{ provider: "fal", providerModel: "fal-ai/flux-2-pro" }, { provider: "bfl", providerModel: "flux-2-pro" }] } };
    await catalog.refresh({ force: true });
    assert.deepEqual([catalog.get("flux-2-pro")?.enabled, catalog.get("flux-2-pro")?.provider, catalog.routesFromPortal("flux-2-pro")], [true, "fal", true]);
    assert.deepEqual(catalog.servingRoutes("flux-2-pro").map((route) => route.provider), ["fal", "bfl"]);
    assert.deepEqual(catalog.settingsRoutes("flux-2-pro").map((route) => route.provider), ["bfl"]);
});
