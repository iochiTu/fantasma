import { randomUUID } from "node:crypto";
import type { ApiErrorCode, ProductionPlan, ProductionStatus, ProductionStep, ProductionWait } from "@fantasmai/contracts";
import type { Database, Row, Sql } from "./db";

/** One part of a video as the runner makes it: the jobs tried for it, and how it ended. */
export type ProductionPart = {
    jobs: string[];
    /** Names each new try's job, so that repeating a start doesn't pay twice. */
    tries: number;
    /** The one more try after a failure was used. */
    retried?: true;
    /** The last failed job that was dealt with. */
    seen?: string;
    done?: true;
    gaveUp?: ApiErrorCode;
};

/** What the runner remembers between passes (productions.state). */
export type ProductionState = {
    /** How often it was started. It is part of every job's idempotency key, so starting again tries again. */
    run: number;
    /** Credits its script cost before it was started; counted in the first start's limit. */
    draftCredits: number;
    draftCounted?: boolean;
    /** What it had been charged when this plan was first started: the limit is counted from there. Unset until then. */
    base?: number;
    parts: Record<string, ProductionPart>;
    /** Shots whose description was written again after the safety check refused it, each at most once a run. */
    reworded: string[];
    /** The clips were matched to the credits left, once the voices' real lengths were known. */
    clipsSettled?: boolean;
    /** The user has seen the pictures and wants the clips. */
    approved?: boolean;
    /** Until when the user's computer may join it before the server does. */
    joinBy?: number;
    /** The user's computer joined it: its length there. */
    joinedSec?: number;
    warnings: string[];
    /** Passes in a row that broke. */
    broken?: number;
};

export type ProductionRow = {
    id: string; userId: string; apiKeyId?: string; storyId: string; plan: ProductionPlan; status: ProductionStatus; step: ProductionStep; state: ProductionState;
    creditLimit?: number; waitingFor?: ProductionWait; errorCode?: ApiErrorCode; createdAt: string; updatedAt: string; finishedAt?: string;
};

const json = <T>(value: unknown): T => (typeof value === "string" ? JSON.parse(value) : value) as T;
const time = (value: unknown) => new Date(value as string | Date).toISOString();
const opt = <T>(value: unknown): T | undefined => (value === null || value === undefined ? undefined : value as T);

const toProduction = (row: Row): ProductionRow => ({
    id: String(row.id), userId: String(row.user_id), apiKeyId: opt(row.api_key_id), storyId: String(row.story_id), plan: json(row.plan), status: row.status as ProductionStatus,
    step: row.step as ProductionStep, state: json(row.state), creditLimit: row.credit_limit === null ? undefined : Number(row.credit_limit),
    waitingFor: opt(row.waiting_for), errorCode: opt(row.error_code), createdAt: time(row.created_at), updatedAt: time(row.updated_at), finishedAt: row.finished_at ? time(row.finished_at) : undefined,
});

/** The `productions` table (productions.ts). Whether one may still hold credits is checked in Store, with the holds. */
export class ProductionStore {
    constructor(private readonly db: Database, private readonly now: () => number) {}

    private at(): string {
        return new Date(this.now()).toISOString();
    }

    private async one(sql: Sql, text: string, ...params: unknown[]): Promise<ProductionRow | undefined> {
        const row = (await sql.query(text, params)).rows[0];
        return row ? toProduction(row) : undefined;
    }

    /** A change that decides whether credits may be held: it waits for holds being made, and they for it (Store.productionAllows). */
    private locked<T>(userId: string, change: (tx: Sql) => Promise<T>): Promise<T> {
        return this.db.transaction(async (tx) => {
            await tx.query("SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE", [userId]);
            return change(tx);
        });
    }

    async create(input: Pick<ProductionRow, "userId" | "apiKeyId" | "storyId" | "plan" | "state">): Promise<ProductionRow> {
        return (await this.one(this.db, `INSERT INTO productions (id, user_id, api_key_id, story_id, plan, status, step, state, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5::jsonb, 'planned', 'planned', $6::jsonb, $7, $7) RETURNING *`,
        `pv_${randomUUID()}`, input.userId, input.apiKeyId ?? null, input.storyId, JSON.stringify(input.plan), JSON.stringify(input.state), this.at()))!;
    }

    async get(userId: string, id: string): Promise<ProductionRow | undefined> {
        return this.one(this.db, "SELECT * FROM productions WHERE id = $1 AND user_id = $2", id, userId);
    }

    /** The last video planned from a story. */
    async ofStory(userId: string, storyId: string): Promise<ProductionRow | undefined> {
        return this.one(this.db, "SELECT * FROM productions WHERE user_id = $1 AND story_id = $2 ORDER BY updated_at DESC, id LIMIT 1", userId, storyId);
    }

    async latest(userId: string, limit: number): Promise<ProductionRow[]> {
        return (await this.db.query("SELECT * FROM productions WHERE user_id = $1 ORDER BY updated_at DESC, id LIMIT $2", [userId, limit])).rows.map(toProduction);
    }

    /** Puts a new plan on one that isn't running: it then waits to be started. */
    async replan(userId: string, id: string, plan: ProductionPlan, state: ProductionState): Promise<ProductionRow | undefined> {
        return this.one(this.db, `UPDATE productions SET plan = $3::jsonb, state = $4::jsonb, status = 'planned', step = 'planned', waiting_for = NULL, error_code = NULL, finished_at = NULL, updated_at = $5
            WHERE id = $1 AND user_id = $2 AND status <> 'running' RETURNING *`, id, userId, JSON.stringify(plan), JSON.stringify(state), this.at());
    }

    /** Sets it running with its limit. Undefined when it is running already: two starts at once count as one. */
    async start(userId: string, id: string, { plan, state, creditLimit, apiKeyId }: Pick<ProductionRow, "plan" | "state" | "apiKeyId"> & { creditLimit: number }): Promise<ProductionRow | undefined> {
        return this.locked(userId, (tx) => this.one(tx, `UPDATE productions SET plan = $3::jsonb, state = $4::jsonb, credit_limit = $5, api_key_id = $6, status = 'running', step = 'cast', waiting_for = NULL,
                error_code = NULL, lease = NULL, lease_until = 0, finished_at = NULL, updated_at = $7
            WHERE id = $1 AND user_id = $2 AND status <> 'running' RETURNING *`, id, userId, JSON.stringify(plan), JSON.stringify(state), creditLimit, apiKeyId ?? null, this.at()));
    }

    /** Stops one that hasn't finished. Nothing can be started for it afterwards. */
    async stop(userId: string, id: string): Promise<ProductionRow | undefined> {
        return this.locked(userId, (tx) => this.one(tx, `UPDATE productions SET status = 'stopped', waiting_for = NULL, lease = NULL, lease_until = 0, finished_at = $3, updated_at = $3
            WHERE id = $1 AND user_id = $2 AND status IN ('planned', 'running', 'waiting') RETURNING *`, id, userId, this.at()));
    }

    /** The user's computer joined the video: it is done, whoever was working on it. */
    async joined(userId: string, id: string, state: ProductionState): Promise<ProductionRow | undefined> {
        return this.locked(userId, (tx) => this.one(tx, `UPDATE productions SET status = 'done', step = 'done', state = $3::jsonb, waiting_for = NULL, lease = NULL, lease_until = 0, finished_at = $4, updated_at = $4
            WHERE id = $1 AND user_id = $2 AND step = 'render' AND status IN ('running', 'waiting') RETURNING *`, id, userId, JSON.stringify(state), this.at()));
    }

    /** The user's computer is joining it now: the server waits until `until`. Undefined when it is no longer waiting for that computer. */
    async keepForComputer(userId: string, id: string, until: number): Promise<ProductionRow | undefined> {
        return this.one(this.db, `UPDATE productions SET state = jsonb_set(state, '{joinBy}', to_jsonb($3::bigint)), updated_at = $4
            WHERE id = $1 AND user_id = $2 AND step = 'render' AND status = 'running' AND NOT (state->'parts' ? 'render:video') RETURNING *`, id, userId, until, this.at());
    }

    async runningIds(): Promise<string[]> {
        return (await this.db.query("SELECT id FROM productions WHERE status = 'running' AND lease_until <= $1 ORDER BY updated_at LIMIT 500", [this.now()])).rows.map((row) => String(row.id));
    }

    /** Takes one to work on; nobody else gets it until the lease ends. */
    async claim(id: string, lease: string, ms: number): Promise<ProductionRow | undefined> {
        return this.one(this.db, "UPDATE productions SET lease = $2, lease_until = $3 WHERE id = $1 AND status = 'running' AND lease_until <= $4 RETURNING *", id, lease, this.now() + ms, this.now());
    }

    /** Saves what the holder of the lease did, and keeps the lease. False once it isn't its any more: the user stopped it, say. */
    async save(row: ProductionRow, lease: string, ms: number): Promise<boolean> {
        const finished = row.status === "running" || row.status === "waiting" ? null : this.at();
        const { rowCount } = await this.db.query(`UPDATE productions SET plan = $3::jsonb, state = $4::jsonb, status = $5, step = $6, waiting_for = $7, error_code = $8, lease_until = $9, updated_at = $10, finished_at = $11
            WHERE id = $1 AND lease = $2 AND status = 'running'`,
        [row.id, lease, JSON.stringify(row.plan), JSON.stringify(row.state), row.status, row.step, row.waitingFor ?? null, row.errorCode ?? null, this.now() + ms, this.at(), finished]);
        return rowCount > 0;
    }

    async release(id: string, lease: string): Promise<void> {
        await this.db.query("UPDATE productions SET lease = NULL, lease_until = 0 WHERE id = $1 AND lease = $2", [id, lease]);
    }

    /** Its jobs that haven't finished. */
    async openJobs(id: string): Promise<string[]> {
        return (await this.db.query("SELECT id FROM jobs WHERE production_id = $1 AND status IN ('queued', 'running')", [id])).rows.map((row) => String(row.id));
    }
}
