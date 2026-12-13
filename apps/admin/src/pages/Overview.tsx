import type { AdminOverview } from "@fantasmai/contracts";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { api, query } from "../api";
import { BarChart } from "../charts";
import { ErrorNote, PageHead, RangePicker, Stat, useAsync, useFormat, useRange } from "../ui";

export function OverviewPage() {
    const { t } = useTranslation("admin");
    const format = useFormat();
    const { days, timeZone, setDays } = useRange();
    const { data, error, loading, reload } = useAsync(() => api<AdminOverview>(`/v1/admin/overview${query({ days, tz: timeZone })}`), [days, timeZone]);
    const dates = data?.days.map((day) => day.date) ?? [];
    const series = (key: keyof AdminOverview["days"][number]) => data?.days.map((day) => Number(day[key])) ?? [];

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
                        <Stat label={t("overview.stats.activeUsers")} value={format.n(data.users.active)} hint={t("overview.stats.activeUsersHint")} />
                        <Stat label={t("overview.stats.newUsers")} value={format.n(data.users.new)} hint={t("overview.stats.totalUsers", { count: data.users.total, formatted: format.n(data.users.total) })} />
                        <Stat label={t("overview.stats.tokens")} value={format.compact(data.text.promptTokens + data.text.completionTokens)}
                            hint={<>{t("overview.stats.tokensHint", { prompt: format.compact(data.text.promptTokens), completion: format.compact(data.text.completionTokens) })}<br />{t("overview.stats.textRequests", { count: data.text.requests, formatted: format.n(data.text.requests) })}</>} />
                        <Stat label={t("overview.stats.generations")} value={format.n(data.jobs.total)} hint={t("overview.stats.generationsHint", { failed: format.n(data.jobs.failed), canceled: format.n(data.jobs.canceled) })} />
                        <Stat label={t("overview.stats.creditsSpent")} value={format.n(data.jobs.credits + data.text.credits)} hint={t("overview.stats.creditsGranted", { credits: format.n(data.creditsGranted) })} />
                        <Stat label={t("overview.stats.revenue")}
                            value={data.purchases.revenue.length ? data.purchases.revenue.map((r) => format.money(r.amount, r.currency)).join(" · ") : <span className="muted" style={{ fontSize: 18 }}>{t("overview.stats.revenueNone")}</span>}
                            hint={t("overview.stats.purchases", { count: data.purchases.paid, formatted: format.n(data.purchases.paid), refunded: format.n(data.purchases.refunded) })} />
                        <Stat label={t("overview.stats.openJobs")} value={<Link to="/logs/jobs?status=running">{format.n(data.jobs.open)}</Link>} />
                        <Stat label={t("overview.stats.openReports")} value={<Link to="/reports">{format.n(data.openReports)}</Link>} hint={t("overview.stats.suspended", { count: data.users.suspended, formatted: format.n(data.users.suspended) })} />
                    </div>
                    <div className="grid two">
                        <BarChart title={t("overview.charts.tokens")} dates={dates} series={[
                            { key: "prompt", label: t("overview.series.prompt"), color: "var(--series-1)", values: series("promptTokens") },
                            { key: "completion", label: t("overview.series.completion"), color: "var(--series-2)", values: series("completionTokens") },
                        ]} />
                        <BarChart title={t("overview.charts.credits")} dates={dates} series={[
                            { key: "credits", label: t("overview.series.credits"), color: "var(--series-1)", values: series("creditsSpent") },
                        ]} />
                        <BarChart title={t("overview.charts.jobs")} dates={dates} series={[
                            { key: "jobs", label: t("overview.series.jobs"), color: "var(--series-1)", values: series("jobs") },
                        ]} />
                        <BarChart title={t("overview.charts.activeUsers")} dates={dates} series={[
                            { key: "users", label: t("overview.series.activeUsers"), color: "var(--series-1)", values: series("activeUsers") },
                        ]} />
                    </div>
                </div>
            )}
        </>
    );
}
