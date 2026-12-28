import { test } from "node:test";
import assert from "node:assert/strict";
import { agentGuide, apiErrorSchema, creditsResponseSchema, meResponseSchema, modelCatalogEntrySchema } from "@fantasmai/contracts";
import { requestLocale } from "../src/i18n.ts";
import { setup } from "./helpers.ts";

test("health check", async () => {
    const { app } = setup();
    const res = await app.request("/health");
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
});

test("errors are localized from Accept-Language", async () => {
    const { call } = setup();
    const zh = await call("/v1/missing", { headers: { "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8" } });
    assert.equal(zh.status, 404);
    assert.equal(zh.headers.get("Content-Language"), "zh-CN");
    const body = apiErrorSchema.parse(await zh.json());
    assert.equal(body.error.code, "NOT_FOUND");
    assert.equal(body.error.message, "没有找到你要的内容。");
    assert.ok(body.error.requestId);

    const en = apiErrorSchema.parse(await (await call("/v1/missing", { headers: { "Accept-Language": "fr-FR, en-GB;q=0.5" } })).json());
    assert.equal(en.error.message, "We couldn't find what you were looking for.");
});

test("?locale= overrides Accept-Language", async () => {
    const { app } = setup();
    const res = await app.request("/v1/missing?locale=zh-CN", { headers: { "Accept-Language": "en" } });
    assert.equal(res.headers.get("Content-Language"), "zh-CN");
});

test("lists supported locales without signing in", async () => {
    const { app } = setup();
    const res = await app.request("/v1/locales", { headers: { "Accept-Language": "zh" } });
    const body = await res.json() as { current: string; locales: { tag: string; name: string }[] };
    assert.equal(body.current, "zh-CN");
    assert.deepEqual(body.locales.map((locale) => locale.tag), ["en", "es", "ja", "pt-BR", "zh-CN"]);
    assert.equal(body.locales.find((locale) => locale.tag === "zh-CN")?.name, "简体中文");
    assert.equal(body.locales.find((locale) => locale.tag === "ja")?.name, "日本語");
    assert.equal(body.locales.find((locale) => locale.tag === "pt-BR")?.name, "Português (Brasil)");
});

test("everything else needs a signed-in user", async () => {
    const { app } = setup();
    for (const token of [undefined, "Bearer nope", "Bearer dev_x"]) {
        const res = await app.request("/v1/me", { headers: token ? { Authorization: token, "Accept-Language": "zh-CN" } : { "Accept-Language": "zh-CN" } });
        assert.equal(res.status, 401);
        assert.equal(apiErrorSchema.parse(await res.json()).error.message, "请先登录后再继续。");
    }
});

test("every non-public route refuses a request without sign-in, however its path is encoded", async () => {
    // Hono before 4.13.16 matched `/v1/*` middleware (the sign-in check) against some paths with an encoded line
    // terminator but still routed them (GHSA-h7mg-cq63-vhpq): a route that answers anything but 401 here is reachable without sign-in.
    const { app } = setup({ config: { admins: ["dev:admin01"] } });
    const PUBLIC = new Set(["/v1/locales", "/v1/models", "/v1/openapi.json", "/v1/agent-guide", "/v1/billing/webhook", "/v1/billing/store/webhook", "/v1/files/*"]);
    const routes = app.routes.filter((route) => route.method !== "ALL" && (route.path.startsWith("/v1/") || route.path === "/mcp") && !PUBLIC.has(route.path));
    assert.ok(routes.length > 60, `only ${routes.length} routes found`);
    const fill = (path: string, value: string) => path.replace(/:[A-Za-z]+/g, value).replace(/\*/g, value);
    let checked = 0;
    for (const { method, path } of routes) {
        const paths = [fill(path, "x1")];
        if (path.startsWith("/v1/")) {
            for (const terminator of ["%0A", "%0D", "%E2%80%A8", "%E2%80%A9"]) paths.push(fill(path, `x1${terminator}`), `${fill(path, "x1")}${terminator}`);
        }
        for (const target of new Set(paths)) {
            const res = await app.request(target, { method, headers: { "Content-Type": "application/json" }, body: method === "GET" ? undefined : "{}" });
            assert.equal(res.status, 401, `${method} ${target} answered ${res.status} without sign-in`);
            checked++;
        }
    }
    assert.ok(checked > 500);
});

test("the agent guide is public and is only the guide's fixed text", async () => {
    const { app } = setup();
    const res = await app.request("/v1/agent-guide");
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { guide: agentGuide("all") });
});

test("a new account gets its signup credits once", async () => {
    const { call } = setup({ config: { signupCredits: 150 } });
    const first = meResponseSchema.parse(await (await call("/v1/me", { headers: { "Accept-Language": "zh-CN" } })).json());
    assert.deepEqual(first.credits, { balance: 150, held: 0, available: 150 });
    assert.equal(first.user.locale, "zh-CN", "the locale the account was created in");
    const again = meResponseSchema.parse(await (await call("/v1/me")).json());
    assert.equal(again.user.id, first.user.id);
    assert.equal(again.credits.balance, 150);
    const credits = creditsResponseSchema.parse(await (await call("/v1/credits")).json());
    assert.deepEqual(credits.entries.map((entry) => [entry.reason, entry.delta]), [["signup_grant", 150]]);

    const other = meResponseSchema.parse(await (await call("/v1/me", { user: "bob0001" })).json());
    assert.notEqual(other.user.id, first.user.id);
});

test("profile updates are validated", async () => {
    const { call } = setup();
    const ok = await call("/v1/me", { method: "PATCH", body: JSON.stringify({ displayName: "Ada", locale: "zh-CN" }) });
    assert.equal(ok.status, 200);
    const body = meResponseSchema.parse(await ok.json());
    assert.equal(body.user.displayName, "Ada");
    assert.equal(body.user.locale, "zh-CN");
    const bad = await call("/v1/me", { method: "PATCH", body: JSON.stringify({ locale: "xx" }) });
    assert.equal(bad.status, 422);
});

test("the model list shows what can run, without provider model ids", async () => {
    const { app } = setup();
    const { models } = await (await app.request("/v1/models")).json() as { models: Record<string, unknown>[] };
    const parsed = models.map((model) => modelCatalogEntrySchema.parse(model));
    assert.deepEqual(parsed.map((model) => [model.id, model.enabled]), [["flux-2-pro", true], ["minimax-h3-image", false], ["minimax-h3", false], ["minimax-speech", false], ["indextts-2.5", false], ["text-fast", false], ["text-quality", false]]);
    assert.ok(models.every((model) => !("providerModel" in model) && !("kind" in model)));
});

test("request locale prefers ?locale, then the profile, then Accept-Language", () => {
    assert.equal(requestLocale({ query: "zh-CN", acceptLanguage: "en" }), "zh-CN");
    assert.equal(requestLocale({ profileLocale: "zh-CN", acceptLanguage: "en" }), "zh-CN");
    assert.equal(requestLocale({ acceptLanguage: "zh-TW,zh;q=0.9" }), "zh-CN");
    assert.equal(requestLocale({ acceptLanguage: "es-MX,es;q=0.9,en;q=0.8" }), "es");
    assert.equal(requestLocale({ acceptLanguage: "pt-PT" }), "pt-BR");
    assert.equal(requestLocale({ acceptLanguage: "de-DE" }), "en");
});

test("every response forbids framing and scripts, but files stay loadable from the web app", async () => {
    const { app } = setup();
    for (const path of ["/health", "/legal/privacy", "/v1/me"]) {
        const res = await app.request(path);
        const csp = res.headers.get("content-security-policy") ?? "";
        assert.match(csp, /default-src 'none'/, path);
        assert.match(csp, /frame-ancestors 'none'/, path);
        assert.doesNotMatch(csp, /script-src/, path);
        assert.equal(res.headers.get("x-content-type-options"), "nosniff", path);
        assert.equal(res.headers.get("x-frame-options"), "DENY", path);
        assert.equal(res.headers.get("cross-origin-resource-policy"), "cross-origin", path);
    }
});

test("CORS allows local dev origins by default, and only the configured ones when set", async () => {
    const preflight = (app: ReturnType<typeof setup>["app"], origin: string) => app.request("/v1/me", { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "GET" } });
    const dev = setup().app;
    assert.equal((await preflight(dev, "http://localhost:8091")).headers.get("access-control-allow-origin"), "http://localhost:8091");
    assert.equal((await preflight(dev, "https://evil.example")).headers.get("access-control-allow-origin"), null);
    for (const origin of ["http://device-b.localhost:3100", "http://127.0.0.1:3100", "http://[::1]:3100"]) {
        assert.equal((await preflight(dev, origin)).headers.get("access-control-allow-origin"), origin, origin);
    }
    for (const origin of ["http://localhost.evil.example", "http://evil-localhost:3100", "https://localhost.example"]) {
        assert.equal((await preflight(dev, origin)).headers.get("access-control-allow-origin"), null, origin);
    }
    const strict = setup({ config: { corsOrigins: ["https://app.fantasmai.example"] } }).app;
    assert.equal((await preflight(strict, "https://app.fantasmai.example")).headers.get("access-control-allow-origin"), "https://app.fantasmai.example");
    assert.equal((await preflight(strict, "http://localhost:8091")).headers.get("access-control-allow-origin"), null);
});
