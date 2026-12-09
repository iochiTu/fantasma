import { test } from "node:test";
import assert from "node:assert/strict";
import { createMockAdapter, type ProviderAdapter } from "@fantasmai/model-gateway";
import { adaptersFromEnv, createCatalog, routesFromEnv } from "../src/catalog.ts";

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
    assert.deepEqual(Object.keys(adapters).sort(), ["compshare", "compshare-image"]);
    assert.ok(logs.some((line) => line.includes("provider compshare-image: image")));
    const catalog = createCatalog(adapters);
    assert.deepEqual(pick(catalog.get("minimax-h3-image")), { provider: "compshare-image", providerModel: "MiniMax-H3-Image", enabled: true });
    assert.deepEqual(pick(catalog.get("minimax-h3")), { provider: "compshare", providerModel: "MiniMax-H3", enabled: true });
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
    assert.equal(withVideo["minimax-speech"].mode, "mock", "Compshare reads no lines: speech stays a mock");
    const withMinimax = adaptersFromEnv({ MINIMAX_API_KEY: "m" }, { log: () => {} });
    assert.deepEqual([withMinimax.minimax.mode, withMinimax["minimax-speech"].mode], ["live", "live"], "one MiniMax key serves video and speech");
    assert.equal(adaptersFromEnv({ MOCK_PROVIDERS: "0" }, { log: () => {} }).minimax, undefined);
    assert.equal(adaptersFromEnv({ MOCK_PROVIDERS: "0" }, { log: () => {} })["minimax-speech"], undefined);
});

function pick(model: { provider: string; providerModel: string; enabled: boolean } | undefined) {
    return model && { provider: model.provider, providerModel: model.providerModel, enabled: model.enabled };
}
