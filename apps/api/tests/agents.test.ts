import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
    apiErrorSchema, apiKeyListSchema, apiKeyResponseSchema, assetSchema, createdApiKeySchema, generationJobResponseSchema, meResponseSchema,
    type GenerationJob,
} from "@fantasmai/contracts";
import { createMockAdapter } from "@fantasmai/model-gateway";
import { fetchPublicUrl, isBlockedAddress } from "../src/remote.ts";
import { fakeAdapter, setup, type Setup } from "./helpers.ts";

/** A PNG signature and IHDR header: enough to be recognized and measured. */
function png(width: number, height: number) {
    const bytes = new Uint8Array(33);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    const view = new DataView(bytes.buffer);
    view.setUint32(16, width);
    view.setUint32(20, height);
    return bytes;
}

const image = (extra: Record<string, unknown> = {}) => ({ kind: "image", modelId: "flux-2-pro", prompt: "a red fox in snow", ...extra });

async function error(res: Response) {
    return { status: res.status, ...apiErrorSchema.parse(await res.json()).error };
}

async function job(res: Response): Promise<GenerationJob> {
    assert.ok(res.status < 300, `HTTP ${res.status}: ${await res.clone().text()}`);
    return generationJobResponseSchema.parse(await res.json()).job;
}

async function makeKey(s: Setup, body: Record<string, unknown> = { name: "Claude" }, user?: string) {
    const res = await s.post("/v1/api-keys", body, user);
    assert.equal(res.status, 201, await res.clone().text());
    return createdApiKeySchema.parse(await res.json());
}

/** A request signed with an API key instead of the user's session. */
function withKey(s: Setup, secret: string, path: string, init: RequestInit = {}) {
    return s.app.request(path, { ...init, headers: { "Content-Type": "application/json", ...init.headers, Authorization: `Bearer ${secret}` } });
}

test("an API key signs in as its user, is listed without its secret, and stops working once revoked", async () => {
    const s = setup();
    const { key, secret } = await makeKey(s, { name: "Claude Desktop", creditLimit: 500 });
    assert.match(secret, /^fm_[A-Za-z0-9_-]{43}$/);
    assert.equal(key.hint, secret.slice(0, 9));
    assert.deepEqual([key.name, key.creditLimit, key.creditsUsed], ["Claude Desktop", 500, 0]);

    const me = meResponseSchema.parse(await (await withKey(s, secret, "/v1/me")).json());
    const own = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    assert.equal(me.user.id, own.user.id);

    const listed = await (await s.call("/v1/api-keys")).text();
    assert.ok(!listed.includes(secret), "the secret is shown once only");
    const keys = apiKeyListSchema.parse(JSON.parse(listed)).keys;
    assert.equal(keys.length, 1);
    assert.ok(keys[0].lastUsedAt, "use is noted");

    // Another user can't see or revoke it.
    assert.equal(apiKeyListSchema.parse(await (await s.call("/v1/api-keys", { user: "bob00001" })).json()).keys.length, 0);
    assert.equal((await s.call(`/v1/api-keys/${key.id}`, { method: "DELETE", user: "bob00001" })).status, 404);

    assert.equal((await s.call(`/v1/api-keys/${key.id}`, { method: "DELETE" })).status, 204);
    const revoked = await withKey(s, secret, "/v1/me");
    assert.equal(revoked.status, 401);
    assert.equal(revoked.headers.get("www-authenticate"), 'Bearer realm="fantasmai"');
    assert.equal(apiKeyListSchema.parse(await (await s.call("/v1/api-keys")).json()).keys.length, 0);
    assert.equal((await withKey(s, "fm_not-a-real-key", "/v1/me")).status, 401);
});

test("a key reaches only what agents need: not key management, billing, invites, profile or sync", async () => {
    const s = setup();
    const { secret } = await makeKey(s);
    for (const [method, path] of [["GET", "/v1/api-keys"], ["POST", "/v1/api-keys"], ["POST", "/v1/billing/checkout"], ["POST", "/v1/referrals/redeem"],
        ["PATCH", "/v1/me"], ["GET", "/v1/sync/workspace/manifest.json"], ["GET", "/v1/referrals"]]) {
        const res = await withKey(s, secret, path, { method, body: method === "GET" ? undefined : "{}" });
        assert.equal((await error(res)).code, "FORBIDDEN", `${method} ${path}`);
    }
    assert.equal((await withKey(s, secret, "/v1/credits")).status, 200);
    assert.equal((await withKey(s, secret, "/v1/generations")).status, 200);
});

test("a key's credit cap limits what it can spend, without limiting the account's own session", async () => {
    const s = setup();
    const { key, secret } = await makeKey(s, { name: "Agent", creditLimit: 10 });
    const first = await job(await withKey(s, secret, "/v1/generations", { method: "POST", body: JSON.stringify(image()) })); // holds 8
    const refused = await error(await withKey(s, secret, "/v1/generations", { method: "POST", body: JSON.stringify(image()) }));
    assert.deepEqual([refused.status, refused.code], [402, "API_KEY_LIMIT_REACHED"]);
    assert.equal((await s.post("/v1/generations", image())).status, 202, "the session isn't capped");

    await s.advance();
    await s.advance(1000);
    assert.equal((await job(await withKey(s, secret, `/v1/generations/${first.id}`))).status, "succeeded");
    const used = apiKeyResponseSchema.parse(await (await s.call(`/v1/api-keys/${key.id}`, { method: "PATCH", body: JSON.stringify({ creditLimit: 16 }) })).json()).key;
    assert.deepEqual([used.creditsUsed, used.creditLimit], [8, 16], "only the key's own charge counts");
    assert.equal((await withKey(s, secret, "/v1/generations", { method: "POST", body: JSON.stringify(image()) })).status, 202, "raising the cap lets it spend again");

    const cleared = apiKeyResponseSchema.parse(await (await s.call(`/v1/api-keys/${key.id}`, { method: "PATCH", body: JSON.stringify({ creditLimit: null, name: "Renamed" }) })).json()).key;
    assert.deepEqual([cleared.name, cleared.creditLimit], ["Renamed", null]);
});

test("an Idempotency-Key makes a retried request return the first job instead of paying twice", async () => {
    const s = setup();
    const send = (body: unknown, key = "retry-1") => s.call("/v1/generations", { method: "POST", body: JSON.stringify(body), headers: { "Idempotency-Key": key } });
    const first = await send(image());
    assert.equal(first.status, 202);
    const again = await send({ ...image(), aspectRatio: "1:1" }); // same request: aspectRatio "1:1" is the default
    assert.equal(again.status, 200);
    assert.equal((await job(again)).id, (await job(first)).id);
    const credits = meResponseSchema.parse(await (await s.call("/v1/me")).json()).credits;
    assert.equal(credits.held, 8, "held once");

    const changed = await error(await send(image({ prompt: "something else" })));
    assert.deepEqual([changed.status, changed.code], [409, "IDEMPOTENCY_KEY_REUSED"]);
    // Keys are per user.
    assert.equal((await s.call("/v1/generations", { method: "POST", body: JSON.stringify(image()), headers: { "Idempotency-Key": "retry-1" }, user: "bob00001" })).status, 202);
    assert.equal((await error(await send(image(), " "))).code, "VALIDATION_FAILED");
});

test("GET /v1/generations/:id?wait= returns as soon as the job finishes", async () => {
    const s = setup();
    const started = await job(await s.post("/v1/generations", image()));
    const waiting = s.call(`/v1/generations/${started.id}?wait=20`);
    await s.advance();
    await s.advance(1000);
    const finished = await job(await waiting);
    assert.equal(finished.status, "succeeded");
    assert.equal(finished.results.length, 1);
    // Running out of time returns the job as it stands.
    const other = await job(await s.post("/v1/generations", image()));
    const t0 = Date.now();
    assert.ok(["queued", "running"].includes((await job(await s.call(`/v1/generations/${other.id}?wait=1`))).status));
    assert.ok(Date.now() - t0 >= 900);
    assert.equal((await s.call("/v1/generations/job_missing?wait=1")).status, 404);
});

test("images can be added from a URL or as base64 JSON", async () => {
    const fetched: string[] = [];
    const s = setup({ fetchRemote: async (url) => { fetched.push(url); return png(640, 360); } });
    const fromUrl = assetSchema.parse((await (await s.post("/v1/assets", { url: "https://example.com/frame.png" })).json()).asset);
    assert.deepEqual([fromUrl.kind, fromUrl.width, fromUrl.height, fromUrl.source], ["image", 640, 360, "upload"]);
    assert.deepEqual(fetched, ["https://example.com/frame.png"]);

    const data = Buffer.from(png(32, 32)).toString("base64");
    for (const body of [{ data }, { data: `data:image/png;base64,${data}` }]) {
        const res = await s.post("/v1/assets", body);
        assert.equal(res.status, 201, await res.clone().text());
        assert.equal(assetSchema.parse((await res.json()).asset).width, 32);
    }
    assert.deepEqual((await error(await s.post("/v1/assets", { data: "not base64!" }))).fields, { data: ["invalid_base64"] });
    assert.deepEqual((await error(await s.post("/v1/assets", { data: Buffer.from("hello").toString("base64") }))).fields, { data: ["unsupported_type"] });
    assert.equal((await error(await s.post("/v1/assets", { url: "https://example.com/a.png", data }))).code, "VALIDATION_FAILED");
});

test("URL imports refuse private and local addresses", async () => {
    for (const address of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "not-an-ip"]) {
        assert.ok(isBlockedAddress(address), address);
    }
    for (const address of ["93.184.216.34", "1.1.1.1", "2606:4700:4700::1111"]) assert.ok(!isBlockedAddress(address), address);
    for (const url of ["http://127.0.0.1:8787/v1/me", "http://[::1]/", "http://localhost/", "http://169.254.169.254/latest/meta-data", "file:///etc/passwd", "http://user:pw@example.com/a.png"]) {
        await assert.rejects(fetchPublicUrl(url, { maxBytes: 1024 }), (err: { code?: string; fields?: Record<string, string[]> }) => {
            assert.equal(err.code, "VALIDATION_FAILED", url);
            assert.ok(["blocked_address", "unsupported_scheme", "credentials_not_allowed"].includes(err.fields?.url?.[0] ?? ""), `${url}: ${JSON.stringify(err.fields)}`);
            return true;
        });
    }
});

test("the OpenAPI document describes the agent routes and needs no sign-in", async () => {
    const s = setup({ config: { publicBaseUrl: "https://api.example.com" } });
    const res = await s.app.request("/v1/openapi.json");
    assert.equal(res.status, 200);
    const doc = await res.json() as { openapi: string; servers: { url: string }[]; paths: Record<string, Record<string, { operationId: string }>>; components: { schemas: Record<string, unknown> } };
    assert.equal(doc.openapi, "3.1.0");
    assert.deepEqual(doc.servers, [{ url: "https://api.example.com" }]);
    const operations = Object.values(doc.paths).flatMap((methods) => Object.values(methods).map((op) => op.operationId));
    assert.deepEqual(operations.sort(), ["cancelGeneration", "deleteAsset", "getAccount", "getAsset", "getGeneration", "listGenerations", "listModels", "startGeneration", "startRender", "uploadImage"]);
    assert.ok(doc.components.schemas.GenerationRequest && doc.components.schemas.GenerationJob);
});

async function mcpClient(s: Setup, secret: string) {
    const transport = new StreamableHTTPClientTransport(new URL("http://api.test/mcp"), {
        fetch: async (url, init) => s.app.request(String(url), init),
        requestInit: { headers: { Authorization: `Bearer ${secret}` } },
    });
    const client = new Client({ name: "test-agent", version: "1.0.0" });
    await client.connect(transport);
    return client;
}

type Structured<T> = { structuredContent?: T; isError?: boolean; content: unknown };

test("an agent makes media over MCP with an API key", async () => {
    const s = setup({
        fetchRemote: async () => png(1280, 720),
        adapters: (now) => ({ bfl: createMockAdapter({ provider: "bfl", delayMs: 1000, now }), minimax: fakeAdapter("minimax", ["video"]) }),
    });
    const { key, secret } = await makeKey(s, { name: "Claude", creditLimit: 90 });
    const client = await mcpClient(s, secret);
    assert.match(client.getInstructions() ?? "", /generate_video/);

    const tools = (await client.listTools()).tools.map((tool) => tool.name).sort();
    assert.deepEqual(tools, ["cancel_generation", "delete_asset", "estimate_cost", "generate_image", "generate_video", "get_account", "get_generation", "list_generations", "list_models", "render_video", "upload_audio", "upload_image"]);

    const models = (await client.callTool({ name: "list_models" }) as Structured<{ models: { id: string; kind: string }[] }>).structuredContent!.models;
    assert.deepEqual(models.map((model) => [model.id, model.kind]), [["flux-2-pro", "image"], ["minimax-h3", "video"]], "no text models");

    const frame = (await client.callTool({ name: "upload_image", arguments: { url: "https://example.com/first.png" } }) as Structured<{ asset: { id: string; width: number } }>).structuredContent!.asset;
    assert.equal(frame.width, 1280);

    const estimate = (await client.callTool({ name: "estimate_cost", arguments: { kind: "video", prompt: "the fox runs", firstFrameAssetId: frame.id, aspectRatio: "9:16" } }) as Structured<{ credits: number; request: { durationSec: number; resolution: string } }>).structuredContent!;
    assert.deepEqual([estimate.credits, estimate.request.durationSec, estimate.request.resolution], [72, 6, "768p"]);

    const video = await client.callTool({ name: "generate_video", arguments: { prompt: "the fox runs", firstFrameAssetId: frame.id, aspectRatio: "9:16", idempotencyKey: "clip-1" } }) as Structured<{ job: GenerationJob }>;
    assert.equal(video.structuredContent!.job.heldCredits, 72);
    const retried = await client.callTool({ name: "generate_video", arguments: { prompt: "the fox runs", firstFrameAssetId: frame.id, aspectRatio: "9:16", idempotencyKey: "clip-1" } }) as Structured<{ job: GenerationJob; existing?: boolean }>;
    assert.equal(retried.structuredContent!.job.id, video.structuredContent!.job.id);
    assert.equal(retried.structuredContent!.existing, true);

    // 72 held + 8 = 80 of the key's 90; a second clip would pass the cap.
    const picture = (await client.callTool({ name: "generate_image", arguments: { prompt: "a fox keyframe" } }) as Structured<{ job: GenerationJob }>).structuredContent!.job;
    const capped = await client.callTool({ name: "generate_image", arguments: { prompt: "another", count: 2 } }) as Structured<never> & { content: { text: string }[] };
    assert.equal(capped.isError, true);
    assert.equal(JSON.parse(capped.content[0].text).error.code, "API_KEY_LIMIT_REACHED");

    const waiting = client.callTool({ name: "get_generation", arguments: { id: picture.id, waitSeconds: 20 } });
    await s.advance();
    await s.advance(1000);
    const done = (await waiting as Structured<{ job: GenerationJob }>).structuredContent!.job;
    assert.equal(done.status, "succeeded");
    assert.equal((await s.app.request(done.results[0].url)).status, 200, "the result downloads from its url");

    const account = (await client.callTool({ name: "get_account" }) as Structured<{ apiKey: { creditsUsed: number; creditLimit: number } }>).structuredContent!;
    assert.deepEqual(account.apiKey, { name: "Claude", creditLimit: 90, creditsUsed: 80 });

    const canceled = (await client.callTool({ name: "cancel_generation", arguments: { id: video.structuredContent!.job.id } }) as Structured<{ job: GenerationJob }>).structuredContent!.job;
    assert.equal(canceled.status, "canceled");
    const listed = (await client.callTool({ name: "list_generations", arguments: { limit: 5 } }) as Structured<{ jobs: GenerationJob[] }>).structuredContent!.jobs;
    assert.equal(listed.length, 2);

    const missing = await client.callTool({ name: "get_generation", arguments: { id: "job_nope" } }) as Structured<never> & { content: { text: string }[] };
    assert.equal(JSON.parse(missing.content[0].text).error.code, "NOT_FOUND");
    await client.close();
    assert.ok(key.id);
});

test("over MCP, a missing kind of model reads as unavailable", async () => {
    const s = setup(); // image models only
    const { secret } = await makeKey(s);
    const client = await mcpClient(s, secret);
    const result = await client.callTool({ name: "generate_video", arguments: { prompt: "a fox runs" } }) as Structured<never> & { content: { text: string }[] };
    assert.equal(result.isError, true);
    assert.equal(JSON.parse(result.content[0].text).error.code, "MODEL_UNAVAILABLE");
    await client.close();
});

test("the MCP endpoint needs a valid key or session", async () => {
    const s = setup();
    const res = await s.app.request("/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: "{}" });
    assert.equal(res.status, 401);
    assert.equal(res.headers.get("www-authenticate"), 'Bearer realm="fantasmai"');
    await assert.rejects(mcpClient(s, "fm_wrong"));
});
