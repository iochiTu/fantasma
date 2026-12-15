import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { apiErrorSchema, assetSchema, createdApiKeySchema, generationJobResponseSchema, type Asset } from "@fantasmai/contracts";
import { MemoryBlobStore } from "../src/blobs.ts";
import { baseBlobStore } from "../src/cleanup.ts";
import { setup, type Setup } from "./helpers.ts";

/** A PNG signature and IHDR header: enough to be stored as an image. */
function png(width = 64, height = 64) {
    const bytes = new Uint8Array(33);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    const view = new DataView(bytes.buffer);
    view.setUint32(16, width);
    view.setUint32(20, height);
    return bytes;
}

const errorOf = async (res: Response) => apiErrorSchema.parse(await res.json()).error;
const remove = (s: Setup, id: string, user?: string) => s.call(`/v1/assets/${id}`, { method: "DELETE", user });
const getAsset = (s: Setup, id: string, user?: string) => s.call(`/v1/assets/${id}`, { user });
const withKey = (s: Setup, secret: string, path: string, init: RequestInit = {}) =>
    s.app.request(path, { ...init, headers: { "Content-Type": "application/json", ...init.headers, Authorization: `Bearer ${secret}` } });

async function upload(s: Setup, { user, secret }: { user?: string; secret?: string } = {}): Promise<Asset> {
    const init = { method: "POST", body: png(), headers: { "Content-Type": "application/octet-stream" } };
    const res = secret ? await withKey(s, secret, "/v1/assets", init) : await s.call("/v1/assets", { ...init, user });
    assert.equal(res.status, 201, await res.clone().text());
    return assetSchema.parse((await res.json()).asset);
}

/** Starts an image job and runs it to the end (the mock image provider takes 1 s). */
async function generate(s: Setup, body: Record<string, unknown> = {}, secret?: string) {
    const request = { kind: "image", modelId: "flux-2-pro", prompt: "a red fox", ...body };
    const res = secret ? await withKey(s, secret, "/v1/generations", { method: "POST", body: JSON.stringify(request) }) : await s.post("/v1/generations", request);
    assert.equal(res.status, 202, await res.clone().text());
    const { job } = generationJobResponseSchema.parse(await res.json());
    return job;
}

async function finish(s: Setup, jobId: string) {
    await s.advance();
    await s.advance(1000);
    const { job } = generationJobResponseSchema.parse(await (await s.call(`/v1/generations/${jobId}`)).json());
    assert.equal(job.status, "succeeded");
    return job;
}

test("the library searches prompts by any part, ignoring case", async () => {
    const s = setup();
    const [fox] = (await finish(s, (await generate(s, { prompt: "a red fox in the snow" })).id)).results;
    const [whale] = (await finish(s, (await generate(s, { prompt: "A Blue Whale at dusk" })).id)).results;
    const search = async (query: string) => {
        const res = await s.call(`/v1/assets?${query}`);
        assert.equal(res.status, 200, await res.clone().text());
        return ((await res.json()).assets as Asset[]).map((asset) => asset.id);
    };

    assert.deepEqual(await search("q=blue%20WHALE"), [whale.id]);
    assert.deepEqual(await search("q=Fox&kind=image"), [fox.id], "with other filters after it");
    assert.deepEqual(await search("q=octopus"), []);
});

test("deleting a file removes it from the library, its link and storage, for its owner only", async () => {
    const blobs = new MemoryBlobStore();
    const s = setup({ blobs });
    const job = await finish(s, (await generate(s)).id);
    const [image] = job.results;
    assert.equal(blobs.files.size, 1);

    assert.equal((await remove(s, image.id, "bob0001")).status, 404, "someone else's file is not found");
    assert.equal((await getAsset(s, image.id)).status, 200);

    assert.equal((await remove(s, image.id)).status, 204);
    assert.equal(blobs.files.size, 0, "the bytes are gone");
    assert.equal((await getAsset(s, image.id)).status, 404);
    assert.equal((await s.app.request(image.url)).status, 404, "its old link stops working");
    const listed = (await (await s.call("/v1/assets")).json()).assets as Asset[];
    assert.equal(listed.length, 0);
    const after = generationJobResponseSchema.parse(await (await s.call(`/v1/generations/${job.id}`)).json()).job;
    assert.deepEqual([after.status, after.results.length], ["succeeded", 0], "the job stays, without the deleted result");
    assert.equal((await errorOf(await remove(s, image.id))).code, "NOT_FOUND", "deleting twice");
});

test("a file an unfinished job uses can't be deleted until the job ends; what was made from it stays", async () => {
    const s = setup();
    const reference = await upload(s);
    const job = await generate(s, { referenceAssetIds: [reference.id] });

    const busy = await s.call(`/v1/assets/${reference.id}`, { method: "DELETE", headers: { "Accept-Language": "es" } });
    assert.equal(busy.status, 409);
    const error = await errorOf(busy);
    assert.equal(error.code, "ASSET_IN_USE");
    assert.match(error.message, /trabajo/, "localized");

    const [made] = (await finish(s, job.id)).results;
    assert.equal((await remove(s, reference.id)).status, 204);
    const child = assetSchema.parse((await (await getAsset(s, made.id)).json()).asset);
    assert.deepEqual(child.parentAssetIds, [reference.id], "its lineage still names the deleted file");
});

test("an API key deletes only the files it made; the user can delete those too", async () => {
    const s = setup();
    const { secret } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "Claude" })).json());
    const { secret: other } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "Script" })).json());
    const mine = await upload(s);
    const keyUpload = await upload(s, { secret });
    const [keyResult] = (await finish(s, (await generate(s, {}, secret)).id)).results;
    const [appResult] = (await finish(s, (await generate(s)).id)).results;

    for (const id of [mine.id, appResult.id]) {
        assert.equal((await withKey(s, secret, `/v1/assets/${id}`, { method: "DELETE" })).status, 404, "files the user made in the apps");
    }
    assert.equal((await withKey(s, other, `/v1/assets/${keyUpload.id}`, { method: "DELETE" })).status, 404, "another key's file");
    assert.equal((await withKey(s, secret, `/v1/assets/${keyUpload.id}`, { method: "DELETE" })).status, 204);
    assert.equal((await withKey(s, secret, `/v1/assets/${keyResult.id}`, { method: "DELETE" })).status, 204, "a result of the key's own job");

    const another = await upload(s, { secret });
    assert.equal((await remove(s, another.id)).status, 204, "the user can delete what a key made");
    assert.equal((await remove(s, mine.id)).status, 204);
});

test("an agent deletes a file it made over MCP", async () => {
    const s = setup();
    const { secret } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "Claude" })).json());
    const transport = new StreamableHTTPClientTransport(new URL("http://api.test/mcp"), {
        fetch: async (url, init) => s.app.request(String(url), init),
        requestInit: { headers: { Authorization: `Bearer ${secret}` } },
    });
    const client = new Client({ name: "test-agent", version: "1.0.0" });
    await client.connect(transport);
    const keyUpload = await upload(s, { secret });
    const mine = await upload(s);

    const deleted = await client.callTool({ name: "delete_asset", arguments: { id: keyUpload.id } }) as { structuredContent?: { deleted: boolean } };
    assert.equal(deleted.structuredContent?.deleted, true);
    assert.equal((await getAsset(s, keyUpload.id)).status, 404);
    const refused = await client.callTool({ name: "delete_asset", arguments: { id: mine.id } }) as { isError?: boolean; content: { text: string }[] };
    assert.equal(refused.isError, true);
    assert.equal(JSON.parse(refused.content[0].text).error.code, "NOT_FOUND");
    assert.equal((await getAsset(s, mine.id)).status, 200);
    await client.close();
});

const library = async (s: Setup) => (await (await s.call("/v1/assets")).json() as { assets: Asset[] }).assets.map((asset) => asset.id);
const WEEK_MS = 7 * 24 * 60 * 60_000;

test("a temporary upload may be a video clip (the web app's render input); a kept one may not", async () => {
    const s = setup();
    const mp4 = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode("ftypisom"), 0, 0, 2, 0, ...new Array(16).fill(0)]);
    const post = (query: string) => s.call(`/v1/assets${query}`, { method: "POST", body: mp4, headers: { "Content-Type": "application/octet-stream" } });
    const kept = await post("");
    assert.equal(kept.status, 422);
    const temporary = await post("?keep=false");
    assert.equal(temporary.status, 201, await temporary.clone().text());
    const asset = assetSchema.parse((await temporary.json()).asset);
    assert.deepEqual([asset.kind, asset.contentType], ["video", "video/mp4"]);
    assert.deepEqual(await library(s), []);
    const m4a = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode("ftypM4A "), 0, 0, 2, 0, ...new Array(16).fill(0)]);
    const sent = await s.call("/v1/assets?keep=false", { method: "POST", body: m4a, headers: { "Content-Type": "application/octet-stream" } });
    assert.equal(sent.status, 201, await sent.clone().text());
    const audio = assetSchema.parse((await sent.json()).asset);
    assert.equal(audio.kind, "audio", "an audio brand is still audio");
});

test("a temporary upload (keep=false) stays out of the Library and is swept when its time is up, never while a job uses it", async () => {
    const s = setup();
    const kept = await upload(s);
    const res = await s.call("/v1/assets?keep=false", { method: "POST", body: png(), headers: { "Content-Type": "application/octet-stream" } });
    assert.equal(res.status, 201, await res.clone().text());
    const temporary = assetSchema.parse((await res.json()).asset);
    assert.deepEqual(await library(s), [kept.id], "only the kept file is in the Library");
    assert.equal((await getAsset(s, temporary.id)).status, 200, "its client can still read it");

    const job = await generate(s, { referenceAssetIds: [temporary.id] });
    await s.services.database.query("UPDATE assets SET expires_at = $1 WHERE id = $2", [new Date(s.now() - 1).toISOString(), temporary.id]);
    assert.equal(await s.services.store.deleteExpiredAssets(10), 0, "a queued job still uses it");
    await finish(s, job.id);
    assert.equal(await s.services.store.deleteExpiredAssets(10), 1);
    assert.equal((await getAsset(s, temporary.id)).status, 404);
    await s.advance(2 * 60_000);
    await s.services.cleanup.sweep();
    const blobs = baseBlobStore(s.services.blobs) as MemoryBlobStore;
    assert.ok(![...blobs.files.keys()].some((key) => key.includes(temporary.id)), "its bytes are gone");
    assert.equal((await getAsset(s, kept.id)).status, 200, "the kept file is untouched");
});

test("a result made with keep: false is in its job's results but not the Library, and goes when the client deletes it or its time is up", async () => {
    const s = setup();
    const [made] = (await finish(s, (await generate(s, { keep: false, count: 2 })).id)).results;
    const kept = (await finish(s, (await generate(s)).id)).results.map((asset) => asset.id);
    assert.deepEqual((await library(s)).sort(), kept.sort(), "temporary results stay out of the Library");
    assert.equal((await remove(s, made.id)).status, 204, "the client deletes it once it has it");

    const [left] = (await finish(s, (await generate(s, { keep: false })).id)).results;
    await s.advance(WEEK_MS - 60_000);
    await s.services.cleanup.sweep();
    assert.equal((await getAsset(s, left.id)).status, 200, "not yet");
    await s.advance(2 * 60_000);
    await s.services.cleanup.sweep();
    assert.equal((await getAsset(s, left.id)).status, 404, "a week later the sweep removed it");
    for (const id of kept) assert.equal((await getAsset(s, id)).status, 200);
});
