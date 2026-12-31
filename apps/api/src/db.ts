import { logger } from "./log";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import pg from "pg";

/**
 * Postgres: a real server through node-postgres when DATABASE_URL is set (production, or local Supabase in
 * development), otherwise PGlite, the same Postgres compiled to WebAssembly and run inside this process
 * (development without a database server, and tests). Only Store talks to it.
 */

export type Row = Record<string, unknown>;

/** Parameterized queries ($1, $2…) and plain scripts, on one connection or a transaction. */
export interface Sql {
    query(text: string, params?: unknown[]): Promise<{ rows: Row[]; rowCount: number }>;
    /** Runs one or more statements without parameters (migrations). */
    exec(text: string): Promise<void>;
}

export interface Database extends Sql {
    readonly waitingClients?: number;
    /** Runs fn in one transaction on one connection: committed if it returns, rolled back if it throws. */
    transaction<T>(fn: (tx: Sql) => Promise<T>): Promise<T>;
    close(): Promise<void>;
}

/** Postgres error codes worth running a transaction again for: a deadlock, or a serialization failure. */
const RETRYABLE = new Set(["40P01", "40001"]);

function clientSql(client: pg.Pool | pg.PoolClient): Sql {
    return {
        async query(text, params) {
            const result = await client.query(text, params);
            return { rows: result.rows, rowCount: result.rowCount ?? 0 };
        },
        async exec(text) {
            await client.query(text);
        },
    };
}

export function postgresDatabase(pool: pg.Pool): Database {
    // An idle connection the server dropped (restart, failover) is replaced on next use; unhandled, it would crash the process.
    pool.on("error", (error) => logger.error("[db] idle connection lost", error));
    return {
        ...clientSql(pool),
        get waitingClients() { return pool.waitingCount; },
        async transaction(fn) {
            for (let attempt = 1; ; attempt++) {
                const client = await pool.connect();
                // The pool only listens to idle connections. Losing this one must fail the transaction (its next query does),
                // not the process, and the connection isn't used again.
                let lost: Error | undefined;
                const onError = (error: Error) => { lost = error; };
                client.on("error", onError);
                try {
                    await client.query("BEGIN");
                    const result = await fn(clientSql(client));
                    await client.query("COMMIT");
                    return result;
                } catch (error) {
                    await client.query("ROLLBACK").catch((failed: Error) => { lost ??= failed; });
                    if (attempt < 3 && RETRYABLE.has((error as { code?: string }).code ?? "")) continue;
                    throw error;
                } finally {
                    client.off("error", onError);
                    client.release(lost);
                }
            }
        },
        close: () => pool.end(),
    };
}

/** PGlite has one connection; it runs other queries only after a transaction ends, so transactions never interleave. */
export function pgliteDatabase(db: PGlite): Database {
    const sql = (target: Pick<PGlite, "query" | "exec">): Sql => ({
        async query(text, params) {
            const result = await target.query<Row>(text, params);
            return { rows: result.rows, rowCount: result.affectedRows ?? 0 };
        },
        async exec(text) {
            await target.exec(text);
        },
    });
    return {
        ...sql(db),
        transaction: (fn) => db.transaction((tx) => fn(sql(tx))),
        close: () => db.close(),
    };
}

/**
 * A database opened on first use, so services can be created synchronously. A failure to open is reported
 * by every query; servers should open and migrate up front instead (openDatabase).
 */
export function lazyDatabase(open: () => Promise<Database>): Database {
    let opened: Promise<Database> | undefined;
    const db = () => (opened ??= open());
    return {
        query: async (text, params) => (await db()).query(text, params),
        exec: async (text) => (await db()).exec(text),
        transaction: async (fn) => (await db()).transaction(fn),
        close: async () => { await (await opened?.catch(() => undefined))?.close(); },
    };
}

/** Loaded only when used, so a server on a real Postgres (the production bundle) doesn't need PGlite at all. */
const loadPGlite = async () => (await import("@electric-sql/pglite")).PGlite;

/**
 * Connection settings for a database URL. With `ca` (PEM), the server's certificate must be signed by that
 * CA and name the host: for providers with their own CA, such as Supabase. Without it, TLS follows the
 * URL (`sslmode=verify-full` for a server with a public certificate, e.g. Neon; none on a private network).
 */
export function poolConfig(url: string, ca?: string): pg.PoolConfig {
    const base: pg.PoolConfig = { max: 10, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000, statement_timeout: 15_000 };
    if (!ca) return { ...base, connectionString: url };
    // node-postgres lets TLS settings in the URL replace `ssl`, so they make way for the CA.
    const parsed = new URL(url);
    for (const name of ["sslmode", "sslrootcert", "sslcert", "sslkey", "uselibpqcompat"]) parsed.searchParams.delete(name);
    return { ...base, connectionString: parsed.toString(), ssl: { ca, rejectUnauthorized: true } };
}

/** Opens the database and brings its schema up to date. */
export async function openDatabase({ url, ca, dataDir }: { url?: string; ca?: string; dataDir: string | null }): Promise<Database> {
    // PGlite makes only the last folder of its path.
    if (!url && dataDir) await mkdir(dataDir, { recursive: true });
    const db = url
        ? postgresDatabase(new pg.Pool(poolConfig(url, ca)))
        : pgliteDatabase(await (await loadPGlite()).create(dataDir ? path.join(dataDir, "pglite") : undefined));
    await migrate(db);
    return db;
}

let template: Promise<File | Blob> | undefined;

/** A fresh, migrated in-memory database (tests). Started from a snapshot taken once per process: ~80 ms instead of ~500. */
export function memoryDatabase(): Database {
    return lazyDatabase(async () => {
        const PGlite = await loadPGlite();
        template ??= (async () => {
            const first = await PGlite.create();
            await migrate(pgliteDatabase(first));
            const snapshot = await first.dumpDataDir("none");
            await first.close();
            return snapshot;
        })();
        return pgliteDatabase(await PGlite.create({ loadDataDir: await template }));
    });
}

/** Applies the migrations this database hasn't had yet. Several servers starting at once take turns. */
export async function migrate(db: Database): Promise<void> {
    await db.transaction(async (tx) => {
        await tx.query("SELECT pg_advisory_xact_lock(724361901)");
        await tx.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())");
        const { rows } = await tx.query("SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations");
        for (let next = Number(rows[0].version); next < MIGRATIONS.length; next++) {
            await tx.exec(MIGRATIONS[next]);
            await tx.query("INSERT INTO schema_migrations (version) VALUES ($1)", [next + 1]);
        }
    });
}

/**
 * Append new migrations; never edit one that has shipped. Times are TIMESTAMPTZ, except the ones the job
 * runner and credit holds compare with the clock, which are epoch milliseconds (BIGINT, *_at).
 */
export const MIGRATIONS = [
    `
    CREATE TABLE users (
        id TEXT PRIMARY KEY,
        external_id TEXT NOT NULL UNIQUE,
        email TEXT,
        display_name TEXT NOT NULL DEFAULT '',
        locale TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL
    );

    -- Append-only. The balance is the sum of delta. A job's charge and a purchase's credits are written once
    -- (unique indexes). seq keeps entries made in the same millisecond in order.
    CREATE TABLE credit_entries (
        seq BIGINT GENERATED ALWAYS AS IDENTITY,
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        delta INTEGER NOT NULL,
        reason TEXT NOT NULL,
        job_id TEXT,
        purchase_id TEXT,
        created_at TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX credit_entries_user ON credit_entries(user_id, created_at DESC, seq DESC);
    CREATE UNIQUE INDEX credit_entries_job_reason ON credit_entries(job_id, reason) WHERE job_id IS NOT NULL;
    CREATE UNIQUE INDEX credit_entries_purchase ON credit_entries(purchase_id) WHERE purchase_id IS NOT NULL;

    -- Credits reserved by a request that runs while the client waits (text). The row is removed when the
    -- request ends and its charge is written; one left behind by a crash stops counting at expires_at.
    CREATE TABLE credit_holds (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        credits INTEGER NOT NULL,
        expires_at BIGINT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX credit_holds_user ON credit_holds(user_id, expires_at);

    -- A job holds held_credits while hold_active; finishing it charges for outputs that succeeded.
    CREATE TABLE jobs (
        seq BIGINT GENERATED ALWAYS AS IDENTITY,
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        kind TEXT NOT NULL,
        model_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        status TEXT NOT NULL,
        prompt TEXT NOT NULL,
        request JSONB NOT NULL,
        parent_asset_ids JSONB NOT NULL,
        held_credits INTEGER NOT NULL,
        hold_active BOOLEAN NOT NULL,
        charged_credits INTEGER,
        error_code TEXT,
        deadline_at BIGINT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        finished_at TIMESTAMPTZ
    );
    CREATE INDEX jobs_user ON jobs(user_id, created_at DESC, seq DESC);
    CREATE INDEX jobs_open ON jobs(status, deadline_at);
    CREATE INDEX jobs_held ON jobs(user_id) WHERE hold_active;

    -- One row per provider call: an image job with count = 4 has four tasks. A runner claims a due task by
    -- moving next_at forward (a lease), so several API servers never work on the same task at once.
    CREATE TABLE job_tasks (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES jobs(id),
        idx INTEGER NOT NULL,
        provider TEXT NOT NULL,
        status TEXT NOT NULL,
        unit_credits INTEGER NOT NULL,
        handle JSONB,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_at BIGINT NOT NULL,
        asset_id TEXT,
        error_code TEXT,
        error_detail TEXT,
        updated_at TIMESTAMPTZ NOT NULL,
        UNIQUE (job_id, idx)
    );
    CREATE INDEX job_tasks_due ON job_tasks(status, next_at);

    CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        kind TEXT NOT NULL,
        content_type TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        bytes BIGINT NOT NULL,
        width INTEGER,
        height INTEGER,
        duration_sec DOUBLE PRECISION,
        source TEXT NOT NULL,
        prompt TEXT,
        model_id TEXT,
        job_id TEXT,
        parent_asset_ids JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX assets_user ON assets(user_id, created_at DESC, id DESC);
    CREATE INDEX assets_job ON assets(job_id);

    -- The web app's synced workspace: one private file tree per user (manifests and content files).
    -- The revision changes on every write, so conditional writes (If-Match) are compare-and-swap.
    CREATE TABLE sync_objects (
        user_id TEXT NOT NULL REFERENCES users(id),
        path TEXT NOT NULL,
        revision TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        content_type TEXT NOT NULL,
        bytes BIGINT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (user_id, path)
    );

    -- Referral program. Each user's own code, made the first time they look at it.
    CREATE TABLE referral_codes (
        user_id TEXT PRIMARY KEY REFERENCES users(id),
        code TEXT NOT NULL UNIQUE,
        created_at TIMESTAMPTZ NOT NULL
    );

    -- One row per redeemed code: an account can be invited once. The inviter's reward is written when
    -- the invited account's first generation is charged (rewarded_at), or never if they hit the cap.
    CREATE TABLE referrals (
        invitee_id TEXT PRIMARY KEY REFERENCES users(id),
        referrer_id TEXT NOT NULL REFERENCES users(id),
        code TEXT NOT NULL,
        status TEXT NOT NULL,
        reward_credits INTEGER,
        created_at TIMESTAMPTZ NOT NULL,
        rewarded_at TIMESTAMPTZ
    );
    CREATE INDEX referrals_referrer ON referrals(referrer_id, status);

    -- Credit packs bought on the web. A purchase is pending from the start of checkout until it is paid
    -- (its credits are written in the same transaction), expired or failed.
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
        created_at TIMESTAMPTZ NOT NULL,
        paid_at TIMESTAMPTZ
    );
    CREATE INDEX purchases_user ON purchases(user_id, created_at);

    -- Only the API (the tables' owner) reads these. Row-level security with no policies shuts everyone else
    -- out, e.g. Supabase's Data API, which serves the public schema to anyone holding the publishable key.
    ALTER TABLE users ENABLE ROW LEVEL SECURITY;
    ALTER TABLE credit_entries ENABLE ROW LEVEL SECURITY;
    ALTER TABLE credit_holds ENABLE ROW LEVEL SECURITY;
    ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
    ALTER TABLE job_tasks ENABLE ROW LEVEL SECURITY;
    ALTER TABLE assets ENABLE ROW LEVEL SECURITY;
    ALTER TABLE sync_objects ENABLE ROW LEVEL SECURITY;
    ALTER TABLE referral_codes ENABLE ROW LEVEL SECURITY;
    ALTER TABLE referrals ENABLE ROW LEVEL SECURITY;
    ALTER TABLE purchases ENABLE ROW LEVEL SECURITY;
    ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- Personal API keys for agents (REST and MCP). Only the secret's SHA-256 is kept. A revoked key stays,
    -- so what it spent is still attributed. credit_limit caps what the key may spend in all (NULL: no cap).
    CREATE TABLE api_keys (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        name TEXT NOT NULL,
        secret_hash TEXT NOT NULL UNIQUE,
        hint TEXT NOT NULL,
        credit_limit INTEGER,
        created_at TIMESTAMPTZ NOT NULL,
        last_used_at TIMESTAMPTZ,
        revoked_at TIMESTAMPTZ
    );
    CREATE INDEX api_keys_user ON api_keys(user_id, created_at);
    ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;

    -- Which key a job, a request hold or a charge came from (NULL: the user's own session).
    ALTER TABLE jobs ADD COLUMN api_key_id TEXT;
    ALTER TABLE credit_holds ADD COLUMN api_key_id TEXT;
    ALTER TABLE credit_entries ADD COLUMN api_key_id TEXT;
    CREATE INDEX jobs_api_key ON jobs(api_key_id) WHERE api_key_id IS NOT NULL;
    CREATE INDEX credit_holds_api_key ON credit_holds(api_key_id) WHERE api_key_id IS NOT NULL;
    CREATE INDEX credit_entries_api_key ON credit_entries(api_key_id) WHERE api_key_id IS NOT NULL;

    -- Idempotency-Key of the request that made a job: a retry with the same key gets the same job.
    ALTER TABLE jobs ADD COLUMN idempotency_key TEXT;
    CREATE UNIQUE INDEX jobs_idempotency ON jobs(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    `,
    `
    -- Apps connected through OAuth (Supabase Auth's OAuth 2.1 server: claude.ai and ChatGPT connectors, the MCP
    -- Inspector) live with the API keys, so jobs, holds and charges point at them through api_key_id and the
    -- same caps apply. Such a row has the OAuth client id instead of a secret; at most one live row per user
    -- and client. A revoked row refuses tokens from grants made before it was revoked. api_keys already has
    -- row-level security on (no policies: only the API reads it).
    ALTER TABLE api_keys ALTER COLUMN secret_hash DROP NOT NULL;
    ALTER TABLE api_keys ADD COLUMN oauth_client_id TEXT;
    ALTER TABLE api_keys ADD CONSTRAINT api_keys_secret_or_client CHECK ((secret_hash IS NULL) <> (oauth_client_id IS NULL));
    CREATE UNIQUE INDEX api_keys_oauth_live ON api_keys(user_id, oauth_client_id) WHERE oauth_client_id IS NOT NULL AND revoked_at IS NULL;
    CREATE INDEX api_keys_oauth_revoked ON api_keys(user_id, oauth_client_id, revoked_at) WHERE oauth_client_id IS NOT NULL AND revoked_at IS NOT NULL;
    ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- Deleted accounts. The row stays so purchases (kept for the books) still point at something, and so the
    -- identity can't sign in to it again; everything personal is gone. email_hash (SHA-256 of the lowercased
    -- address) is kept only so a new account with the same address doesn't get the signup grant again.
    ALTER TABLE users ADD COLUMN deleted_at TIMESTAMPTZ;
    ALTER TABLE users ADD COLUMN email_hash TEXT;
    CREATE INDEX users_deleted_email ON users(email_hash) WHERE email_hash IS NOT NULL;

    -- Reports of generated content, for review. The prompt and model are copied so a report outlives the
    -- asset; deleting the account deletes its reports. One report per user and asset (a new one replaces it).
    CREATE TABLE content_reports (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        asset_id TEXT NOT NULL,
        job_id TEXT,
        model_id TEXT,
        prompt TEXT,
        reason TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open',
        created_at TIMESTAMPTZ NOT NULL,
        UNIQUE (user_id, asset_id)
    );
    CREATE INDEX content_reports_open ON content_reports(status, created_at);
    ALTER TABLE content_reports ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- Phones that get push notifications (Expo push tokens). A token belongs to one account at a time: signing
    -- in to another account on the same phone moves it. locale is the app's language on that phone.
    CREATE TABLE push_devices (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        platform TEXT NOT NULL,
        locale TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX push_devices_user ON push_devices(user_id, updated_at);
    ALTER TABLE push_devices ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- Credit packs bought in the phone apps (App Store, Google Play, through RevenueCat) are purchases too, with
    -- the store's transaction id (one purchase per transaction), whether it was a sandbox (test) purchase, and
    -- when a refund took its credits back. A refunded purchase has two ledger entries: its credits and their return.
    ALTER TABLE purchases ADD COLUMN transaction_id TEXT;
    ALTER TABLE purchases ADD COLUMN sandbox BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE purchases ADD COLUMN refunded_at TIMESTAMPTZ;
    CREATE UNIQUE INDEX purchases_transaction ON purchases(provider, transaction_id) WHERE transaction_id IS NOT NULL;
    DROP INDEX credit_entries_purchase;
    CREATE UNIQUE INDEX credit_entries_purchase ON credit_entries(purchase_id, reason) WHERE purchase_id IS NOT NULL;
    `,
    `
    -- The API key or connected app that made a file (uploaded it, or started the job that generated it); NULL when
    -- the user did it in an app. A key may delete only the files it made. Files made before this are filled in
    -- from their jobs (uploads made with a key before then stay NULL: only the user can delete them).
    ALTER TABLE assets ADD COLUMN api_key_id TEXT;
    UPDATE assets SET api_key_id = jobs.api_key_id FROM jobs WHERE assets.job_id = jobs.id AND jobs.api_key_id IS NOT NULL;
    `,
    `
    -- Long-form stories (PLAN.md §5). The story row holds the idea, the style bible and the cast (JSONB: small,
    -- edited as a whole); scenes and shots are rows of their own so that takes (a later migration) can point at
    -- a shot that outlives edits. Every change bumps version; writers name the version they read.
    CREATE TABLE stories (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        project_id TEXT,
        title TEXT NOT NULL DEFAULT '',
        idea TEXT NOT NULL,
        format TEXT NOT NULL,
        aspect TEXT NOT NULL,
        target_sec INTEGER NOT NULL,
        content_locale TEXT NOT NULL,
        logline TEXT NOT NULL DEFAULT '',
        step TEXT NOT NULL DEFAULT 'idea',
        style JSONB NOT NULL,
        cast_members JSONB NOT NULL DEFAULT '[]',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX stories_user ON stories(user_id, updated_at DESC);
    CREATE TABLE story_scenes (
        id TEXT PRIMARY KEY,
        story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        target_sec REAL
    );
    CREATE INDEX story_scenes_story ON story_scenes(story_id, position);
    CREATE TABLE story_shots (
        id TEXT PRIMARY KEY,
        story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
        scene_id TEXT NOT NULL REFERENCES story_scenes(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        description TEXT NOT NULL,
        camera TEXT NOT NULL DEFAULT '',
        duration_sec REAL NOT NULL,
        character_ids JSONB NOT NULL DEFAULT '[]',
        dialogue TEXT,
        voiceover TEXT,
        transition TEXT NOT NULL DEFAULT 'cut'
    );
    CREATE INDEX story_shots_scene ON story_shots(scene_id, position);
    CREATE INDEX story_shots_story ON story_shots(story_id);
    ALTER TABLE stories ENABLE ROW LEVEL SECURITY;
    ALTER TABLE story_scenes ENABLE ROW LEVEL SECURITY;
    ALTER TABLE story_shots ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- A story's locations (the apps' "backgrounds": name, look, reference images) sit beside its cast as JSONB;
    -- each scene names the one it happens in.
    ALTER TABLE stories ADD COLUMN locations JSONB NOT NULL DEFAULT '[]';
    ALTER TABLE story_scenes ADD COLUMN location_id TEXT;
    `,
    `
    -- Takes: generated tries at part of a story (reference sheets for a character or a location now, a shot's keyframe
    -- or clip later). Each is a generation job; its status, result and price are read from the job.
    CREATE TABLE story_takes (
        id TEXT PRIMARY KEY,
        story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
        target_kind TEXT NOT NULL,
        target_id TEXT NOT NULL,
        job_id TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX story_takes_story ON story_takes(story_id, created_at DESC);
    ALTER TABLE story_takes ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- The keyframe picked for a shot (an image asset); without one the shot uses its newest keyframe take.
    ALTER TABLE story_shots ADD COLUMN keyframe_asset_id TEXT;
    `,
    `
    -- The clip picked for a shot (a video asset); without one the shot uses its newest clip from its current keyframe.
    ALTER TABLE story_shots ADD COLUMN clip_asset_id TEXT;
    `,
    `
    -- The Timeline: the part of a shot's clip that plays ({assetId, startSec, endSec}, kept for the clip it was set on),
    -- and shots left out of the animatic and the render.
    ALTER TABLE story_shots ADD COLUMN clip_trim JSONB;
    ALTER TABLE story_shots ADD COLUMN hidden BOOLEAN NOT NULL DEFAULT false;
    `,
    `
    -- The admin portal. role: staff ('admin' or 'operator'), NULL for everyone else (ADMINS in the settings are
    -- admins whatever this says). A suspended account is turned away like a deleted one, but keeps everything.
    ALTER TABLE users ADD COLUMN role TEXT;
    ALTER TABLE users ADD COLUMN suspended_at TIMESTAMPTZ;
    ALTER TABLE users ADD COLUMN suspended_reason TEXT;
    CREATE INDEX users_created ON users(created_at DESC, id DESC);
    CREATE INDEX users_staff ON users(role) WHERE role IS NOT NULL;

    -- One row per text request (chat completions, story and short drafts): the tokens the provider counted (or
    -- the estimate, when it sent none), what it was charged and how it ended. Deleting the account deletes them.
    CREATE TABLE text_requests (
        seq BIGINT GENERATED ALWAYS AS IDENTITY,
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        api_key_id TEXT,
        model_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        prompt_tokens INTEGER NOT NULL,
        completion_tokens INTEGER NOT NULL,
        estimated BOOLEAN NOT NULL,
        credits INTEGER NOT NULL,
        status TEXT NOT NULL,
        error_code TEXT,
        duration_ms INTEGER NOT NULL,
        created_at TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX text_requests_created ON text_requests(created_at, seq);
    CREATE INDEX text_requests_user ON text_requests(user_id, seq DESC);
    CREATE INDEX jobs_created ON jobs(created_at, seq);
    ALTER TABLE text_requests ENABLE ROW LEVEL SECURITY;

    -- What staff did in the admin portal (credit adjustments, suspensions, roles, reports, cancelled jobs).
    -- Append-only; kept when the account it was about is deleted.
    CREATE TABLE admin_actions (
        seq BIGINT GENERATED ALWAYS AS IDENTITY,
        id TEXT PRIMARY KEY,
        actor_id TEXT NOT NULL REFERENCES users(id),
        action TEXT NOT NULL,
        target_user_id TEXT,
        target_id TEXT,
        details JSONB NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX admin_actions_seq ON admin_actions(seq DESC);
    ALTER TABLE admin_actions ENABLE ROW LEVEL SECURITY;

    -- Who closed a content report, and when.
    ALTER TABLE content_reports ADD COLUMN resolved_at TIMESTAMPTZ;
    ALTER TABLE content_reports ADD COLUMN resolved_by TEXT;
    `,
    `
    -- Payment intent id on Stripe purchases (for charge.refunded and charge.dispute.created webhooks),
    -- plus indexes for hot user, runner, billing and admin queries.
    ALTER TABLE purchases ADD COLUMN payment_intent_id TEXT;
    CREATE INDEX purchases_payment_intent ON purchases(payment_intent_id) WHERE payment_intent_id IS NOT NULL;
    CREATE INDEX purchases_paid_at ON purchases(paid_at) WHERE paid_at IS NOT NULL;
    CREATE INDEX purchases_refunded_at ON purchases(refunded_at) WHERE refunded_at IS NOT NULL;
    CREATE INDEX jobs_user_open ON jobs(user_id) WHERE status IN ('queued', 'running');
    CREATE INDEX jobs_seq_desc ON jobs(seq DESC);
    CREATE INDEX jobs_user_canceled_video ON jobs(user_id, finished_at) WHERE kind = 'video' AND status = 'canceled';
    CREATE INDEX job_tasks_submitted_provider ON job_tasks(provider) WHERE status = 'submitted';
    CREATE INDEX text_requests_seq_desc ON text_requests(seq DESC);
    CREATE INDEX credit_entries_created ON credit_entries(created_at);
    CREATE INDEX assets_user_kind ON assets(user_id, kind, created_at DESC, id DESC);
    `,
    `
    -- Server-side durable batches for Story keyframes, voice lines, and clips so clients can disconnect safely.
    CREATE TABLE story_batches (
        id TEXT PRIMARY KEY,
        story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        model_id TEXT,
        shot_ids JSONB NOT NULL,
        completed_shot_ids JSONB NOT NULL DEFAULT '[]',
        failed_shot_ids JSONB NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'running',
        error_code TEXT,
        notify BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        finished_at TIMESTAMPTZ
    );
    CREATE INDEX story_batches_running ON story_batches(status, updated_at) WHERE status = 'running';
    CREATE INDEX story_batches_story ON story_batches(story_id, created_at DESC);
    ALTER TABLE story_batches ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- Compact thumbnail / video poster frame stored alongside generated or uploaded media.
    ALTER TABLE assets ADD COLUMN thumbnail_key TEXT;
    CREATE INDEX story_takes_job ON story_takes(job_id);
    `,
    `
    ALTER TABLE text_requests ADD COLUMN purpose TEXT NOT NULL DEFAULT 'chat';
    ALTER TABLE text_requests ADD COLUMN provider_cost_microusd BIGINT;
    ALTER TABLE jobs ADD COLUMN provider_cost_microusd BIGINT;
    ALTER TABLE job_tasks ADD COLUMN provider_cost_microusd BIGINT;
    `,
    `
    ALTER TABLE content_reports ADD COLUMN resolution_note TEXT;
    CREATE INDEX admin_actions_target ON admin_actions(target_id, action);
    CREATE INDEX content_reports_reason ON content_reports(status, reason, created_at);
    `,
    `
    CREATE TABLE disabled_models (id TEXT PRIMARY KEY);
    ALTER TABLE disabled_models ENABLE ROW LEVEL SECURITY;
    CREATE INDEX jobs_finished ON jobs(finished_at) WHERE finished_at IS NOT NULL;
    `,
    `
    -- A Short Story's clips, started by the server so the phone can close (clips: [{key, request, status, jobId?, errorCode?, attempts}]).
    CREATE TABLE short_batches (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        idempotency_key TEXT,
        title TEXT NOT NULL DEFAULT '',
        clips JSONB NOT NULL,
        credits INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'running',
        error_code TEXT,
        notify BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        finished_at TIMESTAMPTZ
    );
    CREATE UNIQUE INDEX short_batches_idempotency ON short_batches(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE INDEX short_batches_running ON short_batches(created_at) WHERE status = 'running';
    ALTER TABLE short_batches ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- Stored files waiting to be removed (cleanup.ts): reason 'delete' when the row they belonged to was deleted (recorded in
    -- the same transaction), 'write' for every new file until a row names it. Retried with backoff until the bytes are gone.
    CREATE TABLE blob_cleanup (
        storage_key TEXT PRIMARY KEY,
        reason TEXT NOT NULL,
        due_at TIMESTAMPTZ NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX blob_cleanup_due ON blob_cleanup(due_at);
    ALTER TABLE blob_cleanup ENABLE ROW LEVEL SECURITY;
    -- Before removing a file the sweeper checks that no row names it.
    CREATE INDEX assets_storage_key ON assets(storage_key);
    CREATE INDEX assets_thumbnail_key ON assets(thumbnail_key) WHERE thumbnail_key IS NOT NULL;
    CREATE INDEX sync_objects_storage_key ON sync_objects(storage_key);
    `,
    `
    -- A personal API key may stop working at a set time (NULL: never). Apps connected through OAuth have none.
    ALTER TABLE api_keys ADD COLUMN expires_at TIMESTAMPTZ;
    `,
    `
    -- A file its client keeps itself (the web app keeps its work in the browser): out of the Library, deleted by the client
    -- once it has it, and by the cleanup sweep at expires_at otherwise. NULL: kept until the user deletes it.
    ALTER TABLE assets ADD COLUMN expires_at TIMESTAMPTZ;
    CREATE INDEX assets_expires ON assets(expires_at) WHERE expires_at IS NOT NULL;
    `,
    `
    -- Browser render credit holds (POST /v1/renders/browser): idempotent on retry and carrying the render request
    -- metadata so settlement records the finished render job under provider "browser".
    ALTER TABLE credit_holds ADD COLUMN idempotency_key TEXT;
    ALTER TABLE credit_holds ADD COLUMN metadata JSONB;
    CREATE UNIQUE INDEX credit_holds_idempotency ON credit_holds(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    `,
    `
    -- Web app tabs that render for the user's agents (device-jobs.ts): seen_at is renewed while a tab's event stream is open,
    -- so any API server knows whether a render can wait for one.
    CREATE TABLE render_devices (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        id TEXT NOT NULL,
        max_resolution TEXT NOT NULL,
        seen_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (user_id, id)
    );
    ALTER TABLE render_devices ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- What staff publish to everyone (feed.ts): trending topics, news, ideas and updates, shown from publish_at until expires_at
    -- (NULL: for good) to people using the apps in \`locale\` (NULL: every language).
    CREATE TABLE feed_items (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        topic TEXT NOT NULL DEFAULT '',
        url TEXT,
        locale TEXT,
        publish_at TIMESTAMPTZ NOT NULL,
        expires_at TIMESTAMPTZ,
        created_by TEXT NOT NULL REFERENCES users(id),
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX feed_items_publish ON feed_items(publish_at DESC, id DESC);
    ALTER TABLE feed_items ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- Providers a task left for the model's next route (JobRunner.failOver), oldest first: [{provider, code, detail, at}].
    -- NULL: it stayed where it was queued. The System page counts each as a failed request of the provider it left.
    ALTER TABLE job_tasks ADD COLUMN failovers JSONB;
    CREATE INDEX job_tasks_failovers ON job_tasks(updated_at) WHERE failovers IS NOT NULL;
    `,
    `
    -- Provider keys staff saved in the admin portal (provider-settings.ts), each standing in for the setting of the same name
    -- (MINIMAX_API_KEY, PROVIDER_PACKY_API_KEY…): AES-256-GCM under PROVIDER_KEYS_SECRET, never sent to anyone. hint: its last 4 characters.
    CREATE TABLE provider_keys (
        name TEXT PRIMARY KEY,
        ciphertext TEXT NOT NULL,
        hint TEXT NOT NULL DEFAULT '',
        updated_by TEXT NOT NULL REFERENCES users(id),
        updated_at TIMESTAMPTZ NOT NULL
    );
    ALTER TABLE provider_keys ENABLE ROW LEVEL SECURITY;
    -- The providers that serve a media model, in order (the first is its main provider, the rest its failovers), set in the
    -- admin portal: they replace MODEL_<ID> and the built-in order. routes: [{provider, providerModel}].
    CREATE TABLE model_routes (
        model_id TEXT PRIMARY KEY,
        routes JSONB NOT NULL,
        updated_by TEXT NOT NULL REFERENCES users(id),
        updated_at TIMESTAMPTZ NOT NULL
    );
    ALTER TABLE model_routes ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- Refunds and disputes take back a purchase's credits in proportion to the money: what refunds took so far, and what an
    -- open or lost dispute takes (0 once it is won). A purchase can have several such ledger entries now, but is still paid once.
    ALTER TABLE purchases ADD COLUMN refunded_credits INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE purchases ADD COLUMN disputed_credits INTEGER NOT NULL DEFAULT 0;
    UPDATE purchases SET refunded_credits = credits WHERE status = 'refunded';
    DROP INDEX credit_entries_purchase;
    CREATE UNIQUE INDEX credit_entries_purchase ON credit_entries(purchase_id) WHERE reason = 'purchase';
    CREATE INDEX credit_entries_purchase_id ON credit_entries(purchase_id) WHERE purchase_id IS NOT NULL;

    -- Addresses that had their signup credits, as emailHash in store.ts writes them (SHA-256, without the +tag), so name+1@ and
    -- name+2@ get them once between them. Replaces users.email_hash, which only knew deleted accounts.
    CREATE TABLE signup_grants (
        email_hash TEXT PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL
    );
    ALTER TABLE signup_grants ENABLE ROW LEVEL SECURITY;
    INSERT INTO signup_grants (email_hash, created_at)
        SELECT COALESCE(email_hash, encode(sha256(convert_to(regexp_replace(lower(trim(email)), '\\+.*(@[^@]*)$', '\\1'), 'UTF8')), 'hex')), created_at
        FROM users WHERE email IS NOT NULL OR email_hash IS NOT NULL
        ON CONFLICT DO NOTHING;
    `,
    `
    -- Feed items the collector on a staff member's computer wrote (feed.ts), waiting for an admin to publish or discard them.
    -- texts: {locale: {title, summary, topic}}. Reviewed rows stay, so a page (url) is never drafted twice.
    CREATE TABLE feed_drafts (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        texts JSONB NOT NULL,
        source TEXT NOT NULL,
        url TEXT NOT NULL UNIQUE,
        expires_in_days INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'published', 'discarded')),
        created_at TIMESTAMPTZ NOT NULL,
        reviewed_by TEXT REFERENCES users(id),
        reviewed_at TIMESTAMPTZ
    );
    CREATE INDEX feed_drafts_new ON feed_drafts(created_at DESC, id DESC) WHERE status = 'new';
    ALTER TABLE feed_drafts ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- What kind of video an item is about (FEED_GENRES), which readers filter by; NULL: none. A draft without a url is an
    -- original idea rather than about a page.
    ALTER TABLE feed_items ADD COLUMN genre TEXT;
    ALTER TABLE feed_drafts ADD COLUMN genre TEXT;
    ALTER TABLE feed_drafts ALTER COLUMN url DROP NOT NULL;
    `,
    `
    -- Credits for files kept past the free amount (storage-billing.ts): how far an account's storage has been counted, when its
    -- 30 days began, and what they add up to so far, in millionths of a credit. No row: nothing to count.
    CREATE TABLE storage_meters (
        user_id TEXT PRIMARY KEY REFERENCES users(id),
        metered_until TIMESTAMPTZ NOT NULL,
        period_start TIMESTAMPTZ NOT NULL,
        micro_credits BIGINT NOT NULL DEFAULT 0
    );
    ALTER TABLE storage_meters ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- The key or connected app that asked for a batch: what the batch starts is charged to it and counts towards its cap. NULL: the user's own session.
    ALTER TABLE story_batches ADD COLUMN api_key_id TEXT;
    `,
    `
    -- TikTok and YouTube accounts users connected to post finished videos to (social.ts). tokens: what the platform gave to act for
    -- them, encrypted (AES-256-GCM under PROVIDER_KEYS_SECRET). Gone when the user disconnects, or the platform says they did.
    CREATE TABLE social_accounts (
        user_id TEXT NOT NULL REFERENCES users(id),
        platform TEXT NOT NULL,
        name TEXT NOT NULL,
        tokens TEXT NOT NULL,
        connected_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (user_id, platform)
    );
    ALTER TABLE social_accounts ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- Videos the server makes from start to finish for an assistant (productions.ts): a story, what is planned for it, how far it
    -- is, and the most credits its user agreed to. A server works on one while it holds the lease. Every hold and charge made for
    -- it names it, so the limit is checked where credits are held.
    CREATE TABLE productions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        api_key_id TEXT,
        story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
        plan JSONB NOT NULL,
        status TEXT NOT NULL,
        step TEXT NOT NULL,
        state JSONB NOT NULL DEFAULT '{}',
        credit_limit INTEGER,
        waiting_for TEXT,
        error_code TEXT,
        lease TEXT,
        lease_until BIGINT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        finished_at TIMESTAMPTZ
    );
    CREATE INDEX productions_running ON productions(updated_at) WHERE status = 'running';
    CREATE INDEX productions_story ON productions(story_id, created_at DESC);
    CREATE INDEX productions_user ON productions(user_id, created_at DESC);
    ALTER TABLE productions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE jobs ADD COLUMN production_id TEXT;
    ALTER TABLE credit_holds ADD COLUMN production_id TEXT;
    ALTER TABLE credit_entries ADD COLUMN production_id TEXT;
    CREATE INDEX jobs_production ON jobs(production_id) WHERE production_id IS NOT NULL;
    CREATE INDEX credit_holds_production ON credit_holds(production_id) WHERE production_id IS NOT NULL;
    CREATE INDEX credit_entries_production ON credit_entries(production_id) WHERE production_id IS NOT NULL;
    `,
    `
    -- How studied videos are built, to make others like them (formats.ts): a study (its measurements, and marks of its words and
    -- pictures to notice a copy by, never the words or pictures themselves), and the format an assistant described from it.
    CREATE TABLE video_formats (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        api_key_id TEXT,
        study_id TEXT NOT NULL,
        name TEXT NOT NULL DEFAULT '',
        study JSONB NOT NULL,
        format JSONB,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        UNIQUE (user_id, study_id, name)
    );
    CREATE INDEX video_formats_user ON video_formats(user_id, updated_at DESC);
    ALTER TABLE video_formats ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- Assistants working in the user's open web app (app-link.ts). app_links: one row per browser with the switch on, \`stream\` being
    -- the tab that answers for it now. app_commands: what an assistant asked, claimed and answered by that tab; gone after an hour.
    CREATE TABLE app_links (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        id TEXT NOT NULL,
        origin TEXT,
        stream TEXT,
        paused BOOLEAN NOT NULL DEFAULT FALSE,
        seen_at BIGINT NOT NULL,
        used_at BIGINT NOT NULL,
        PRIMARY KEY (user_id, id)
    );
    ALTER TABLE app_links ENABLE ROW LEVEL SECURITY;
    CREATE TABLE app_commands (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        api_key_id TEXT,
        link_id TEXT NOT NULL,
        tool TEXT NOT NULL,
        input JSONB NOT NULL,
        status TEXT NOT NULL,
        answer JSONB,
        credits INTEGER NOT NULL DEFAULT 0,
        created_at BIGINT NOT NULL,
        expires_at BIGINT NOT NULL
    );
    CREATE INDEX app_commands_waiting ON app_commands(user_id, link_id) WHERE status = 'waiting';
    CREATE INDEX app_commands_created ON app_commands(created_at);
    ALTER TABLE app_commands ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- What makes an account's videos look like its own (brand.ts): handle, logo, colors, voice, captions and closing words.
    CREATE TABLE brands (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        brand JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
    );
    ALTER TABLE brands ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- Clipping projects whose user keeps them in the account (clipping.ts): what is said in a long video and the clips chosen from it,
    -- never the video. The web app chooses the ids. last_change: what an assistant changed last, so the user can take it back.
    CREATE TABLE clipping_projects (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        id TEXT NOT NULL,
        title TEXT NOT NULL,
        duration_sec DOUBLE PRECISION NOT NULL,
        language TEXT NOT NULL,
        clip_count INTEGER NOT NULL,
        made_count INTEGER NOT NULL,
        content JSONB NOT NULL,
        bytes INTEGER NOT NULL,
        version INTEGER NOT NULL,
        last_change JSONB,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (user_id, id)
    );
    ALTER TABLE clipping_projects ENABLE ROW LEVEL SECURITY;
    `,
    `
    CREATE TABLE video_recipes (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        version INTEGER NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
    );
    CREATE UNIQUE INDEX video_recipes_name ON video_recipes(user_id, lower(title));
    CREATE TABLE video_recipe_versions (
        recipe_id TEXT NOT NULL REFERENCES video_recipes(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        content JSONB NOT NULL,
        summary TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (recipe_id, version)
    );
    ALTER TABLE video_recipes ENABLE ROW LEVEL SECURITY;
    ALTER TABLE video_recipe_versions ENABLE ROW LEVEL SECURITY;
    `,
    `
    -- The recipe of Fantasmai's own (contracts recipe-library.ts) that this one was saved from, on the web app's Recipes page.
    -- NULL: the user's own. Once per account, also after the user renamed or changed it.
    ALTER TABLE video_recipes ADD COLUMN library_id TEXT;
    CREATE UNIQUE INDEX video_recipes_library ON video_recipes(user_id, library_id);
    `,
    `
    -- Videos asked for in the web app too (videos.ts). A script our text model writes is followed like the rest of the work: status 'writing'.
    -- IF NOT EXISTS, and the two lines on recipes: a development database may have had this one before the one above.
    ALTER TABLE video_recipes ADD COLUMN IF NOT EXISTS library_id TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS video_recipes_library ON video_recipes(user_id, library_id);
    -- request_key: the client's name for one request, so that asking again after a lost answer finds the same video. made_by_key_id: the key
    -- or app that asked for it, for good; api_key_id is who pays now. marks: what the user noted, such as where it was posted.
    ALTER TABLE productions ADD COLUMN IF NOT EXISTS request_key TEXT;
    ALTER TABLE productions ADD COLUMN IF NOT EXISTS made_by_key_id TEXT;
    ALTER TABLE productions ADD COLUMN IF NOT EXISTS marks JSONB NOT NULL DEFAULT '{}';
    UPDATE productions SET made_by_key_id = api_key_id;
    CREATE UNIQUE INDEX IF NOT EXISTS productions_request ON productions(user_id, request_key) WHERE request_key IS NOT NULL;
    DROP INDEX IF EXISTS productions_running;
    CREATE INDEX productions_running ON productions(updated_at) WHERE status IN ('running', 'writing');
    `,
    `
    -- Another version of a video shows the pictures, lines and clips of the first one: their takes, noted again for its own shots.
    -- copied: made and charged for the other story, so it isn't what this one cost.
    ALTER TABLE story_takes ADD COLUMN copied BOOLEAN NOT NULL DEFAULT false;
    `,
    `
    -- An account may have several looks, one for each channel or shop. The one it had is its usual one, on every new video.
    ALTER TABLE brands ADD COLUMN id TEXT;
    UPDATE brands SET id = 'look_' || md5(user_id);
    ALTER TABLE brands ALTER COLUMN id SET NOT NULL;
    ALTER TABLE brands ADD COLUMN name TEXT NOT NULL DEFAULT '';
    ALTER TABLE brands ADD COLUMN usual BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE brands DROP CONSTRAINT brands_pkey;
    ALTER TABLE brands ADD PRIMARY KEY (id);
    CREATE INDEX brands_user ON brands(user_id);
    CREATE UNIQUE INDEX brands_usual ON brands(user_id) WHERE usual;
    -- Browsers that want to be told when a video is finished (web-push.ts): where to send it and the keys only that browser can open it with.
    CREATE TABLE web_push_browsers (
        endpoint TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        locale TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX web_push_browsers_user ON web_push_browsers(user_id);
    ALTER TABLE web_push_browsers ENABLE ROW LEVEL SECURITY;
    `,
];
