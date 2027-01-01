import { randomUUID } from "node:crypto";
import type { ApiErrorCode, ProductionPlan, ProductionStatus, ProductionStep, ProductionWait, ProductionWarning, StoryOutlineDraft, StoryShotsDraft, VideoMarks } from "@fantasmai/contracts";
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

/** A script our text model is still writing: what was asked for, and what there is of it, so that a server that takes over doesn't pay for it again. */
export type ProductionWriting = {
    /** The request of plan_video, as it was read (productions.ts). */
    request: Record<string, unknown>;
    /** Names the request, so that an assistant that asks again meanwhile is given this one. */
    same: string;
    locale: string;
    /** The rules for the shots, and what happens in this episode. */
    note: string;
    plot: string;
    /** The plan had a script already, which this one takes the place of. */
    again?: true;
    outline?: Omit<StoryOutlineDraft, "credits">;
    /** By scene. */
    shots: Record<string, StoryShotsDraft["shots"]>;
    /** Which part of the request was refused. */
    fields?: Record<string, string[]>;
};

/** What the runner remembers between passes (productions.state). */
export type ProductionState = {
    /** How often it was started. It is part of every job's idempotency key, so starting again tries again. */
    run: number;
    /** Until its script is written. One that failed or was stopped before that keeps it, to go on. */
    writing?: ProductionWriting;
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
    /** Those from before there were codes are sentences. */
    warnings: (ProductionWarning | string)[];
    /** The user's last yes: to how many credits, when, and through which key or app (none: in Fantasmai itself). */
    agreed?: { credits: number; at: string; keyId?: string };
    /** The last video that was finished. It stays while another version is planned or made. */
    finished?: { jobId?: string; joinedSec?: number };
    /** Passes in a row that broke. */
    broken?: number;
};

export type ProductionRow = {
    id: string; userId: string; apiKeyId?: string; storyId: string; plan: ProductionPlan; status: ProductionStatus; step: ProductionStep; state: ProductionState;
    creditLimit?: number; waitingFor?: ProductionWait; errorCode?: ApiErrorCode; createdAt: string; updatedAt: string; finishedAt?: string;
    /** Who asked for it, whoever pays (`apiKeyId`). Unset: the user, in Fantasmai itself. */
    madeByKeyId?: string; marks: VideoMarks;
};

const json = <T>(value: unknown): T => (typeof value === "string" ? JSON.parse(value) : value) as T;
const time = (value: unknown) => new Date(value as string | Date).toISOString();
const opt = <T>(value: unknown): T | undefined => (value === null || value === undefined ? undefined : value as T);

const toProduction = (row: Row): ProductionRow => ({
    id: String(row.id), userId: String(row.user_id), apiKeyId: opt(row.api_key_id), storyId: String(row.story_id), plan: json(row.plan), status: row.status as ProductionStatus,
    step: row.step as ProductionStep, state: json(row.state), creditLimit: row.credit_limit === null ? undefined : Number(row.credit_limit),
    waitingFor: opt(row.waiting_for), errorCode: opt(row.error_code), createdAt: time(row.created_at), updatedAt: time(row.updated_at), finishedAt: row.finished_at ? time(row.finished_at) : undefined,
    madeByKeyId: opt(row.made_by_key_id), marks: json(row.marks),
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

    /** Undefined when the user's request of this key has a video already (ofRequest). */
    async create({ status = "planned", ...input }: Pick<ProductionRow, "userId" | "apiKeyId" | "storyId" | "plan" | "state"> & { status?: "planned" | "writing"; requestKey?: string }): Promise<ProductionRow | undefined> {
        return this.one(this.db, `INSERT INTO productions (id, user_id, api_key_id, made_by_key_id, story_id, plan, status, step, state, request_key, created_at, updated_at)
            VALUES ($1, $2, $3, $3, $4, $5::jsonb, $6, 'planned', $7::jsonb, $8, $9, $9) ON CONFLICT (user_id, request_key) WHERE request_key IS NOT NULL DO NOTHING RETURNING *`,
        `pv_${randomUUID()}`, input.userId, input.apiKeyId ?? null, input.storyId, JSON.stringify(input.plan), status, JSON.stringify(input.state), input.requestKey ?? null, this.at());
    }

    async ofRequest(userId: string, requestKey: string): Promise<ProductionRow | undefined> {
        return this.one(this.db, "SELECT * FROM productions WHERE user_id = $1 AND request_key = $2", userId, requestKey);
    }

    /** The user's videos whose script is being written now. */
    async writing(userId: string): Promise<ProductionRow[]> {
        return (await this.db.query("SELECT * FROM productions WHERE user_id = $1 AND status = 'writing' ORDER BY created_at", [userId])).rows.map(toProduction);
    }

    /** Has a script that failed or was stopped written after all, from where it was. */
    async writeAgain(userId: string, id: string): Promise<ProductionRow | undefined> {
        return this.one(this.db, `UPDATE productions SET status = 'writing', error_code = NULL, lease = NULL, lease_until = 0, finished_at = NULL, updated_at = $3
            WHERE id = $1 AND user_id = $2 AND status IN ('failed', 'stopped') AND state ? 'writing' RETURNING *`, id, userId, this.at());
    }

    /** Has the script of a plan written anew: `state` says how. Undefined once it is no longer a plan. */
    async rewrite(userId: string, id: string, plan: ProductionPlan, state: ProductionState): Promise<ProductionRow | undefined> {
        return this.one(this.db, `UPDATE productions SET plan = $3::jsonb, state = $4::jsonb, status = 'writing', error_code = NULL, lease = NULL, lease_until = 0, updated_at = $5
            WHERE id = $1 AND user_id = $2 AND status = 'planned' RETURNING *`, id, userId, JSON.stringify(plan), JSON.stringify(state), this.at());
    }

    /** What is said in the user's last finished videos, except this one and its other versions. */
    async said(userId: string, { storyId, first }: { storyId: string; first: string }, limit = 30): Promise<{ id: string; storyId: string; title: string; words: string }[]> {
        const { rows } = await this.db.query(`SELECT p.id, p.story_id, s.title, (SELECT string_agg(concat_ws(' ', sh.voiceover, sh.dialogue), ' ' ORDER BY sc.position, sh.position)
                FROM story_shots sh JOIN story_scenes sc ON sc.id = sh.scene_id WHERE sh.story_id = p.story_id) AS words
            FROM productions p JOIN stories s ON s.id = p.story_id
            WHERE p.user_id = $1 AND p.status = 'done' AND p.story_id <> $2 AND p.id <> $3 AND COALESCE(p.plan->>'versionOf', '') <> $3 ORDER BY p.finished_at DESC, p.id LIMIT $4`, [userId, storyId, first, limit]);
        return rows.map((row) => ({ id: String(row.id), storyId: String(row.story_id), title: String(row.title), words: String(row.words ?? "") }));
    }

    /** The videos being made or written that a key or app pays for. */
    async openOfKey(userId: string, apiKeyId: string): Promise<ProductionRow[]> {
        return (await this.db.query("SELECT * FROM productions WHERE user_id = $1 AND api_key_id = $2 AND status IN ('running', 'writing')", [userId, apiKeyId])).rows.map(toProduction);
    }

    /** How many videos were asked for through each key or app. */
    async countsByKey(userId: string): Promise<Map<string, number>> {
        const { rows } = await this.db.query("SELECT made_by_key_id AS key, count(*) AS n FROM productions WHERE user_id = $1 AND made_by_key_id IS NOT NULL GROUP BY made_by_key_id", [userId]);
        return new Map(rows.map((row) => [String(row.key), Number(row.n)]));
    }

    /** What the user noted about it. It isn't work on the video: its state stays. */
    async mark(userId: string, id: string, marks: VideoMarks): Promise<ProductionRow | undefined> {
        return this.one(this.db, "UPDATE productions SET marks = marks || $3::jsonb, updated_at = $4 WHERE id = $1 AND user_id = $2 RETURNING *", id, userId, JSON.stringify(marks), this.at());
    }

    /** The recipe that was kept from it. Noted beside whatever else is happening to it. */
    async keptAs(userId: string, id: string, recipeId: string): Promise<void> {
        await this.db.query("UPDATE productions SET plan = jsonb_set(plan, '{keptAs}', to_jsonb($3::text)), updated_at = $4 WHERE id = $1 AND user_id = $2", [id, userId, recipeId, this.at()]);
    }

    async delete(userId: string, id: string): Promise<boolean> {
        return (await this.db.query("DELETE FROM productions WHERE id = $1 AND user_id = $2", [id, userId])).rowCount > 0;
    }

    /** What our text model's scripts usually cost: the middle one of the last 50 that cost something. */
    async usualDraftCredits(): Promise<number | undefined> {
        const { rows: [row] } = await this.db.query(`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY credits) AS middle, count(*) AS n FROM (
            SELECT (state->>'draftCredits')::float8 AS credits FROM productions WHERE status <> 'writing' AND NOT (state ? 'writing') AND NOT (plan ? 'versionOf') AND (state->>'draftCredits')::float8 > 0 ORDER BY created_at DESC LIMIT 50) last`, []);
        return row && Number(row.n) >= 5 ? Math.ceil(Number(row.middle)) : undefined;
    }

    /** What keys and connected apps are called, also those the user has disconnected since. */
    async keyNames(userId: string, ids: (string | undefined)[]): Promise<Map<string, string>> {
        const { rows } = await this.db.query("SELECT id, name FROM api_keys WHERE user_id = $1 AND id = ANY($2::text[])", [userId, ids.filter(Boolean)]);
        return new Map(rows.map((row) => [String(row.id), String(row.name)]));
    }

    async get(userId: string, id: string): Promise<ProductionRow | undefined> {
        return this.one(this.db, "SELECT * FROM productions WHERE id = $1 AND user_id = $2", id, userId);
    }

    /** The last video planned from a story. */
    async ofStory(userId: string, storyId: string): Promise<ProductionRow | undefined> {
        return this.one(this.db, "SELECT * FROM productions WHERE user_id = $1 AND story_id = $2 ORDER BY updated_at DESC, id LIMIT 1", userId, storyId);
    }

    /** Every version of a video there is, the first one's included, in order. */
    async versions(userId: string, first: string): Promise<ProductionRow[]> {
        const rows = (await this.db.query("SELECT * FROM productions WHERE user_id = $1 AND (id = $2 OR plan->>'versionOf' = $2)", [userId, first])).rows.map(toProduction);
        return rows.sort((a, b) => (a.plan.versionNumber ?? 1) - (b.plan.versionNumber ?? 1) || a.createdAt.localeCompare(b.createdAt));
    }

    async latest(userId: string, limit: number): Promise<ProductionRow[]> {
        return (await this.db.query("SELECT * FROM productions WHERE user_id = $1 ORDER BY updated_at DESC, id LIMIT $2", [userId, limit])).rows.map(toProduction);
    }

    /** Puts a new plan on one that isn't running: it then waits to be started. */
    async replan(userId: string, id: string, plan: ProductionPlan, state: ProductionState): Promise<ProductionRow | undefined> {
        return this.one(this.db, `UPDATE productions SET plan = $3::jsonb, state = $4::jsonb, status = 'planned', step = 'planned', waiting_for = NULL, error_code = NULL, finished_at = NULL, updated_at = $5
            WHERE id = $1 AND user_id = $2 AND status NOT IN ('running', 'writing') RETURNING *`, id, userId, JSON.stringify(plan), JSON.stringify(state), this.at());
    }

    /** Sets it running with its limit. Undefined when it is running already: two starts at once count as one. */
    async start(userId: string, id: string, { plan, state, creditLimit, apiKeyId }: Pick<ProductionRow, "plan" | "state" | "apiKeyId"> & { creditLimit: number }): Promise<ProductionRow | undefined> {
        return this.locked(userId, (tx) => this.one(tx, `UPDATE productions SET plan = $3::jsonb, state = $4::jsonb, credit_limit = $5, api_key_id = $6, status = 'running', step = 'cast', waiting_for = NULL,
                error_code = NULL, lease = NULL, lease_until = 0, finished_at = NULL, updated_at = $7
            WHERE id = $1 AND user_id = $2 AND status NOT IN ('running', 'writing') RETURNING *`, id, userId, JSON.stringify(plan), JSON.stringify(state), creditLimit, apiKeyId ?? null, this.at()));
    }

    /** Stops one that hasn't finished. Nothing can be started for it afterwards. */
    async stop(userId: string, id: string): Promise<ProductionRow | undefined> {
        return this.locked(userId, (tx) => this.one(tx, `UPDATE productions SET status = 'stopped', waiting_for = NULL, lease = NULL, lease_until = 0, finished_at = $3, updated_at = $3
            WHERE id = $1 AND user_id = $2 AND status IN ('writing', 'planned', 'running', 'waiting') RETURNING *`, id, userId, this.at()));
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

    /** Those nobody is working on now. */
    async open(): Promise<{ id: string; writing: boolean }[]> {
        return (await this.db.query("SELECT id, status FROM productions WHERE status IN ('running', 'writing') AND lease_until <= $1 ORDER BY updated_at LIMIT 500", [this.now()])).rows
            .map((row) => ({ id: String(row.id), writing: row.status === "writing" }));
    }

    /** Takes one to work on; nobody else gets it until the lease ends. */
    async claim(id: string, lease: string, ms: number): Promise<ProductionRow | undefined> {
        return this.one(this.db, "UPDATE productions SET lease = $2, lease_until = $3 WHERE id = $1 AND status IN ('running', 'writing') AND lease_until <= $4 RETURNING *", id, lease, this.now() + ms, this.now());
    }

    /** Keeps the lease during one long request. */
    async renew(id: string, lease: string, ms: number): Promise<void> {
        await this.db.query("UPDATE productions SET lease_until = $3 WHERE id = $1 AND lease = $2", [id, lease, this.now() + ms]);
    }

    /**
     * Saves what the holder of the lease did, and keeps the lease. False once it isn't its any more: the user stopped it, say.
     * updated_at moves only when something changed: whoever follows the video waits for that.
     */
    async save(row: ProductionRow, lease: string, ms: number): Promise<boolean> {
        const finished = ["done", "failed", "stopped"].includes(row.status) ? this.at() : null;
        const { rowCount } = await this.db.query(`UPDATE productions SET plan = $3::jsonb, state = $4::jsonb, status = $5, step = $6, waiting_for = $7, error_code = $8, lease_until = $9, finished_at = $11,
                updated_at = CASE WHEN plan = $3::jsonb AND state = $4::jsonb AND status = $5 AND step = $6 THEN updated_at ELSE $10::timestamptz END
            WHERE id = $1 AND lease = $2 AND status IN ('running', 'writing')`,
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
