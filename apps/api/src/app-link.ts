import { randomUUID } from "node:crypto";
import {
    appAddress, appAnswerSchema, estimateCredits, generationRequestSchema, madeAddress,
    type AppAnswer, type AppCommand, type AppCommandTool, type AppLinkState, type AppPage,
} from "@fantasmai/contracts";
import type { Catalog } from "./catalog";
import type { ApiConfig } from "./config";
import type { Database, Row } from "./db";
import { ApiError } from "./errors";
import { JobEvents } from "./events";

/**
 * Assistants working in the user's own open web app (AGENT_PLATFORM_PLAN.md, part 4). Canvases, Shorts, the web's stories and clips live only in the user's browser, so
 * a tool that touches it is a command: a row in `app_commands` that the browser last used claims, does and answers, while the tool
 * waits. Only a session may claim or answer. Everything is in the database, so the tool and the tab may be on different servers:
 * each looks every so often, and `commands` only makes it quicker when they are on the same one.
 */

/** A browser counts as open for this long after its stream last pinged (every PING_MS). */
export const LINK_FRESH_MS = 50_000;
export const PING_MS = 20_000;
/** How often a stream looks for commands made through another server. */
export const LOOK_MS = 2_000;
/** A tab that is there claims at once; one the browser has put to sleep doesn't. */
const CLAIM_MS = 12_000;
/** The tab's time to answer, and how long the tool waits for it: less than what assistants allow a call. */
const ANSWER_MS = 90_000;
const WAIT_MS = 52_000;
const KEEP_MS = 60 * 60_000;
/** Making a long story or many clips goes on for longer: so long may what it started still be charged to it. */
export const RUN_KEEP_MS = 6 * 60 * 60_000;
/** A browser not seen for this long is forgotten, so its answer becomes "turn it on" again. */
const FORGET_MS = 60 * 24 * 60 * 60_000;
const MOST_WAITING = 6;

export type NotOpen = { status: "not_open"; reason: "switched_off" | "closed" | "paused" | "asleep"; link: string; next: string };
export type AppReply = NotOpen | { status: "unanswered"; next: string } | { status: "answered"; origin?: string; result: Record<string, unknown>; picture?: AppAnswer["picture"] };

const NOT_OPEN_TEXT: Record<NotOpen["reason"], string> = {
    switched_off: "Nothing was done. The user hasn't let assistants use their browser yet. Give them the link: it opens Agents & API in the web app, where they turn on \"Let my assistants use this browser\". Then repeat this call.",
    closed: "Nothing was done. The web app isn't open in their browser. Give them the link and repeat this call once they have opened it; the tab only has to stay open.",
    paused: "Nothing was done. The user pressed Stop in the web app. Don't try again by yourself: ask what they want, and tell them \"Continue\" in the bar at the bottom of the web app lets you go on.",
    asleep: "Nothing was done. The web app's tab didn't answer; the browser may have put it to sleep. Ask the user to click that tab (or open the link), then repeat this call.",
};
const json = <T>(value: unknown): T => (typeof value === "string" ? JSON.parse(value) : value) as T;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Deps = { database: Database; catalog: Pick<Catalog, "get" | "refresh">; config: Pick<ApiConfig, "webUrl">; now: () => number; log: Pick<Console, "error"> };

export class AppLink {
    /** A command was made for this user (by link id), or answered (by command id). */
    readonly commands = new JobEvents();
    /** How long a tab has to say it is there. */
    claimMs = CLAIM_MS;

    constructor(private readonly deps: Deps) {}

    // ── The browser ──

    /** A tab answers for this browser from now on (its stream opened), or still does (a ping). */
    async connected(userId: string, linkId: string, stream: string, origin: string | undefined, first: boolean): Promise<void> {
        const now = this.deps.now();
        if (first) {
            await this.deps.database.query(`INSERT INTO app_links (user_id, id, origin, stream, seen_at, used_at) VALUES ($1, $2, $3, $4, $5, $5)
                ON CONFLICT (user_id, id) DO UPDATE SET origin = COALESCE(EXCLUDED.origin, app_links.origin), stream = EXCLUDED.stream, paused = FALSE, seen_at = EXCLUDED.seen_at`,
            [userId, linkId, origin ?? null, stream, now]);
            await this.deps.database.query("DELETE FROM app_links WHERE user_id = $1 AND seen_at < $2 AND used_at < $2", [userId, now - FORGET_MS]);
        } else await this.deps.database.query("UPDATE app_links SET seen_at = $4 WHERE user_id = $1 AND id = $2 AND stream = $3", [userId, linkId, stream, now]);
    }

    /** Its stream closed. Another tab of that browser may already have taken over: then nothing changes. */
    async disconnected(userId: string, linkId: string, stream: string): Promise<void> {
        await this.deps.database.query("UPDATE app_links SET stream = NULL, seen_at = 0 WHERE user_id = $1 AND id = $2 AND stream = $3", [userId, linkId, stream]);
    }

    async setState(userId: string, linkId: string, state: AppLinkState): Promise<void> {
        const { database, now } = this.deps;
        if (state === "off") await database.query("DELETE FROM app_links WHERE user_id = $1 AND id = $2", [userId, linkId]);
        else if (state === "paused") await database.query("UPDATE app_links SET paused = TRUE WHERE user_id = $1 AND id = $2", [userId, linkId]);
        else await database.query(`UPDATE app_links SET used_at = $3${state === "on" ? ", paused = FALSE" : ""} WHERE user_id = $1 AND id = $2`, [userId, linkId, now()]);
        if (state === "off" || state === "paused") {
            const answer = JSON.stringify({ problem: { issue: "stopped_by_user", field: "_" } });
            const { rows } = await database.query("UPDATE app_commands SET status = 'done', answer = $3::jsonb WHERE user_id = $1 AND link_id = $2 AND status = 'waiting' RETURNING id", [userId, linkId, answer]);
            for (const row of rows) this.commands.publish(userId, String(row.id));
        }
    }

    private async links(userId: string): Promise<{ id: string; origin?: string; paused: boolean; open: boolean }[]> {
        const { rows } = await this.deps.database.query("SELECT * FROM app_links WHERE user_id = $1 ORDER BY used_at DESC", [userId]);
        return rows.map((row) => ({
            id: String(row.id), origin: row.origin ? String(row.origin) : undefined, paused: Boolean(row.paused),
            open: row.stream !== null && !row.paused && Number(row.seen_at) > this.deps.now() - LINK_FRESH_MS,
        }));
    }

    async waiting(userId: string, linkId: string): Promise<string[]> {
        const { rows } = await this.deps.database.query("SELECT id FROM app_commands WHERE user_id = $1 AND link_id = $2 AND status = 'waiting' AND expires_at > $3 ORDER BY created_at, id", [userId, linkId, this.deps.now()]);
        return rows.map((row) => String(row.id));
    }

    async claim(userId: string, commandId: string, linkId: string): Promise<AppCommand> {
        const now = this.deps.now();
        const { rows: [row] } = await this.deps.database.query(`UPDATE app_commands SET status = 'running', expires_at = $4
            WHERE id = $1 AND user_id = $2 AND link_id = $3 AND status = 'waiting' AND expires_at > $5
            RETURNING id, tool, input, (SELECT name FROM api_keys WHERE api_keys.id = app_commands.api_key_id) AS key_name`, [commandId, userId, linkId, now + ANSWER_MS, now]);
        if (!row) throw new ApiError("NOT_FOUND");
        this.commands.publish(userId, commandId);
        return { id: String(row.id), tool: String(row.tool) as AppCommandTool, input: json(row.input), from: String(row.key_name ?? ""), answerWithinSec: ANSWER_MS / 1000 };
    }

    async answer(userId: string, commandId: string, input: unknown): Promise<void> {
        const { link, ...answer } = appAnswerSchema.parse(input);
        const { rowCount } = await this.deps.database.query("UPDATE app_commands SET status = 'done', answer = $4::jsonb WHERE id = $1 AND user_id = $2 AND link_id = $3 AND status = 'running'",
            [commandId, userId, link, JSON.stringify(answer)]);
        if (!rowCount) throw new ApiError("NOT_FOUND");
        this.commands.publish(userId, commandId);
    }

    // ── The assistant ──

    address(target: { page?: AppPage; project?: string } = {}, origin?: string): string {
        return appAddress(origin ?? this.deps.config.webUrl, target);
    }

    /** The page in the web app that shows a file, a job's results or a story made in the account. */
    made(id: string): string {
        return madeAddress(this.deps.config.webUrl, id);
    }

    private notOpen(reason: NotOpen["reason"], project?: string, origin?: string): NotOpen {
        return { status: "not_open", reason, link: this.address(reason === "switched_off" ? { page: "assistants" } : { project }, origin), next: NOT_OPEN_TEXT[reason] };
    }

    /** Asks the browser the user last worked in, and waits for its answer. A refusal by the tab is thrown as a VALIDATION_FAILED. */
    async ask(userId: string, tool: AppCommandTool, input: Record<string, unknown>, { apiKeyId }: { apiKeyId?: string } = {}): Promise<AppReply> {
        const { database, now } = this.deps;
        const project = typeof input.id === "string" ? input.id : undefined;
        const links = await this.links(userId);
        const link = links.find(({ open }) => open);
        if (!link) {
            const [last] = links;
            return this.notOpen(!last ? "switched_off" : last.paused ? "paused" : "closed", project, last?.origin);
        }
        const id = `ac_${randomUUID()}`, { claimMs } = this;
        const { rowCount } = await database.query(`INSERT INTO app_commands (id, user_id, api_key_id, link_id, tool, input, status, created_at, expires_at)
            SELECT $1, $2, $3, $4, $5, $6::jsonb, 'waiting', $7, $8 WHERE (SELECT COUNT(*) FROM app_commands WHERE user_id = $2 AND status IN ('waiting', 'running') AND expires_at > $7) < ${MOST_WAITING}`,
        [id, userId, apiKeyId ?? null, link.id, tool, JSON.stringify(input), now(), now() + claimMs]);
        if (!rowCount) throw new ApiError("RATE_LIMITED");
        this.commands.publish(userId, link.id);

        const started = Date.now();
        for (;;) {
            const row = await this.next(userId, id);
            if (row?.status === "done") {
                // Read once: what is on the user's canvas doesn't stay here.
                await database.query("UPDATE app_commands SET answer = NULL WHERE id = $1", [id]);
                const { result, problem, picture } = json<Omit<AppAnswer, "link">>(row.answer);
                if (problem) throw new ApiError("VALIDATION_FAILED", { [problem.field]: [problem.issue] });
                return { status: "answered", origin: link.origin, result: result ?? {}, picture };
            }
            const waited = Date.now() - started;
            if (row?.status === "waiting" && waited > claimMs) {
                // Taken back, unless the tab claims it at this very moment.
                const { rowCount: taken } = await database.query("DELETE FROM app_commands WHERE id = $1 AND status = 'waiting'", [id]);
                if (taken) return this.notOpen("asleep", project, link.origin);
            }
            if (!row || waited > WAIT_MS) {
                return { status: "unanswered", next: `The web app is still working on it, or lost it. Don't repeat the change: ${project ? `read_app_project with id "${project}"` : "list_app_projects"} shows what happened.` };
            }
        }
    }

    /** The command's row once something may have changed: when this server hears so, or after a moment. */
    private async next(userId: string, id: string): Promise<Row | undefined> {
        let heard = () => {};
        const change = new Promise<void>((resolve) => { heard = resolve; });
        const unsubscribe = this.commands.subscribe(userId, (changed) => { if (changed === id) heard(); });
        try {
            const read = async () => (await this.deps.database.query("SELECT status, answer FROM app_commands WHERE id = $1", [id])).rows[0];
            const before = await read();
            if (!before || before.status === "done") return before;
            await Promise.race([change, sleep(400)]);
            return await read();
        } finally { unsubscribe(); }
    }

    // ── Paying ──

    /** The price of a generation, charged as `charge` does. */
    async chargeGeneration(userId: string, commandId: string, request: unknown) {
        await this.deps.catalog.refresh();
        const parsed = generationRequestSchema.parse(request), model = this.deps.catalog.get(parsed.modelId);
        const credits = model?.enabled ? estimateCredits(model, parsed) : null;
        if (credits === null) throw new ApiError("MODEL_UNAVAILABLE");
        return this.charge(userId, commandId, credits);
    }

    /**
     * What a tab generates or renders for a command is charged to the assistant's key, within the key's cap and the `maxCredits` its user agreed
     * to: the tab names the command with each request. `release` gives the credits back to the command when nothing was started.
     */
    async charge(userId: string, commandId: string, credits: number): Promise<{ apiKeyId?: string; release: () => Promise<void> }> {
        const { database, now } = this.deps;
        const { rows: [row] } = await database.query(`UPDATE app_commands SET credits = credits + $3
            WHERE id = $1 AND user_id = $2 AND tool = 'run_app_project' AND status IN ('running', 'done') AND created_at > $4 AND credits + $3 <= COALESCE((input->>'maxCredits')::int, 0)
            RETURNING api_key_id`, [commandId, userId, credits, now() - RUN_KEEP_MS]);
        if (!row) throw new ApiError("VALIDATION_FAILED", { maxCredits: ["over_max_credits"] });
        return {
            apiKeyId: row.api_key_id ? String(row.api_key_id) : undefined,
            release: async () => { await database.query("UPDATE app_commands SET credits = credits - $2 WHERE id = $1", [commandId, credits]); },
        };
    }

    /** Removes what is over an hour old, or six for what may still be charged. Called every minute (cleanup.ts). */
    async sweep(): Promise<void> {
        await this.deps.database.query("DELETE FROM app_commands WHERE created_at < CASE WHEN tool = 'run_app_project' THEN $2::bigint ELSE $1::bigint END", [this.deps.now() - KEEP_MS, this.deps.now() - RUN_KEEP_MS]);
    }
}
