import { test } from "node:test";
import assert from "node:assert/strict";
import { assetSchema } from "@fantasmai/contracts";
import { MemoryBlobStore } from "../src/blobs.ts";
import { WRITE_GRACE_MS } from "../src/cleanup.ts";
import { setup, type Setup } from "./helpers.ts";

/** Storage whose deletions fail while `failing` is set (a bucket that's down, say). */
class FlakyBlobStore extends MemoryBlobStore {
    failing = false;
    deletes = 0;

    override async delete(key: string) {
        this.deletes++;
        if (this.failing) throw new Error("storage unavailable");
        await super.delete(key);
    }
}

function png() {
    const bytes = new Uint8Array(33);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(bytes.buffer).setUint32(16, 64);
    new DataView(bytes.buffer).setUint32(20, 64);
    return bytes;
}

async function upload(s: Setup, user?: string) {
    const res = await s.call("/v1/assets", { method: "POST", body: png(), user, headers: { "Content-Type": "application/octet-stream" } });
    assert.equal(res.status, 201, await res.clone().text());
    return assetSchema.parse((await res.json()).asset);
}

const pending = async (s: Setup) => (await s.services.database.query("SELECT storage_key, reason, attempts FROM blob_cleanup ORDER BY storage_key")).rows;

test("a deleted file whose bytes couldn't be removed is retried by the sweep until they're gone", async () => {
    const blobs = new FlakyBlobStore();
    const s = setup({ blobs });
    const asset = await upload(s);
    assert.deepEqual(await pending(s), [], "a file with its row isn't waiting for anything");

    blobs.failing = true;
    assert.equal((await s.call(`/v1/assets/${asset.id}`, { method: "DELETE" })).status, 204, "the user's delete works anyway");
    assert.equal(blobs.files.size, 1);
    assert.deepEqual((await pending(s)).map((row) => [row.reason, Number(row.attempts)]), [["delete", 1]]);

    assert.equal(await s.services.cleanup.sweep(), 0, "not due yet: it waits a minute after the first failure");
    await s.advance(2 * 60_000);
    await s.services.cleanup.sweep();
    assert.equal(Number((await pending(s))[0]!.attempts), 2, "still failing: tried again, then waits longer");

    blobs.failing = false;
    await s.advance(5 * 60_000);
    assert.equal(await s.services.cleanup.sweep(), 1);
    assert.equal(blobs.files.size, 0);
    assert.deepEqual(await pending(s), []);
});

test("a file written without its row is removed after the grace period; files with rows are never touched", async () => {
    const blobs = new MemoryBlobStore();
    const s = setup({ blobs });
    const kept = await upload(s);
    // A write that failed halfway: the bytes were stored, the row never was.
    await s.services.blobs.put("someone/a_orphan.png", png(), "image/png");
    assert.equal(blobs.files.size, 2);

    await s.services.cleanup.sweep();
    assert.equal(blobs.files.size, 2, "within the grace period nothing is removed");

    // A file whose row exists but whose note was left behind (the safety net): the sweep lets it be.
    const [keptKey] = [...blobs.files.keys()].filter((key) => !key.includes("orphan"));
    await s.services.store.noteBlobWrite(keptKey!, s.now());

    await s.advance(WRITE_GRACE_MS + 60_000);
    assert.equal(await s.services.cleanup.sweep(), 2);
    assert.deepEqual([...blobs.files.keys()], [keptKey], "the orphan went, the uploaded file stayed");
    assert.equal((await s.call(`/v1/assets/${kept.id}`)).status, 200);
    assert.deepEqual(await pending(s), []);
});

test("an account's files are recorded with its deletion, so the sweep removes the ones storage refused", async () => {
    const blobs = new FlakyBlobStore();
    const s = setup({ blobs });
    await upload(s);
    await upload(s);
    await upload(s, "bob00001");
    blobs.failing = true;
    const res = await s.call("/v1/me", { method: "DELETE", body: JSON.stringify({ confirm: true }) });
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal(blobs.files.size, 3);
    assert.equal((await pending(s)).filter((row) => row.reason === "delete").length, 2, "only alice's files");

    blobs.failing = false;
    await s.advance(2 * 60_000);
    await s.services.cleanup.sweep();
    assert.equal(blobs.files.size, 1, "bob's file stays");
    assert.deepEqual(await pending(s), []);
});
