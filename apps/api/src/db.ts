import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Local database: SQLite through Node's built-in driver, for development and tests. The schema maps
 * one to one onto the Postgres tables planned for production (PLAN.md §7); only Store talks to it.
 * Append new migrations; never edit one that has shipped.
 */
const MIGRATIONS = [
    `
    CREATE TABLE users (
        id TEXT PRIMARY KEY,
        external_id TEXT NOT NULL UNIQUE,
        email TEXT,
        display_name TEXT NOT NULL DEFAULT '',
        locale TEXT NOT NULL,
        created_at TEXT NOT NULL
    );

    -- Append-only. The balance is the sum of delta; a job's charge is written once (unique index).
    CREATE TABLE credit_entries (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        delta INTEGER NOT NULL,
        reason TEXT NOT NULL,
        job_id TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX credit_entries_user ON credit_entries(user_id, created_at);
    CREATE UNIQUE INDEX credit_entries_job_reason ON credit_entries(job_id, reason) WHERE job_id IS NOT NULL;

    -- A job holds held_credits while hold_active = 1; finishing it charges for outputs that succeeded.
    CREATE TABLE jobs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        kind TEXT NOT NULL,
        model_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        status TEXT NOT NULL,
        prompt TEXT NOT NULL,
        request_json TEXT NOT NULL,
        parent_asset_ids_json TEXT NOT NULL,
        held_credits INTEGER NOT NULL,
        hold_active INTEGER NOT NULL,
        charged_credits INTEGER,
        error_code TEXT,
        deadline_at INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        finished_at TEXT
    );
    CREATE INDEX jobs_user ON jobs(user_id, created_at DESC);
    CREATE INDEX jobs_open ON jobs(status, deadline_at);

    -- One row per provider call: an image job with count = 4 has four tasks.
    CREATE TABLE job_tasks (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES jobs(id),
        idx INTEGER NOT NULL,
        provider TEXT NOT NULL,
        status TEXT NOT NULL,
        unit_credits INTEGER NOT NULL,
        handle_json TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_at INTEGER NOT NULL,
        asset_id TEXT,
        error_code TEXT,
        error_detail TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE (job_id, idx)
    );
    CREATE INDEX job_tasks_due ON job_tasks(status, next_at);

    CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        kind TEXT NOT NULL,
        content_type TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        width INTEGER,
        height INTEGER,
        duration_sec REAL,
        source TEXT NOT NULL,
        prompt TEXT,
        model_id TEXT,
        job_id TEXT,
        parent_asset_ids_json TEXT NOT NULL,
        created_at TEXT NOT NULL
    );
    CREATE INDEX assets_user ON assets(user_id, created_at DESC, id DESC);
    CREATE INDEX assets_job ON assets(job_id);
    `,
    `
    -- The web app's synced workspace: one private file tree per user (manifests and content files).
    -- The revision changes on every write, so conditional writes (If-Match) are compare-and-swap.
    CREATE TABLE sync_objects (
        user_id TEXT NOT NULL REFERENCES users(id),
        path TEXT NOT NULL,
        revision TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        content_type TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, path)
    ) WITHOUT ROWID;
    `,
    `
    -- Referral program. Each user's own code, made the first time they look at it.
    CREATE TABLE referral_codes (
        user_id TEXT PRIMARY KEY REFERENCES users(id),
        code TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
    );

    -- One row per redeemed code: an account can be invited once. The inviter's reward is written when
    -- the invited account's first generation is charged (rewarded_at), or never if they hit the cap.
    CREATE TABLE referrals (
        invitee_id TEXT PRIMARY KEY REFERENCES users(id),
        referrer_id TEXT NOT NULL REFERENCES users(id),
        code TEXT NOT NULL,
        status TEXT NOT NULL,
        reward_credits INTEGER,
        created_at TEXT NOT NULL,
        rewarded_at TEXT
    );
    CREATE INDEX referrals_referrer ON referrals(referrer_id, status);
    `,
    `
    -- Credits reserved by a request that runs while the client waits (text). The row is removed when the
    -- request ends and its charge is written; one left behind by a crash stops counting at expires_at.
    CREATE TABLE credit_holds (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        credits INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at TEXT NOT NULL
    );
    CREATE INDEX credit_holds_user ON credit_holds(user_id, expires_at);
    `,
    `
    -- Credit packs bought on the web. A purchase is pending from the start of checkout until it is paid
    -- (its credits are written in the same transaction, once: unique index below), expired or failed.
    CREATE TABLE purchases (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        pack_id TEXT NOT NULL,
        credits INTEGER NOT NULL,
        amount INTEGER NOT NULL,
        currency TEXT NOT NULL,
        provider TEXT NOT NULL,
        checkout_id TEXT UNIQUE,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        paid_at TEXT
    );
    CREATE INDEX purchases_user ON purchases(user_id, created_at);
    ALTER TABLE credit_entries ADD COLUMN purchase_id TEXT;
    CREATE UNIQUE INDEX credit_entries_purchase ON credit_entries(purchase_id) WHERE purchase_id IS NOT NULL;
    `,
];

export function openDatabase(dataDir: string | null): DatabaseSync {
    let file = ":memory:";
    if (dataDir) {
        mkdirSync(dataDir, { recursive: true });
        file = path.join(dataDir, "fantasmai.db");
    }
    const db = new DatabaseSync(file);
    db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    const { user_version: version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
    for (let next = version; next < MIGRATIONS.length; next++) {
        transaction(db, () => {
            db.exec(MIGRATIONS[next]);
            db.exec(`PRAGMA user_version = ${next + 1}`);
        });
    }
    return db;
}

/** Runs fn in a write transaction. Statements are synchronous, so nothing else interleaves. */
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
    db.exec("BEGIN IMMEDIATE");
    try {
        const result = fn();
        db.exec("COMMIT");
        return result;
    } catch (error) {
        db.exec("ROLLBACK");
        throw error;
    }
}
