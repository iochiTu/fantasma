import { test } from "node:test";
import assert from "node:assert/strict";
import { apiErrorSchema } from "@fantasmai/contracts";
import { createApp } from "../src/app.ts";
import { loadCatalog } from "../src/catalog.ts";
import { requestLocale } from "../src/i18n.ts";

const app = createApp({ catalog: loadCatalog({}) });

test("health check", async () => {
    const res = await app.request("/health");
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
});

test("errors are localized from Accept-Language", async () => {
    const zh = await app.request("/v1/missing", { headers: { "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8" } });
    assert.equal(zh.status, 404);
    assert.equal(zh.headers.get("Content-Language"), "zh-CN");
    const body = apiErrorSchema.parse(await zh.json());
    assert.equal(body.error.code, "NOT_FOUND");
    assert.equal(body.error.message, "没有找到你要的内容。");
    assert.ok(body.error.requestId);

    const en = apiErrorSchema.parse(await (await app.request("/v1/missing", { headers: { "Accept-Language": "fr-FR, en-GB;q=0.5" } })).json());
    assert.equal(en.error.message, "We couldn't find what you were looking for.");
});

test("?locale= overrides Accept-Language", async () => {
    const res = await app.request("/v1/missing?locale=zh-CN", { headers: { "Accept-Language": "en" } });
    assert.equal(res.headers.get("Content-Language"), "zh-CN");
});

test("lists supported locales", async () => {
    const res = await app.request("/v1/locales", { headers: { "Accept-Language": "zh" } });
    const body = await res.json() as { current: string; locales: { tag: string; name: string }[] };
    assert.equal(body.current, "zh-CN");
    assert.deepEqual(body.locales.map((locale) => locale.tag), ["en", "zh-CN"]);
    assert.equal(body.locales[1].name, "简体中文");
});

test("generation requests are validated with field codes", async () => {
    const res = await app.request("/v1/generations", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept-Language": "zh-CN" },
        body: JSON.stringify({ kind: "image", modelId: "flux-2-pro", prompt: "" }),
    });
    assert.equal(res.status, 422);
    const body = apiErrorSchema.parse(await res.json());
    assert.equal(body.error.code, "VALIDATION_FAILED");
    assert.equal(body.error.message, "部分内容填写有误，请检查后重试。");
    assert.ok(body.error.fields?.prompt);
});

test("models without provider keys are unavailable", async () => {
    const res = await app.request("/v1/generations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "video", modelId: "minimax-h3", prompt: "slow dolly in", durationSec: 6, resolution: "768p" }),
    });
    assert.equal(res.status, 503);
    assert.equal(apiErrorSchema.parse(await res.json()).error.code, "MODEL_UNAVAILABLE");
});

test("catalog enables a model only when its key is configured", () => {
    assert.deepEqual(loadCatalog({ MINIMAX_API_KEY: "x" }).filter((entry) => entry.enabled).map((entry) => entry.id), ["minimax-h3"]);
});

test("requestLocale order: query, profile, header, default", () => {
    assert.equal(requestLocale({ query: "zh-CN", profileLocale: "en", acceptLanguage: "en" }), "zh-CN");
    assert.equal(requestLocale({ profileLocale: "zh-CN", acceptLanguage: "en" }), "zh-CN");
    assert.equal(requestLocale({ query: "xx", acceptLanguage: "zh-TW" }), "zh-CN");
    assert.equal(requestLocale({}), "en");
});
