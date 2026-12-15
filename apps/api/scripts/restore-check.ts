// Checks a database restored from a backup, without changing it (see deploy/RESTORE.md):
//   pnpm --filter @fantasmai/api restore-check <restored database URL> [--source <database URL>] [--files [N]]
// --source compares row counts with the database the backup was taken from (only meaningful if it hasn't changed since).
// --files checks that the files the rows name are in storage: the bucket in the S3_* settings (or Fly's BUCKET_NAME/AWS_*
// ones), else DATA_DIR/files; with N, a sample of N files. DATABASE_CA_CERT applies to both databases.
// Prints the schema version, every table's rows and row-level security, and exits 1 if anything is wrong.
import path from "node:path";
import pg from "pg";
import { LocalBlobStore, S3BlobStore, s3SettingsFromEnv, type BlobStore } from "../src/blobs.ts";
import { poolConfig, postgresDatabase } from "../src/db.ts";
import { checkRestoredDatabase } from "../src/restore.ts";

const args = process.argv.slice(2);
const usage = "Usage: pnpm --filter @fantasmai/api restore-check <restored database URL> [--source <database URL>] [--files [N]]";
const target = args[0];
if (!target || target.startsWith("--")) {
    console.error(usage);
    process.exit(2);
}
const option = (name: string) => {
    const index = args.indexOf(name);
    return index < 0 ? undefined : args[index + 1] && !args[index + 1]!.startsWith("--") ? args[index + 1] : "";
};
const sourceUrl = option("--source");
const filesArg = option("--files");
if (sourceUrl === "") {
    console.error(usage);
    process.exit(2);
}
const fileSample = filesArg ? Number(filesArg) : Infinity;
if (!(fileSample > 0)) {
    console.error(`--files takes a number of files to check, not "${filesArg}".`);
    process.exit(2);
}

const ca = process.env.DATABASE_CA_CERT?.replaceAll("\\n", "\n").trim() || undefined;
const open = (url: string) => postgresDatabase(new pg.Pool({ ...poolConfig(url, ca), max: 2 }));
const db = open(target);
const source = sourceUrl ? open(sourceUrl) : undefined;
let blobs: BlobStore | undefined;
if (filesArg !== undefined) {
    const s3 = s3SettingsFromEnv(process.env);
    blobs = s3 ? new S3BlobStore(s3) : new LocalBlobStore(path.join(path.resolve(process.env.DATA_DIR ?? ".data"), "files"));
}
const started = Date.now();
try {
    const report = await checkRestoredDatabase({ db, source, blobs, fileSample });
    const behind = report.codeVersion - report.schemaVersion;
    console.log(`Schema version ${report.schemaVersion} (this code: ${report.codeVersion}${behind > 0 ? `; the API applies the other ${behind} when it starts` : ""})`);
    const width = Math.max(...report.tables.map((table) => table.table.length));
    for (const table of report.tables) {
        const compared = table.sourceRows === undefined ? "" : table.sourceRows === table.rows ? "  = source" : `  ≠ source ${table.sourceRows}`;
        console.log(`  ${table.table.padEnd(width)}  ${String(table.rows).padStart(9)} rows${table.rls ? "" : "  RLS OFF"}${compared}`);
    }
    if (report.files) console.log(`Files: ${report.files.checked} of ${report.files.total} checked, ${report.files.missing.length} missing${report.files.missing.length ? `: ${report.files.missing.slice(0, 20).join(", ")}` : ""}`);
    console.log(`Checked in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
    if (report.problems.length) {
        console.error(`\n${report.problems.length} problem(s):\n${report.problems.map((problem) => `  - ${problem}`).join("\n")}`);
        process.exitCode = 1;
    } else {
        console.log("\nNo problems found.");
    }
} finally {
    await db.close();
    await source?.close();
}
