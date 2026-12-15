import { test } from "node:test";
import assert from "node:assert/strict";
import { assetSchema } from "@fantasmai/contracts";
import { MemoryBlobStore } from "../src/blobs.ts";
import { loadConfig } from "../src/config.ts";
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

    await s.advance(s.services.config.fileCleanup.writeGraceMs + 60_000);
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

test("cleanup timings come from the environment", async () => {
    assert.deepEqual(loadConfig({}).fileCleanup, { writeGraceMs: 6 * 60 * 60_000, deleteDelayMs: 60_000, sweepEveryMs: 60_000, batch: 200, concurrency: 16 });
    assert.equal(loadConfig({}).shortClipStartAttempts, 5);
    const env = { CLEANUP_WRITE_GRACE_MIN: "30", CLEANUP_DELETE_DELAY_SEC: "5", CLEANUP_SWEEP_SEC: "0", CLEANUP_BATCH: "0", CLEANUP_CONCURRENCY: "4", SHORT_CLIP_START_ATTEMPTS: "0" };
    assert.deepEqual(loadConfig(env).fileCleanup, { writeGraceMs: 30 * 60_000, deleteDelayMs: 5_000, sweepEveryMs: 0, batch: 1, concurrency: 4 });
    assert.equal(loadConfig(env).shortClipStartAttempts, 1);
    assert.equal(loadConfig({}).temporaryFileTtlMs, 7 * 24 * 60 * 60_000, "temporary files wait a week by default");
    assert.equal(loadConfig({ TEMPORARY_FILE_TTL_HOURS: "2" }).temporaryFileTtlMs, 2 * 60 * 60_000);

    // A shorter grace and delay apply to new writes and deletions.
    const blobs = new MemoryBlobStore();
    const s = setup({ blobs, config: { fileCleanup: { writeGraceMs: 10 * 60_000, deleteDelayMs: 5_000, sweepEveryMs: 0, batch: 1, concurrency: 1 } } });
    await s.services.blobs.put("someone/a_orphan.png", png(), "image/png");
    await s.services.blobs.put("someone/b_orphan.png", png(), "image/png");
    await s.advance(11 * 60_000);
    assert.equal(await s.services.cleanup.sweep(), 1, "one key per batch");
    assert.equal(await s.services.cleanup.sweep(), 1);
    assert.equal(blobs.files.size, 0);
    await s.services.store.scheduleBlobDeletions(s.services.database, ["someone/c_deleted.png"]);
    const { rows: [row] } = await s.services.database.query("SELECT due_at FROM blob_cleanup WHERE reason = 'delete'");
    assert.equal(new Date(row!.due_at as string).getTime() - s.now(), 5_000);
});
