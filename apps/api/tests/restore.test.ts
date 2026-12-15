import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryBlobStore } from "../src/blobs.ts";
import { baseBlobStore } from "../src/cleanup.ts";
import { MIGRATIONS } from "../src/db.ts";
import { checkRestoredDatabase } from "../src/restore.ts";
import { setup } from "./helpers.ts";

function png() {
    const bytes = new Uint8Array(33);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(bytes.buffer).setUint32(16, 64);
    new DataView(bytes.buffer).setUint32(20, 64);
    return bytes;
}

test("a restored database is checked for its schema, row-level security, row counts and files", async () => {
    const s = setup();
    for (const user of ["alice01", "bob00001"]) {
        const res = await s.call("/v1/assets", { method: "POST", body: png(), user, headers: { "Content-Type": "application/octet-stream" } });
        assert.equal(res.status, 201);
    }
    await s.call("/v1/sync/canvas/manifest.json", { method: "PUT", body: "{}", headers: { "If-None-Match": "*" } });
    const db = s.services.database;
    const blobs = baseBlobStore(s.services.blobs) as MemoryBlobStore;

    const clean = await checkRestoredDatabase({ db, source: db, blobs });
    assert.deepEqual(clean.problems, []);
    assert.equal(clean.schemaVersion, MIGRATIONS.length);
    assert.equal(clean.tables.find((table) => table.table === "assets")?.rows, 2);
    assert.ok(clean.tables.every((table) => table.rls && table.sourceRows === table.rows));
    assert.deepEqual(clean.files, { checked: 3, total: 3, missing: [] }, "two uploads (no previews without FFmpeg) and the synced file");

    // A sample checks some of them, spread over all.
    assert.equal((await checkRestoredDatabase({ db, blobs, fileSample: 2 })).files?.checked, 2);

    // What a bad restore looks like.
    const other = setup();
    const [lost] = [...blobs.files.keys()].filter((key) => !key.startsWith("sync/"));
    blobs.files.delete(lost!);
    await db.exec("ALTER TABLE push_devices DISABLE ROW LEVEL SECURITY");
    const bad = await checkRestoredDatabase({ db, source: other.services.database, blobs });
    assert.ok(bad.problems.includes("push_devices has row-level security off"), bad.problems.join("; "));
    assert.ok(bad.problems.includes("assets has 2 rows, the source 0"));
    assert.ok(bad.problems.includes("1 of 3 checked files are missing from storage"));
    assert.deepEqual(bad.files?.missing, [lost]);

    await db.exec(`DELETE FROM schema_migrations WHERE version = ${MIGRATIONS.length}`);
    const behind = await checkRestoredDatabase({ db });
    assert.equal(behind.schemaVersion, MIGRATIONS.length - 1, "an older backup is fine: the API migrates it when it starts");
    await db.exec(`INSERT INTO schema_migrations (version) VALUES (${MIGRATIONS.length}), (${MIGRATIONS.length + 1})`);
    assert.ok((await checkRestoredDatabase({ db })).problems.some((problem) => problem.startsWith(`schema version ${MIGRATIONS.length + 1} is newer`)));

    const empty = setup();
    await empty.services.database.exec("DROP TABLE schema_migrations");
    assert.match((await checkRestoredDatabase({ db: empty.services.database })).problems[0]!, /no schema_migrations table/);
});
