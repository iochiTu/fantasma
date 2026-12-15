import type { BlobStore } from "./blobs";
import { MIGRATIONS, type Database } from "./db";

/**
 * Checks a database restored from a backup before anyone relies on it (deploy/RESTORE.md): its schema version, that every
 * table still has row-level security, its row counts (against the source, when given), and that the files its rows name
 * are in storage. It only reads.
 */

export type TableCount = { table: string; rows: number; rls: boolean; sourceRows?: number };
export type RestoreReport = {
    schemaVersion: number;
    /** MIGRATIONS.length in this code: what the API brings the database up to when it starts. */
    codeVersion: number;
    tables: TableCount[];
    files?: { checked: number; total: number; missing: string[] };
    problems: string[];
};

/** Tables whose rows name stored files, and the columns that do (the same as Store.referencedBlobKeys). */
const FILE_COLUMNS: [table: string, column: string][] = [["assets", "storage_key"], ["assets", "thumbnail_key"], ["sync_objects", "storage_key"]];

async function tableCounts(db: Database): Promise<Map<string, { rows: number; rls: boolean }>> {
    const { rows: tables } = await db.query(`SELECT c.relname AS name, c.relrowsecurity AS rls FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind = 'r' AND n.nspname = current_schema() ORDER BY c.relname`);
    const counts = new Map<string, { rows: number; rls: boolean }>();
    for (const table of tables) {
        const name = String(table.name);
        const { rows } = await db.query(`SELECT COUNT(*) AS n FROM "${name.replaceAll('"', '""')}"`);
        counts.set(name, { rows: Number(rows[0].n), rls: Boolean(table.rls) });
    }
    return counts;
}

export async function checkRestoredDatabase({ db, source, blobs, fileSample = Infinity }: {
    db: Database;
    /** The database the backup was taken from, when it is still there and hasn't changed since: row counts must match. */
    source?: Database;
    /** The storage the restored rows' files should be in. */
    blobs?: BlobStore;
    /** Check at most this many files (spread over all of them); Infinity: every one. */
    fileSample?: number;
}): Promise<RestoreReport> {
    const problems: string[] = [];
    const counts = await tableCounts(db);
    if (!counts.has("schema_migrations")) {
        return { schemaVersion: 0, codeVersion: MIGRATIONS.length, tables: [], problems: ["no schema_migrations table: this isn't a Fantasmai database (or the restore went to another schema)"] };
    }
    const schemaVersion = Number((await db.query("SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations")).rows[0].v);
    if (schemaVersion > MIGRATIONS.length) problems.push(`schema version ${schemaVersion} is newer than this code's ${MIGRATIONS.length}: run the matching release`);
    const sourceCounts = source ? await tableCounts(source) : undefined;
    const tables = [...counts].map(([table, { rows, rls }]): TableCount => ({ table, rows, rls, ...(sourceCounts ? { sourceRows: sourceCounts.get(table)?.rows ?? -1 } : {}) }));
    for (const table of tables) {
        if (!table.rls) problems.push(`${table.table} has row-level security off`);
        if (table.sourceRows !== undefined && table.sourceRows !== table.rows) {
            problems.push(table.sourceRows < 0 ? `${table.table} isn't in the source` : `${table.table} has ${table.rows} rows, the source ${table.sourceRows}`);
        }
    }
    for (const name of sourceCounts?.keys() ?? []) if (!counts.has(name)) problems.push(`${name} is missing (the source has it)`);

    let files: RestoreReport["files"];
    if (blobs) {
        if (!blobs.exists) throw new Error("this storage can't check files");
        const keys: string[] = [];
        for (const [table, column] of FILE_COLUMNS) {
            if (!counts.has(table)) continue;
            const { rows } = await db.query(`SELECT ${column} AS key FROM ${table} WHERE ${column} IS NOT NULL ORDER BY ${column}`);
            keys.push(...rows.map((row) => String(row.key)));
        }
        const step = Math.max(1, Math.ceil(keys.length / Math.max(1, Math.min(fileSample, keys.length))));
        const sample = keys.filter((_, index) => index % step === 0);
        const missing: string[] = [];
        for (let start = 0; start < sample.length; start += 16) {
            const slice = sample.slice(start, start + 16);
            const found = await Promise.all(slice.map((key) => blobs.exists!(key)));
            slice.forEach((key, index) => { if (!found[index]) missing.push(key); });
        }
        files = { checked: sample.length, total: keys.length, missing };
        if (missing.length) problems.push(`${missing.length} of ${sample.length} checked files are missing from storage`);
    }
    return { schemaVersion, codeVersion: MIGRATIONS.length, tables, ...(files ? { files } : {}), problems };
}
