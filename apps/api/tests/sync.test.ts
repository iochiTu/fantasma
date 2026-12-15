import { test } from "node:test";
import assert from "node:assert/strict";
import { apiErrorSchema } from "@fantasmai/contracts";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { LocalBlobStore, MemoryBlobStore } from "../src/blobs.ts";
import { baseBlobStore } from "../src/cleanup.ts";
import { setup } from "./helpers.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

function client(s = setup(), user = "alice01") {
    const put = (path: string, body: string, headers: Record<string, string> = {}) =>
        s.call(`/v1/sync/${path}`, { method: "PUT", body: bytes(body), user, headers: { "Content-Type": "application/json", ...headers } });
    const get = (path: string) => s.call(`/v1/sync/${path}`, { user });
    return { s, put, get };
}

const errorCode = async (response: Response) => apiErrorSchema.parse(await response.json()).error.code;

test("manifests are created once, then replaced only with the current revision", async () => {
    const { put, get } = client();
    assert.equal((await get("canvas/manifest.json")).status, 404);

    const created = await put("canvas/manifest.json", '{"v":1}', { "If-None-Match": "*" });
    assert.equal(created.status, 201);
    const first = created.headers.get("ETag")!;
    assert.match(first, /^"[a-f0-9]{32}"$/);

    const again = await put("canvas/manifest.json", '{"v":"other device"}', { "If-None-Match": "*" });
    assert.equal(again.status, 412);
    assert.equal(await errorCode(again), "SYNC_CONFLICT");

    const read = await get("canvas/manifest.json");
    assert.equal(read.status, 200);
    assert.equal(read.headers.get("ETag"), first);
    assert.equal(read.headers.get("Content-Type"), "application/json");
    assert.equal(read.headers.get("Cache-Control"), "private, no-store");
    assert.equal(await read.text(), '{"v":1}');

    const replaced = await put("canvas/manifest.json", '{"v":2}', { "If-Match": first });
    assert.equal(replaced.status, 200);
    const second = replaced.headers.get("ETag")!;
    assert.notEqual(second, first);

    const stale = await put("canvas/manifest.json", '{"v":"stale"}', { "If-Match": first });
    assert.equal(stale.status, 412, "a writer that read the old revision loses");
    assert.equal(await (await get("canvas/manifest.json")).text(), '{"v":2}');
});

test("content files can be written without conditions and keep their type", async () => {
    const { put, get } = client();
    const path = `canvas/files/${"a".repeat(64)}/${"b".repeat(64)}`;
    assert.equal((await put(path, "PNGDATA", { "Content-Type": "image/png" })).status, 201);
    assert.equal((await put(path, "PNGDATA", { "Content-Type": "image/png" })).status, 200, "rewriting the same file is fine");
    const read = await get(path);
    assert.equal(read.headers.get("Content-Type"), "image/png");
    assert.equal(await read.text(), "PNGDATA");
    const odd = await put("canvas/files/x/y", "z", { "Content-Type": "not a type" });
    assert.equal(odd.status, 201);
    assert.equal((await get("canvas/files/x/y")).headers.get("Content-Type"), "application/octet-stream");
});

test("each user's tree is private", async () => {
    const s = setup();
    const alice = client(s, "alice01"), bob = client(s, "bob0001");
    await alice.put("canvas/manifest.json", "alice", { "If-None-Match": "*" });
    assert.equal((await bob.get("canvas/manifest.json")).status, 404);
    assert.equal((await bob.put("canvas/manifest.json", "bob", { "If-None-Match": "*" })).status, 201, "same path, separate tree");
    assert.equal(await (await alice.get("canvas/manifest.json")).text(), "alice");
    assert.equal((await s.app.request("/v1/sync/canvas/manifest.json")).status, 401);
});

test("paths and conditions are validated", async () => {
    const { put, get } = client();
    // Dot segments ("canvas/../x") are resolved by the URL parser before routing, so they stay inside the tree.
    for (const path of ["..%2Fsecret", "canvas/x%2Fy", ".hidden/x", "canvas//x", "a/b/c/d/e/f/g/h/i", "with space", ""]) {
        const response = await put(path, "x");
        assert.equal(response.status, 422, path);
    }
    assert.equal((await get("canvas/%2E%2E")).status, 422);
    const invalid: Record<string, string>[] = [{ "If-None-Match": '"abc"' }, { "If-Match": "*" }, { "If-Match": 'W/"abc"' }, { "If-Match": '"abc"', "If-None-Match": "*" }];
    for (const headers of invalid) {
        assert.equal((await put("canvas/manifest.json", "x", headers)).status, 422, JSON.stringify(headers));
    }
    assert.equal((await put("canvas/manifest.json", "x", { "If-Match": '"abc"' })).status, 412, "a revision that never existed");
});

test("writes count against the user's quota; replacing a file only counts the difference", async () => {
    const { put } = client(setup({ config: { syncQuotaBytes: 10 } }));
    assert.equal((await put("a", "123456")).status, 201);
    const full = await put("b", "12345");
    assert.equal(full.status, 413);
    assert.equal(await errorCode(full), "STORAGE_QUOTA_EXCEEDED");
    assert.equal((await put("a", "1234567890")).status, 200, "replacing a with 10 bytes fits");
    assert.equal((await put("b", "1")).status, 413);
});

test("an upload past the quota stops when it gets there, without a Content-Length too, and leaves nothing behind", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "fantasmai-sync-quota-"));
    try {
        const s = setup({ blobs: new LocalBlobStore(root), config: { syncQuotaBytes: 1024 * 1024 } });
        const { put } = client(s);
        assert.equal((await put("a", "x".repeat(1000))).status, 201);
        const files = async () => (await readdir(path.join(root, "sync"), { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).length;

        // Declared over what is left: refused before reading any of it.
        const declared = await s.call("/v1/sync/b", { method: "PUT", body: "y", headers: { "Content-Type": "application/octet-stream", "Content-Length": String(1024 * 1024) } });
        assert.equal(declared.status, 413);
        assert.equal(await errorCode(declared), "STORAGE_QUOTA_EXCEEDED");

        // Undeclared and endless: the server stops reading at the quota, not at the 200 MB a file may have.
        let sent = 0;
        const endless = new ReadableStream<Uint8Array>({
            pull(controller) {
                sent += 64 * 1024;
                if (sent > 8 * 1024 * 1024) return controller.error(new Error("read far past the quota"));
                controller.enqueue(new Uint8Array(64 * 1024));
            },
        });
        const streamed = await s.call("/v1/sync/b", { method: "PUT", body: endless, duplex: "half", headers: { "Content-Type": "application/octet-stream" } } as RequestInit);
        assert.equal(streamed.status, 413);
        assert.equal(await errorCode(streamed), "STORAGE_QUOTA_EXCEEDED");
        assert.ok(sent <= 2 * 1024 * 1024, `read ${sent} bytes`);
        assert.equal(await files(), 1, "only the first file is stored");

        // Replacing a file may use the space it frees.
        assert.equal((await put("a", "z".repeat(1024 * 1024))).status, 200);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test("replaced and rejected bytes don't linger in storage", async () => {
    const s = setup();
    const blobs = baseBlobStore(s.services.blobs) as MemoryBlobStore;
    const { put } = client(s);
    const syncFiles = () => [...blobs.files.keys()].filter((key) => key.startsWith("sync/"));
    const created = await put("canvas/manifest.json", "one", { "If-None-Match": "*" });
    await put("canvas/manifest.json", "two", { "If-Match": created.headers.get("ETag")! });
    await put("canvas/manifest.json", "lost", { "If-Match": created.headers.get("ETag")! });
    assert.equal(syncFiles().length, 1);
    assert.equal(new TextDecoder().decode(blobs.files.get(syncFiles()[0])), "two");
});

test("the browser may send conditions and read the revision", async () => {
    const { s } = client();
    const preflight = await s.app.request("/v1/sync/canvas/manifest.json", {
        method: "OPTIONS",
        headers: { Origin: "http://localhost:3100", "Access-Control-Request-Method": "PUT", "Access-Control-Request-Headers": "authorization,if-match,content-type" },
    });
    assert.match(preflight.headers.get("Access-Control-Allow-Headers") ?? "", /If-Match/);
    assert.equal(preflight.headers.get("Access-Control-Max-Age"), "3600", "browsers cache the preflight");
    const read = await s.call("/v1/sync/canvas/manifest.json", { headers: { Origin: "http://localhost:3100" } });
    assert.match(read.headers.get("Access-Control-Expose-Headers") ?? "", /ETag/);
});

test("sync files stream to storage, with or without a Content-Length; one declared too large is refused at once", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "fantasmai-sync-"));
    try {
        const s = setup({ blobs: new LocalBlobStore(root) });
        const size = 3 * 1024 * 1024 + 5;
        const content = Uint8Array.from({ length: size }, (_, index) => index % 253);
        let offset = 0;
        // No Content-Length: the body arrives in chunks, as from a browser's streaming upload.
        const body = new ReadableStream<Uint8Array>({
            pull(controller) {
                if (offset >= size) return controller.close();
                controller.enqueue(content.subarray(offset, offset + 100_000));
                offset += 100_000;
            },
        });
        const res = await s.call("/v1/sync/media/clip.mp4", { method: "PUT", body, duplex: "half", headers: { "Content-Type": "video/mp4" } } as RequestInit);
        assert.equal(res.status, 201, await res.clone().text());
        const back = await s.call("/v1/sync/media/clip.mp4");
        assert.equal(back.status, 200);
        assert.deepEqual(new Uint8Array(await back.arrayBuffer()), content);

        const declared = await s.call("/v1/sync/media/huge.mp4", { method: "PUT", body: "x", headers: { "Content-Type": "video/mp4", "Content-Length": String(200 * 1024 * 1024 + 1) } });
        assert.equal(declared.status, 422);
        assert.deepEqual(apiErrorSchema.parse(await declared.json()).error.fields, { _: ["too_large"] });
        assert.deepEqual(await readdir(path.join(root, "sync")).then((users) => users.length), 1, "nothing was written for it");
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test("a user's whole synced copy can be deleted with its bytes; other users' copies stay", async () => {
    const s = setup();
    const blobs = baseBlobStore(s.services.blobs) as MemoryBlobStore;
    const alice = client(s, "alice01"), bob = client(s, "bob0001");
    await alice.put("canvas/manifest.json", "alice", { "If-None-Match": "*" });
    await alice.put("assets/a.png", "picture");
    await bob.put("canvas/manifest.json", "bob", { "If-None-Match": "*" });
    assert.deepEqual(await (await s.call("/v1/sync", { user: "alice01" })).json(), { bytes: "alice".length + "picture".length }, "the copy's size");

    assert.equal((await s.call("/v1/sync", { method: "DELETE", user: "alice01" })).status, 204);
    assert.deepEqual(await (await s.call("/v1/sync", { user: "alice01" })).json(), { bytes: 0 });
    assert.equal((await alice.get("canvas/manifest.json")).status, 404);
    assert.equal((await alice.get("assets/a.png")).status, 404);
    assert.equal(await (await bob.get("canvas/manifest.json")).text(), "bob");
    assert.equal([...blobs.files.keys()].filter((key) => key.startsWith("sync/")).length, 1, "only bob's bytes are left");
    assert.equal((await s.call("/v1/sync", { method: "DELETE", user: "alice01" })).status, 204, "deleting an empty copy is fine");
    assert.equal((await s.app.request("/v1/sync", { method: "DELETE" })).status, 401);
});
