import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { assetSchema, generationJobResponseSchema } from "@fantasmai/contracts";
import { S3BlobStore, s3SettingsFromEnv, type S3Settings } from "../src/blobs.ts";
import { fakeAdapter, setup } from "./helpers.ts";

const SETTINGS: S3Settings = { endpoint: "https://acct.r2.example", bucket: "fantasmai", accessKeyId: "AKIDTEST", secretAccessKey: "secret-test-key", region: "auto" };

/**
 * An in-memory S3 bucket behind fetch. It checks that every request is SigV4-signed for this bucket and
 * region and that uploads carry their payload's hash; it doesn't check the signature itself.
 */
function fakeS3({ fail = false } = {}) {
    const objects = new Map<string, { bytes: Uint8Array<ArrayBuffer>; contentType: string }>();
    const requests: string[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        requests.push(`${request.method} ${url.pathname}`);
        assert.equal(url.origin, "https://acct.r2.example");
        assert.match(request.headers.get("authorization") ?? "", /^AWS4-HMAC-SHA256 Credential=AKIDTEST\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/);
        const body = new Uint8Array(await request.arrayBuffer());
        const payloadHash = request.headers.get("x-amz-content-sha256");
        if (request.method === "PUT") assert.equal(payloadHash, createHash("sha256").update(body).digest("hex"), "uploads sign their payload hash");
        else assert.equal(payloadHash, "UNSIGNED-PAYLOAD");
        if (fail) return new Response("<Error><Code>InternalError</Code></Error>", { status: 500 });
        const key = url.pathname.replace(/^\/fantasmai\//, "");
        switch (request.method) {
            case "PUT":
                objects.set(key, { bytes: body, contentType: request.headers.get("content-type") ?? "" });
                return new Response(null, { status: 200 });
            case "GET": {
                const object = objects.get(key);
                return object ? new Response(object.bytes, { headers: { "Content-Type": object.contentType } }) : new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
            }
            case "DELETE":
                objects.delete(key);
                return new Response(null, { status: 204 });
        }
        return new Response(null, { status: 405 });
    };
    return { fetch, objects, requests };
}

/** Recomputes a presigned GET link's SigV4 signature from the spec, independently of the library that made it. */
function presignedSignatureIsValid(link: string, { secretAccessKey, region }: S3Settings) {
    const url = new URL(link);
    const params = [...url.searchParams].filter(([name]) => name !== "X-Amz-Signature");
    const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
    const query = params.map(([name, value]) => `${encode(name)}=${encode(value)}`).sort().join("&");
    const canonical = ["GET", url.pathname, query, `host:${url.host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
    const datetime = url.searchParams.get("X-Amz-Date")!;
    const scope = `${datetime.slice(0, 8)}/${region}/s3/aws4_request`;
    const toSign = ["AWS4-HMAC-SHA256", datetime, scope, createHash("sha256").update(canonical).digest("hex")].join("\n");
    const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data).digest();
    const signingKey = ["s3", "aws4_request"].reduce((key, part) => hmac(key, part), hmac(hmac(`AWS4${secretAccessKey}`, datetime.slice(0, 8)), region));
    return createHmac("sha256", signingKey).update(toSign).digest("hex") === url.searchParams.get("X-Amz-Signature");
}

test("the S3 store signs every request and round-trips files", async () => {
    const s3 = fakeS3();
    const store = new S3BlobStore(SETTINGS, s3.fetch);
    await store.put("u_1/a_1.png", new Uint8Array([1, 2, 3]), "image/png");
    assert.deepEqual(s3.objects.get("u_1/a_1.png"), { bytes: new Uint8Array([1, 2, 3]), contentType: "image/png" });
    assert.deepEqual(await store.read("u_1/a_1.png"), new Uint8Array([1, 2, 3]));
    assert.equal(await store.read("u_1/missing.png"), undefined);
    await store.delete("u_1/a_1.png");
    await store.delete("u_1/a_1.png");
    assert.equal(s3.objects.size, 0);
    await assert.rejects(store.read("../etc/passwd"), /invalid storage key/);
    assert.equal(s3.requests.length, 5, "an invalid key never reaches storage");

    const broken = new S3BlobStore(SETTINGS, fakeS3({ fail: true }).fetch);
    await assert.rejects(broken.put("u_1/a_2.png", new Uint8Array([1])), /storage PUT u_1\/a_2.png: HTTP 500/);
});

test("presigned links are valid SigV4 query links, identical within the hour", async () => {
    const store = new S3BlobStore(SETTINGS, fakeS3().fetch);
    const now = Date.parse("2026-12-06T13:20:00Z");
    const link = await store.presign("u_1/a_1.mp4", { now, ttlSec: 6 * 3600 });
    const url = new URL(link.url);
    assert.equal(`${url.origin}${url.pathname}`, "https://acct.r2.example/fantasmai/u_1/a_1.mp4");
    assert.equal(url.searchParams.get("X-Amz-Algorithm"), "AWS4-HMAC-SHA256");
    assert.equal(url.searchParams.get("X-Amz-Credential"), "AKIDTEST/20261206/auto/s3/aws4_request");
    assert.equal(url.searchParams.get("X-Amz-Date"), "20261206T130000Z");
    assert.equal(url.searchParams.get("X-Amz-Expires"), String(7 * 3600));
    assert.equal(link.expiresAt, "2026-12-06T20:00:00.000Z", "valid for at least the asked-for 6 hours");
    assert.ok(presignedSignatureIsValid(link.url, SETTINGS), "the signature matches the SigV4 spec");
    assert.equal((await store.presign("u_1/a_1.mp4", { now: now + 30 * 60_000, ttlSec: 6 * 3600 })).url, link.url, "cacheable within the hour");
    assert.notEqual((await store.presign("u_1/a_1.mp4", { now: now + 3600_000, ttlSec: 6 * 3600 })).url, link.url);
    assert.equal(new URL((await store.presign("u_1/a_1.mp4", { now, ttlSec: 30 * 24 * 3600 })).url).searchParams.get("X-Amz-Expires"), String(7 * 24 * 3600), "SigV4 links last a week at most");
});

/** A PNG signature and IHDR header, enough to be recognized as a 64×64 image. */
function png() {
    const bytes = new Uint8Array(33);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(bytes.buffer).setUint32(16, 64);
    new DataView(bytes.buffer).setUint32(20, 64);
    return bytes;
}

test("with S3 storage, file links and provider references go straight to the bucket", async () => {
    const s3 = fakeS3();
    const bfl = fakeAdapter("bfl", ["image"]);
    const s = setup({ blobs: new S3BlobStore(SETTINGS, s3.fetch), adapters: () => ({ bfl }) });
    const response = await s.call("/v1/assets", { method: "POST", body: png(), headers: { "Content-Type": "application/octet-stream" } });
    assert.equal(response.status, 201, await response.clone().text());
    const asset = assetSchema.parse((await response.json()).asset);
    assert.match(asset.url, /^https:\/\/acct\.r2\.example\/fantasmai\/u_[\w-]+\/a_[\w-]+\.png\?.*X-Amz-Signature=[0-9a-f]{64}/);
    assert.equal([...s3.objects.values()][0].contentType, "image/png", "stored with its type, so the bucket serves it right");

    const created = await s.post("/v1/generations", { kind: "image", modelId: "flux-2-pro", prompt: "make it night", referenceAssetIds: [asset.id] });
    assert.equal(created.status, 202, await created.clone().text());
    generationJobResponseSchema.parse(await created.json());
    await s.advance();
    const task = bfl.tasks[0];
    assert.ok(task.kind === "image" && task.references[0].url.startsWith(`https://acct.r2.example/fantasmai/${asset.url.split("/fantasmai/")[1].split("?")[0]}?`), "the provider downloads the reference from the bucket");

    const put = await s.call("/v1/sync/canvas/manifest.json", { method: "PUT", body: "{\"v\":1}", headers: { "Content-Type": "application/json", "If-None-Match": "*" } });
    assert.equal(put.status, 201);
    const got = await s.call("/v1/sync/canvas/manifest.json");
    assert.equal(await got.text(), "{\"v\":1}", "web sync files are kept in the bucket and still served by the API");
});

test("S3 settings come all together or not at all", () => {
    assert.equal(s3SettingsFromEnv({}), null);
    const env = { S3_ENDPOINT: "https://acct.r2.cloudflarestorage.com", S3_BUCKET: "fantasmai", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret" };
    assert.equal(s3SettingsFromEnv(env)?.region, "auto");
    assert.throws(() => s3SettingsFromEnv({ ...env, S3_SECRET_ACCESS_KEY: "" }), /S3_SECRET_ACCESS_KEY/);
    assert.throws(() => s3SettingsFromEnv({ ...env, S3_ENDPOINT: "ftp://x" }), /http/);
    const tigris = { AWS_ENDPOINT_URL_S3: "https://fly.storage.tigris.dev", BUCKET_NAME: "files", AWS_ACCESS_KEY_ID: "tid_x", AWS_SECRET_ACCESS_KEY: "tsec_x", AWS_REGION: "auto" };
    assert.deepEqual(s3SettingsFromEnv(tigris), { endpoint: "https://fly.storage.tigris.dev/", bucket: "files", accessKeyId: "tid_x", secretAccessKey: "tsec_x", region: "auto" }, "a Fly app's Tigris bucket");
    assert.equal(s3SettingsFromEnv({ ...tigris, ...env })?.bucket, "fantasmai", "S3_* settings win");
    assert.equal(s3SettingsFromEnv({ AWS_ACCESS_KEY_ID: "x", AWS_SECRET_ACCESS_KEY: "y" }), null, "AWS keys alone don't mean a bucket");
});

/** A real bucket, only when S3_TEST_ENDPOINT, S3_TEST_BUCKET, S3_TEST_ACCESS_KEY_ID and S3_TEST_SECRET_ACCESS_KEY are set. */
const live = s3SettingsFromEnv({
    S3_ENDPOINT: process.env.S3_TEST_ENDPOINT,
    S3_BUCKET: process.env.S3_TEST_BUCKET,
    S3_ACCESS_KEY_ID: process.env.S3_TEST_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY: process.env.S3_TEST_SECRET_ACCESS_KEY,
    S3_REGION: process.env.S3_TEST_REGION,
});

test("a real bucket accepts our requests and presigned links (set S3_TEST_* to run)", { skip: !live && "no S3_TEST_ENDPOINT" }, async () => {
    const store = new S3BlobStore(live!);
    const key = `u_storage-test/a_${Date.now().toString(36)}.png`;
    const bytes = png();
    await store.put(key, bytes, "image/png");
    try {
        assert.deepEqual(await store.read(key), bytes);
        const link = await store.presign(key, { now: Date.now(), ttlSec: 3600 });
        const file = await fetch(link.url);
        assert.equal(file.status, 200, await file.clone().text());
        assert.equal(file.headers.get("content-type"), "image/png");
        assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
        const part = await fetch(link.url, { headers: { Range: "bytes=1-3" } });
        assert.equal(part.status, 206, "byte ranges work, so video players can seek");
        assert.deepEqual(new Uint8Array(await part.arrayBuffer()), bytes.slice(1, 4));
        const forged = new URL(link.url);
        forged.searchParams.set("X-Amz-Signature", "0".repeat(64));
        assert.equal((await fetch(forged)).status, 403, "a changed signature is refused");
    } finally {
        await store.delete(key);
    }
    assert.equal(await store.read(key), undefined);
});
