import { randomInt, randomUUID } from "node:crypto";
import { REFERRAL_CODE_ALPHABET, REFERRAL_CODE_LENGTH, type ApiErrorCode, type AssetKind, type CreditBalance, type CreditEntry, type CreditReason, type GenerationRequest, type GenerationStatus, type PurchaseStatus } from "@fantasmai/contracts";
import type { Locale } from "@fantasmai/i18n";
import type { Database, Row, Sql } from "./db";

export type UserRow = { id: string; externalId: string; email?: string; displayName: string; locale: Locale; createdAt: string };

export type JobRow = {
    id: string;
    userId: string;
    kind: "image" | "video";
    modelId: string;
    provider: string;
    status: GenerationStatus;
    prompt: string;
    request: GenerationRequest;
    parentAssetIds: string[];
    heldCredits: number;
    holdActive: boolean;
    chargedCredits?: number;
    errorCode?: ApiErrorCode;
    deadlineAt: number;
    createdAt: string;
    updatedAt: string;
    finishedAt?: string;
};

export type TaskStatus = "queued" | "submitted" | "succeeded" | "failed" | "canceled";

export type TaskRow = {
    id: string;
    jobId: string;
    idx: number;
    provider: string;
    status: TaskStatus;
    unitCredits: number;
    handle?: Record<string, string>;
    attempts: number;
    nextAt: number;
    assetId?: string;
    errorCode?: ApiErrorCode;
    errorDetail?: string;
};

export type AssetRow = {
    id: string;
    userId: string;
    kind: AssetKind;
    contentType: string;
    storageKey: string;
    bytes: number;
    width?: number;
    height?: number;
    durationSec?: number;
    source: "generated" | "upload";
    prompt?: string;
    modelId?: string;
    jobId?: string;
    parentAssetIds: string[];
    createdAt: string;
};

export type NewJob = Omit<JobRow, "id" | "status" | "holdActive" | "chargedCredits" | "errorCode" | "createdAt" | "updatedAt" | "finishedAt"> & {
    taskCredits: number[];
    maxActiveJobs: number;
};

export type CreateJobResult = { ok: true; job: JobRow } | { ok: false; reason: "insufficient_credits" | "too_many_jobs" };
export type HoldResult = { ok: true; holdId: string } | { ok: false; reason: "insufficient_credits" | "too_many_requests" };

export type SyncObjectRow = { path: string; revision: string; storageKey: string; contentType: string; bytes: number; updatedAt: string };

export type SyncWrite = {
    userId: string;
    path: string;
    storageKey: string;
    contentType: string;
    bytes: number;
    /** ifMatch: only replace this revision; ifNoneMatch: only create. Neither: write unconditionally. */
    condition: { ifMatch?: string; ifNoneMatch?: boolean };
    quotaBytes: number;
};

export type SyncWriteResult =
    | { ok: true; revision: string; created: boolean; replacedKey?: string }
    | { ok: false; reason: "conflict" | "quota" };

/** A user's referral numbers, as stored. */
export type ReferralStats = { code: string; invited: number; rewarded: number; creditsEarned: number; redeemedCode?: string };

export type RedeemResult =
    | { ok: true }
    | { ok: false; reason: "unknown_code" | "own_code" | "newer_account" | "already_redeemed" | "too_late" };

/** What an inviter earns when an invited account's first generation is charged. */
export type ReferralRewards = { referrerCredits: number; maxRewardsPerReferrer: number };

export type PurchaseRow = {
    id: string;
    userId: string;
    packId: string;
    credits: number;
    /** In the currency's smallest unit. */
    amount: number;
    currency: string;
    provider: string;
    checkoutId?: string;
    status: PurchaseStatus;
    createdAt: string;
    paidAt?: string;
};

const iso = (ms: number) => new Date(ms).toISOString();
const opt = <T>(value: unknown): T | undefined => (value === null || value === undefined ? undefined : value as T);
const optNumber = (value: unknown) => (value === null || value === undefined ? undefined : Number(value));
/** A TIMESTAMPTZ as an ISO string: drivers return Date objects. */
const time = (value: unknown) => (value instanceof Date ? value : new Date(String(value))).toISOString();
const optTime = (value: unknown) => (value === null || value === undefined ? undefined : time(value));
/** JSONB arrives parsed; a string is tolerated in case a driver leaves it as text. */
const json = <T>(value: unknown): T => (typeof value === "string" ? JSON.parse(value) : value) as T;

function toUser(row: Row): UserRow {
    return { id: String(row.id), externalId: String(row.external_id), email: opt(row.email), displayName: String(row.display_name), locale: row.locale as Locale, createdAt: time(row.created_at) };
}

function toPurchase(row: Row): PurchaseRow {
    return {
        id: String(row.id), userId: String(row.user_id), packId: String(row.pack_id), credits: Number(row.credits), amount: Number(row.amount),
        currency: String(row.currency), provider: String(row.provider), checkoutId: opt(row.checkout_id), status: row.status as PurchaseStatus,
        createdAt: time(row.created_at), paidAt: optTime(row.paid_at),
    };
}

function toSyncObject(row: Row): SyncObjectRow {
    return { path: String(row.path), revision: String(row.revision), storageKey: String(row.storage_key), contentType: String(row.content_type), bytes: Number(row.bytes), updatedAt: time(row.updated_at) };
}

function toJob(row: Row): JobRow {
    return {
        id: String(row.id),
        userId: String(row.user_id),
        kind: row.kind as JobRow["kind"],
        modelId: String(row.model_id),
        provider: String(row.provider),
        status: row.status as GenerationStatus,
        prompt: String(row.prompt),
        request: json(row.request),
        parentAssetIds: json(row.parent_asset_ids),
        heldCredits: Number(row.held_credits),
        holdActive: Boolean(row.hold_active),
        chargedCredits: optNumber(row.charged_credits),
        errorCode: opt(row.error_code),
        deadlineAt: Number(row.deadline_at),
        createdAt: time(row.created_at),
        updatedAt: time(row.updated_at),
        finishedAt: optTime(row.finished_at),
    };
}

function toTask(row: Row): TaskRow {
    return {
        id: String(row.id),
        jobId: String(row.job_id),
        idx: Number(row.idx),
        provider: String(row.provider),
        status: row.status as TaskStatus,
        unitCredits: Number(row.unit_credits),
        handle: row.handle === null || row.handle === undefined ? undefined : json(row.handle),
        attempts: Number(row.attempts),
        nextAt: Number(row.next_at),
        assetId: opt(row.asset_id),
        errorCode: opt(row.error_code),
        errorDetail: opt(row.error_detail),
    };
}

function toAsset(row: Row): AssetRow {
    return {
        id: String(row.id),
        userId: String(row.user_id),
        kind: row.kind as AssetKind,
        contentType: String(row.content_type),
        storageKey: String(row.storage_key),
        bytes: Number(row.bytes),
        width: optNumber(row.width),
        height: optNumber(row.height),
        durationSec: optNumber(row.duration_sec),
        source: row.source as AssetRow["source"],
        prompt: opt(row.prompt),
        modelId: opt(row.model_id),
        jobId: opt(row.job_id),
        parentAssetIds: json(row.parent_asset_ids),
        createdAt: time(row.created_at),
    };
}

/** How long a runner may work on a task it claimed before another runner may take it over (it crashed). */
const TASK_LEASE_MS = 5 * 60_000;

/**
 * All reads and writes of server-owned data, on Postgres. Methods are coarse (one transaction each).
 *
 * Transactions run at READ COMMITTED. Ones that check something and then write (enough credits? too many
 * jobs? the right sync revision?) first lock the user's row, so two requests of one user take turns while
 * different users never wait for each other. Inside a transaction every query goes through `tx`.
 */
export class Store {
    constructor(
        private readonly db: Database,
        private readonly now: () => number = Date.now,
        private readonly rewards: ReferralRewards = { referrerCredits: 0, maxRewardsPerReferrer: 0 },
    ) {}

    private async one(sql: Sql, text: string, ...params: unknown[]): Promise<Row | undefined> {
        return (await sql.query(text, params)).rows[0];
    }

    private async all(sql: Sql, text: string, ...params: unknown[]): Promise<Row[]> {
        return (await sql.query(text, params)).rows;
    }

    private async run(sql: Sql, text: string, ...params: unknown[]): Promise<number> {
        return (await sql.query(text, params)).rowCount;
    }

    /**
     * Makes the rest of the transaction wait for (and then block) other transactions that lock this user.
     * NO KEY UPDATE: rows that merely reference the user (credit entries, jobs) can still be written meanwhile.
     */
    private async lockUser(tx: Sql, userId: string) {
        await tx.query("SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE", [userId]);
    }

    // ── Users ────────────────────────────────────────────────────────────────

    /** Finds the user for an auth identity, creating it (with its signup grant) on first sight. */
    async ensureUser({ externalId, email, locale, signupCredits }: { externalId: string; email?: string; locale: Locale; signupCredits: number }): Promise<UserRow> {
        const existing = await this.one(this.db, "SELECT * FROM users WHERE external_id = $1", externalId);
        if (existing) {
            // Keep the email in step with the identity provider (users can change it there).
            if (email && existing.email !== email) {
                await this.run(this.db, "UPDATE users SET email = $1 WHERE id = $2", email, String(existing.id));
                return { ...toUser(existing), email };
            }
            return toUser(existing);
        }
        return this.db.transaction(async (tx) => {
            // Two first requests at once: the second insert waits for the first and then does nothing.
            const created = await this.one(tx, `INSERT INTO users (id, external_id, email, locale, created_at) VALUES ($1, $2, $3, $4, $5)
                ON CONFLICT (external_id) DO NOTHING RETURNING *`, `u_${randomUUID()}`, externalId, email ?? null, locale, iso(this.now()));
            if (!created) return toUser((await this.one(tx, "SELECT * FROM users WHERE external_id = $1", externalId))!);
            if (signupCredits > 0) await this.addEntry(tx, String(created.id), signupCredits, "signup_grant");
            return toUser(created);
        });
    }

    async updateUser(id: string, patch: { displayName?: string; locale?: Locale }): Promise<UserRow> {
        const row = await this.one(this.db, "UPDATE users SET display_name = COALESCE($1, display_name), locale = COALESCE($2, locale) WHERE id = $3 RETURNING *",
            patch.displayName ?? null, patch.locale ?? null, id);
        return toUser(row!);
    }

    // ── Credits ──────────────────────────────────────────────────────────────

    private async addEntry(tx: Sql, userId: string, delta: number, reason: CreditReason, jobId?: string, purchaseId?: string) {
        await this.run(tx, "INSERT INTO credit_entries (id, user_id, delta, reason, job_id, purchase_id, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)",
            `ce_${randomUUID()}`, userId, delta, reason, jobId ?? null, purchaseId ?? null, iso(this.now()));
    }

    /** One statement, so the balance and the holds come from the same moment. */
    private async balanceOf(sql: Sql, userId: string): Promise<CreditBalance> {
        const row = (await this.one(sql, `SELECT
            (SELECT COALESCE(SUM(delta), 0) FROM credit_entries WHERE user_id = $1) AS balance,
            (SELECT COALESCE(SUM(held_credits), 0) FROM jobs WHERE user_id = $1 AND hold_active) AS job_holds,
            (SELECT COALESCE(SUM(credits), 0) FROM credit_holds WHERE user_id = $1 AND expires_at > $2) AS request_holds`, userId, this.now()))!;
        const balance = Number(row.balance);
        const held = Number(row.job_holds) + Number(row.request_holds);
        return { balance, held, available: balance - held };
    }

    async balance(userId: string): Promise<CreditBalance> {
        return this.balanceOf(this.db, userId);
    }

    async creditEntries(userId: string, limit = 50): Promise<CreditEntry[]> {
        const rows = await this.all(this.db, "SELECT * FROM credit_entries WHERE user_id = $1 ORDER BY created_at DESC, seq DESC LIMIT $2", userId, limit);
        return rows.map((row) => ({
            id: String(row.id), delta: Number(row.delta), reason: row.reason as CreditReason, jobId: opt(row.job_id), purchaseId: opt(row.purchase_id), createdAt: time(row.created_at),
        }));
    }

    async grantCredits(userId: string, delta: number, reason: CreditReason): Promise<void> {
        await this.addEntry(this.db, userId, delta, reason);
    }

    /**
     * Reserves credits for a request that runs while the client waits (text), or refuses if the user can't
     * afford it or already has maxActive of them running. Settle it with settleHold.
     */
    async holdCredits({ userId, credits, maxActive, ttlMs }: { userId: string; credits: number; maxActive: number; ttlMs: number }): Promise<HoldResult> {
        return this.db.transaction(async (tx): Promise<HoldResult> => {
            await this.lockUser(tx, userId);
            const now = this.now();
            const active = Number((await this.one(tx, "SELECT COUNT(*) AS n FROM credit_holds WHERE user_id = $1 AND expires_at > $2", userId, now))!.n);
            if (active >= maxActive) return { ok: false, reason: "too_many_requests" };
            if ((await this.balanceOf(tx, userId)).available < credits) return { ok: false, reason: "insufficient_credits" };
            const id = `hold_${randomUUID()}`;
            await this.run(tx, "INSERT INTO credit_holds (id, user_id, credits, expires_at, created_at) VALUES ($1, $2, $3, $4, $5)", id, userId, credits, now + ttlMs, iso(now));
            return { ok: true, holdId: id };
        });
    }

    /** Ends a hold and charges what the request actually used (0 for nothing). Settling twice charges once. */
    async settleHold(holdId: string, userId: string, charge: number): Promise<void> {
        await this.db.transaction(async (tx) => {
            await this.lockUser(tx, userId);
            const removed = await this.run(tx, "DELETE FROM credit_holds WHERE id = $1 AND user_id = $2", holdId, userId);
            if (removed && charge > 0) await this.addEntry(tx, userId, -charge, "generation");
        });
    }

    // ── Purchases ────────────────────────────────────────────────────────────

    async createPurchase(input: Pick<PurchaseRow, "userId" | "packId" | "credits" | "amount" | "currency" | "provider">): Promise<PurchaseRow> {
        const row = await this.one(this.db, `INSERT INTO purchases (id, user_id, pack_id, credits, amount, currency, provider, status, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8) RETURNING *`,
        `pur_${randomUUID()}`, input.userId, input.packId, input.credits, input.amount, input.currency, input.provider, iso(this.now()));
        return toPurchase(row!);
    }

    /** Purchases the user started since `since` (ms), to limit how many checkouts one account opens. */
    async purchasesStartedSince(userId: string, since: number): Promise<number> {
        return Number((await this.one(this.db, "SELECT COUNT(*) AS n FROM purchases WHERE user_id = $1 AND created_at > $2", userId, iso(since)))!.n);
    }

    async setPurchaseCheckout(id: string, checkoutId: string): Promise<void> {
        await this.run(this.db, "UPDATE purchases SET checkout_id = $1 WHERE id = $2", checkoutId, id);
    }

    async getPurchase(id: string, userId?: string): Promise<PurchaseRow | undefined> {
        const row = userId
            ? await this.one(this.db, "SELECT * FROM purchases WHERE id = $1 AND user_id = $2", id, userId)
            : await this.one(this.db, "SELECT * FROM purchases WHERE id = $1", id);
        return row ? toPurchase(row) : undefined;
    }

    async purchaseByCheckout(checkoutId: string): Promise<PurchaseRow | undefined> {
        const row = await this.one(this.db, "SELECT * FROM purchases WHERE checkout_id = $1", checkoutId);
        return row ? toPurchase(row) : undefined;
    }

    /**
     * Marks a purchase paid and adds its credits, exactly once however often the payment is reported (the
     * webhook and the user's return both report it). A payment counts even if the purchase was marked
     * expired or failed first: the provider's word that it was paid wins.
     */
    async completePurchase(id: string): Promise<PurchaseRow | undefined> {
        return this.db.transaction(async (tx) => {
            const row = await this.one(tx, "SELECT * FROM purchases WHERE id = $1 FOR UPDATE", id);
            if (!row) return undefined;
            if (row.status === "paid") return toPurchase(row);
            const paid = await this.one(tx, "UPDATE purchases SET status = 'paid', paid_at = $1 WHERE id = $2 RETURNING *", iso(this.now()), id);
            await this.addEntry(tx, String(row.user_id), Number(row.credits), "purchase", undefined, id);
            return toPurchase(paid!);
        });
    }

    /** A pending purchase that will never be paid: checkout expired, or the payment failed. */
    async endPurchase(id: string, status: "expired" | "failed"): Promise<PurchaseRow | undefined> {
        await this.run(this.db, "UPDATE purchases SET status = $1 WHERE id = $2 AND status = 'pending'", status, id);
        return this.getPurchase(id);
    }

    // ── Jobs ─────────────────────────────────────────────────────────────────

    /** Creates a job, its tasks and its credit hold, or refuses if the user can't afford it or has too many running. */
    async createJob(input: NewJob): Promise<CreateJobResult> {
        return this.db.transaction(async (tx): Promise<CreateJobResult> => {
            await this.lockUser(tx, input.userId);
            const active = Number((await this.one(tx, "SELECT COUNT(*) AS n FROM jobs WHERE user_id = $1 AND status IN ('queued', 'running')", input.userId))!.n);
            if (active >= input.maxActiveJobs) return { ok: false, reason: "too_many_jobs" };
            if ((await this.balanceOf(tx, input.userId)).available < input.heldCredits) return { ok: false, reason: "insufficient_credits" };
            const id = `job_${randomUUID()}`;
            const now = this.now();
            const job = await this.one(tx, `INSERT INTO jobs (id, user_id, kind, model_id, provider, status, prompt, request, parent_asset_ids, held_credits, hold_active, deadline_at, created_at, updated_at)
                VALUES ($1, $2, $3, $4, $5, 'queued', $6, $7, $8, $9, true, $10, $11, $11) RETURNING *`,
            id, input.userId, input.kind, input.modelId, input.provider, input.prompt, JSON.stringify(input.request), JSON.stringify(input.parentAssetIds), input.heldCredits, input.deadlineAt, iso(now));
            await this.run(tx, `INSERT INTO job_tasks (id, job_id, idx, provider, status, unit_credits, next_at, updated_at)
                SELECT t.id, $1, t.idx - 1, $2, 'queued', t.credits, $3, $4 FROM unnest($5::text[], $6::int[]) WITH ORDINALITY AS t(id, credits, idx)`,
            id, input.provider, now, iso(now), input.taskCredits.map(() => `task_${randomUUID()}`), input.taskCredits);
            return { ok: true, job: toJob(job!) };
        });
    }

    async getJob(jobId: string, userId?: string): Promise<JobRow | undefined> {
        const row = userId
            ? await this.one(this.db, "SELECT * FROM jobs WHERE id = $1 AND user_id = $2", jobId, userId)
            : await this.one(this.db, "SELECT * FROM jobs WHERE id = $1", jobId);
        return row ? toJob(row) : undefined;
    }

    async listJobs(userId: string, limit: number): Promise<JobRow[]> {
        return (await this.all(this.db, "SELECT * FROM jobs WHERE user_id = $1 ORDER BY created_at DESC, seq DESC LIMIT $2", userId, limit)).map(toJob);
    }

    async tasksForJobs(jobIds: string[]): Promise<TaskRow[]> {
        if (!jobIds.length) return [];
        return (await this.all(this.db, "SELECT * FROM job_tasks WHERE job_id = ANY($1::text[]) ORDER BY idx", jobIds)).map(toTask);
    }

    /**
     * Claims tasks of unfinished jobs that are due to be submitted or polled, oldest first. A claimed task
     * isn't due again until TASK_LEASE_MS from now, so another API server won't take it; the runner sets its
     * next time when it's done with it. If this server stops mid-way, another one picks the task up then.
     */
    async dueTasks(now: number, limit: number): Promise<TaskRow[]> {
        const rows = await this.all(this.db, `WITH due AS (
                SELECT t.id, t.next_at AS due_at FROM job_tasks t JOIN jobs j ON j.id = t.job_id
                WHERE t.status IN ('queued', 'submitted') AND t.next_at <= $1 AND j.status IN ('queued', 'running')
                ORDER BY t.next_at LIMIT $2 FOR UPDATE OF t SKIP LOCKED
            )
            UPDATE job_tasks t SET next_at = $3 FROM due WHERE t.id = due.id RETURNING t.*, due.due_at`, now, limit, now + TASK_LEASE_MS);
        return rows.map((row) => ({ ...toTask(row), nextAt: Number(row.due_at) })).sort((a, b) => a.nextAt - b.nextAt);
    }

    async submittedCount(provider: string): Promise<number> {
        return Number((await this.one(this.db, `SELECT COUNT(*) AS n FROM job_tasks t JOIN jobs j ON j.id = t.job_id
            WHERE t.provider = $1 AND t.status = 'submitted' AND j.status IN ('queued', 'running')`, provider))!.n);
    }

    async markSubmitted(task: TaskRow, handle: Record<string, string>, nextAt: number): Promise<void> {
        const now = iso(this.now());
        await this.db.transaction(async (tx) => {
            // A task canceled while it was being submitted stays canceled.
            const submitted = await this.run(tx, "UPDATE job_tasks SET status = 'submitted', handle = $1, next_at = $2, updated_at = $3 WHERE id = $4 AND status = 'queued'",
                JSON.stringify(handle), nextAt, now, task.id);
            if (submitted) await this.run(tx, "UPDATE jobs SET status = 'running', updated_at = $1 WHERE id = $2 AND status = 'queued'", now, task.jobId);
        });
    }

    async reschedule(task: TaskRow, nextAt: number, { countAttempt = false }: { countAttempt?: boolean } = {}): Promise<void> {
        await this.run(this.db, "UPDATE job_tasks SET next_at = $1, attempts = attempts + $2, updated_at = $3 WHERE id = $4", nextAt, countAttempt ? 1 : 0, iso(this.now()), task.id);
    }

    /** Records a task's output. Returns false (and stores nothing) if the task already ended, e.g. its job expired. */
    async completeTask(task: TaskRow, asset: Omit<AssetRow, "createdAt">): Promise<boolean> {
        return this.db.transaction(async (tx) => {
            const current = await this.one(tx, "SELECT status FROM job_tasks WHERE id = $1 FOR UPDATE", task.id);
            if (current?.status !== "submitted") return false;
            await this.insertAsset(tx, asset);
            await this.run(tx, "UPDATE job_tasks SET status = 'succeeded', asset_id = $1, updated_at = $2 WHERE id = $3", asset.id, iso(this.now()), task.id);
            return true;
        });
    }

    async failTask(task: TaskRow, code: ApiErrorCode, detail: string): Promise<void> {
        await this.run(this.db, "UPDATE job_tasks SET status = 'failed', error_code = $1, error_detail = $2, updated_at = $3 WHERE id = $4 AND status IN ('queued', 'submitted')",
            code, detail.slice(0, 500), iso(this.now()), task.id);
    }

    /**
     * Ends a job once every task has finished: charges for the outputs that succeeded, releases the rest
     * of the hold and sets the final status. Returns the job if this call finished it.
     */
    async finishIfDone(jobId: string): Promise<JobRow | undefined> {
        return this.db.transaction(async (tx) => {
            // Locked, so of two runners finishing the job's last tasks at once, one settles it.
            const job = await this.one(tx, "SELECT * FROM jobs WHERE id = $1 AND status IN ('queued', 'running') FOR UPDATE", jobId);
            if (!job) return undefined;
            return this.settle(tx, jobId, String(job.user_id));
        });
    }

    /**
     * Stops a job for its owner: outputs that already succeeded are kept and charged, the rest are
     * dropped (a late provider result is discarded) and their part of the hold is returned. A job that
     * already finished is returned unchanged; undefined when the user has no such job.
     */
    async cancelJob(jobId: string, userId: string): Promise<JobRow | undefined> {
        return this.db.transaction(async (tx) => {
            const job = await this.one(tx, "SELECT * FROM jobs WHERE id = $1 AND user_id = $2 FOR UPDATE", jobId, userId);
            if (!job) return undefined;
            if (job.status !== "queued" && job.status !== "running") return toJob(job);
            await this.run(tx, "UPDATE job_tasks SET status = 'canceled', updated_at = $1 WHERE job_id = $2 AND status IN ('queued', 'submitted')", iso(this.now()), jobId);
            return this.settle(tx, jobId, userId, "canceled");
        });
    }

    /** Charges for the outputs that succeeded, releases the hold and records the final status. The job row must be locked. */
    private async settle(tx: Sql, jobId: string, userId: string, outcome?: "canceled"): Promise<JobRow | undefined> {
        const tasks = (await this.all(tx, "SELECT * FROM job_tasks WHERE job_id = $1 ORDER BY idx", jobId)).map(toTask);
        if (tasks.some((task) => task.status === "queued" || task.status === "submitted")) return undefined;
        const succeeded = tasks.filter((task) => task.status === "succeeded");
        const charged = succeeded.reduce((sum, task) => sum + task.unitCredits, 0);
        const status: GenerationStatus = outcome ?? (succeeded.length ? "succeeded" : "failed");
        const errorCode = outcome || succeeded.length ? null : tasks.find((task) => task.errorCode)?.errorCode ?? "PROVIDER_FAILED";
        const now = iso(this.now());
        if (charged > 0) {
            await this.addEntry(tx, userId, -charged, "generation", jobId);
            await this.rewardReferrer(tx, userId);
        }
        const job = await this.one(tx, "UPDATE jobs SET status = $1, hold_active = false, charged_credits = $2, error_code = $3, updated_at = $4, finished_at = $4 WHERE id = $5 RETURNING *",
            status, charged, errorCode, now, jobId);
        return toJob(job!);
    }

    /** Unfinished jobs whose deadline has passed. */
    async overdueJobs(now: number): Promise<JobRow[]> {
        return (await this.all(this.db, "SELECT * FROM jobs WHERE status IN ('queued', 'running') AND deadline_at <= $1", now)).map(toJob);
    }

    /** Fails every unfinished task of a job (deadline passed), then finishes it. */
    async expireJob(jobId: string): Promise<JobRow | undefined> {
        await this.run(this.db, "UPDATE job_tasks SET status = 'failed', error_code = 'PROVIDER_FAILED', error_detail = 'deadline passed', updated_at = $1 WHERE job_id = $2 AND status IN ('queued', 'submitted')",
            iso(this.now()), jobId);
        return this.finishIfDone(jobId);
    }

    // ── Referrals ────────────────────────────────────────────────────────────

    /** The user's own invite code, made on first use. */
    async referralCode(userId: string): Promise<string> {
        for (;;) {
            const existing = await this.one(this.db, "SELECT code FROM referral_codes WHERE user_id = $1", userId);
            if (existing) return String(existing.code);
            // 31^8 codes: a clash with another user's code is rare, but try again rather than fail. If this
            // user got a code meanwhile (two first requests at once), the loop returns that one.
            const code = Array.from({ length: REFERRAL_CODE_LENGTH }, () => REFERRAL_CODE_ALPHABET[randomInt(REFERRAL_CODE_ALPHABET.length)]).join("");
            const inserted = await this.one(this.db, "INSERT INTO referral_codes (user_id, code, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING code", userId, code, iso(this.now()));
            if (inserted) return code;
        }
    }

    async referralStats(userId: string): Promise<ReferralStats> {
        const code = await this.referralCode(userId);
        const counts = (await this.one(this.db, `SELECT COUNT(*) AS invited, COUNT(*) FILTER (WHERE status = 'rewarded') AS rewarded, COALESCE(SUM(reward_credits), 0) AS earned
            FROM referrals WHERE referrer_id = $1`, userId))!;
        const redeemed = await this.one(this.db, "SELECT code FROM referrals WHERE invitee_id = $1", userId);
        return { code, invited: Number(counts.invited), rewarded: Number(counts.rewarded), creditsEarned: Number(counts.earned), redeemedCode: opt(redeemed?.code) };
    }

    /**
     * Links a new account to the inviter whose code it entered and grants it the invite bonus. An account
     * can redeem once, only an older account's code (so two new accounts can't invite each other), and
     * only if it was created after `createdAfter`.
     */
    async redeemReferral({ inviteeId, code, bonusCredits, createdAfter }: { inviteeId: string; code: string; bonusCredits: number; createdAfter: number }): Promise<RedeemResult> {
        return this.db.transaction(async (tx): Promise<RedeemResult> => {
            await this.lockUser(tx, inviteeId);
            if (await this.one(tx, "SELECT 1 FROM referrals WHERE invitee_id = $1", inviteeId)) return { ok: false, reason: "already_redeemed" };
            const invitee = (await this.one(tx, "SELECT created_at FROM users WHERE id = $1", inviteeId))!;
            const inviteeCreated = Date.parse(time(invitee.created_at));
            if (inviteeCreated <= createdAfter) return { ok: false, reason: "too_late" };
            const owner = await this.one(tx, "SELECT c.user_id, u.created_at FROM referral_codes c JOIN users u ON u.id = c.user_id WHERE c.code = $1", code);
            if (!owner) return { ok: false, reason: "unknown_code" };
            if (owner.user_id === inviteeId) return { ok: false, reason: "own_code" };
            if (Date.parse(time(owner.created_at)) > inviteeCreated) return { ok: false, reason: "newer_account" };
            await this.run(tx, "INSERT INTO referrals (invitee_id, referrer_id, code, status, created_at) VALUES ($1, $2, $3, 'pending', $4)",
                inviteeId, String(owner.user_id), code, iso(this.now()));
            if (bonusCredits > 0) await this.addEntry(tx, inviteeId, bonusCredits, "referral_bonus");
            return { ok: true };
        });
    }

    /**
     * After an account's generation is charged: if it was invited and its inviter hasn't been rewarded for
     * it yet, reward them (or mark it capped once they've had their share). Call inside a transaction.
     * Locks the referral, then the inviter (always an older account than the invitee, so locks taken this
     * way never wait on each other in a circle).
     */
    private async rewardReferrer(tx: Sql, inviteeId: string) {
        const referral = await this.one(tx, "SELECT referrer_id FROM referrals WHERE invitee_id = $1 AND status = 'pending' FOR UPDATE", inviteeId);
        if (!referral) return;
        const referrerId = String(referral.referrer_id);
        await this.lockUser(tx, referrerId);
        const { referrerCredits, maxRewardsPerReferrer } = this.rewards;
        const rewarded = Number((await this.one(tx, "SELECT COUNT(*) AS n FROM referrals WHERE referrer_id = $1 AND status = 'rewarded'", referrerId))!.n);
        const now = iso(this.now());
        if (rewarded >= maxRewardsPerReferrer) {
            await this.run(tx, "UPDATE referrals SET status = 'capped', rewarded_at = $1 WHERE invitee_id = $2", now, inviteeId);
            return;
        }
        await this.run(tx, "UPDATE referrals SET status = 'rewarded', reward_credits = $1, rewarded_at = $2 WHERE invitee_id = $3", referrerCredits, now, inviteeId);
        if (referrerCredits > 0) await this.addEntry(tx, referrerId, referrerCredits, "referral_reward");
    }

    // ── Assets ───────────────────────────────────────────────────────────────

    private async insertAsset(sql: Sql, asset: Omit<AssetRow, "createdAt">): Promise<Row> {
        return (await this.one(sql, `INSERT INTO assets (id, user_id, kind, content_type, storage_key, bytes, width, height, duration_sec, source, prompt, model_id, job_id, parent_asset_ids, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING *`,
        asset.id, asset.userId, asset.kind, asset.contentType, asset.storageKey, asset.bytes, asset.width ?? null, asset.height ?? null, asset.durationSec ?? null,
        asset.source, asset.prompt ?? null, asset.modelId ?? null, asset.jobId ?? null, JSON.stringify(asset.parentAssetIds), iso(this.now())))!;
    }

    async createAsset(asset: Omit<AssetRow, "createdAt">): Promise<AssetRow> {
        return toAsset(await this.insertAsset(this.db, asset));
    }

    /** The user's assets among `ids` (others' assets are simply not returned). */
    async assetsByIds(userId: string, ids: string[]): Promise<AssetRow[]> {
        if (!ids.length) return [];
        return (await this.all(this.db, "SELECT * FROM assets WHERE user_id = $1 AND id = ANY($2::text[])", userId, ids)).map(toAsset);
    }

    async assetsForJobs(jobIds: string[]): Promise<AssetRow[]> {
        if (!jobIds.length) return [];
        return (await this.all(this.db, "SELECT * FROM assets WHERE job_id = ANY($1::text[]) ORDER BY created_at, id", jobIds)).map(toAsset);
    }

    /** Newest first. The cursor is the last row's (createdAt, id). */
    async listAssets(userId: string, { kind, cursor, limit }: { kind?: AssetKind; cursor?: { createdAt: string; id: string }; limit: number }): Promise<AssetRow[]> {
        const params: unknown[] = [userId];
        const where = ["user_id = $1"];
        if (kind) {
            params.push(kind);
            where.push(`kind = $${params.length}`);
        }
        if (cursor) {
            params.push(cursor.createdAt, cursor.id);
            where.push(`(created_at, id) < ($${params.length - 1}::timestamptz, $${params.length})`);
        }
        params.push(limit);
        return (await this.all(this.db, `SELECT * FROM assets WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT $${params.length}`, ...params)).map(toAsset);
    }

    // ── Web sync ─────────────────────────────────────────────────────────────

    async syncObject(userId: string, path: string): Promise<SyncObjectRow | undefined> {
        const row = await this.one(this.db, "SELECT * FROM sync_objects WHERE user_id = $1 AND path = $2", userId, path);
        return row ? toSyncObject(row) : undefined;
    }

    async syncUsage(userId: string): Promise<number> {
        return Number((await this.one(this.db, "SELECT COALESCE(SUM(bytes), 0) AS used FROM sync_objects WHERE user_id = $1", userId))?.used ?? 0);
    }

    /**
     * Points a path at newly stored bytes, if its condition still holds and the user has room. Checked and
     * written in one transaction with the user locked, so of two writers expecting the same revision exactly
     * one wins, and two uploads at once can't both squeeze under the quota.
     */
    async writeSyncObject({ userId, path, storageKey, contentType, bytes, condition, quotaBytes }: SyncWrite): Promise<SyncWriteResult> {
        return this.db.transaction(async (tx): Promise<SyncWriteResult> => {
            await this.lockUser(tx, userId);
            const row = await this.one(tx, "SELECT * FROM sync_objects WHERE user_id = $1 AND path = $2", userId, path);
            const existing = row ? toSyncObject(row) : undefined;
            if (condition.ifNoneMatch && existing) return { ok: false, reason: "conflict" };
            if (condition.ifMatch !== undefined && existing?.revision !== condition.ifMatch) return { ok: false, reason: "conflict" };
            const used = Number((await this.one(tx, "SELECT COALESCE(SUM(bytes), 0) AS used FROM sync_objects WHERE user_id = $1", userId))?.used ?? 0);
            if (used - (existing?.bytes ?? 0) + bytes > quotaBytes) return { ok: false, reason: "quota" };
            const revision = randomUUID().replaceAll("-", "");
            await this.run(tx,
                `INSERT INTO sync_objects (user_id, path, revision, storage_key, content_type, bytes, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7)
                 ON CONFLICT (user_id, path) DO UPDATE SET revision = excluded.revision, storage_key = excluded.storage_key,
                 content_type = excluded.content_type, bytes = excluded.bytes, updated_at = excluded.updated_at`,
                userId, path, revision, storageKey, contentType, bytes, iso(this.now()),
            );
            return { ok: true, revision, created: !existing, replacedKey: existing?.storageKey };
        });
    }
}
