import { randomUUID } from "node:crypto";
import {
    ADMIN_ACTIONS, ADMIN_FEED_STATUSES, ADMIN_REPORT_STATUSES, adminFeedItemInputSchema, TEXT_PURPOSES, REPORT_REASONS, ADMIN_USAGE_GROUPS, GENERATION_STATUSES, JOB_KINDS, MAX_ADMIN_RANGE_DAYS, ROLE_PERMISSIONS, adminCreditAdjustmentSchema,
    adminModelRoutesInputSchema, adminProviderKeyInputSchema, adminReportDecisionSchema, adminRoleSchema, adminSuspendSchema, feedDraftReviewSchema,
    type AdminModelRoutes, type AdminProvider, type AdminProviderKey, type AdminProviders,
    type AdminAction, type AdminApiKey, type AdminAuditEntry, type AdminDay, type AdminFeedDraft, type AdminFeedItem, type AdminFeedStatus, type AdminJob, type AdminMe, type AdminOverview, type AdminPage, type AdminPermission, type AdminTaskFailover,
    type AdminPurchase, type AdminReport, type AdminSystem, type AdminTextRequest, type AdminUsage, type AdminUsageGroup, type AdminUsageRow, type AdminUserDetail,
    type AdminUserStatus, type AdminUserSummary, type StaffRole,
} from "@fantasmai/contracts";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { LocalBlobStore, S3BlobStore } from "./blobs";
import { baseBlobStore } from "./cleanup";
import type { ApiConfig } from "./config";
import { decodeCursor, decodeSeqCursor, encodeCursor } from "./cursor";
import type { Database, Row, Sql } from "./db";
import { ApiError } from "./errors";
import { feedStatusSql, publishFeedDraft, reviewFeedDraft, saveFeedItem, toAdminFeedDraft, toAdminFeedItem } from "./feed";
import type { Signer } from "./serialize";
import type { Services } from "./services";
import { spendCheck } from "./spend";
import type { UserRow } from "./store";

/**
 * The admin portal's API (apps/admin): dashboards, usage, logs, accounts, reports. Only a signed-in person's
 * own session reaches it (API keys and connected apps never do: apiKeyMayUse), and only staff: accounts named
 * in ADMINS, or given a role by an admin. Everything staff change is written to admin_actions.
 */

export type StaffAccess = { role: StaffRole; builtIn: boolean };

/** Whether ADMINS names this account: by its email (any case) or its sign-in id. */
export function isBuiltInAdmin(config: Pick<ApiConfig, "admins">, user: Pick<UserRow, "email" | "externalId" | "deletedAt">): boolean {
    if (user.deletedAt) return false;
    return config.admins.includes(user.externalId) || Boolean(user.email && config.admins.includes(user.email.toLowerCase()));
}

export function staffAccess(config: Pick<ApiConfig, "admins">, user: UserRow): StaffAccess | undefined {
    if (user.deletedAt || user.suspendedAt) return undefined;
    if (isBuiltInAdmin(config, user)) return { role: "admin", builtIn: true };
    return user.role ? { role: user.role, builtIn: false } : undefined;
}

const may = (access: StaffAccess, permission: AdminPermission) => ROLE_PERMISSIONS[access.role].includes(permission);

// ── Queries ──────────────────────────────────────────────────────────────────

const iso = (ms: number) => new Date(ms).toISOString();
const time = (value: unknown) => (value instanceof Date ? value : new Date(String(value))).toISOString();
const optTime = (value: unknown) => (value === null || value === undefined ? undefined : time(value));
const opt = <T = string>(value: unknown): T | undefined => (value === null || value === undefined ? undefined : value as T);
const num = (value: unknown) => Number(value ?? 0);
const json = <T>(value: unknown): T => (typeof value === "string" ? JSON.parse(value) : value) as T;

/** Rows per page of a log; the client may ask for fewer. */
const PAGE = 50;

const seqCursor = (seq: unknown) => Buffer.from(String(seq)).toString("base64url");
function decodeSeq(cursor: string | undefined): number | undefined {
    if (!cursor) return undefined;
    const value = Number(Buffer.from(cursor, "base64url").toString());
    if (!Number.isSafeInteger(value) || value <= 0) throw new ApiError("VALIDATION_FAILED", { cursor: ["invalid"] });
    return value;
}
const pairCursor = (createdAt: unknown, id: unknown) => encodeCursor(time(createdAt), String(id));

/** A log's date filter: whole days ("2026-12-14") in the staff member's time zone, either end optional. */
export type Period = { from?: string; to?: string; timeZone: string };

type JobFilter = { userId?: string; status?: string; kind?: string; modelId?: string; provider?: string; errorCode?: string; apiKeyId?: string; q?: string; period?: Period };
type TextFilter = { userId?: string; status?: string; modelId?: string; provider?: string; errorCode?: string; apiKeyId?: string; purpose?: string; period?: Period };

/** Builds a WHERE clause from optional conditions, numbering parameters as it goes. */
class Where {
    readonly params: unknown[] = [];
    private readonly parts: string[] = [];
    constructor(initial: unknown[] = []) {
        this.params.push(...initial);
    }
    /** `sql` uses `?` for the value: `add("j.status = ?", status)`. Skipped when the value is undefined. */
    add(sql: string, value?: unknown): this {
        if (value === undefined) return this;
        this.params.push(value);
        this.parts.push(sql.replace("?", `$${this.params.length}`));
        return this;
    }
    raw(sql: string): this {
        this.parts.push(sql);
        return this;
    }
    param(value: unknown): string {
        this.params.push(value);
        return `$${this.params.length}`;
    }
    /** Rows of `column` from the start of `from` to the end of `to` (dates in the time zone), when given. */
    period(column: string, range: Period | undefined): this {
        if (range?.from) this.raw(`${column} >= (${this.param(range.from)}::date::timestamp AT TIME ZONE ${this.param(range.timeZone)})`);
        if (range?.to) this.raw(`${column} < ((${this.param(range.to)}::date + 1)::timestamp AT TIME ZONE ${this.param(range.timeZone)})`);
        return this;
    }
    toString() {
        return this.parts.length ? `WHERE ${this.parts.join(" AND ")}` : "";
    }
}

function userStatus(row: Row): AdminUserStatus {
    return row.deleted_at ? "deleted" : row.suspended_at ? "suspended" : "active";
}

/** Read and write queries the portal needs, kept apart from Store so the app's own paths stay as they are. */
export class AdminStore {
    constructor(private readonly db: Database, private readonly now: () => number, private readonly config: Pick<ApiConfig, "admins">) {}

    private async all(sql: Sql, text: string, params: unknown[] = []) {
        return (await sql.query(text, params)).rows;
    }

    /** The start of the day `days - 1` days before today in the time zone, and now. */
    async range(days: number, timeZone: string): Promise<{ from: string; to: string }> {
        const [row] = await this.all(this.db, `SELECT ((date_trunc('day', $1::timestamptz AT TIME ZONE $2) - ($3::int - 1) * interval '1 day') AT TIME ZONE $2) AS from_at`,
            [iso(this.now()), timeZone, days]);
        return { from: time(row.from_at), to: iso(this.now()) };
    }

    /**
     * The dashboard: totals for the range, the same totals for the period just before it (as far into it as
     * now is into this one, so a partial day compares with the same hours), and one bucket per day, or per
     * hour for a one-day range. Buckets and totals come from the same grouped queries, run side by side.
     */
    async overview(days: number, timeZone: string): Promise<AdminOverview> {
        const { from, to } = await this.range(days, timeZone);
        const previous = { from: (await this.range(days * 2, timeZone)).from, to: iso(Date.parse(to) - days * 86_400_000) };
        const bucket: AdminOverview["bucket"] = days === 1 ? "hour" : "day";
        const label = (column: string) => `to_char(${column} AT TIME ZONE $3, '${bucket === "hour" ? 'YYYY-MM-DD"T"HH24' : "YYYY-MM-DD"}')`;
        const q = [from, to, timeZone];
        const inRange = "created_at >= $1 AND created_at <= $2";
        const [emails, ids] = this.builtIns();
        const [[totals], revenue, jobRows, textRows, signupRows, activeRows, spentRows] = await Promise.all([
            this.all(this.db, `SELECT
                (SELECT COUNT(*) FROM users WHERE deleted_at IS NULL) AS users,
                (SELECT COUNT(*) FROM users WHERE deleted_at IS NULL AND suspended_at IS NOT NULL) AS suspended,
                (SELECT COUNT(*) FROM users u WHERE ${this.staffSql("$5", "$6")}) AS staff,
                (SELECT COUNT(*) FROM jobs WHERE status IN ('queued', 'running')) AS open_jobs,
                (SELECT COUNT(*) FROM content_reports WHERE status = 'open') AS open_reports,
                (SELECT COUNT(*) FROM purchases WHERE paid_at >= $1 AND paid_at <= $2 AND status IN ('paid', 'refunded') AND NOT sandbox) AS paid,
                (SELECT COALESCE(SUM(credits), 0) FROM purchases WHERE paid_at >= $1 AND paid_at <= $2 AND status IN ('paid', 'refunded') AND NOT sandbox) AS paid_credits,
                (SELECT COUNT(*) FROM purchases WHERE refunded_at >= $1 AND refunded_at <= $2 AND NOT sandbox) AS refunded,
                (SELECT COALESCE(SUM(delta), 0) FROM credit_entries WHERE created_at >= $1 AND created_at <= $2 AND delta > 0
                    AND purchase_id IS NULL AND reason IN ('signup_grant', 'referral_bonus', 'referral_reward', 'adjustment')) AS granted,
                (SELECT COUNT(*) FROM users WHERE deleted_at IS NULL AND created_at >= $3 AND created_at <= $4) AS p_signups,
                (SELECT COUNT(DISTINCT user_id) FROM (SELECT user_id FROM jobs WHERE created_at >= $3 AND created_at <= $4
                    UNION SELECT user_id FROM text_requests WHERE created_at >= $3 AND created_at <= $4) used) AS p_active,
                (SELECT COUNT(*) FROM jobs WHERE created_at >= $3 AND created_at <= $4) AS p_jobs,
                (SELECT COUNT(*) FROM jobs WHERE created_at >= $3 AND created_at <= $4 AND status = 'failed') AS p_failed,
                (SELECT COUNT(*) FROM text_requests WHERE created_at >= $3 AND created_at <= $4) AS p_text,
                (SELECT COALESCE(SUM(prompt_tokens + completion_tokens), 0) FROM text_requests WHERE created_at >= $3 AND created_at <= $4) AS p_tokens,
                (SELECT COALESCE(SUM(charged_credits), 0) FROM jobs WHERE created_at >= $3 AND created_at <= $4)
                    + (SELECT COALESCE(SUM(credits), 0) FROM text_requests WHERE created_at >= $3 AND created_at <= $4) AS p_credits,
                (SELECT COALESCE(SUM(provider_cost_microusd), 0) FROM jobs WHERE created_at >= $3 AND created_at <= $4)
                    + (SELECT COALESCE(SUM(provider_cost_microusd), 0) FROM text_requests WHERE created_at >= $3 AND created_at <= $4) AS p_cost`,
                [from, to, previous.from, previous.to, emails, ids]),
            // Less what partial refunds sent back.
            this.all(this.db, `SELECT currency, SUM(ROUND(amount * (1 - LEAST(credits, refunded_credits + disputed_credits)::numeric / credits))) AS amount FROM purchases
                WHERE paid_at >= $1 AND paid_at <= $2 AND status = 'paid' AND NOT sandbox GROUP BY currency ORDER BY currency`, [from, to]),
            this.all(this.db, `SELECT ${label("created_at")} AS b, COUNT(*) AS n, COUNT(*) FILTER (WHERE status = 'failed') AS failed,
                    COUNT(*) FILTER (WHERE status = 'succeeded') AS succeeded, COUNT(*) FILTER (WHERE status = 'canceled') AS canceled,
                    COALESCE(SUM(charged_credits), 0) AS credits, COALESCE(SUM(provider_cost_microusd), 0) AS cost,
                    COUNT(*) FILTER (WHERE status = 'succeeded' AND provider_cost_microusd IS NOT NULL) AS priced,
                    COUNT(*) FILTER (WHERE status = 'succeeded' AND provider_cost_microusd IS NULL) AS unpriced
                FROM jobs WHERE ${inRange} GROUP BY b`, q),
            this.all(this.db, `SELECT ${label("created_at")} AS b, COUNT(*) AS n, COUNT(*) FILTER (WHERE status = 'failed') AS failed,
                    COALESCE(SUM(prompt_tokens), 0) AS prompt, COALESCE(SUM(completion_tokens), 0) AS completion, COALESCE(SUM(credits), 0) AS credits,
                    COALESCE(SUM(provider_cost_microusd), 0) AS cost,
                    COUNT(*) FILTER (WHERE status = 'succeeded' AND provider_cost_microusd IS NOT NULL) AS priced,
                    COUNT(*) FILTER (WHERE status = 'succeeded' AND provider_cost_microusd IS NULL) AS unpriced
                FROM text_requests WHERE ${inRange} GROUP BY b`, q),
            this.all(this.db, `SELECT ${label("created_at")} AS b, COUNT(*) AS n FROM users WHERE ${inRange} AND deleted_at IS NULL GROUP BY b`, q),
            // Distinct accounts per bucket, and (the row without a bucket) over the whole range.
            this.all(this.db, `SELECT b, COUNT(DISTINCT user_id) AS n FROM (
                    SELECT ${label("created_at")} AS b, user_id FROM jobs WHERE ${inRange}
                    UNION ALL SELECT ${label("created_at")} AS b, user_id FROM text_requests WHERE ${inRange}) used
                GROUP BY GROUPING SETS ((b), ())`, q),
            this.all(this.db, `SELECT ${label("created_at")} AS b, -SUM(delta) AS n FROM credit_entries WHERE ${inRange} AND reason = 'generation' GROUP BY b`, q),
        ]);

        const byKey = new Map<string, AdminDay>();
        const at = (key: unknown) => {
            let entry = byKey.get(String(key));
            if (!entry) byKey.set(String(key), entry = {
                date: String(key), signups: 0, activeUsers: 0, jobs: 0, failedJobs: 0, textRequests: 0, failedTextRequests: 0,
                promptTokens: 0, completionTokens: 0, creditsSpent: 0, providerCostMicrousd: 0,
            });
            return entry;
        };
        const sum = (rows: Row[], column: string) => rows.reduce((total, row) => total + num(row[column]), 0);
        for (const row of jobRows) Object.assign(at(row.b), { jobs: num(row.n), failedJobs: num(row.failed), providerCostMicrousd: at(row.b).providerCostMicrousd + num(row.cost) });
        for (const row of textRows) Object.assign(at(row.b), {
            textRequests: num(row.n), failedTextRequests: num(row.failed), promptTokens: num(row.prompt), completionTokens: num(row.completion),
            providerCostMicrousd: at(row.b).providerCostMicrousd + num(row.cost),
        });
        for (const row of signupRows) at(row.b).signups = num(row.n);
        for (const row of activeRows) if (row.b !== null) at(row.b).activeUsers = num(row.n);
        for (const row of spentRows) at(row.b).creditsSpent = num(row.n);

        return {
            from, to, timeZone, bucket,
            users: { total: num(totals.users), new: sum(signupRows, "n"), active: num(activeRows.find((row) => row.b === null)?.n), suspended: num(totals.suspended), staff: num(totals.staff) },
            jobs: { total: sum(jobRows, "n"), succeeded: sum(jobRows, "succeeded"), failed: sum(jobRows, "failed"), canceled: sum(jobRows, "canceled"), open: num(totals.open_jobs), credits: sum(jobRows, "credits") },
            text: { requests: sum(textRows, "n"), failed: sum(textRows, "failed"), promptTokens: sum(textRows, "prompt"), completionTokens: sum(textRows, "completion"), credits: sum(textRows, "credits") },
            purchases: { paid: num(totals.paid), refunded: num(totals.refunded), credits: num(totals.paid_credits), revenue: revenue.map((row) => ({ currency: String(row.currency), amount: num(row.amount) })) },
            providerCost: { microusd: sum(jobRows, "cost") + sum(textRows, "cost"), priced: sum(jobRows, "priced") + sum(textRows, "priced"), unpriced: sum(jobRows, "unpriced") + sum(textRows, "unpriced") },
            creditsGranted: num(totals.granted),
            openReports: num(totals.open_reports),
            previous: {
                ...previous, newUsers: num(totals.p_signups), activeUsers: num(totals.p_active), jobs: num(totals.p_jobs), failedJobs: num(totals.p_failed),
                textRequests: num(totals.p_text), tokens: num(totals.p_tokens), creditsSpent: num(totals.p_credits), providerCostMicrousd: num(totals.p_cost),
            },
            days: this.buckets(from, to, timeZone, bucket, days).map(at),
        };
    }

    /** Every bucket of the range, empty ones included: each day, or each hour up to now. */
    private buckets(from: string, to: string, timeZone: string, bucket: AdminOverview["bucket"], days: number): string[] {
        const keys: string[] = [];
        if (bucket === "hour") {
            const format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
            for (let ms = Date.parse(from); ms <= Date.parse(to); ms += 3_600_000) {
                const part = Object.fromEntries(format.formatToParts(new Date(ms)).map(({ type, value }) => [type, value]));
                const key = `${part.year}-${part.month}-${part.day}T${part.hour}`;
                if (keys.at(-1) !== key) keys.push(key);
            }
            return keys;
        }
        const format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
        for (let ms = Date.parse(from) + 12 * 3600_000; keys.length < days; ms += 86_400_000) {
            const key = format.format(new Date(ms));
            if (keys.at(-1) !== key) keys.push(key);
        }
        return keys;
    }

    async usage(days: number, timeZone: string, groupBy: AdminUsageGroup): Promise<AdminUsage> {
        const { from, to } = await this.range(days, timeZone);
        const jobKey = { model: "j.model_id", provider: "j.provider", user: "j.user_id", kind: "j.kind" }[groupBy];
        const textKey = { model: "model_id", provider: "provider", user: "user_id", kind: "'text'" }[groupBy];
        const jobs = await this.all(this.db, `SELECT ${jobKey} AS key, j.kind, COUNT(*) AS requests,
                COUNT(*) FILTER (WHERE j.status = 'succeeded') AS succeeded, COUNT(*) FILTER (WHERE j.status = 'failed') AS failed,
                COALESCE(SUM(t.n), 0) AS outputs, COALESCE(SUM(j.charged_credits), 0) AS credits, COALESCE(SUM(j.provider_cost_microusd), 0) AS cost
            FROM jobs j LEFT JOIN (SELECT job_id, COUNT(*) AS n FROM job_tasks WHERE status = 'succeeded' GROUP BY job_id) t ON t.job_id = j.id
            WHERE j.created_at >= $1 AND j.created_at <= $2 GROUP BY 1, 2`, [from, to]);
        const text = await this.all(this.db, `SELECT ${textKey} AS key, COUNT(*) AS requests,
                COUNT(*) FILTER (WHERE status = 'succeeded') AS succeeded, COUNT(*) FILTER (WHERE status = 'failed') AS failed,
                COALESCE(SUM(prompt_tokens), 0) AS prompt, COALESCE(SUM(completion_tokens), 0) AS completion, COALESCE(SUM(credits), 0) AS credits,
                COALESCE(SUM(provider_cost_microusd), 0) AS cost
            FROM text_requests WHERE created_at >= $1 AND created_at <= $2 GROUP BY 1`, [from, to]);
        const rows = new Map<string, AdminUsageRow>();
        const row = (key: string) => {
            let entry = rows.get(key);
            if (!entry) rows.set(key, entry = { key, kinds: [], requests: 0, succeeded: 0, failed: 0, outputs: 0, promptTokens: 0, completionTokens: 0, credits: 0, costMicrousd: 0 });
            return entry;
        };
        for (const r of jobs) {
            const entry = row(String(r.key));
            if (!entry.kinds.includes(String(r.kind))) entry.kinds.push(String(r.kind));
            entry.requests += num(r.requests); entry.succeeded += num(r.succeeded); entry.failed += num(r.failed);
            entry.outputs += num(r.outputs); entry.credits += num(r.credits); entry.costMicrousd += num(r.cost);
        }
        for (const r of text) {
            const entry = row(String(r.key));
            if (!entry.kinds.includes("text")) entry.kinds.push("text");
            entry.requests += num(r.requests); entry.succeeded += num(r.succeeded); entry.failed += num(r.failed);
            entry.promptTokens += num(r.prompt); entry.completionTokens += num(r.completion); entry.credits += num(r.credits); entry.costMicrousd += num(r.cost);
        }
        let sorted = [...rows.values()].sort((a, b) => b.credits - a.credits || b.requests - a.requests || a.key.localeCompare(b.key));
        if (groupBy === "user") {
            sorted = sorted.slice(0, 200);
            const emails = await this.emails(sorted.map((entry) => entry.key));
            for (const entry of sorted) entry.label = emails.get(entry.key);
        }
        return { from, to, groupBy, rows: sorted };
    }

    private async emails(userIds: string[]): Promise<Map<string, string>> {
        if (!userIds.length) return new Map();
        const rows = await this.all(this.db, "SELECT id, email, display_name FROM users WHERE id = ANY($1::text[])", [userIds]);
        return new Map(rows.filter((row) => row.email || row.display_name).map((row) => [String(row.id), String(row.email || row.display_name)]));
    }

    /** ADMINS split into emails and sign-in ids, as SQL parameters for staffSql. */
    private builtIns(): [string[], string[]] {
        return [this.config.admins.filter((entry) => entry.includes("@")), this.config.admins.filter((entry) => !entry.includes("@"))];
    }

    /** Staff accounts (users as u): a role, or named in ADMINS (built-in admins count as staff too). */
    private staffSql(emails: string, ids: string): string {
        return `u.deleted_at IS NULL AND (u.role IS NOT NULL OR LOWER(u.email) = ANY(${emails}::text[]) OR u.external_id = ANY(${ids}::text[]))`;
    }

    private summary(row: Row): AdminUserSummary {
        return {
            id: String(row.id), externalId: String(row.external_id), email: opt(row.email), displayName: String(row.display_name), locale: String(row.locale),
            // Admins named in ADMINS show as admins whatever the column says.
            role: isBuiltInAdmin(this.config, { email: opt(row.email), externalId: String(row.external_id), deletedAt: optTime(row.deleted_at) }) ? "admin"
                : row.role === "admin" || row.role === "operator" ? row.role : undefined,
            status: userStatus(row), createdAt: time(row.created_at),
            lastActiveAt: optTime(row.last_active_at), balance: num(row.balance), creditsSpent: num(row.credits_spent),
        };
    }

    /** Balance, credits spent and last activity for a page of accounts: one grouped pass per table, not three subqueries per row. */
    private async withStats(rows: Row[]): Promise<Row[]> {
        if (!rows.length) return rows;
        const stats = await this.all(this.db, `SELECT u.id, COALESCE(c.balance, 0) AS balance, COALESCE(c.spent, 0) AS credits_spent, GREATEST(j.last, t.last) AS last_active_at
            FROM unnest($1::text[]) AS u(id)
            LEFT JOIN (SELECT user_id, SUM(delta) AS balance, -SUM(delta) FILTER (WHERE reason = 'generation') AS spent
                FROM credit_entries WHERE user_id = ANY($1::text[]) GROUP BY user_id) c ON c.user_id = u.id
            LEFT JOIN (SELECT user_id, MAX(created_at) AS last FROM jobs WHERE user_id = ANY($1::text[]) GROUP BY user_id) j ON j.user_id = u.id
            LEFT JOIN (SELECT user_id, MAX(created_at) AS last FROM text_requests WHERE user_id = ANY($1::text[]) GROUP BY user_id) t ON t.user_id = u.id`,
            [rows.map((row) => String(row.id))]);
        const byId = new Map(stats.map((row) => [String(row.id), row]));
        return rows.map((row) => ({ ...row, ...byId.get(String(row.id)), id: row.id }));
    }

    async users({ q, status, cursor, limit }: { q?: string; status?: string; cursor?: string; limit: number }): Promise<AdminPage<AdminUserSummary>> {
        const where = new Where();
        const search = q?.trim();
        if (search) {
            const like = where.param(`%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
            const exact = where.param(search);
            where.raw(`(u.email ILIKE ${like} OR u.display_name ILIKE ${like} OR u.id = ${exact} OR u.external_id = ${exact})`);
        }
        if (status === "active") where.raw("u.deleted_at IS NULL AND u.suspended_at IS NULL");
        else if (status === "suspended") where.raw("u.deleted_at IS NULL AND u.suspended_at IS NOT NULL");
        else if (status === "deleted") where.raw("u.deleted_at IS NOT NULL");
        else if (status === "staff") {
            const [emails, ids] = this.builtIns();
            where.raw(this.staffSql(where.param(emails), where.param(ids)));
        } else if (status !== undefined) throw new ApiError("VALIDATION_FAILED", { status: ["invalid"] });
        const after = decodeCursor(cursor);
        if (after) where.raw(`(u.created_at, u.id) < (${where.param(after.createdAt)}::timestamptz, ${where.param(after.id)})`);
        const rows = await this.all(this.db, `SELECT u.* FROM users u ${where} ORDER BY u.created_at DESC, u.id DESC LIMIT ${where.param(limit + 1)}`, where.params);
        const page = await this.withStats(rows.slice(0, limit));
        const last = page.at(-1);
        return { items: page.map((row) => this.summary(row)), nextCursor: rows.length > limit && last ? pairCursor(last.created_at, last.id) : null };
    }

    async userRow(id: string): Promise<Row | undefined> {
        const [row] = await this.withStats(await this.all(this.db, "SELECT u.* FROM users u WHERE u.id = $1", [id]));
        return row;
    }

    async userDetail(id: string, extra: Pick<AdminUserDetail, "credits" | "entries">): Promise<AdminUserDetail | undefined> {
        const row = await this.userRow(id);
        if (!row) return undefined;
        const [usage] = await this.all(this.db, `SELECT
            (SELECT COUNT(*) FROM jobs WHERE user_id = $1) AS jobs,
            (SELECT COUNT(*) FROM text_requests WHERE user_id = $1) AS text_requests,
            (SELECT COALESCE(SUM(prompt_tokens), 0) FROM text_requests WHERE user_id = $1) AS prompt,
            (SELECT COALESCE(SUM(completion_tokens), 0) FROM text_requests WHERE user_id = $1) AS completion,
            (SELECT COUNT(*) FROM assets WHERE user_id = $1) AS assets,
            (SELECT COUNT(*) FROM stories WHERE user_id = $1) AS stories`, [id]);
        const keys = await this.all(this.db, "SELECT * FROM api_keys WHERE user_id = $1 ORDER BY created_at DESC", [id]);
        const purchases = await this.purchases({ userId: id, limit: 20 });
        const summary = this.summary(row);
        return {
            user: {
                ...summary, suspendedAt: optTime(row.suspended_at), suspendedReason: opt(row.suspended_reason), deletedAt: optTime(row.deleted_at),
                builtInAdmin: isBuiltInAdmin(this.config, { email: opt(row.email), externalId: String(row.external_id), deletedAt: optTime(row.deleted_at) }),
            },
            ...extra,
            usage: {
                jobs: num(usage.jobs), textRequests: num(usage.text_requests), promptTokens: num(usage.prompt), completionTokens: num(usage.completion),
                creditsSpent: summary.creditsSpent, assets: num(usage.assets), stories: num(usage.stories),
            },
            apiKeys: keys.map((key): AdminApiKey => ({
                id: String(key.id), name: String(key.name), hint: String(key.hint), oauthClientId: opt(key.oauth_client_id),
                creditLimit: key.credit_limit === null || key.credit_limit === undefined ? null : num(key.credit_limit),
                createdAt: time(key.created_at), lastUsedAt: optTime(key.last_used_at), revokedAt: optTime(key.revoked_at),
                expiresAt: optTime(key.expires_at),
            })),
            purchases: purchases.items,
        };
    }

    async jobs(filter: JobFilter & { cursor?: string; limit: number }): Promise<AdminPage<AdminJob>> {
        const where = new Where()
            .add("j.user_id = ?", filter.userId).add("j.kind = ?", filter.kind).add("j.model_id = ?", filter.modelId)
            .add("j.provider = ?", filter.provider).add("j.error_code = ?", filter.errorCode).add("j.api_key_id = ?", filter.apiKeyId)
            .add("j.id = ?", filter.q?.trim() || undefined).add("j.seq < ?", decodeSeq(filter.cursor)).period("j.created_at", filter.period);
        if (filter.status === "active") where.raw("j.status IN ('queued', 'running')");
        else where.add("j.status = ?", filter.status);
        const rows = await this.all(this.db, `SELECT j.*, u.email AS user_email FROM jobs j JOIN users u ON u.id = j.user_id ${where}
            ORDER BY j.seq DESC LIMIT ${where.param(filter.limit + 1)}`, where.params);
        const page = rows.slice(0, filter.limit);
        const ids = page.map((row) => String(row.id));
        const tasks = ids.length ? await this.all(this.db, "SELECT * FROM job_tasks WHERE job_id = ANY($1::text[]) ORDER BY idx", [ids]) : [];
        const items = page.map((row): AdminJob => {
            const finishedAt = optTime(row.finished_at);
            return {
                id: String(row.id), userId: String(row.user_id), userEmail: opt(row.user_email), kind: row.kind as AdminJob["kind"], modelId: String(row.model_id),
                provider: String(row.provider), status: row.status as AdminJob["status"], prompt: String(row.prompt), heldCredits: num(row.held_credits),
                chargedCredits: opt<number>(row.charged_credits) === undefined ? undefined : num(row.charged_credits), errorCode: opt(row.error_code),
                apiKeyId: opt(row.api_key_id), createdAt: time(row.created_at), finishedAt,
                providerCostMicrousd: row.provider_cost_microusd === null || row.provider_cost_microusd === undefined ? undefined : num(row.provider_cost_microusd),
                durationMs: finishedAt ? Date.parse(finishedAt) - Date.parse(time(row.created_at)) : undefined,
                tasks: tasks.filter((task) => task.job_id === row.id).map((task) => ({
                    idx: num(task.idx), provider: String(task.provider), status: String(task.status), attempts: num(task.attempts),
                    errorCode: opt(task.error_code), errorDetail: opt(task.error_detail),
                    ...(task.failovers ? { failovers: (typeof task.failovers === "string" ? JSON.parse(task.failovers) : task.failovers) as AdminTaskFailover[] } : {}),
                })),
            };
        });
        return { items, nextCursor: rows.length > filter.limit && page.length ? seqCursor(page.at(-1)!.seq) : null };
    }

    async textRequests(filter: TextFilter & { cursor?: string; limit: number }): Promise<AdminPage<AdminTextRequest>> {
        const where = new Where()
            .add("t.user_id = ?", filter.userId).add("t.status = ?", filter.status).add("t.model_id = ?", filter.modelId)
            .add("t.provider = ?", filter.provider).add("t.error_code = ?", filter.errorCode).add("t.api_key_id = ?", filter.apiKeyId).add("t.purpose = ?", filter.purpose)
            .add("t.seq < ?", decodeSeq(filter.cursor)).period("t.created_at", filter.period);
        const rows = await this.all(this.db, `SELECT t.*, u.email AS user_email FROM text_requests t JOIN users u ON u.id = t.user_id ${where}
            ORDER BY t.seq DESC LIMIT ${where.param(filter.limit + 1)}`, where.params);
        const page = rows.slice(0, filter.limit);
        return {
            items: page.map((row): AdminTextRequest => ({
                id: String(row.id), userId: String(row.user_id), userEmail: opt(row.user_email), apiKeyId: opt(row.api_key_id), modelId: String(row.model_id),
                provider: String(row.provider), promptTokens: num(row.prompt_tokens), completionTokens: num(row.completion_tokens), estimated: Boolean(row.estimated),
                credits: num(row.credits), status: row.status as AdminTextRequest["status"], errorCode: opt(row.error_code), durationMs: num(row.duration_ms), createdAt: time(row.created_at),
                purpose: String(row.purpose ?? "chat") as AdminTextRequest["purpose"],
                providerCostMicrousd: row.provider_cost_microusd === null || row.provider_cost_microusd === undefined ? undefined : num(row.provider_cost_microusd),
            })),
            nextCursor: rows.length > filter.limit && page.length ? seqCursor(page.at(-1)!.seq) : null,
        };
    }

    async purchases(filter: { sandbox?: boolean; userId?: string; status?: string; period?: Period; cursor?: string; limit: number }): Promise<AdminPage<AdminPurchase>> {
        const where = new Where().add("p.sandbox = ?", filter.sandbox).add("p.user_id = ?", filter.userId).add("p.status = ?", filter.status).period("p.created_at", filter.period);
        const after = decodeCursor(filter.cursor);
        if (after) where.raw(`(p.created_at, p.id) < (${where.param(after.createdAt)}::timestamptz, ${where.param(after.id)})`);
        const rows = await this.all(this.db, `SELECT p.*, u.email AS user_email FROM purchases p JOIN users u ON u.id = p.user_id ${where}
            ORDER BY p.created_at DESC, p.id DESC LIMIT ${where.param(filter.limit + 1)}`, where.params);
        const page = rows.slice(0, filter.limit);
        const last = page.at(-1);
        return {
            items: page.map((row): AdminPurchase => ({
                id: String(row.id), userId: String(row.user_id), userEmail: opt(row.user_email), packId: String(row.pack_id), credits: num(row.credits),
                amount: num(row.amount), currency: String(row.currency), provider: String(row.provider), status: String(row.status), sandbox: Boolean(row.sandbox),
                createdAt: time(row.created_at), paidAt: optTime(row.paid_at), refundedAt: optTime(row.refunded_at),
                refundedCredits: Math.min(num(row.credits), num(row.refunded_credits) + num(row.disputed_credits)) || undefined, transactionId: opt(row.transaction_id ?? row.payment_intent_id ?? row.checkout_id), refundable: Boolean(row.payment_intent_id && row.status === "paid"),
            })),
            nextCursor: rows.length > filter.limit && last ? pairCursor(last.created_at, last.id) : null,
        };
    }

    async reports(filter: { userId?: string; reason?: string; status?: string; period?: Period; cursor?: string; limit: number }, sign: Signer): Promise<AdminPage<AdminReport>> {
        const where = new Where().add("r.status = ?", filter.status).add("r.reason = ?", filter.reason).add("r.user_id = ?", filter.userId).period("r.created_at", filter.period);
        const after = decodeCursor(filter.cursor);
        if (after) where.raw(`(r.created_at, r.id) < (${where.param(after.createdAt)}::timestamptz, ${where.param(after.id)})`);
        const rows = await this.all(this.db, `SELECT r.*, u.email AS user_email, a.kind AS asset_kind, a.storage_key AS asset_key, a.user_id AS asset_owner, owner.email AS owner_email, j.charged_credits
            FROM content_reports r JOIN users u ON u.id = r.user_id LEFT JOIN assets a ON a.id = r.asset_id
            LEFT JOIN users owner ON owner.id = a.user_id
            LEFT JOIN jobs j ON j.id = r.job_id AND j.user_id = r.user_id AND j.charged_credits > 0
                AND NOT EXISTS (SELECT 1 FROM credit_entries ce WHERE ce.job_id = j.id AND ce.reason = 'adjustment') ${where}
            ORDER BY r.created_at DESC, r.id DESC LIMIT ${where.param(filter.limit + 1)}`, where.params);
        const page = rows.slice(0, filter.limit);
        const last = page.at(-1);
        const items = await Promise.all(page.map(async (row): Promise<AdminReport> => ({
            id: String(row.id), userId: String(row.user_id), userEmail: opt(row.user_email), assetId: String(row.asset_id),
            asset: row.asset_key ? { kind: String(row.asset_kind), url: (await sign(String(row.asset_key))).url, ownerId: String(row.asset_owner), ownerEmail: opt(row.owner_email) } : undefined,
            jobId: opt(row.job_id), modelId: opt(row.model_id), prompt: opt(row.prompt), reason: row.reason as AdminReport["reason"], details: String(row.details),
            status: row.status as AdminReport["status"], createdAt: time(row.created_at), resolvedAt: optTime(row.resolved_at), resolvedBy: opt(row.resolved_by), resolutionNote: opt(row.resolution_note), refundableCredits: row.charged_credits ? num(row.charged_credits) : undefined,
        })));
        return { items, nextCursor: rows.length > filter.limit && last ? pairCursor(last.created_at, last.id) : null };
    }

    async audit(filter: { targetUserId?: string; actorId?: string; action?: AdminAction; period?: Period; cursor?: string; limit: number }): Promise<AdminPage<AdminAuditEntry>> {
        const where = new Where().add("x.target_user_id = ?", filter.targetUserId).add("x.actor_id = ?", filter.actorId).add("x.action = ?", filter.action)
            .add("x.seq < ?", decodeSeq(filter.cursor)).period("x.created_at", filter.period);
        const rows = await this.all(this.db, `SELECT x.*, u.email AS actor_email FROM admin_actions x JOIN users u ON u.id = x.actor_id ${where}
            ORDER BY x.seq DESC LIMIT ${where.param(filter.limit + 1)}`, where.params);
        const page = rows.slice(0, filter.limit);
        return {
            items: page.map((row): AdminAuditEntry => ({
                id: String(row.id), actorId: String(row.actor_id), actorEmail: opt(row.actor_email), action: row.action as AdminAction,
                targetUserId: opt(row.target_user_id), targetId: opt(row.target_id), details: json(row.details) ?? {}, createdAt: time(row.created_at),
            })),
            nextCursor: rows.length > filter.limit && page.length ? seqCursor(page.at(-1)!.seq) : null,
        };
    }

    async queue(): Promise<AdminSystem["queue"]> {
        const [row] = await this.all(this.db, `SELECT
            (SELECT COUNT(*) FROM jobs WHERE status = 'queued') AS queued,
            (SELECT COUNT(*) FROM jobs WHERE status = 'running') AS running,
            (SELECT COUNT(*) FROM job_tasks WHERE status = 'queued' AND next_at <= $1) AS due,
            (SELECT COUNT(*) FROM job_tasks WHERE status = 'submitted') AS submitted,
            (SELECT MIN(created_at) FROM jobs WHERE status IN ('queued', 'running')) AS oldest`, [this.now()]);
        return { queuedJobs: num(row.queued), runningJobs: num(row.running), dueTasks: num(row.due), submittedTasks: num(row.submitted), oldestOpenAt: optTime(row.oldest) };
    }

    // ── Writes (each with its audit entry, in one transaction) ────────────────

    async record(tx: Sql, actorId: string, action: AdminAction, target: { userId?: string; id?: string }, details: Record<string, unknown> = {}) {
        await tx.query("INSERT INTO admin_actions (id, actor_id, action, target_user_id, target_id, details, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)",
            [`aa_${randomUUID()}`, actorId, action, target.userId ?? null, target.id ?? null, JSON.stringify(details), iso(this.now())]);
    }

    /** Everything staff published or scheduled, by publish time. */
    async feed(filter: { status?: AdminFeedStatus; id?: string; cursor?: string; limit: number }): Promise<AdminPage<AdminFeedItem>> {
        const where = new Where([iso(this.now())]).add("f.id = ?", filter.id).add(`${feedStatusSql("$1")} = ?`, filter.status);
        const after = decodeCursor(filter.cursor);
        if (after) where.raw(`(f.publish_at, f.id) < (${where.param(after.createdAt)}::timestamptz, ${where.param(after.id)})`);
        const rows = await this.all(this.db, `SELECT f.*, ${feedStatusSql("$1")} AS status, u.email AS created_by_email FROM feed_items f JOIN users u ON u.id = f.created_by
            ${where} ORDER BY f.publish_at DESC, f.id DESC LIMIT ${where.param(filter.limit + 1)}`, where.params);
        const page = rows.slice(0, filter.limit), last = page.at(-1);
        return { items: page.map(toAdminFeedItem), nextCursor: rows.length > filter.limit && last ? pairCursor(last.publish_at, last.id) : null };
    }

    /** Drafts waiting for review, newest first. */
    async feedDrafts(filter: { cursor?: string; limit: number }): Promise<AdminPage<AdminFeedDraft>> {
        const where = new Where().raw("status = 'new'");
        const after = decodeCursor(filter.cursor);
        if (after) where.raw(`(created_at, id) < (${where.param(after.createdAt)}::timestamptz, ${where.param(after.id)})`);
        const rows = await this.all(this.db, `SELECT * FROM feed_drafts ${where} ORDER BY created_at DESC, id DESC LIMIT ${where.param(filter.limit + 1)}`, where.params);
        const page = rows.slice(0, filter.limit), last = page.at(-1);
        return { items: page.map(toAdminFeedDraft), nextCursor: rows.length > filter.limit && last ? pairCursor(last.created_at, last.id) : null };
    }

    /** Adds a staff adjustment to the ledger. Refused if it would take the balance below zero. */
    async adjustCredits(actorId: string, userId: string, delta: number, note: string): Promise<"ok" | "exceeds_balance"> {
        return this.db.transaction(async (tx) => {
            await tx.query("SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE", [userId]);
            if (delta < 0) {
                const [row] = (await tx.query("SELECT COALESCE(SUM(delta), 0) AS balance FROM credit_entries WHERE user_id = $1", [userId])).rows;
                if (num(row.balance) + delta < 0) return "exceeds_balance";
            }
            const entryId = `ce_${randomUUID()}`;
            await tx.query("INSERT INTO credit_entries (id, user_id, delta, reason, created_at) VALUES ($1, $2, $3, 'adjustment', $4)", [entryId, userId, delta, iso(this.now())]);
            await this.record(tx, actorId, "credits.adjust", { userId, id: entryId }, { delta, note });
            return "ok";
        });
    }

    async setSuspended(actorId: string, userId: string, reason: string | null) {
        await this.db.transaction(async (tx) => {
            await tx.query("UPDATE users SET suspended_at = $1, suspended_reason = $2 WHERE id = $3",
                [reason === null ? null : iso(this.now()), reason, userId]);
            await this.record(tx, actorId, reason === null ? "user.unsuspend" : "user.suspend", { userId }, reason === null ? {} : { reason });
        });
    }

    async setRole(actorId: string, userId: string, role: StaffRole | null, previous: StaffRole | null) {
        await this.db.transaction(async (tx) => {
            await tx.query("UPDATE users SET role = $1 WHERE id = $2", [role, userId]);
            await this.record(tx, actorId, "user.role", { userId }, { role, previous });
        });
    }

    async recordAction(actorId: string, action: AdminAction, target: { userId?: string; id?: string }, details: Record<string, unknown> = {}) {
        await this.record(this.db, actorId, action, target, details);
    }
}

// ── Routes ───────────────────────────────────────────────────────────────────

type AdminEnv = { Variables: { user: UserRow; apiKeyId?: string; staff: StaffAccess } };

/** ?tz=<IANA zone> (default UTC). */
function zoneQuery(c: Context<AdminEnv>): string {
    const timeZone = c.req.query("tz") || "UTC";
    try {
        new Intl.DateTimeFormat("en", { timeZone });
    } catch {
        throw new ApiError("VALIDATION_FAILED", { tz: ["invalid"] });
    }
    return timeZone;
}

/** ?days=1…366 (default 30) and ?tz=<IANA zone> (default UTC) for dashboards. */
function rangeQuery(c: Context<AdminEnv>): { days: number; timeZone: string } {
    const days = c.req.query("days") === undefined ? 30 : Number(c.req.query("days"));
    if (!Number.isInteger(days) || days < 1 || days > MAX_ADMIN_RANGE_DAYS) throw new ApiError("VALIDATION_FAILED", { days: ["invalid"] });
    return { days, timeZone: zoneQuery(c) };
}

/** ?from= and ?to= (whole days, YYYY-MM-DD, either optional) in ?tz= for a log. */
function periodQuery(c: Context<AdminEnv>): Period | undefined {
    const day = (field: "from" | "to") => {
        const value = c.req.query(field) || undefined;
        if (value !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)))) throw new ApiError("VALIDATION_FAILED", { [field]: ["invalid"] });
        return value;
    };
    const from = day("from"), to = day("to");
    if (from && to && from > to) throw new ApiError("VALIDATION_FAILED", { to: ["before_from"] });
    return from || to ? { from, to, timeZone: zoneQuery(c) } : undefined;
}

/** The most rows one CSV download carries, newest first. */
export const EXPORT_ROWS = 5_000;
const EXPORT_PAGE = 500;

const wantsCsv = (c: Context<AdminEnv>) => oneOf(["json", "csv"], c.req.query("format"), "format") === "csv";

/** Reads a log page after page for a download, up to EXPORT_ROWS. */
async function allPages<T>(load: (cursor: string | undefined, limit: number) => Promise<AdminPage<T>>): Promise<T[]> {
    const items: T[] = [];
    let cursor: string | undefined;
    do {
        const page = await load(cursor, Math.min(EXPORT_PAGE, EXPORT_ROWS - items.length));
        items.push(...page.items);
        cursor = page.nextCursor ?? undefined;
    } while (cursor && items.length < EXPORT_ROWS);
    return items;
}

/** One CSV cell. Text a spreadsheet would run as a formula (=, +, -, @) is kept as text. */
export function csvCell(value: unknown): string {
    if (value === undefined || value === null) return "";
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    let text = typeof value === "string" ? value : JSON.stringify(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** A CSV download (UTF-8 with a byte-order mark, so spreadsheets read accents and CJK). Ids, not emails or prompts. */
function csvResponse(c: Context<AdminEnv>, name: string, columns: readonly string[], rows: readonly object[]): Response {
    const lines = [columns.join(","), ...rows.map((row) => columns.map((column) => csvCell((row as Record<string, unknown>)[column])).join(","))];
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="${name}.csv"`);
    return c.body(`\uFEFF${lines.join("\r\n")}\r\n`);
}

function pageLimit(c: Context<AdminEnv>): number {
    const value = Number(c.req.query("limit"));
    return Number.isInteger(value) && value > 0 ? Math.min(value, 200) : PAGE;
}

function oneOf<T extends string>(values: readonly T[], value: string | undefined, field: string): T | undefined {
    if (value === undefined || value === "") return undefined;
    if (!(values as readonly string[]).includes(value)) throw new ApiError("VALIDATION_FAILED", { [field]: ["invalid"] });
    return value as T;
}

const body = async (c: Context<AdminEnv>) => c.req.json().catch(() => ({}));

export function registerAdminRoutes(app: Hono<any>, services: Services, signerFor: (c: Context<any>) => Signer) {
    const { config, store, catalog, jobs, assets, billing, storeBilling, blobs, now, database, providers, providerSettings } = services;
    const admin = new AdminStore(database, now, config);
    const routes = app as Hono<AdminEnv>;

    // Runs after the app's own sign-in check: the account must be staff, in its own session.
    routes.use("/v1/admin/*", async (c, next) => {
        if (c.get("apiKeyId")) throw new ApiError("FORBIDDEN");
        const access = staffAccess(config, c.get("user"));
        if (!access) throw new ApiError("FORBIDDEN");
        c.set("staff", access);
        c.header("Cache-Control", "no-store");
        await next();
    });
    const need = (c: Context<AdminEnv>, permission: AdminPermission) => {
        if (!may(c.get("staff"), permission)) throw new ApiError("FORBIDDEN");
    };
    /** The account a write is about: it must exist and not be deleted. */
    const target = async (id: string) => {
        const user = await store.getUser(id);
        if (!user || user.deletedAt) throw new ApiError("NOT_FOUND");
        return user;
    };

    routes.get("/v1/admin/me", (c) => {
        const user = c.get("user"), staff = c.get("staff");
        const me: AdminMe = { user: { id: user.id, email: user.email, displayName: user.displayName }, role: staff.role, builtIn: staff.builtIn, permissions: [...ROLE_PERMISSIONS[staff.role]] };
        return c.json(me);
    });

    routes.get("/v1/admin/overview", async (c) => {
        const { days, timeZone } = rangeQuery(c);
        return c.json(await admin.overview(days, timeZone));
    });

    routes.get("/v1/admin/usage", async (c) => {
        const { days, timeZone } = rangeQuery(c);
        const groupBy = oneOf(ADMIN_USAGE_GROUPS, c.req.query("groupBy"), "groupBy") ?? "model";
        const usage = await admin.usage(days, timeZone, groupBy);
        if (wantsCsv(c)) {
            return csvResponse(c, `usage-${groupBy}`, ["key", "kinds", "requests", "succeeded", "failed", "outputs", "promptTokens", "completionTokens", "credits", "costMicrousd"],
                usage.rows.map((row) => ({ ...row, kinds: row.kinds.join(" ") })));
        }
        return c.json(usage);
    });

    // ── Accounts ─────────────────────────────────────────────────────────────

    routes.get("/v1/admin/users", async (c) => c.json(await admin.users({ q: c.req.query("q"), status: c.req.query("status") || undefined, cursor: c.req.query("cursor"), limit: pageLimit(c) })));

    routes.get("/v1/admin/users/:id", async (c) => {
        const id = c.req.param("id");
        const detail = await admin.userDetail(id, { credits: await store.balance(id), entries: await store.creditEntries(id, 50) });
        if (!detail) throw new ApiError("NOT_FOUND");
        return c.json(detail);
    });

    routes.get("/v1/admin/users/:id/ledger", async (c) => {
        const { entries, hasMore } = await store.creditEntriesPage(c.req.param("id"), { limit: pageLimit(c), cursor: decodeSeqCursor(c.req.query("cursor")) });
        const { rows } = await database.query("SELECT target_id, details->>'note' AS note FROM admin_actions WHERE action IN ('credits.adjust','report.refund') AND target_id = ANY($1::text[])", [entries.map((e) => e.id)]);
        const notes = new Map(rows.map((r) => [r.target_id, r.note]));
        const last = entries.at(-1);
        return c.json({ items: entries.map(({ seq, ...entry }) => ({ ...entry, note: notes.get(entry.id) })), nextCursor: hasMore && last ? pairCursor(last.createdAt, last.seq) : null });
    });

    routes.get("/v1/admin/users/:id/items", async (c) => {
        const stories = oneOf(["assets", "stories"], c.req.query("kind"), "kind") === "stories";
        const where = new Where().add("user_id = ?", c.req.param("id"));
        const after = decodeCursor(c.req.query("cursor"));
        if (after) where.raw(`(created_at, id) < (${where.param(after.createdAt)}::timestamptz, ${where.param(after.id)})`);
        const limit = pageLimit(c);
        const { rows } = await database.query(`SELECT id, created_at, ${stories ? "title AS label FROM stories" : "kind AS label, job_id FROM assets"}
            ${where} ORDER BY created_at DESC, id DESC LIMIT ${where.param(limit + 1)}`, where.params);
        const page = rows.slice(0, limit), last = page.at(-1);
        return c.json({ items: page.map((r) => ({ id: r.id, label: r.label, jobId: r.job_id, createdAt: time(r.created_at) })), nextCursor: rows.length > limit && last ? pairCursor(last.created_at, last.id) : null });
    });

    routes.delete("/v1/admin/users/:id/keys/:key", async (c) => {
        need(c, "revoke");
        const user = await target(c.req.param("id"));
        const id = c.req.param("key");
        await database.transaction(async (tx) => {
            const result = await tx.query("UPDATE api_keys SET revoked_at = $1 WHERE id = $2 AND user_id = $3 AND revoked_at IS NULL", [iso(now()), id, user.id]);
            if (!result.rowCount) throw new ApiError("NOT_FOUND");
            await admin.record(tx, c.get("user").id, "key.revoke", { id, userId: user.id });
        });
        return c.json({ ok: true });
    });

    routes.post("/v1/admin/users/:id/credits", bodyLimit({ maxSize: 8 * 1024 }), async (c) => {
        need(c, "credits");
        const input = adminCreditAdjustmentSchema.parse(await body(c));
        const user = await target(c.req.param("id"));
        const result = await admin.adjustCredits(c.get("user").id, user.id, input.delta, input.note);
        if (result === "exceeds_balance") throw new ApiError("VALIDATION_FAILED", { delta: ["exceeds_balance"] });
        return c.json({ credits: await store.balance(user.id) });
    });

    routes.post("/v1/admin/users/:id/suspend", bodyLimit({ maxSize: 8 * 1024 }), async (c) => {
        need(c, "suspend");
        const input = adminSuspendSchema.parse(await body(c));
        const user = await target(c.req.param("id"));
        if (user.id === c.get("user").id) throw new ApiError("VALIDATION_FAILED", { id: ["self"] });
        // Only admins may suspend staff, and no one the settings make an admin.
        const theirs = staffAccess(config, user);
        if (isBuiltInAdmin(config, user)) throw new ApiError("FORBIDDEN");
        if (theirs && c.get("staff").role !== "admin") throw new ApiError("FORBIDDEN");
        await admin.setSuspended(c.get("user").id, user.id, input.reason);
        let canceled = 0;
        if (input.cancelJobs) {
            for (const jobId of await store.openJobIds(user.id)) {
                if (await jobs.stop(jobId, user.id)) canceled++;
            }
        }
        return c.json({ ok: true, canceledJobs: canceled });
    });

    routes.post("/v1/admin/users/:id/unsuspend", async (c) => {
        need(c, "suspend");
        const user = await target(c.req.param("id"));
        if (!user.suspendedAt) return c.json({ ok: true });
        await admin.setSuspended(c.get("user").id, user.id, null);
        return c.json({ ok: true });
    });

    routes.put("/v1/admin/users/:id/role", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
        need(c, "roles");
        const { role } = adminRoleSchema.parse(await body(c));
        const user = await target(c.req.param("id"));
        if (user.id === c.get("user").id) throw new ApiError("VALIDATION_FAILED", { id: ["self"] });
        if (isBuiltInAdmin(config, user)) throw new ApiError("VALIDATION_FAILED", { id: ["built_in_admin"] });
        if ((user.role ?? null) !== role) await admin.setRole(c.get("user").id, user.id, role, user.role ?? null);
        return c.json({ ok: true, role });
    });

    // ── Logs ─────────────────────────────────────────────────────────────────

    const text = (c: Context<AdminEnv>, name: string) => c.req.query(name)?.trim() || undefined;

    routes.get("/v1/admin/jobs", async (c) => {
        const filter: JobFilter = {
            userId: text(c, "userId"),
            status: oneOf(["active", ...GENERATION_STATUSES], c.req.query("status"), "status"),
            kind: oneOf(JOB_KINDS, c.req.query("kind"), "kind"),
            modelId: text(c, "modelId"),
            provider: text(c, "provider"),
            errorCode: text(c, "errorCode"),
            apiKeyId: text(c, "apiKeyId"),
            q: c.req.query("q"),
            period: periodQuery(c),
        };
        if (wantsCsv(c)) {
            const items = await allPages((cursor, limit) => admin.jobs({ ...filter, cursor, limit }));
            return csvResponse(c, "jobs", ["id", "createdAt", "finishedAt", "userId", "apiKeyId", "kind", "modelId", "provider", "status", "heldCredits",
                "chargedCredits", "providerCostMicrousd", "errorCode", "durationMs", "attempts"], items.map((job) => ({ ...job, attempts: job.tasks.reduce((sum, task) => sum + task.attempts, 0) })));
        }
        return c.json(await admin.jobs({ ...filter, cursor: c.req.query("cursor"), limit: pageLimit(c) }));
    });

    routes.post("/v1/admin/jobs/:id/cancel", async (c) => {
        need(c, "cancel_jobs");
        const found = await store.getJob(c.req.param("id"));
        if (!found) throw new ApiError("NOT_FOUND");
        const job = await jobs.stop(found.id, found.userId);
        if (!job) throw new ApiError("NOT_FOUND");
        if (found.status === "queued" || found.status === "running") {
            await admin.recordAction(c.get("user").id, "job.cancel", { userId: found.userId, id: found.id }, { modelId: found.modelId });
        }
        return c.json({ status: job.status });
    });

    routes.get("/v1/admin/text-requests", async (c) => {
        const filter: TextFilter = {
            userId: text(c, "userId"),
            status: oneOf(["succeeded", "failed", "canceled"] as const, c.req.query("status"), "status"),
            modelId: text(c, "modelId"),
            provider: text(c, "provider"),
            errorCode: text(c, "errorCode"),
            apiKeyId: text(c, "apiKeyId"),
            purpose: oneOf(TEXT_PURPOSES, c.req.query("purpose"), "purpose"),
            period: periodQuery(c),
        };
        if (wantsCsv(c)) {
            const items = await allPages((cursor, limit) => admin.textRequests({ ...filter, cursor, limit }));
            return csvResponse(c, "text-requests", ["id", "createdAt", "userId", "apiKeyId", "purpose", "modelId", "provider", "status", "promptTokens", "completionTokens",
                "estimated", "credits", "providerCostMicrousd", "errorCode", "durationMs"], items);
        }
        return c.json(await admin.textRequests({ ...filter, cursor: c.req.query("cursor"), limit: pageLimit(c) }));
    });

    routes.get("/v1/admin/purchases", async (c) => {
        const sandbox = oneOf(["true", "false"], c.req.query("sandbox"), "sandbox");
        const filter = {
            sandbox: sandbox ? sandbox === "true" : undefined,
            userId: text(c, "userId"),
            status: oneOf(["pending", "paid", "expired", "failed", "refunded"] as const, c.req.query("status"), "status"),
            period: periodQuery(c),
        };
        if (wantsCsv(c)) {
            const items = await allPages((cursor, limit) => admin.purchases({ ...filter, cursor, limit }));
            return csvResponse(c, "purchases", ["id", "createdAt", "paidAt", "refundedAt", "userId", "packId", "credits", "refundedCredits", "amount", "currency", "provider",
                "status", "sandbox", "transactionId"], items);
        }
        const page = await admin.purchases({ ...filter, cursor: c.req.query("cursor"), limit: pageLimit(c) });
        for (const item of page.items) item.refundable &&= billing.canRefund(item.provider);
        return c.json(page);
    });

    routes.post("/v1/admin/purchases/:id/refund", async (c) => {
        need(c, "refund");
        const purchase = await store.getPurchase(c.req.param("id"));
        if (!purchase) throw new ApiError("NOT_FOUND");
        if (purchase.status !== "paid" || !purchase.paymentIntentId || !billing.canRefund(purchase.provider)) throw new ApiError("VALIDATION_FAILED");
        await admin.recordAction(c.get("user").id, "purchase.refund", { id: purchase.id, userId: purchase.userId }, { amount: purchase.amount, currency: purchase.currency });
        return c.json(await billing.refund(purchase));
    });

    routes.get("/v1/admin/audit", async (c) => {
        const filter = { targetUserId: text(c, "userId"), actorId: text(c, "actorId"), action: oneOf(ADMIN_ACTIONS, c.req.query("action"), "action"), period: periodQuery(c) };
        if (wantsCsv(c)) {
            const items = await allPages((cursor, limit) => admin.audit({ ...filter, cursor, limit }));
            return csvResponse(c, "audit", ["id", "createdAt", "actorId", "action", "targetUserId", "targetId", "details"], items);
        }
        return c.json(await admin.audit({ ...filter, cursor: c.req.query("cursor"), limit: pageLimit(c) }));
    });

    // ── Content reports ──────────────────────────────────────────────────────

    routes.get("/v1/admin/reports", async (c) => c.json(await admin.reports({
        userId: text(c, "userId"),
        reason: oneOf(REPORT_REASONS, c.req.query("reason"), "reason"),
        status: oneOf(ADMIN_REPORT_STATUSES, c.req.query("status"), "status"),
        period: periodQuery(c),
        cursor: c.req.query("cursor"),
        limit: pageLimit(c),
    }, signerFor(c))));

    routes.post("/v1/admin/reports/:id", bodyLimit({ maxSize: 8 * 1024 }), async (c) => {
        need(c, "reports");
        const decision = adminReportDecisionSchema.parse(await body(c));
        const actorId = c.get("user").id, id = c.req.param("id");
        const removed = await database.transaction(async (tx) => {
            const [report] = (await tx.query("SELECT * FROM content_reports WHERE id = $1 FOR UPDATE", [id])).rows;
            if (!report) throw new ApiError("NOT_FOUND");
            if (report.status !== "open" || (decision.removeAsset && decision.status !== "resolved")) throw new ApiError("VALIDATION_FAILED");
            const assetId = String(report.asset_id);
            const [owner] = (await tx.query("SELECT user_id FROM assets WHERE id = $1", [assetId])).rows;
            const userId = String(owner?.user_id ?? report.user_id);
            const files = decision.removeAsset ? await store.deleteAssetIn(tx, userId, assetId) : undefined;
            if (files === "in_use") throw new ApiError("ASSET_IN_USE");
            if (decision.removeAsset && !files) throw new ApiError("NOT_FOUND");
            if (files) await admin.record(tx, actorId, "asset.remove", { userId, id: assetId }, { reportId: id });
            await tx.query("UPDATE content_reports SET status=$1, resolved_at=$2, resolved_by=$3, resolution_note=$4 WHERE id=$5",
                [decision.status, iso(now()), actorId, decision.note || null, id]);
            await admin.record(tx, actorId, decision.status === "resolved" ? "report.resolve" : "report.dismiss", { userId, id },
                { note: decision.note, removedAsset: Boolean(files) });
            return files && { files, userId, assetId };
        });
        if (removed) await assets.removeFiles(removed.files, removed.userId, removed.assetId);
        return c.json({ ok: true, status: decision.status, removedAsset: Boolean(removed) });
    });

    routes.post("/v1/admin/reports/:id/refund", async (c) => {
        need(c, "credits");
        const id = c.req.param("id");
        await database.transaction(async (tx) => {
            const [report] = (await tx.query(`SELECT j.id, j.user_id, j.charged_credits FROM content_reports r
                JOIN jobs j ON j.id = r.job_id AND j.user_id = r.user_id
                WHERE r.id = $1 AND r.status = 'open' AND j.charged_credits > 0 FOR UPDATE`, [id])).rows;
            if (!report) throw new ApiError("VALIDATION_FAILED");
            const entryId = "ce_" + randomUUID();
            const result = await tx.query(`INSERT INTO credit_entries (id, user_id, delta, reason, job_id, created_at)
                VALUES ($1,$2,$3,'adjustment',$4,$5) ON CONFLICT DO NOTHING`, [entryId, report.user_id, report.charged_credits, report.id, iso(now())]);
            if (!result.rowCount) throw new ApiError("VALIDATION_FAILED");
            await admin.record(tx, c.get("user").id, "report.refund", { userId: String(report.user_id), id: entryId },
                { reportId: id, jobId: report.id, delta: report.charged_credits });
        });
        return c.json({ ok: true });
    });

    // ── Published content ────────────────────────────────────────────────────

    routes.get("/v1/admin/feed", async (c) => c.json(await admin.feed({
        status: oneOf(ADMIN_FEED_STATUSES, c.req.query("status"), "status"), cursor: c.req.query("cursor"), limit: pageLimit(c),
    })));

    /** Creates an item, or changes the one in the path, and answers with it as it now is. */
    const saveFeed = async (c: Context<AdminEnv>, existing?: string) => {
        need(c, "feed");
        const input = adminFeedItemInputSchema.parse(await body(c));
        const actorId = c.get("user").id;
        const id = await database.transaction(async (tx) => {
            const saved = await saveFeedItem(tx, input, { id: existing, actorId, now: now() });
            await admin.record(tx, actorId, existing ? "feed.update" : "feed.create", { id: saved }, { kind: input.kind, title: input.title });
            return saved;
        });
        return (await admin.feed({ id, limit: 1 })).items[0]!;
    };
    routes.post("/v1/admin/feed", bodyLimit({ maxSize: 16 * 1024 }), async (c) => c.json(await saveFeed(c), 201));
    routes.put("/v1/admin/feed/:id", bodyLimit({ maxSize: 16 * 1024 }), async (c) => c.json(await saveFeed(c, c.req.param("id"))));

    routes.delete("/v1/admin/feed/:id", async (c) => {
        need(c, "feed");
        const id = c.req.param("id");
        await database.transaction(async (tx) => {
            const [removed] = (await tx.query("DELETE FROM feed_items WHERE id = $1 RETURNING kind, title", [id])).rows;
            if (!removed) throw new ApiError("NOT_FOUND");
            await admin.record(tx, c.get("user").id, "feed.remove", { id }, { kind: removed.kind, title: removed.title });
        });
        return c.json({ ok: true });
    });

    routes.get("/v1/admin/feed/drafts", async (c) => c.json(await admin.feedDrafts({ cursor: c.req.query("cursor"), limit: pageLimit(c) })));

    routes.post("/v1/admin/feed/drafts/:id/publish", bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
        need(c, "feed");
        const review = feedDraftReviewSchema.parse(await body(c));
        const actorId = c.get("user").id;
        await database.transaction(async (tx) => {
            for (const { id, title } of await publishFeedDraft(tx, c.req.param("id"), review, { actorId, now: now() })) {
                await admin.record(tx, actorId, "feed.create", { id }, { kind: review.kind, title });
            }
        });
        return c.json({ ok: true });
    });

    routes.delete("/v1/admin/feed/drafts/:id", async (c) => {
        need(c, "feed");
        const id = c.req.param("id"), actorId = c.get("user").id;
        await database.transaction(async (tx) => {
            const draft = await reviewFeedDraft(tx, id, "discarded", { actorId, now: now() });
            await admin.record(tx, actorId, "feed.discard", { id }, { kind: draft.kind, title: Object.values(draft.texts)[0]?.title });
        });
        return c.json({ ok: true });
    });

    // ── Providers ────────────────────────────────────────────────────────────
    // Keys saved here stand in for the setting of the same name, and a model's order here replaces settings' (provider-settings.ts).
    // Every API server follows within seconds (catalog.refresh). Keys are never sent back, nor written to the staff log.

    const keyNames = () => new Set(providers.known.map((provider) => provider.keyName).filter(Boolean));

    /** The providers settings define, their keys (where each comes from, never the key) and each media model's order. */
    const providersView = async (): Promise<AdminProviders> => {
        await catalog.refresh({ force: true });
        const [savedKeys, savedRoutes] = await Promise.all([providerSettings.savedKeys(), providerSettings.savedRoutes()]);
        const keyRows = new Map(savedKeys.map((row) => [row.name, row]));
        const routeRows = new Map(savedRoutes.map((row) => [row.modelId, row]));
        const live = catalog.adapters();
        const known = new Map(providers.known.map((provider) => [provider.name, provider]));
        const list = [...new Set([...known.keys(), ...Object.keys(live)])].sort().map((name): AdminProvider => {
            const slot = known.get(name);
            const adapter = live[name];
            return {
                name, protocol: slot?.protocol ?? (adapter?.mode === "mock" ? "mock" : "custom"),
                ...(slot?.baseUrl ? { baseUrl: slot.baseUrl } : {}), ...(slot?.keyName ? { keyName: slot.keyName } : {}),
                mode: adapter ? (adapter.mode === "mock" ? "mock" : "live") : "off", kinds: [...(adapter?.kinds ?? [])],
            };
        });
        // A key saved for a provider settings no longer define still shows, so staff can remove it.
        const keys = [...new Set([...keyNames(), ...keyRows.keys()])].sort().map((name): AdminProviderKey => {
            const saved = keyRows.get(name);
            const inSettings = providers.known.some((provider) => provider.keyName === name && provider.keyInSettings);
            return {
                name, providers: providers.known.filter((provider) => provider.keyName === name).map((provider) => provider.name),
                source: saved ? "portal" : inSettings ? "settings" : "none", inSettings,
                ...(saved ? { hint: saved.hint || undefined, updatedAt: saved.updatedAt, updatedBy: saved.updatedBy, updatedByEmail: saved.updatedByEmail } : {}),
            };
        });
        const models = catalog.models.filter((model) => model.kind !== "text").map((model): AdminModelRoutes => {
            const serving = new Set(catalog.servingRoutes(model.id).map((route) => route.provider));
            const fromPortal = catalog.routesFromPortal(model.id);
            const saved = fromPortal ? routeRows.get(model.id) : undefined;
            return {
                modelId: model.id, displayName: model.displayName, kind: model.kind, enabled: model.enabled,
                routes: catalog.routes(model.id).map((route) => ({
                    provider: route.provider, providerModel: route.providerModel, serving: serving.has(route.provider),
                    params: Boolean(route.params && Object.keys(route.params).length),
                })),
                settingsRoutes: catalog.settingsRoutes(model.id).map(({ provider, providerModel }) => ({ provider, providerModel })),
                source: fromPortal ? "portal" : "settings",
                ...(saved ? { updatedAt: saved.updatedAt, updatedBy: saved.updatedBy, updatedByEmail: saved.updatedByEmail } : {}),
            };
        });
        return { keysEditable: providerSettings.keysEditable, failover: config.providerFailover, providers: list, keys, models };
    };

    routes.get("/v1/admin/providers", async (c) => c.json(await providersView()));

    /** Saves a key for one of settings' key names (MINIMAX_API_KEY…); it wins over the setting until removed here. */
    routes.put("/v1/admin/provider-keys/:name", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
        need(c, "providers");
        const name = c.req.param("name");
        if (!keyNames().has(name)) throw new ApiError("NOT_FOUND");
        if (!providerSettings.keysEditable) throw new ApiError("NOT_IMPLEMENTED");
        const { key } = adminProviderKeyInputSchema.parse(await body(c));
        const replaced = (await providerSettings.savedKeys()).some((row) => row.name === name);
        await database.transaction(async (tx) => {
            const hint = await providerSettings.saveKey(tx, name, key, c.get("user").id);
            await admin.record(tx, c.get("user").id, "provider.key", { id: name }, {
                name, ...(hint ? { hint } : {}), replaced, providers: providers.known.filter((provider) => provider.keyName === name).map((provider) => provider.name),
            });
        });
        return c.json(await providersView());
    });

    /** Removes the key saved here, so the setting's (if any) is used again. */
    routes.delete("/v1/admin/provider-keys/:name", async (c) => {
        need(c, "providers");
        const name = c.req.param("name");
        await database.transaction(async (tx) => {
            if (!await providerSettings.removeKey(tx, name)) throw new ApiError("NOT_FOUND");
            await admin.record(tx, c.get("user").id, "provider.keyRemove", { id: name }, { name });
        });
        return c.json(await providersView());
    });

    /** Sets a media model's providers in order: the first set up serves new jobs, the next take over tasks it can't do. */
    routes.put("/v1/admin/model-routes/:id", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
        need(c, "providers");
        const id = c.req.param("id");
        const model = catalog.get(id);
        if (!model || model.kind === "text") throw new ApiError("NOT_FOUND");
        const input = adminModelRoutesInputSchema.parse(await body(c));
        const live = catalog.adapters();
        const known = new Set([...providers.known.map((provider) => provider.name), ...Object.keys(live)]);
        const issues = input.routes.flatMap(({ provider }) => !known.has(provider) ? ["unknown_provider"]
            : live[provider] && !live[provider]!.kinds.includes(model.kind as never) ? ["wrong_kind"] : []);
        if (issues.length) throw new ApiError("VALIDATION_FAILED", { routes: [...new Set(issues)] });
        const previous = catalog.routes(id).map(({ provider, providerModel }) => ({ provider, providerModel }));
        await database.transaction(async (tx) => {
            await providerSettings.saveRoutes(tx, id, input.routes, c.get("user").id);
            await admin.record(tx, c.get("user").id, "model.routes", { id }, { modelId: id, routes: input.routes, previous });
        });
        return c.json(await providersView());
    });

    /** Puts a model back on the order settings give it. */
    routes.delete("/v1/admin/model-routes/:id", async (c) => {
        need(c, "providers");
        const id = c.req.param("id");
        const previous = catalog.routes(id).map(({ provider, providerModel }) => ({ provider, providerModel }));
        await database.transaction(async (tx) => {
            if (!await providerSettings.removeRoutes(tx, id)) throw new ApiError("NOT_FOUND");
            await admin.record(tx, c.get("user").id, "model.routesReset", { id }, { modelId: id, previous });
        });
        return c.json(await providersView());
    });

    // ── System ───────────────────────────────────────────────────────────────

    routes.put("/v1/admin/models/:id/:state", async (c) => {
        need(c, "models");
        const id = c.req.param("id");
        const enabled = oneOf(["enable", "disable"] as const, c.req.param("state"), "state") === "enable";
        if (!catalog.configured(id)) throw new ApiError("MODEL_UNAVAILABLE");
        await database.transaction(async (tx) => {
            await tx.query(enabled ? "DELETE FROM disabled_models WHERE id = $1" : "INSERT INTO disabled_models (id) VALUES ($1) ON CONFLICT DO NOTHING", [id]);
            await admin.record(tx, c.get("user").id, "model.toggle", { id }, { modelId: id, enabled });
        });
        await catalog.refresh({ force: true });
        return c.json({ enabled });
    });

    routes.get("/v1/admin/system", async (c) => {
        const storage = baseBlobStore(blobs);
        const started = performance.now();
        await database.query("SELECT 1");
        const databaseMs = Math.round(performance.now() - started);
        await catalog.refresh({ force: true });
        const [queue, health, metrics, bucketReachable, spend, fileCleanup] = await Promise.all([
            admin.queue(),
            // A task that moved to the model's next route (provider failover) counts as a failed request of the provider it left.
            database.query(`WITH calls AS (
                SELECT provider, status, finished_at AS at_time, EXTRACT(EPOCH FROM (finished_at - created_at)) * 1000 AS duration
                FROM jobs WHERE finished_at >= $1::timestamptz - interval '24 hours'
                UNION ALL SELECT provider, status, created_at, duration_ms FROM text_requests WHERE created_at >= $1::timestamptz - interval '24 hours'
                UNION ALL SELECT f->>'provider', 'failed_over', (f->>'at')::timestamptz, NULL
                FROM job_tasks t CROSS JOIN LATERAL jsonb_array_elements(t.failovers) f
                WHERE t.failovers IS NOT NULL AND t.updated_at >= $1::timestamptz - interval '24 hours'
            ) SELECT provider, hours, COUNT(*) AS requests, COUNT(*) FILTER (WHERE status IN ('failed', 'failed_over')) AS failed,
                COUNT(*) FILTER (WHERE status = 'failed_over') AS failed_over,
                percentile_cont(0.95) WITHIN GROUP (ORDER BY duration) AS p95
                FROM calls CROSS JOIN (VALUES (1),(24)) windows(hours)
                WHERE status IN ('failed','succeeded','failed_over') AND at_time BETWEEN $1::timestamptz - hours * interval '1 hour' AND $1
                GROUP BY provider, hours ORDER BY provider, hours`, [iso(now())]),
            database.query(`SELECT (SELECT COUNT(*) FROM jobs WHERE error_code='RENDER_FAILED' AND finished_at >= $1::timestamptz - interval '24 hours') AS failures,
                (SELECT MIN(created_at) FROM jobs WHERE status='queued') AS queued`, [iso(now())]),
            storage instanceof S3BlobStore ? storage.reachable().catch(() => false) : undefined,
            spendCheck(database, now(), config.spendAlerts),
            store.blobCleanupBacklog(now()),
        ]);
        const system: AdminSystem = {
            auth: config.auth.mode,
            production: config.production,
            storage: storage instanceof S3BlobStore ? "bucket" : storage instanceof LocalBlobStore ? "disk" : "memory",
            renders: services.jobs.rendersAvailable,
            payments: { web: billing.info().enabled, store: storeBilling.info().enabled },
            models: catalog.models.map((model) => ({ ...model, configured: catalog.configured(model.id) })),
            queue, databaseMs, bucketReachable, waitingClients: database.waitingClients ?? 0,
            workerAt: services.runner.lastPassAt === undefined ? undefined : iso(services.runner.lastPassAt),
            renderFailures: num(metrics.rows[0].failures), mediaModeration: services.mediaModeration, fileCleanup,
            queueLagMs: metrics.rows[0].queued ? Math.max(0, now() - Date.parse(time(metrics.rows[0].queued))) : 0,
            providers: health.rows.map((r) => ({
                provider: String(r.provider), hours: num(r.hours), requests: num(r.requests), failed: num(r.failed), failedOver: num(r.failed_over),
                ...(r.p95 === null || r.p95 === undefined ? {} : { p95Ms: Math.round(num(r.p95)) }),
            })),
            spend: { ...spend, ...config.spendAlerts },
            limits: { signupCredits: config.signupCredits, maxActiveJobsPerUser: config.maxActiveJobsPerUser, maxActiveTextPerUser: config.maxActiveTextPerUser },
        };
        return c.json(system);
    });
}
