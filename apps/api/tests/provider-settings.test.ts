import { test } from "node:test";
import assert from "node:assert/strict";
import { generationJobResponseSchema, type AdminAuditEntry, type AdminJob, type AdminPage, type AdminProviders, type GenerationJob } from "@fantasmai/contracts";
import type { PollResult, ProviderAdapter } from "@fantasmai/model-gateway";
import type { ApiConfig } from "../src/config.ts";
import { modelDefinitionsFromEnv, type ProviderSetup } from "../src/catalog.ts";
import { keyHint, openProviderKey, sealProviderKey } from "../src/provider-settings.ts";
import { GatewayError, fakeAdapter, setup, type Setup } from "./helpers.ts";

/** An image model served by alpha, then beta (with a field of its own), then gamma. */
const models = modelDefinitionsFromEnv({
    CATALOG_MODELS: JSON.stringify([{
        id: "duo-image", kind: "image", displayName: "Duo Image", capabilities: ["text_to_image"], tier: "fast",
        pricing: { unit: "image", credits: 4 },
        routes: ["alpha:a-img", { provider: "beta", model: "b-img", params: { quality: "hd" } }, "gamma:c-img"],
    }]),
});

const ALPHA_KEY = "sk-alpha-0123456789-wxyz";
const done: PollResult = { state: "succeeded", output: { url: "data:image/png;base64,iVBORw0KGgo=", contentType: "image/png" } };

/**
 * Like settings: alpha's key (ALPHA_API_KEY) isn't set, so it's off until staff save one; beta's (BETA_API_KEY) is in
 * settings; gamma makes only video. `keysSeen` records what the catalog set providers up with.
 */
function providerSetup(config: Partial<ApiConfig> = {}) {
    const alpha = fakeAdapter("alpha", ["image"], { poll: () => done });
    const beta = fakeAdapter("beta", ["image"], { poll: () => done });
    const gamma = fakeAdapter("gamma", ["video"], { poll: () => done });
    const keysSeen: Record<string, string>[] = [];
    const adaptersFor = (keys: Record<string, string>): Partial<Record<string, ProviderAdapter>> => {
        keysSeen.push(keys);
        return { ...(keys.ALPHA_API_KEY ? { alpha } : {}), beta, gamma };
    };
    const providers: ProviderSetup = {
        known: [
            { name: "alpha", protocol: "bfl", baseUrl: "https://alpha.example", keyName: "ALPHA_API_KEY", keyInSettings: false },
            { name: "beta", protocol: "openai-image", baseUrl: "https://beta.example/v1", keyName: "BETA_API_KEY", keyInSettings: true },
            { name: "gamma", protocol: "fal", keyName: "BETA_API_KEY", keyInSettings: true },
        ],
        adaptersFor,
    };
    const s = setup({ models, adapters: () => adaptersFor({}), providers, config: { admins: ["dev:boss0001"], ...config } });
    return { s, alpha, beta, gamma, keysSeen };
}

const send = (s: Setup, method: string, path: string, body?: unknown, user = "boss0001") =>
    s.call(path, { method, user, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const view = async (s: Setup, user = "boss0001") => {
    const res = await s.call("/v1/admin/providers", { user });
    assert.equal(res.status, 200, await res.clone().text());
    return res.json() as Promise<AdminProviders>;
};
const error = async (res: Response) => ((await res.json()) as { error: { code: string; fields?: Record<string, string[]> } }).error;
async function start(s: Setup): Promise<GenerationJob> {
    const res = await s.post("/v1/generations", { kind: "image", modelId: "duo-image", prompt: "a lighthouse at dusk" });
    assert.equal(res.status, 202, await res.clone().text());
    return generationJobResponseSchema.parse(await res.json()).job;
}
const userId = async (s: Setup, user: string) => ((await (await s.call("/v1/me", { user })).json()) as { user: { id: string } }).user.id;

test("a sealed key opens only with its secret and for its own name", () => {
    const secret = "a-secret-of-at-least-32-characters-long";
    const sealed = sealProviderKey(secret, "MINIMAX_API_KEY", ALPHA_KEY);
    assert.ok(!sealed.includes(ALPHA_KEY));
    assert.notEqual(sealed, sealProviderKey(secret, "MINIMAX_API_KEY", ALPHA_KEY), "each seal has its own IV");
    assert.equal(openProviderKey(secret, "MINIMAX_API_KEY", sealed), ALPHA_KEY);
    assert.throws(() => openProviderKey(`${secret}!`, "MINIMAX_API_KEY", sealed), "another secret");
    assert.throws(() => openProviderKey(secret, "FAL_KEY", sealed), "moved to another row");
    assert.equal(keyHint(ALPHA_KEY), "wxyz");
    assert.equal(keyHint("short-key"), "", "short keys show nothing of themselves");
});

test("staff save a provider key: the provider turns on at once, and the key is never shown or logged", async () => {
    const { s, alpha, beta, keysSeen } = providerSetup();
    const before = await view(s);
    assert.equal(before.keysEditable, true);
    assert.deepEqual(before.providers.map(({ name, mode, keyName }) => [name, mode, keyName]), [
        ["alpha", "off", "ALPHA_API_KEY"], ["beta", "live", "BETA_API_KEY"], ["gamma", "live", "BETA_API_KEY"],
    ]);
    assert.deepEqual(before.keys.map(({ name, providers, source }) => [name, providers, source]), [
        ["ALPHA_API_KEY", ["alpha"], "none"], ["BETA_API_KEY", ["beta", "gamma"], "settings"],
    ]);
    const duo = before.models.find((model) => model.modelId === "duo-image")!;
    assert.deepEqual(duo.routes.map(({ provider, serving, params }) => [provider, serving, params]), [["alpha", false, false], ["beta", true, true], ["gamma", false, false]]);
    assert.equal(duo.source, "settings");

    // An operator may change keys.
    assert.equal((await send(s, "PUT", `/v1/admin/users/${await userId(s, "opal0001")}/role`, { role: "operator" })).status, 200);
    const saved = await send(s, "PUT", "/v1/admin/provider-keys/ALPHA_API_KEY", { key: ` ${ALPHA_KEY} ` }, "opal0001");
    const text = await saved.text();
    assert.equal(saved.status, 200, text);
    assert.ok(!text.includes(ALPHA_KEY) && !text.includes("0123456789"), "the key isn't sent back");
    const after = JSON.parse(text) as AdminProviders;
    assert.deepEqual(after.keys[0], {
        name: "ALPHA_API_KEY", providers: ["alpha"], source: "portal", inSettings: false, hint: "wxyz",
        updatedAt: after.keys[0].updatedAt, updatedBy: await userId(s, "opal0001"),
    });
    assert.equal(after.providers[0].mode, "live");
    assert.deepEqual(keysSeen.at(-1), { ALPHA_API_KEY: ALPHA_KEY }, "trimmed, and given to the providers' setup");
    assert.equal(after.models.find((model) => model.modelId === "duo-image")!.routes[0].serving, true);

    const job = await start(s);
    await s.advance();
    assert.deepEqual([alpha.tasks.length, beta.tasks.length], [1, 0], "new jobs go to the main provider now that it has a key");

    const log = (await (await s.call("/v1/admin/audit?action=provider.key", { user: "boss0001" })).json()) as AdminPage<AdminAuditEntry>;
    assert.equal(log.items.length, 1);
    assert.deepEqual(log.items[0].details, { name: "ALPHA_API_KEY", hint: "wxyz", replaced: false, providers: ["alpha"] });
    const { rows } = await s.services.database.query("SELECT ciphertext FROM provider_keys");
    assert.ok(!String(rows[0].ciphertext).includes(ALPHA_KEY), "stored sealed");

    // Removing it falls back to settings (none here), so the provider turns off again.
    const removed = (await (await send(s, "DELETE", "/v1/admin/provider-keys/ALPHA_API_KEY")).json()) as AdminProviders;
    assert.deepEqual([removed.keys[0].source, removed.providers[0].mode], ["none", "off"]);
    assert.equal((await send(s, "DELETE", "/v1/admin/provider-keys/ALPHA_API_KEY")).status, 404);
    // A task alpha took waits for alpha's key to come back (until the job's deadline), then alpha finishes it.
    const status = async () => ((await (await s.call(`/v1/generations/${job.id}`)).json()) as { job: GenerationJob }).job.status;
    await s.advance(1000);
    assert.equal(await status(), "running");
    await send(s, "PUT", "/v1/admin/provider-keys/ALPHA_API_KEY", { key: ALPHA_KEY });
    await s.advance(30_000);
    assert.deepEqual([await status(), alpha.tasks.length, beta.tasks.length], ["succeeded", 1, 0]);
});

test("only staff with the providers permission change keys, only for settings' key names, and only with a secret", async () => {
    const { s } = providerSetup();
    assert.equal((await send(s, "PUT", "/v1/admin/provider-keys/ALPHA_API_KEY", { key: ALPHA_KEY }, "alice01")).status, 403, "not staff");
    assert.equal((await s.call("/v1/admin/providers", { user: "alice01" })).status, 403);
    assert.equal((await send(s, "PUT", "/v1/admin/provider-keys/DATABASE_URL", { key: ALPHA_KEY })).status, 404, "no other setting can be written");
    const blank = await send(s, "PUT", "/v1/admin/provider-keys/ALPHA_API_KEY", { key: "abc def ghi" });
    assert.equal((await error(blank)).code, "VALIDATION_FAILED");

    const { s: locked } = providerSetup({ providerKeysSecret: undefined });
    assert.equal((await view(locked)).keysEditable, false);
    assert.equal((await error(await send(locked, "PUT", "/v1/admin/provider-keys/ALPHA_API_KEY", { key: ALPHA_KEY }))).code, "NOT_IMPLEMENTED");
});

test("a key saved under another secret is passed over, and settings' key is used", async () => {
    const { s, keysSeen } = providerSetup();
    const boss = await userId(s, "boss0001");
    await s.services.database.query("INSERT INTO provider_keys (name, ciphertext, hint, updated_by, updated_at) VALUES ($1, $2, '', $3, now())",
        ["ALPHA_API_KEY", sealProviderKey("some-other-secret-0123456789abcdef", "ALPHA_API_KEY", ALPHA_KEY), boss]);
    const after = await view(s);
    assert.equal(after.providers[0].mode, "off");
    assert.ok(keysSeen.every((keys) => !keys.ALPHA_API_KEY));
});

test("staff set a model's main provider and failovers; reset puts settings' order back", async () => {
    const { s, alpha, beta } = providerSetup();
    await send(s, "PUT", "/v1/admin/provider-keys/ALPHA_API_KEY", { key: ALPHA_KEY });

    const bad = async (routes: unknown, expected: string) => {
        const res = await send(s, "PUT", "/v1/admin/model-routes/duo-image", { routes });
        assert.equal(res.status, 422, expected);
    };
    await bad([], "at least one");
    await bad([{ provider: "nowhere", providerModel: "x" }], "unknown provider");
    await bad([{ provider: "gamma", providerModel: "x" }], "gamma makes no images");
    const fields = (await error(await send(s, "PUT", "/v1/admin/model-routes/duo-image", { routes: [{ provider: "gamma", providerModel: "x" }, { provider: "nowhere", providerModel: "y" }] }))).fields;
    assert.deepEqual(fields, { routes: ["wrong_kind", "unknown_provider"] });
    await bad([{ provider: "beta", providerModel: "b" }, { provider: "beta", providerModel: "c" }], "each provider once");
    await bad([{ provider: "beta", providerModel: " " }], "a model id");
    assert.equal((await send(s, "PUT", "/v1/admin/model-routes/text-fast", { routes: [{ provider: "beta", providerModel: "x" }] })).status, 404, "text models aren't routed here");

    const res = await send(s, "PUT", "/v1/admin/model-routes/duo-image", { routes: [{ provider: "beta", providerModel: "b-img" }, { provider: "alpha", providerModel: "a-img-v2" }] });
    assert.equal(res.status, 200, await res.clone().text());
    const duo = ((await res.json()) as AdminProviders).models.find((model) => model.modelId === "duo-image")!;
    assert.equal(duo.source, "portal");
    assert.deepEqual(duo.routes.map(({ provider, providerModel, serving, params }) => [provider, providerModel, serving, params]), [
        ["beta", "b-img", true, true], ["alpha", "a-img-v2", true, false],
    ], "beta keeps the field settings give it for the same model");
    assert.deepEqual(duo.settingsRoutes.map((route) => route.provider), ["alpha", "beta", "gamma"]);

    await start(s);
    await s.advance();
    assert.deepEqual([alpha.tasks.length, beta.tasks.length], [0, 1], "beta is the main provider now");
    assert.deepEqual(beta.tasks[0].params, { quality: "hd" });

    // Beta runs out: the task moves to alpha, on the model id staff gave it.
    const { s: s2, alpha: alpha2, beta: beta2 } = providerSetup();
    await send(s2, "PUT", "/v1/admin/provider-keys/ALPHA_API_KEY", { key: ALPHA_KEY });
    await send(s2, "PUT", "/v1/admin/model-routes/duo-image", { routes: [{ provider: "beta", providerModel: "b-img" }, { provider: "alpha", providerModel: "a-img-v2" }] });
    beta2.submit = async () => { throw new GatewayError("PROVIDER_BALANCE", "out of balance", { status: 402 }); };
    await start(s2);
    await s2.advance();
    await s2.advance();
    assert.equal(alpha2.tasks.at(-1)?.model, "a-img-v2");

    const log = (await (await s.call("/v1/admin/audit?action=model.routes", { user: "boss0001" })).json()) as AdminPage<AdminAuditEntry>;
    assert.deepEqual(log.items[0].details, {
        modelId: "duo-image", routes: [{ provider: "beta", providerModel: "b-img" }, { provider: "alpha", providerModel: "a-img-v2" }],
        previous: [{ provider: "alpha", providerModel: "a-img" }, { provider: "beta", providerModel: "b-img" }, { provider: "gamma", providerModel: "c-img" }],
    });

    const reset = (await (await send(s, "DELETE", "/v1/admin/model-routes/duo-image")).json()) as AdminProviders;
    const back = reset.models.find((model) => model.modelId === "duo-image")!;
    assert.deepEqual([back.source, back.routes.map((route) => route.provider)], ["settings", ["alpha", "beta", "gamma"]]);
    assert.equal((await send(s, "DELETE", "/v1/admin/model-routes/duo-image")).status, 404);
});

test("a queued task whose provider lost its key moves to the next one", async () => {
    const { s, alpha, beta } = providerSetup();
    await send(s, "PUT", "/v1/admin/provider-keys/ALPHA_API_KEY", { key: ALPHA_KEY });
    const job = await start(s);
    await send(s, "DELETE", "/v1/admin/provider-keys/ALPHA_API_KEY");
    await s.advance();
    await s.advance();
    await s.advance(1000);
    assert.deepEqual([alpha.tasks.length, beta.tasks.length], [0, 1]);
    const listed = ((await (await s.call("/v1/admin/jobs", { user: "boss0001" })).json()) as AdminPage<AdminJob>).items.find((item) => item.id === job.id)!;
    assert.deepEqual([listed.status, listed.provider, listed.tasks[0].failovers?.map((failover) => [failover.provider, failover.code])], ["succeeded", "beta", [["alpha", "NOT_SET_UP"]]]);
});
