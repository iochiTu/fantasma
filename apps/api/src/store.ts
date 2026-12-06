import { randomInt, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { REFERRAL_CODE_ALPHABET, REFERRAL_CODE_LENGTH, type ApiErrorCode, type AssetKind, type CreditBalance, type CreditEntry, type CreditReason, type GenerationRequest, type GenerationStatus, type PurchaseStatus } from "@fantasmai/contracts";
import type { Locale } from "@fantasmai/i18n";
import { transaction } from "./db";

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

type Row = Record<string, unknown>;

const iso = (ms: number) => new Date(ms).toISOString();
const opt = <T>(value: unknown): T | undefined => (value === null || value === undefined ? undefined : value as T);

function toUser(row: Row): UserRow {
    return { id: String(row.id), externalId: String(row.external_id), email: opt(row.email), displayName: String(row.display_name), locale: row.locale as Locale, createdAt: String(row.created_at) };
}

function toPurchase(row: Row): PurchaseRow {
    return {
        id: String(row.id), userId: String(row.user_id), packId: String(row.pack_id), credits: Number(row.credits), amount: Number(row.amount),
        currency: String(row.currency), provider: String(row.provider), checkoutId: opt(row.checkout_id), status: row.status as PurchaseStatus,
        createdAt: String(row.created_at), paidAt: opt(row.paid_at),
    };
}

function toSyncObject(row: Row): SyncObjectRow {
    return { path: String(row.path), revision: String(row.revision), storageKey: String(row.storage_key), contentType: String(row.content_type), bytes: Number(row.bytes), updatedAt: String(row.updated_at) };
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
        request: JSON.parse(String(row.request_json)),
        parentAssetIds: JSON.parse(String(row.parent_asset_ids_json)),
        heldCredits: Number(row.held_credits),
        holdActive: Boolean(row.hold_active),
        chargedCredits: opt<number>(row.charged_credits),
        errorCode: opt(row.error_code),
        deadlineAt: Number(row.deadline_at),
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
        finishedAt: opt(row.finished_at),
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
        handle: row.handle_json ? JSON.parse(String(row.handle_json)) : undefined,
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
        width: opt(row.width),
        height: opt(row.height),
        durationSec: opt(row.duration_sec),
        source: row.source as AssetRow["source"],
        prompt: opt(row.prompt),
        modelId: opt(row.model_id),
        jobId: opt(row.job_id),
        parentAssetIds: JSON.parse(String(row.parent_asset_ids_json)),
        createdAt: String(row.created_at),
    };
}

const placeholders = (count: number) => Array.from({ length: count }, () => "?").join(", ");

/**
 * All reads and writes of server-owned data. Methods are coarse (one transaction each) and async, so a
 * Postgres implementation can replace this one without touching callers.
 */
export class Store {
    constructor(
        private readonly db: DatabaseSync,
        private readonly now: () => number = Date.now,
        private readonly rewards: ReferralRewards = { referrerCredits: 0, maxRewardsPerReferrer: 0 },
    ) {}

    private one(sql: string, ...params: (string | number | null)[]): Row | undefined {
        return this.db.prepare(sql).get(...params) as Row | undefined;
    }

    private all(sql: string, ...params: (string | number | null)[]): Row[] {
        return this.db.prepare(sql).all(...params) as Row[];
    }

    private run(sql: string, ...params: (string | number | null)[]) {
        return this.db.prepare(sql).run(...params);
    }

    // ── Users ────────────────────────────────────────────────────────────────

    /** Finds the user for an auth identity, creating it (with its signup grant) on first sight. */
    async ensureUser({ externalId, email, locale, signupCredits }: { externalId: string; email?: string; locale: Locale; signupCredits: number }): Promise<UserRow> {
        const existing = this.one("SELECT * FROM users WHERE external_id = ?", externalId);
        if (existing) {
            // Keep the email in step with the identity provider (users can change it there).
            if (email && existing.email !== email) {
                this.run("UPDATE users SET email = ? WHERE id = ?", email, String(existing.id));
                return { ...toUser(existing), email };
            }
            return toUser(existing);
        }
        return transaction(this.db, () => {
            const raced = this.one("SELECT * FROM users WHERE external_id = ?", externalId);
            if (raced) return toUser(raced);
            const id = `u_${randomUUID()}`;
            const createdAt = iso(this.now());
            this.run("INSERT INTO users (id, external_id, email, locale, created_at) VALUES (?, ?, ?, ?, ?)", id, externalId, email ?? null, locale, createdAt);
            if (signupCredits > 0) this.addEntry(id, signupCredits, "signup_grant");
            return toUser(this.one("SELECT * FROM users WHERE id = ?", id)!);
        });
    }

    async updateUser(id: string, patch: { displayName?: string; locale?: Locale }): Promise<UserRow> {
        if (patch.displayName !== undefined) this.run("UPDATE users SET display_name = ? WHERE id = ?", patch.displayName, id);
        if (patch.locale !== undefined) this.run("UPDATE users SET locale = ? WHERE id = ?", patch.locale, id);
        return toUser(this.one("SELECT * FROM users WHERE id = ?", id)!);
    }

    // ── Credits ──────────────────────────────────────────────────────────────

    private addEntry(userId: string, delta: number, reason: CreditReason, jobId?: string, purchaseId?: string) {
        this.run("INSERT INTO credit_entries (id, user_id, delta, reason, job_id, purchase_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            `ce_${randomUUID()}`, userId, delta, reason, jobId ?? null, purchaseId ?? null, iso(this.now()));
    }

    private balanceSync(userId: string): CreditBalance {
        const balance = Number(this.one("SELECT COALESCE(SUM(delta), 0) AS total FROM credit_entries WHERE user_id = ?", userId)!.total);
        const jobHolds = Number(this.one("SELECT COALESCE(SUM(held_credits), 0) AS total FROM jobs WHERE user_id = ? AND hold_active = 1", userId)!.total);
        const requestHolds = Number(this.one("SELECT COALESCE(SUM(credits), 0) AS total FROM credit_holds WHERE user_id = ? AND expires_at > ?", userId, this.now())!.total);
        const held = jobHolds + requestHolds;
        return { balance, held, available: balance - held };
    }

    async balance(userId: string): Promise<CreditBalance> {
        return this.balanceSync(userId);
    }

    async creditEntries(userId: string, limit = 50): Promise<CreditEntry[]> {
        return this.all("SELECT * FROM credit_entries WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?", userId, limit).map((row) => ({
            id: String(row.id), delta: Number(row.delta), reason: row.reason as CreditReason, jobId: opt(row.job_id), purchaseId: opt(row.purchase_id), createdAt: String(row.created_at),
        }));
    }

    async grantCredits(userId: string, delta: number, reason: CreditReason): Promise<void> {
        this.addEntry(userId, delta, reason);
    }

    /**
     * Reserves credits for a request that runs while the client waits (text), or refuses if the user can't
     * afford it or already has maxActive of them running. Settle it with settleHold.
     */
    async holdCredits({ userId, credits, maxActive, ttlMs }: { userId: string; credits: number; maxActive: number; ttlMs: number }): Promise<HoldResult> {
        return transaction(this.db, (): HoldResult => {
            const now = this.now();
            const active = Number(this.one("SELECT COUNT(*) AS n FROM credit_holds WHERE user_id = ? AND expires_at > ?", userId, now)!.n);
            if (active >= maxActive) return { ok: false, reason: "too_many_requests" };
            if (this.balanceSync(userId).available < credits) return { ok: false, reason: "insufficient_credits" };
            const id = `hold_${randomUUID()}`;
            this.run("INSERT INTO credit_holds (id, user_id, credits, expires_at, created_at) VALUES (?, ?, ?, ?, ?)", id, userId, credits, now + ttlMs, iso(now));
            return { ok: true, holdId: id };
        });
    }

    /** Ends a hold and charges what the request actually used (0 for nothing). Settling twice charges once. */
    async settleHold(holdId: string, userId: string, charge: number): Promise<void> {
        transaction(this.db, () => {
            const removed = this.run("DELETE FROM credit_holds WHERE id = ? AND user_id = ?", holdId, userId);
            if (Number(removed.changes) && charge > 0) this.addEntry(userId, -charge, "generation");
        });
    }

    // ── Purchases ────────────────────────────────────────────────────────────

    async createPurchase(input: Pick<PurchaseRow, "userId" | "packId" | "credits" | "amount" | "currency" | "provider">): Promise<PurchaseRow> {
        const id = `pur_${randomUUID()}`;
        this.run("INSERT INTO purchases (id, user_id, pack_id, credits, amount, currency, provider, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)",
            id, input.userId, input.packId, input.credits, input.amount, input.currency, input.provider, iso(this.now()));
        return toPurchase(this.one("SELECT * FROM purchases WHERE id = ?", id)!);
    }

    /** Purchases the user started since `since` (ms), to limit how many checkouts one account opens. */
    async purchasesStartedSince(userId: string, since: number): Promise<number> {
        return Number(this.one("SELECT COUNT(*) AS n FROM purchases WHERE user_id = ? AND created_at > ?", userId, iso(since))!.n);
    }

    async setPurchaseCheckout(id: string, checkoutId: string): Promise<void> {
        this.run("UPDATE purchases SET checkout_id = ? WHERE id = ?", checkoutId, id);
    }

    async getPurchase(id: string, userId?: string): Promise<PurchaseRow | undefined> {
        const row = userId ? this.one("SELECT * FROM purchases WHERE id = ? AND user_id = ?", id, userId) : this.one("SELECT * FROM purchases WHERE id = ?", id);
        return row ? toPurchase(row) : undefined;
    }

    async purchaseByCheckout(checkoutId: string): Promise<PurchaseRow | undefined> {
        const row = this.one("SELECT * FROM purchases WHERE checkout_id = ?", checkoutId);
        return row ? toPurchase(row) : undefined;
    }

    /**
     * Marks a purchase paid and adds its credits, exactly once however often the payment is reported (the
     * webhook and the user's return both report it). A payment counts even if the purchase was marked
     * expired or failed first: the provider's word that it was paid wins.
     */
    async completePurchase(id: string): Promise<PurchaseRow | undefined> {
        return transaction(this.db, () => {
            const row = this.one("SELECT * FROM purchases WHERE id = ?", id);
            if (!row) return undefined;
            if (row.status !== "paid") {
                this.run("UPDATE purchases SET status = 'paid', paid_at = ? WHERE id = ?", iso(this.now()), id);
                this.addEntry(String(row.user_id), Number(row.credits), "purchase", undefined, id);
            }
            return toPurchase(this.one("SELECT * FROM purchases WHERE id = ?", id)!);
        });
    }

    /** A pending purchase that will never be paid: checkout expired, or the payment failed. */
    async endPurchase(id: string, status: "expired" | "failed"): Promise<PurchaseRow | undefined> {
        this.run("UPDATE purchases SET status = ? WHERE id = ? AND status = 'pending'", status, id);
        return this.getPurchase(id);
    }

    // ── Jobs ─────────────────────────────────────────────────────────────────

    /** Creates a job, its tasks and its credit hold, or refuses if the user can't afford it or has too many running. */
    async createJob(input: NewJob): Promise<CreateJobResult> {
        return transaction(this.db, (): CreateJobResult => {
            const active = Number(this.one("SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? AND status IN ('queued', 'running')", input.userId)!.n);
            if (active >= input.maxActiveJobs) return { ok: false, reason: "too_many_jobs" };
            if (this.balanceSync(input.userId).available < input.heldCredits) return { ok: false, reason: "insufficient_credits" };
            const id = `job_${randomUUID()}`;
            const now = this.now();
            this.run(`INSERT INTO jobs (id, user_id, kind, model_id, provider, status, prompt, request_json, parent_asset_ids_json, held_credits, hold_active, deadline_at, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, 1, ?, ?, ?)`,
            id, input.userId, input.kind, input.modelId, input.provider, input.prompt, JSON.stringify(input.request), JSON.stringify(input.parentAssetIds), input.heldCredits, input.deadlineAt, iso(now), iso(now));
            input.taskCredits.forEach((credits, idx) => {
                this.run("INSERT INTO job_tasks (id, job_id, idx, provider, status, unit_credits, next_at, updated_at) VALUES (?, ?, ?, ?, 'queued', ?, ?, ?)",
                    `task_${randomUUID()}`, id, idx, input.provider, credits, now, iso(now));
            });
            return { ok: true, job: toJob(this.one("SELECT * FROM jobs WHERE id = ?", id)!) };
        });
    }

    async getJob(jobId: string, userId?: string): Promise<JobRow | undefined> {
        const row = userId ? this.one("SELECT * FROM jobs WHERE id = ? AND user_id = ?", jobId, userId) : this.one("SELECT * FROM jobs WHERE id = ?", jobId);
        return row ? toJob(row) : undefined;
    }

    async listJobs(userId: string, limit: number): Promise<JobRow[]> {
        return this.all("SELECT * FROM jobs WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?", userId, limit).map(toJob);
    }

    async tasksForJobs(jobIds: string[]): Promise<TaskRow[]> {
        if (!jobIds.length) return [];
        return this.all(`SELECT * FROM job_tasks WHERE job_id IN (${placeholders(jobIds.length)}) ORDER BY idx`, ...jobIds).map(toTask);
    }

    /** Tasks of unfinished jobs that are due to be submitted or polled. */
    async dueTasks(now: number, limit: number): Promise<TaskRow[]> {
        return this.all(`SELECT t.* FROM job_tasks t JOIN jobs j ON j.id = t.job_id
            WHERE t.status IN ('queued', 'submitted') AND t.next_at <= ? AND j.status IN ('queued', 'running')
            ORDER BY t.next_at LIMIT ?`, now, limit).map(toTask);
    }

    async submittedCount(provider: string): Promise<number> {
        return Number(this.one("SELECT COUNT(*) AS n FROM job_tasks t JOIN jobs j ON j.id = t.job_id WHERE t.provider = ? AND t.status = 'submitted' AND j.status IN ('queued', 'running')", provider)!.n);
    }

    async markSubmitted(task: TaskRow, handle: Record<string, string>, nextAt: number): Promise<void> {
        const now = iso(this.now());
        transaction(this.db, () => {
            this.run("UPDATE job_tasks SET status = 'submitted', handle_json = ?, next_at = ?, updated_at = ? WHERE id = ?", JSON.stringify(handle), nextAt, now, task.id);
            this.run("UPDATE jobs SET status = 'running', updated_at = ? WHERE id = ? AND status = 'queued'", now, task.jobId);
        });
    }

    async reschedule(task: TaskRow, nextAt: number, { countAttempt = false }: { countAttempt?: boolean } = {}): Promise<void> {
        this.run("UPDATE job_tasks SET next_at = ?, attempts = attempts + ?, updated_at = ? WHERE id = ?", nextAt, countAttempt ? 1 : 0, iso(this.now()), task.id);
    }

    /** Records a task's output. Returns false (and stores nothing) if the task already ended, e.g. its job expired. */
    async completeTask(task: TaskRow, asset: Omit<AssetRow, "createdAt">): Promise<boolean> {
        return transaction(this.db, () => {
            const current = this.one("SELECT status FROM job_tasks WHERE id = ?", task.id);
            if (current?.status !== "submitted") return false;
            this.insertAsset(asset);
            this.run("UPDATE job_tasks SET status = 'succeeded', asset_id = ?, updated_at = ? WHERE id = ?", asset.id, iso(this.now()), task.id);
            return true;
        });
    }

    async failTask(task: TaskRow, code: ApiErrorCode, detail: string): Promise<void> {
        this.run("UPDATE job_tasks SET status = 'failed', error_code = ?, error_detail = ?, updated_at = ? WHERE id = ? AND status IN ('queued', 'submitted')",
            code, detail.slice(0, 500), iso(this.now()), task.id);
    }

    /**
     * Ends a job once every task has finished: charges for the outputs that succeeded, releases the rest
     * of the hold and sets the final status. Returns the job if this call finished it.
     */
    async finishIfDone(jobId: string): Promise<JobRow | undefined> {
        return transaction(this.db, () => {
            const job = this.one("SELECT * FROM jobs WHERE id = ? AND status IN ('queued', 'running')", jobId);
            if (!job) return undefined;
            return this.settle(jobId, String(job.user_id));
        });
    }

    /**
     * Stops a job for its owner: outputs that already succeeded are kept and charged, the rest are
     * dropped (a late provider result is discarded) and their part of the hold is returned. A job that
     * already finished is returned unchanged; undefined when the user has no such job.
     */
    async cancelJob(jobId: string, userId: string): Promise<JobRow | undefined> {
        return transaction(this.db, () => {
            const job = this.one("SELECT * FROM jobs WHERE id = ? AND user_id = ?", jobId, userId);
            if (!job) return undefined;
            if (job.status !== "queued" && job.status !== "running") return toJob(job);
            this.run("UPDATE job_tasks SET status = 'canceled', updated_at = ? WHERE job_id = ? AND status IN ('queued', 'submitted')", iso(this.now()), jobId);
            return this.settle(jobId, userId, "canceled");
        });
    }

    /** Charges for the outputs that succeeded, releases the hold and records the final status. Call inside a transaction. */
    private settle(jobId: string, userId: string, outcome?: "canceled"): JobRow | undefined {
        const tasks = this.all("SELECT * FROM job_tasks WHERE job_id = ? ORDER BY idx", jobId).map(toTask);
        if (tasks.some((task) => task.status === "queued" || task.status === "submitted")) return undefined;
        const succeeded = tasks.filter((task) => task.status === "succeeded");
        const charged = succeeded.reduce((sum, task) => sum + task.unitCredits, 0);
        const status: GenerationStatus = outcome ?? (succeeded.length ? "succeeded" : "failed");
        const errorCode = outcome || succeeded.length ? null : tasks.find((task) => task.errorCode)?.errorCode ?? "PROVIDER_FAILED";
        const now = iso(this.now());
        if (charged > 0) {
            this.addEntry(userId, -charged, "generation", jobId);
            this.rewardReferrer(userId);
        }
        this.run("UPDATE jobs SET status = ?, hold_active = 0, charged_credits = ?, error_code = ?, updated_at = ?, finished_at = ? WHERE id = ?",
            status, charged, errorCode, now, now, jobId);
        return toJob(this.one("SELECT * FROM jobs WHERE id = ?", jobId)!);
    }

    /** Unfinished jobs whose deadline has passed. */
    async overdueJobs(now: number): Promise<JobRow[]> {
        return this.all("SELECT * FROM jobs WHERE status IN ('queued', 'running') AND deadline_at <= ?", now).map(toJob);
    }

    /** Fails every unfinished task of a job (deadline passed), then finishes it. */
    async expireJob(jobId: string): Promise<JobRow | undefined> {
        this.run("UPDATE job_tasks SET status = 'failed', error_code = 'PROVIDER_FAILED', error_detail = 'deadline passed', updated_at = ? WHERE job_id = ? AND status IN ('queued', 'submitted')",
            iso(this.now()), jobId);
        return this.finishIfDone(jobId);
    }

    // ── Referrals ────────────────────────────────────────────────────────────

    /** The user's own invite code, made on first use. */
    async referralCode(userId: string): Promise<string> {
        const existing = this.one("SELECT code FROM referral_codes WHERE user_id = ?", userId);
        if (existing) return String(existing.code);
        return transaction(this.db, () => {
            const raced = this.one("SELECT code FROM referral_codes WHERE user_id = ?", userId);
            if (raced) return String(raced.code);
            // 31^8 codes: a clash is rare, but try again rather than fail.
            for (;;) {
                const code = Array.from({ length: REFERRAL_CODE_LENGTH }, () => REFERRAL_CODE_ALPHABET[randomInt(REFERRAL_CODE_ALPHABET.length)]).join("");
                if (this.one("SELECT 1 FROM referral_codes WHERE code = ?", code)) continue;
                this.run("INSERT INTO referral_codes (user_id, code, created_at) VALUES (?, ?, ?)", userId, code, iso(this.now()));
                return code;
            }
        });
    }

    async referralStats(userId: string): Promise<ReferralStats> {
        const code = await this.referralCode(userId);
        const counts = this.one(`SELECT COUNT(*) AS invited, COALESCE(SUM(status = 'rewarded'), 0) AS rewarded, COALESCE(SUM(reward_credits), 0) AS earned
            FROM referrals WHERE referrer_id = ?`, userId)!;
        const redeemed = this.one("SELECT code FROM referrals WHERE invitee_id = ?", userId);
        return { code, invited: Number(counts.invited), rewarded: Number(counts.rewarded), creditsEarned: Number(counts.earned), redeemedCode: opt(redeemed?.code) };
    }

    /**
     * Links a new account to the inviter whose code it entered and grants it the invite bonus. An account
     * can redeem once, only an older account's code (so two new accounts can't invite each other), and
     * only if it was created after `createdAfter`.
     */
    async redeemReferral({ inviteeId, code, bonusCredits, createdAfter }: { inviteeId: string; code: string; bonusCredits: number; createdAfter: number }): Promise<RedeemResult> {
        return transaction(this.db, (): RedeemResult => {
            if (this.one("SELECT 1 FROM referrals WHERE invitee_id = ?", inviteeId)) return { ok: false, reason: "already_redeemed" };
            const invitee = this.one("SELECT created_at FROM users WHERE id = ?", inviteeId)!;
            if (Date.parse(String(invitee.created_at)) <= createdAfter) return { ok: false, reason: "too_late" };
            const owner = this.one("SELECT c.user_id, u.created_at FROM referral_codes c JOIN users u ON u.id = c.user_id WHERE c.code = ?", code);
            if (!owner) return { ok: false, reason: "unknown_code" };
            if (owner.user_id === inviteeId) return { ok: false, reason: "own_code" };
            if (String(owner.created_at) > String(invitee.created_at)) return { ok: false, reason: "newer_account" };
            this.run("INSERT INTO referrals (invitee_id, referrer_id, code, status, created_at) VALUES (?, ?, ?, 'pending', ?)",
                inviteeId, String(owner.user_id), code, iso(this.now()));
            if (bonusCredits > 0) this.addEntry(inviteeId, bonusCredits, "referral_bonus");
            return { ok: true };
        });
    }

    /**
     * After an account's generation is charged: if it was invited and its inviter hasn't been rewarded for
     * it yet, reward them (or mark it capped once they've had their share). Call inside a transaction.
     */
    private rewardReferrer(inviteeId: string) {
        const referral = this.one("SELECT referrer_id FROM referrals WHERE invitee_id = ? AND status = 'pending'", inviteeId);
        if (!referral) return;
        const referrerId = String(referral.referrer_id);
        const { referrerCredits, maxRewardsPerReferrer } = this.rewards;
        const rewarded = Number(this.one("SELECT COUNT(*) AS n FROM referrals WHERE referrer_id = ? AND status = 'rewarded'", referrerId)!.n);
        const now = iso(this.now());
        if (rewarded >= maxRewardsPerReferrer) {
            this.run("UPDATE referrals SET status = 'capped', rewarded_at = ? WHERE invitee_id = ?", now, inviteeId);
            return;
        }
        this.run("UPDATE referrals SET status = 'rewarded', reward_credits = ?, rewarded_at = ? WHERE invitee_id = ?", referrerCredits, now, inviteeId);
        if (referrerCredits > 0) this.addEntry(referrerId, referrerCredits, "referral_reward");
    }

    // ── Assets ───────────────────────────────────────────────────────────────

    private insertAsset(asset: Omit<AssetRow, "createdAt">) {
        this.run(`INSERT INTO assets (id, user_id, kind, content_type, storage_key, bytes, width, height, duration_sec, source, prompt, model_id, job_id, parent_asset_ids_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        asset.id, asset.userId, asset.kind, asset.contentType, asset.storageKey, asset.bytes, asset.width ?? null, asset.height ?? null, asset.durationSec ?? null,
        asset.source, asset.prompt ?? null, asset.modelId ?? null, asset.jobId ?? null, JSON.stringify(asset.parentAssetIds), iso(this.now()));
    }

    async createAsset(asset: Omit<AssetRow, "createdAt">): Promise<AssetRow> {
        this.insertAsset(asset);
        return toAsset(this.one("SELECT * FROM assets WHERE id = ?", asset.id)!);
    }

    /** The user's assets among `ids` (others' assets are simply not returned). */
    async assetsByIds(userId: string, ids: string[]): Promise<AssetRow[]> {
        if (!ids.length) return [];
        return this.all(`SELECT * FROM assets WHERE user_id = ? AND id IN (${placeholders(ids.length)})`, userId, ...ids).map(toAsset);
    }

    async assetsForJobs(jobIds: string[]): Promise<AssetRow[]> {
        if (!jobIds.length) return [];
        return this.all(`SELECT * FROM assets WHERE job_id IN (${placeholders(jobIds.length)}) ORDER BY created_at, id`, ...jobIds).map(toAsset);
    }

    /** Newest first. The cursor is the last row's (createdAt, id). */
    // ── Web sync ─────────────────────────────────────────────────────────────

    async syncObject(userId: string, path: string): Promise<SyncObjectRow | undefined> {
        const row = this.one("SELECT * FROM sync_objects WHERE user_id = ? AND path = ?", userId, path);
        return row ? toSyncObject(row) : undefined;
    }

    async syncUsage(userId: string): Promise<number> {
        return Number(this.one("SELECT COALESCE(SUM(bytes), 0) AS used FROM sync_objects WHERE user_id = ?", userId)?.used ?? 0);
    }

    /**
     * Points a path at newly stored bytes, if its condition still holds and the user has room. Checked and
     * written in one transaction, so of two writers expecting the same revision exactly one wins.
     */
    async writeSyncObject({ userId, path, storageKey, contentType, bytes, condition, quotaBytes }: SyncWrite): Promise<SyncWriteResult> {
        return transaction(this.db, (): SyncWriteResult => {
            const row = this.one("SELECT * FROM sync_objects WHERE user_id = ? AND path = ?", userId, path);
            const existing = row ? toSyncObject(row) : undefined;
            if (condition.ifNoneMatch && existing) return { ok: false, reason: "conflict" };
            if (condition.ifMatch !== undefined && existing?.revision !== condition.ifMatch) return { ok: false, reason: "conflict" };
            const used = Number(this.one("SELECT COALESCE(SUM(bytes), 0) AS used FROM sync_objects WHERE user_id = ?", userId)?.used ?? 0);
            if (used - (existing?.bytes ?? 0) + bytes > quotaBytes) return { ok: false, reason: "quota" };
            const revision = randomUUID().replaceAll("-", "");
            this.run(
                `INSERT INTO sync_objects (user_id, path, revision, storage_key, content_type, bytes, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT (user_id, path) DO UPDATE SET revision = excluded.revision, storage_key = excluded.storage_key,
                 content_type = excluded.content_type, bytes = excluded.bytes, updated_at = excluded.updated_at`,
                userId, path, revision, storageKey, contentType, bytes, iso(this.now()),
            );
            return { ok: true, revision, created: !existing, replacedKey: existing?.storageKey };
        });
    }

    async listAssets(userId: string, { kind, cursor, limit }: { kind?: AssetKind; cursor?: { createdAt: string; id: string }; limit: number }): Promise<AssetRow[]> {
        const where = ["user_id = ?"];
        const params: (string | number)[] = [userId];
        if (kind) {
            where.push("kind = ?");
            params.push(kind);
        }
        if (cursor) {
            where.push("(created_at < ? OR (created_at = ? AND id < ?))");
            params.push(cursor.createdAt, cursor.createdAt, cursor.id);
        }
        return this.all(`SELECT * FROM assets WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT ?`, ...params, limit).map(toAsset);
    }
}
