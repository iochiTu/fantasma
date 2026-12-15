import type { ApiConfig } from "./config";
import type { Sql } from "./db";

/**
 * Provider spend: what the providers report charging for jobs and text requests (provider_cost_microusd,
 * moderation included). An alert is a spend anomaly: the last 24 hours cost more than `ratio` times the
 * daily average of the 7 days before, and at least the floor (with no history, crossing the floor is
 * enough). It only reports (an error log line, which reaches Sentry when it's set up); it never stops work.
 */
export type SpendSettings = ApiConfig["spendAlerts"];

export type SpendCheck = {
    last24hMicrousd: number;
    /** The daily average over the 7 days before the last 24 hours. */
    dailyAverageMicrousd: number;
    anomalous: boolean;
};

const HOUR = 3_600_000;
/** How often the monitor looks, and how long it waits before repeating an alert that still holds. */
const CHECK_EVERY_MS = 15 * 60_000;
const REPEAT_AFTER_MS = 6 * HOUR;

export async function spendCheck(sql: Sql, now: number, settings: SpendSettings): Promise<SpendCheck> {
    const { rows: [row] } = await sql.query(`WITH costs AS (
            SELECT created_at, provider_cost_microusd AS cost FROM jobs
            WHERE created_at > $1::timestamptz - interval '8 days' AND created_at <= $1 AND provider_cost_microusd IS NOT NULL
            UNION ALL SELECT created_at, provider_cost_microusd FROM text_requests
            WHERE created_at > $1::timestamptz - interval '8 days' AND created_at <= $1 AND provider_cost_microusd IS NOT NULL
        ) SELECT COALESCE(SUM(cost) FILTER (WHERE created_at > $1::timestamptz - interval '1 day'), 0) AS recent,
            COALESCE(SUM(cost) FILTER (WHERE created_at <= $1::timestamptz - interval '1 day'), 0) AS earlier
        FROM costs`, [new Date(now).toISOString()]);
    const last24hMicrousd = Number(row.recent);
    const dailyAverageMicrousd = Math.round(Number(row.earlier) / 7);
    const anomalous = settings.ratio > 0 && last24hMicrousd >= settings.minimumMicrousd && last24hMicrousd > dailyAverageMicrousd * settings.ratio;
    return { last24hMicrousd, dailyAverageMicrousd, anomalous };
}

export class SpendMonitor {
    private timer?: NodeJS.Timeout;
    private alertedAt?: number;

    constructor(private readonly deps: { database: Sql; now: () => number; settings: SpendSettings; log: { error(message: string, context?: unknown): void } }) {}

    get settings() {
        return this.deps.settings;
    }

    /** Looks now; logs an alert when spend is anomalous, at most once every few hours while it stays so. */
    async check(): Promise<SpendCheck> {
        const { database, now, settings, log } = this.deps;
        const result = await spendCheck(database, now(), settings);
        if (!result.anomalous) this.alertedAt = undefined;
        else if (this.alertedAt === undefined || now() - this.alertedAt >= REPEAT_AFTER_MS) {
            this.alertedAt = now();
            log.error("[spend] provider spend in the last 24 hours is unusually high", { costMicrousd: result.last24hMicrousd });
        }
        return result;
    }

    start() {
        if (this.timer || this.deps.settings.ratio <= 0) return;
        const run = () => void this.check().catch((error) => this.deps.log.error("[spend] check failed", { error }));
        this.timer = setInterval(run, CHECK_EVERY_MS);
        this.timer.unref();
        run();
    }

    stop() {
        clearInterval(this.timer);
        this.timer = undefined;
    }
}
