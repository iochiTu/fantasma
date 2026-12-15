import type { AdminDay, AdminOverview } from "@fantasmai/contracts";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { api, query } from "../api";
import { BarChart } from "../charts";
import { Delta, ErrorNote, PageHead, RangePicker, Stat, useAsync, useFormat, useRange } from "../ui";

/** Purchases are kept in the currency's smallest unit: cents of a dollar are 10,000 millionths. */
const MICROUSD_PER_CENT = 10_000;

export function OverviewPage() {
    const { t } = useTranslation("admin");
    const format = useFormat();
    const { days, timeZone, setDays } = useRange();
    const { data, error, loading, reload } = useAsync(() => api<AdminOverview>(`/v1/admin/overview${query({ days, tz: timeZone })}`), [days, timeZone]);
    const dates = data?.days.map((day) => day.date) ?? [];
    const series = (pick: (day: AdminDay) => number) => data?.days.map(pick) ?? [];
    const per = (title: string) => t(data?.bucket === "hour" ? "overview.charts.perHour" : "overview.charts.perDay", { title });
    const bucket = data?.bucket ?? "day";

    const usd = data?.purchases.revenue.find((entry) => entry.currency.toLowerCase() === "usd");
    const cost = data?.providerCost;
    const costHint = data && cost ? <>
        {usd ? t("overview.stats.margin", { margin: format.usd(usd.amount * MICROUSD_PER_CENT - cost.microusd) }) : t("overview.stats.marginNone")}
        {cost.unpriced > 0 && <><br />{t("overview.stats.priced", { priced: format.n(cost.priced), total: format.n(cost.priced + cost.unpriced) })}</>}
    </> : null;

    return (
        <>
            <PageHead title={t("overview.title")}>
                <RangePicker days={days} onChange={setDays} />
                <span className="faint">{t("range.timeZone", { zone: timeZone })}</span>
                <button type="button" onClick={reload} disabled={loading}>{loading ? t("common.refreshing") : t("common.refresh")}</button>
            </PageHead>
            {error ? <ErrorNote error={error} onRetry={reload} /> : null}
            {data && (
                <div className={loading ? "loading-frame" : undefined} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                    <div className="grid stats">
                        <Stat label={t("overview.stats.activeUsers")} value={format.n(data.users.active)} hint={t("overview.stats.activeUsersHint")}
                            delta={<Delta current={data.users.active} previous={data.previous.activeUsers} />} />
                        <Stat label={t("overview.stats.newUsers")} value={format.n(data.users.new)} hint={t("overview.stats.totalUsers", { count: data.users.total, formatted: format.n(data.users.total) })}
                            delta={<Delta current={data.users.new} previous={data.previous.newUsers} />} />
                        <Stat label={t("overview.stats.tokens")} value={format.compact(data.text.promptTokens + data.text.completionTokens)}
                            delta={<Delta current={data.text.promptTokens + data.text.completionTokens} previous={data.previous.tokens} />}
                            hint={<>{t("overview.stats.tokensHint", { prompt: format.compact(data.text.promptTokens), completion: format.compact(data.text.completionTokens) })}<br />{t("overview.stats.textRequests", { count: data.text.requests, formatted: format.n(data.text.requests) })}</>} />
                        <Stat label={t("overview.stats.generations")} value={format.n(data.jobs.total)} hint={t("overview.stats.generationsHint", { failed: format.n(data.jobs.failed), canceled: format.n(data.jobs.canceled) })}
                            delta={<Delta current={data.jobs.total} previous={data.previous.jobs} />} />
                        <Stat label={t("overview.stats.creditsSpent")} value={format.n(data.jobs.credits + data.text.credits)} hint={t("overview.stats.creditsGranted", { credits: format.n(data.creditsGranted) })}
                            delta={<Delta current={data.jobs.credits + data.text.credits} previous={data.previous.creditsSpent} />} />
                        <Stat label={t("overview.stats.providerCost")} value={format.usd(data.providerCost.microusd)} hint={costHint}
                            delta={<Delta current={data.providerCost.microusd} previous={data.previous.providerCostMicrousd} />} />
                        <Stat label={t("overview.stats.revenue")}
                            value={data.purchases.revenue.length ? data.purchases.revenue.map((r) => format.money(r.amount, r.currency)).join(" · ") : <span className="muted" style={{ fontSize: 18 }}>{t("overview.stats.revenueNone")}</span>}
                            hint={t("overview.stats.purchases", { count: data.purchases.paid, formatted: format.n(data.purchases.paid), refunded: format.n(data.purchases.refunded) })} />
                        <Stat label={t("overview.stats.openJobs")} value={<Link to="/logs/jobs?status=active">{format.n(data.jobs.open)}</Link>} />
                        <Stat label={t("overview.stats.openReports")} value={<Link to="/reports">{format.n(data.openReports)}</Link>} hint={t("overview.stats.suspended", { count: data.users.suspended, formatted: format.n(data.users.suspended) })} />
                    </div>
                    <div className="grid two">
                        <BarChart title={per(t("overview.charts.jobs"))} dates={dates} bucket={bucket} integer series={[
                            { key: "jobs", label: t("overview.series.jobs"), color: "var(--series-1)", values: series((day) => day.jobs) },
                        ]} />
                        <BarChart title={per(t("overview.charts.failureRate"))} dates={dates} bucket={bucket} format={format.pct} series={[
                            {
                                key: "failed", label: t("overview.series.failureRate"), color: "var(--series-2)",
                                values: series((day) => day.jobs + day.textRequests ? (day.failedJobs + day.failedTextRequests) / (day.jobs + day.textRequests) : 0),
                            },
                        ]} />
                        <BarChart title={per(t("overview.charts.signups"))} dates={dates} bucket={bucket} integer series={[
                            { key: "signups", label: t("overview.series.signups"), color: "var(--series-1)", values: series((day) => day.signups) },
                        ]} />
                        <BarChart title={per(t("overview.charts.activeUsers"))} dates={dates} bucket={bucket} integer series={[
                            { key: "users", label: t("overview.series.activeUsers"), color: "var(--series-1)", values: series((day) => day.activeUsers) },
                        ]} />
                        <BarChart title={per(t("overview.charts.textRequests"))} dates={dates} bucket={bucket} integer series={[
                            { key: "text", label: t("overview.series.textRequests"), color: "var(--series-1)", values: series((day) => day.textRequests) },
                        ]} />
                        <BarChart title={per(t("overview.charts.tokens"))} dates={dates} bucket={bucket} integer series={[
                            { key: "prompt", label: t("overview.series.prompt"), color: "var(--series-1)", values: series((day) => day.promptTokens) },
                            { key: "completion", label: t("overview.series.completion"), color: "var(--series-2)", values: series((day) => day.completionTokens) },
                        ]} />
                        <BarChart title={per(t("overview.charts.credits"))} dates={dates} bucket={bucket} integer series={[
                            { key: "credits", label: t("overview.series.credits"), color: "var(--series-1)", values: series((day) => day.creditsSpent) },
                        ]} />
                        <BarChart title={per(t("overview.charts.providerCost"))} dates={dates} bucket={bucket} format={format.usd} series={[
                            { key: "cost", label: t("overview.series.providerCost"), color: "var(--series-2)", values: series((day) => day.providerCostMicrousd) },
                        ]} />
                    </div>
                </div>
            )}
        </>
    );
}
