import { ADMIN_USAGE_GROUPS, type AdminUsage, type AdminUsageGroup } from "@fantasmai/contracts";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { api, query } from "../api";
import { Empty, ErrorNote, ExportButton, PageHead, RangePicker, Segmented, UserLink, useAsync, useFormat, useParam, useRange } from "../ui";

export function UsagePage() {
    const { t } = useTranslation("admin");
    const format = useFormat();
    const { days, timeZone, setDays } = useRange();
    const [rawGroup, setGroup] = useParam("groupBy", "model");
    const groupBy = (ADMIN_USAGE_GROUPS as readonly string[]).includes(rawGroup) ? rawGroup as AdminUsageGroup : "model";
    const { data, error, loading, reload } = useAsync(() => api<AdminUsage>(`/v1/admin/usage${query({ days, tz: timeZone, groupBy })}`), [days, timeZone, groupBy]);
    const rows = data?.rows ?? [];
    const total = rows.reduce((sum, row) => ({
        requests: sum.requests + row.requests, succeeded: sum.succeeded + row.succeeded, outputs: sum.outputs + row.outputs,
        promptTokens: sum.promptTokens + row.promptTokens, completionTokens: sum.completionTokens + row.completionTokens, credits: sum.credits + row.credits,
        costMicrousd: sum.costMicrousd + row.costMicrousd,
    }), { requests: 0, succeeded: 0, outputs: 0, promptTokens: 0, completionTokens: 0, credits: 0, costMicrousd: 0 });
    const kindName = (kind: string) => t(`usage.kinds.${kind}` as "usage.kinds.text", { defaultValue: kind });
    const logLink = (key: string) => groupBy === "model" ? `/logs/jobs?modelId=${encodeURIComponent(key)}` : undefined;

    return (
        <>
            <PageHead title={t("usage.title")} subtitle={t("usage.subtitle")}>
                <RangePicker days={days} onChange={setDays} />
                <Segmented label={t("usage.groupBy")} value={groupBy} onChange={setGroup}
                    options={ADMIN_USAGE_GROUPS.map((value) => ({ value, label: t(`usage.groups.${value}`) }))} />
                <ExportButton path={`/v1/admin/usage${query({ days, tz: timeZone, groupBy })}`} name={`usage-${groupBy}`} />
                <button type="button" onClick={reload} disabled={loading}>{loading ? t("common.refreshing") : t("common.refresh")}</button>
            </PageHead>
            {error ? <ErrorNote error={error} onRetry={reload} /> : null}
            <div className={`table-wrap${loading && data ? " loading-frame" : ""}`}>
                <table>
                    <thead>
                        <tr>
                            <th>{t(`usage.groups.${groupBy}`)}</th>
                            {groupBy !== "kind" && <th>{t("usage.groups.kind")}</th>}
                            <th className="num">{t("usage.columns.requests")}</th>
                            <th className="num">{t("usage.columns.successRate")}</th>
                            <th className="num">{t("usage.columns.outputs")}</th>
                            <th className="num">{t("usage.columns.promptTokens")}</th>
                            <th className="num">{t("usage.columns.completionTokens")}</th>
                            <th className="num">{t("usage.columns.credits")}</th>
                            <th className="num" title={t("usage.columns.costHint")}>{t("usage.columns.cost")}</th>
                            <th>{t("usage.columns.share")}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row) => {
                            const share = total.credits ? row.credits / total.credits : 0;
                            const link = row.kinds.includes("text") && groupBy === "model" ? `/logs/text?modelId=${encodeURIComponent(row.key)}` : logLink(row.key);
                            return (
                                <tr key={row.key}>
                                    <td>
                                        {groupBy === "user" ? <UserLink id={row.key} email={row.label} />
                                            : groupBy === "kind" ? kindName(row.key)
                                                : link ? <Link to={link}><code>{row.key}</code></Link> : <code>{row.key}</code>}
                                    </td>
                                    {groupBy !== "kind" && <td className="muted">{row.kinds.map(kindName).join(", ")}</td>}
                                    <td className="num">{format.n(row.requests)}</td>
                                    <td className="num">{row.requests ? format.pct(row.succeeded / row.requests) : "—"}</td>
                                    <td className="num">{row.outputs ? format.n(row.outputs) : "—"}</td>
                                    <td className="num">{row.promptTokens ? format.n(row.promptTokens) : "—"}</td>
                                    <td className="num">{row.completionTokens ? format.n(row.completionTokens) : "—"}</td>
                                    <td className="num">{format.n(row.credits)}</td>
                                    <td className="num">{row.costMicrousd ? format.usd(row.costMicrousd) : "—"}</td>
                                    <td style={{ minWidth: 140 }}>
                                        <div className="share-bar" title={format.pct(share)}><span style={{ width: `${share * 100}%` }} /></div>
                                        <span className="faint" style={{ fontSize: 11 }}>{format.pct(share)}</span>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                    {rows.length > 1 && (
                        <tfoot>
                            <tr>
                                <td>{t("usage.totals")}</td>
                                {groupBy !== "kind" && <td />}
                                <td className="num">{format.n(total.requests)}</td>
                                <td className="num">{total.requests ? format.pct(total.succeeded / total.requests) : "—"}</td>
                                <td className="num">{format.n(total.outputs)}</td>
                                <td className="num">{format.n(total.promptTokens)}</td>
                                <td className="num">{format.n(total.completionTokens)}</td>
                                <td className="num">{format.n(total.credits)}</td>
                                <td className="num">{format.usd(total.costMicrousd)}</td>
                                <td />
                            </tr>
                        </tfoot>
                    )}
                </table>
                {data && !rows.length && <Empty />}
            </div>
        </>
    );
}
