import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
    apiErrorSchema, apiKeyListSchema, apiKeyResponseSchema, assetListSchema, assetSchema, createdApiKeySchema, generationJobResponseSchema, meResponseSchema, storyDraftResponseSchema,
    storyListResponseSchema, storyResponseSchema, type GenerationJob,
} from "@fantasmai/contracts";
import { createMockAdapter, createMockChatProvider } from "@fantasmai/model-gateway";
import type { Renderer } from "../src/render.ts";
import { KEY_ROUTES, apiKeyMayUse } from "../src/agents.ts";
import { fetchPublicUrl, getOnce, isBlockedAddress } from "../src/remote.ts";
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

async function makeKeyError(s: Setup, body: Record<string, unknown>) {
    return error(await s.post("/v1/api-keys", body));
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

test("a key can expire: it stops working with API_KEY_EXPIRED, stays listed, and renewing brings it back", async () => {
    const DAY = 24 * 60 * 60 * 1000;
    const s = setup();
    const forever = await makeKey(s, { name: "Script" });
    assert.equal(forever.key.expiresAt, undefined, "no expiry unless asked");
    const { key, secret } = await makeKey(s, { name: "Cursor", expiresInDays: 30 });
    assert.equal(Date.parse(key.expiresAt!), s.now() + 30 * DAY);
    assert.equal((await makeKeyError(s, { name: "Too long", expiresInDays: 400 })).status, 422);

    await s.advance(30 * DAY - 1000);
    assert.equal((await withKey(s, secret, "/v1/me")).status, 200);
    await s.advance(1000);
    const expired = await withKey(s, secret, "/v1/me");
    assert.deepEqual([expired.status, (await error(expired)).code], [401, "API_KEY_EXPIRED"]);
    assert.equal((await withKey(s, forever.secret, "/v1/me")).status, 200, "keys without expiry go on working");
    const listed = apiKeyListSchema.parse(await (await s.call("/v1/api-keys")).json()).keys.find((entry) => entry.id === key.id)!;
    assert.equal(listed.expiresAt, key.expiresAt, "an expired key stays listed, so it can be renewed or revoked");

    // Renewing counts from now; null takes the expiry away.
    const renew = (body: unknown) => s.call(`/v1/api-keys/${key.id}`, { method: "PATCH", body: JSON.stringify(body) });
    const renewed = apiKeyResponseSchema.parse(await (await renew({ expiresInDays: 90 })).json()).key;
    assert.equal(Date.parse(renewed.expiresAt!), s.now() + 90 * DAY);
    assert.equal((await withKey(s, secret, "/v1/me")).status, 200);
    const unlimited = apiKeyResponseSchema.parse(await (await renew({ expiresInDays: null })).json()).key;
    assert.equal(unlimited.expiresAt, undefined);
    assert.equal(apiKeyResponseSchema.parse(await (await renew({ name: "Cursor 2" })).json()).key.expiresAt, undefined, "other changes keep the expiry");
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
    for (const address of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::7f00:1", "::a00:1", "::ffff:0:7f00:1", "fec0::1", "not-an-ip"]) {
        assert.ok(isBlockedAddress(address), address);
    }
    for (const address of ["93.184.216.34", "1.1.1.1", "2606:4700:4700::1111"]) assert.ok(!isBlockedAddress(address), address);
    for (const url of ["http://127.0.0.1:8787/v1/me", "http://[::1]/", "http://localhost/", "http://169.254.169.254/latest/meta-data", "http://[::127.0.0.1]/", "file:///etc/passwd", "http://user:pw@example.com/a.png"]) {
        await assert.rejects(fetchPublicUrl(url, { maxBytes: 1024 }), (err: { code?: string; fields?: Record<string, string[]> }) => {
            assert.equal(err.code, "VALIDATION_FAILED", url);
            assert.ok(["blocked_address", "unsupported_scheme", "credentials_not_allowed"].includes(err.fields?.url?.[0] ?? ""), `${url}: ${JSON.stringify(err.fields)}`);
            return true;
        });
    }
});

test("each message of an MCP batch counts toward the rate limit", async () => {
    const s = setup({ config: { rateLimits: { enabled: true, apiPerMin: 10, generationPerMin: 10, maxSsePerUser: 5 } } });
    const { secret } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "Claude" })).json());
    const send = (body: unknown) => s.app.request("/mcp", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" } });
    const list = (id: number) => ({ jsonrpc: "2.0", id, method: "tools/list", params: {} });
    const batch = await send([1, 2, 3, 4].map(list));
    assert.equal(batch.status, 200, await batch.clone().text());
    assert.equal(((await batch.json()) as unknown[]).length, 4);
    assert.equal((await send("not json")).status, 400);
    assert.equal((await send([1, 2, 3, 4, 5, 6].map(list))).status, 429, "4 + 1 + 6 is over 10");
    assert.equal((await send(list(1))).status, 200, "a single one still fits");
});

test("a URL import that breaks off or redirects nowhere is the URL's fault, not a server error", async () => {
    const server = createServer((req, res) => {
        if (req.url === "/redirect") return void res.writeHead(302, { Location: "/next" }).end();
        if (req.url === "/nowhere") return void res.writeHead(302, { Location: "https://exa mple:99999/" }).end();
        if (req.url === "/file") return void res.end("bytes");
        res.writeHead(200, { "Content-Length": "100" });
        res.write("only the start", () => { if (req.url === "/broken") res.destroy(); });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const at = (path: string) => new URL(path, `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    const issue = (path: string, ms = 5_000) => getOnce(at(path), 1024, AbortSignal.timeout(ms)).then(() => "ok", (err: { fields?: Record<string, string[]> }) => err.fields?.url?.[0]);
    assert.equal(await issue("/broken"), "unreachable");
    assert.equal(await issue("/slow", 100), "timeout");
    assert.equal(await issue("/nowhere"), "invalid_redirect");
    assert.equal((await getOnce(at("/redirect"), 1024, AbortSignal.timeout(5_000))).redirect?.pathname, "/next");
    assert.equal(Buffer.from((await getOnce(at("/file"), 1024, AbortSignal.timeout(5_000))).bytes!).toString(), "bytes");
    server.closeAllConnections();
    server.close();
});

test("the OpenAPI document describes the agent routes and needs no sign-in", async () => {
    const s = setup({ config: { publicBaseUrl: "https://api.example.com" } });
    const res = await s.app.request("/v1/openapi.json");
    assert.equal(res.status, 200);
    const doc = await res.json() as { openapi: string; servers: { url: string }[]; paths: Record<string, Record<string, { operationId: string }>>; components: { schemas: Record<string, unknown> } };
    assert.equal(doc.openapi, "3.1.0");
    assert.deepEqual(doc.servers, [{ url: "https://api.example.com" }]);
    const operations = Object.values(doc.paths).flatMap((methods) => Object.values(methods).map((op) => op.operationId));
    assert.deepEqual(operations.sort(), [
        "cancelGeneration", "createChatCompletion", "createStory", "deleteAsset", "draftStoryScript", "draftStoryShots",
        "getAccount", "getAgentGuide", "getAsset", "getGeneration", "getStorage", "getStory", "listAssets", "listCredits", "listGenerations",
        "listModels", "listStories", "makeStoryClip", "makeStoryKeyframe", "makeStorySheet", "makeStoryVoiceLine",
        "renderStory", "renderStoryAnimatic", "startGeneration", "startRender", "streamEvents", "uploadImage", "uploadVideo", "useStoryClip",
    ]);
    assert.ok(doc.components.schemas.GenerationRequest && doc.components.schemas.GenerationJob);
    assert.ok(operations.length <= 30, "GPT Actions take at most 30 operations");

    // Parity: every documented operation is open to keys, and every key route (but /mcp) is documented.
    const documented = Object.entries(doc.paths).flatMap(([path, methods]) => Object.keys(methods).map((method) => [method.toUpperCase(), path.replace(/\{[^}]+\}/g, "x1")] as const));
    for (const [method, path] of documented) assert.ok(apiKeyMayUse(method, path), `${method} ${path} is documented but refused to keys`);
    for (const [method, pattern] of KEY_ROUTES) {
        if (pattern.test("/mcp")) continue;
        assert.ok(documented.some(([verb, path]) => verb === method && pattern.test(path)), `${method} ${pattern} is open to keys but not documented`);
    }
    // Every $ref resolves inside the document (repeated parts of a schema point into its own component).
    const refs = new Set([...JSON.stringify(doc).matchAll(/"\$ref":"([^"]+)"/g)].map((match) => match[1]!));
    for (const pointer of refs) {
        assert.match(pointer, /^#\/components\/schemas\//);
        const target = pointer.slice(2).split("/").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part.replaceAll("~1", "/").replaceAll("~0", "~")], doc);
        assert.ok(target, `unresolved ${pointer}`);
    }
    // Summaries fit GPT Actions' 300 characters.
    for (const methods of Object.values(doc.paths)) for (const op of Object.values(methods) as { operationId: string; summary: string }[]) assert.ok(op.summary.length <= 300, op.operationId);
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

type StoryView = { id: string; aspectRatio: string; cast: { id: string }[]; scenes: { id: string; shots: { id: string; keyframeAssetId?: string; voiceAssetId?: string }[] }[] };
type Structured<T> = { structuredContent?: T; isError?: boolean; content: unknown };

test("an agent makes media over MCP with an API key", async () => {
    const s = setup({
        fetchRemote: async () => png(1280, 720),
        adapters: (now) => ({ bfl: createMockAdapter({ provider: "bfl", delayMs: 1000, now }), minimax: fakeAdapter("minimax", ["video"]) }),
    });
    const { key, secret } = await makeKey(s, { name: "Claude", creditLimit: 90 });
    const client = await mcpClient(s, secret);
    assert.match(client.getInstructions() ?? "", /generate_video/);

    const listing = (await client.listTools()).tools;
    // Clients cut longer texts off (Claude Code at about 4,000 characters), and these are kept well under it.
    assert.ok(client.getInstructions()!.length < 4000, `instructions are ${client.getInstructions()!.length} characters`);
    for (const tool of listing) {
        assert.ok(tool.description!.length > 60 && tool.description!.length < 2000, `${tool.name}'s description is ${tool.description!.length} characters`);
        assert.ok(tool.title && tool.annotations, tool.name);
    }
    const tools = listing.map((tool) => tool.name).sort();
    // With more, assistants choose badly (AGENT_PLATFORM_PLAN.md, E). It was 60 until the account's recipes came.
    assert.ok(tools.length <= 63, `${tools.length} tools`);
    assert.deepEqual(tools, [
        "add_music", "cancel_generation", "change_video", "check_video", "create_app_project", "create_story", "delete_account_recipe", "delete_asset", "delete_format", "draft_short", "draft_story_script", "draft_story_shots",
        "edit_canvas", "edit_clips", "edit_short", "estimate_cost", "generate_image", "generate_speech", "generate_video", "get_account", "get_generation", "get_guide", "get_story", "get_topics", "get_video",
        "list_account_recipes", "list_app_projects", "list_files", "list_formats", "list_generations", "list_models", "list_stories", "make_cover", "make_story_clip", "make_story_keyframe", "make_story_sheet", "make_story_takes",
        "make_story_voice_line", "plan_video", "read_account_recipe", "read_app_project", "render_story", "render_story_animatic", "render_video", "run_app_project", "save_account_recipe", "save_brand", "save_format", "save_story_script", "show_files", "show_video", "start_video", "stop_video", "study_upload", "update_story", "update_story_cast", "update_story_shot",
        "upload_audio", "upload_image", "upload_video", "use_story_clip", "view_app_project", "view_files",
    ]);

    // The guide names every tool, so agents hear about all of them; the REST side serves the same text without a key.
    const guide = (await client.callTool({ name: "get_guide" }) as { content: { text: string }[] }).content[0]!.text;
    for (const tool of tools) if (tool !== "get_guide") assert.match(guide, new RegExp(`\\b${tool}\\b`), `get_guide doesn't name ${tool}`);
    const served = await (await s.app.request("/v1/agent-guide")).json() as { guide: string };
    assert.ok(served.guide.startsWith(guide) && served.guide.includes("# Limits and costs"));

    const models = (await client.callTool({ name: "list_models" }) as Structured<{ models: { id: string; kind: string }[] }>).structuredContent!.models;
    assert.deepEqual(models.map((model) => [model.id, model.kind]), [["flux-2-pro", "image"], ["minimax-h3", "video"]], "no text models");

    const frame = (await client.callTool({ name: "upload_image", arguments: { url: "https://example.com/first.png" } }) as Structured<{ asset: { id: string; width: number } }>).structuredContent!.asset;
    assert.equal(frame.width, 1280);

    const estimate = (await client.callTool({ name: "estimate_cost", arguments: { kind: "video", prompt: "the fox runs", firstFrameAssetId: frame.id, aspectRatio: "9:16" } }) as Structured<{ credits: number; durationSec: number; resolution: string }>).structuredContent!;
    assert.deepEqual([estimate.credits, estimate.durationSec, estimate.resolution], [72, 6, "768p"]);

    const video = await client.callTool({ name: "generate_video", arguments: { prompt: "the fox runs", firstFrameAssetId: frame.id, aspectRatio: "9:16", idempotencyKey: "clip-1" } }) as Structured<{ job: GenerationJob }>;
    assert.equal(video.structuredContent!.job.heldCredits, 72);
    const retried = await client.callTool({ name: "generate_video", arguments: { prompt: "the fox runs", firstFrameAssetId: frame.id, aspectRatio: "9:16", idempotencyKey: "clip-1" } }) as Structured<{ job: GenerationJob; existing?: boolean }>;
    assert.equal(retried.structuredContent!.job.id, video.structuredContent!.job.id);
    assert.equal(retried.structuredContent!.existing, true);
    // Keys follow the Idempotency-Key header's rules: printable ASCII only.
    const badKey = await client.callTool({ name: "generate_image", arguments: { prompt: "a fox keyframe", idempotencyKey: "key 1\n" } }).catch((error: Error) => ({ isError: true, content: error.message }));
    assert.equal((badKey as Structured<never>).isError, true, "refused before any job starts");

    // 72 held + 8 = 80 of the key's 90; a second clip would pass the cap.
    const picture = (await client.callTool({ name: "generate_image", arguments: { prompt: "a fox keyframe" } }) as Structured<{ job: GenerationJob }>).structuredContent!.job;
    const capped = await client.callTool({ name: "generate_image", arguments: { prompt: "another", count: 2 } }) as Structured<never> & { content: { text: string }[] };
    assert.equal(capped.isError, true);
    assert.equal(JSON.parse(capped.content[0].text).error.code, "API_KEY_LIMIT_REACHED");
    assert.match(JSON.parse(capped.content[0].text).hint, /Agents & API/, "errors say what to do about them");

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

test("an agent creates, drafts, and makes takes for stories over MCP and REST, while manual edits stay session-only", async () => {
    const renderer: Renderer = { maxConcurrent: 1, captions: true, render: async () => ({ bytes: new Uint8Array([7, 7]), width: 1280, height: 720, durationSec: 9 }) };
    const s = setup({
        chat: { openrouter: createMockChatProvider({ provider: "openrouter" }) }, renderer,
        adapters: (now) => ({
            bfl: createMockAdapter({ provider: "bfl", delayMs: 1000, now }),
            minimax: createMockAdapter({ provider: "minimax", kinds: ["video"], delayMs: 1000, now }),
            "minimax-speech": createMockAdapter({ provider: "minimax-speech", kinds: ["audio"], delayMs: 1000, now }),
        }),
    });
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    await s.services.store.grantCredits(me.user.id, 1000, "adjustment");
    const settle = async () => { await s.advance(1000); await s.advance(1000); };

    // The user writes the story in the apps.
    const created = storyResponseSchema.parse(await (await s.post("/v1/stories", { idea: "a fox who wants to touch the moon", targetSec: 60 })).json()).story;
    const outlined = storyDraftResponseSchema.parse(await (await s.post(`/v1/stories/${created.id}/script/draft`, { version: created.version })).json()).story;
    const sceneId = outlined.scenes[0].id;
    const shotted = storyDraftResponseSchema.parse(await (await s.post(`/v1/stories/${created.id}/scenes/${sceneId}/shots/draft`, { version: outlined.version, videoModelId: "minimax-h3" })).json()).story;
    const lined = storyResponseSchema.parse(await (await s.call(`/v1/stories/${created.id}/script`, { method: "PUT", body: JSON.stringify({
        version: shotted.version,
        scenes: shotted.scenes.map((scene) => ({ id: scene.id, title: scene.title, summary: scene.summary, locationId: scene.locationId, shots: scene.shots.map((shot, index) => ({
            id: shot.id, description: shot.description, camera: shot.camera, durationSec: shot.durationSec, characterIds: shot.characterIds, transition: shot.transition,
            ...(index === 0 ? { voiceover: "The night falls." } : {}),
        })) })),
    }) })).json()).story;
    const shotId = lined.scenes[0].shots[0].id;

    const { key, secret } = await makeKey(s, { name: "Claude" });
    // REST: a key reads, creates, and drafts stories, while manual edits and deletes stay session-only.
    assert.equal(storyListResponseSchema.parse(await (await withKey(s, secret, "/v1/stories")).json()).stories.length, 1);
    assert.equal((await withKey(s, secret, `/v1/stories/${created.id}`)).status, 200);
    for (const [method, path] of [
        ["PATCH", `/v1/stories/${created.id}`], ["DELETE", `/v1/stories/${created.id}`], ["PUT", `/v1/stories/${created.id}/script`],
        ["PATCH", `/v1/stories/${created.id}/shots/${shotId}`],
        ["POST", `/v1/stories/${created.id}/batches`], ["POST", "/v1/stories/drafts/script"], ["POST", "/v1/stories/drafts/shots"],
    ] as const) {
        assert.equal((await withKey(s, secret, path, { method, body: "{}" })).status, 403, `${method} ${path}`);
    }

    const client = await mcpClient(s, secret);
    type Call<T> = Structured<T> & { content: { text: string }[] };
    const call = async <T>(name: string, args: Record<string, unknown> = {}) => {
        const result = await client.callTool({ name, arguments: args }) as Call<T>;
        assert.ok(!result.isError, `${name}: ${result.content[0]?.text}`);
        return result.structuredContent!;
    };

    // Speech on its own.
    const speech = (await call<{ job: GenerationJob }>("generate_speech", { text: "Hello there", voice: "deep-man", language: "en" })).job;
    assert.equal(speech.kind, "audio");
    const estimate = await call<{ credits: number }>("estimate_cost", { kind: "audio", text: "Hello there" });
    assert.equal(estimate.credits, speech.heldCredits);

    const listed = await call<{ stories: { id: string; shotCount: number }[] }>("list_stories", { query: "fox" });
    assert.deepEqual(listed.stories.map((entry) => entry.id), [created.id]);
    assert.equal((await call<{ stories: unknown[] }>("list_stories", { query: "whale" })).stories.length, 0);
    const read = async () => (await call<{ story: StoryView }>("get_story", { id: created.id })).story;
    assert.equal((await read()).scenes[0].shots[0].id, shotId);

    const keyframe = await call<{ job: GenerationJob }>("make_story_keyframe", { storyId: created.id, shotId, note: "warm light", idempotencyKey: "kf-1" });
    assert.equal(keyframe.job.kind, "image");
    const again = await call<{ job: GenerationJob }>("make_story_keyframe", { storyId: created.id, shotId, note: "warm light", idempotencyKey: "kf-1" });
    assert.equal(again.job.id, keyframe.job.id, "a retry returns the same take");
    const line = await call<{ job: GenerationJob }>("make_story_voice_line", { storyId: created.id, shotId });
    assert.equal(line.job.kind, "audio");
    await settle();
    const keyed = (await read()).scenes[0].shots[0];
    assert.equal(keyed.keyframeAssetId, (await job(await s.call(`/v1/generations/${keyframe.job.id}`))).results[0]!.id);
    assert.ok(keyed.keyframeAssetId && keyed.voiceAssetId);

    const clip = await call<{ job: GenerationJob }>("make_story_clip", { storyId: created.id, shotId });
    assert.equal(clip.job.kind, "video");
    await settle();

    // What the agent had made, which the web app copies for the user: not its uploads, nor what the user made.
    const own = await job(await s.post("/v1/generations", image()));
    await withKey(s, secret, "/v1/assets", { method: "POST", body: JSON.stringify({ data: Buffer.from(png(64, 64)).toString("base64") }) });
    await settle();
    const list = async (query: string) => assetListSchema.parse(await (await s.call(`/v1/assets?limit=100${query}`)).json()).assets;
    const everything = await list("");
    const ownFile = everything.find((asset) => asset.jobId === own.id), upload = everything.find((asset) => asset.source === "upload");
    assert.deepEqual([ownFile?.agentMade, upload?.agentMade], [undefined, undefined]);
    const jobs = (assets: { jobId?: string }[]) => assets.map((asset) => asset.jobId).sort();
    assert.deepEqual(jobs(await list("&agentMade=true")), [speech.id, keyframe.job.id, line.job.id, clip.job.id].sort());
    assert.deepEqual(jobs(await list("&agentMade=true&hideIntermediates=true")), [speech.id, keyframe.job.id, clip.job.id].sort(), "a story's voice lines stay out, as in the phone's Library");
    assert.equal((await job(await s.call(`/v1/generations/${clip.job.id}`))).results[0]!.agentMade, true);

    const animatic = await call<{ job: GenerationJob }>("render_story_animatic", { storyId: created.id });
    const render = await call<{ job: GenerationJob }>("render_story", { storyId: created.id, resolution: "1080p" });
    assert.deepEqual([animatic.job.kind, render.job.kind], ["render", "render"]);

    // Every take was charged to the key, and the story wasn't changed.
    const account = await call<{ apiKey: { creditsUsed: number } }>("get_account");
    const keyUsage = apiKeyListSchema.parse(await (await s.call("/v1/api-keys")).json()).keys.find((entry) => entry.id === key.id)!;
    assert.ok(account.apiKey.creditsUsed > 0);
    assert.equal(keyUsage.creditsUsed, account.apiKey.creditsUsed);
    assert.equal(storyResponseSchema.parse(await (await s.call(`/v1/stories/${created.id}`)).json()).story.version, lined.version);
    const missing = await client.callTool({ name: "make_story_clip", arguments: { storyId: created.id, shotId: "sh_nope" } }) as Call<never>;
    assert.equal(JSON.parse(missing.content[0].text).error.code, "NOT_FOUND");

    // draft_short + upgraded render_video (still image, voiceover, crossfade, captionStyle, music.duck).
    const drafted = await call<{ draft: { title: string; shots: { prompt: string; caption: string; durationSec: number }[] } }>("draft_short", {
        idea: "city cat at night", targetSec: 20, aspectRatio: "9:16", style: "neon noir",
    });
    assert.ok(drafted.draft.shots.length >= 3);
    const renderedShort = await call<{ job: GenerationJob }>("render_video", {
        title: "Short with still & voice",
        aspectRatio: "9:16",
        clips: [
            { assetId: keyed.keyframeAssetId!, durationSec: 4, motion: "zoom_in", voiceAssetId: keyed.voiceAssetId! },
            { assetId: keyed.keyframeAssetId!, durationSec: 3, motion: "none", crossfade: true },
        ],
        captions: [{ text: "Night walk", startSec: 0, endSec: 2 }],
        captionStyle: { position: "top", size: "large", color: "#FFE600", outlineColor: "#101010" },
        music: { assetId: keyed.voiceAssetId!, volume: 0.2, duck: true },
        renderOn: "server",
    });
    assert.equal(renderedShort.job.kind, "render");
    assert.equal(renderedShort.job.heldCredits, 2, "one 10 s block, at the server's price");

    // Direct stateless POST /mcp tools/call without prior initialize (as used by the web Shorts studio).
    const directRes = await s.call("/mcp", {
        method: "POST",
        headers: { Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "draft_short", arguments: { idea: "morning coffee", targetSec: 15 } } }),
    });
    assert.equal(directRes.status, 200, await directRes.clone().text());
    const directJson = await directRes.json() as { result?: { structuredContent?: { draft?: { shots?: unknown[] } } } };
    assert.ok((directJson.result?.structuredContent?.draft?.shots?.length ?? 0) >= 3);

    // Agent creates and drafts a vertical short-drama story and starts a character sheet take over MCP.
    const agentStory = (await call<{ story: StoryView }>("create_story", { idea: "CEO returns undercover to a café", targetSec: 60, stylePreset: "cinematic" })).story;
    assert.equal(agentStory.aspectRatio, "9:16");
    const draftedOutline = await call<{ story: StoryView; credits: number }>("draft_story_script", { storyId: agentStory.id });
    assert.ok(draftedOutline.story.scenes.length >= 1 && draftedOutline.story.cast.length >= 1);
    const draftedShots = await call<{ story: StoryView; credits: number }>("draft_story_shots", { storyId: agentStory.id, sceneId: draftedOutline.story.scenes[0]!.id, videoModelId: "minimax-h3" });
    assert.ok(draftedShots.story.scenes[0]!.shots.length >= 1);
    const sheetTake = await call<{ job: GenerationJob }>("make_story_sheet", {
        storyId: agentStory.id, target: "character", targetId: draftedOutline.story.cast[0]!.id, note: "modern trench coat", idempotencyKey: "sheet-1",
    });
    assert.equal(sheetTake.job.kind, "image");
    await settle();
    const afterAgentStory = await call<{ apiKey: { creditsUsed: number } }>("get_account");
    assert.ok(afterAgentStory.apiKey.creditsUsed > account.apiKey.creditsUsed);
});
