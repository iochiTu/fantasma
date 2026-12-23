import { ADMIN_ACTIONS, type AdminAction, type AdminAuditEntry, type AdminPage } from "@fantasmai/contracts";
import { useTranslation } from "react-i18next";
import { api, query } from "../api";
import { DateRange, Empty, ErrorNote, ExportButton, PageHead, ShowMore, UserLink, When, useFormat, useParam, usePaged, usePeriod } from "../ui";
import { FilterInput } from "./Jobs";

const ACTION_KEYS: Record<AdminAction, string> = {
    "credits.adjust": "creditsAdjust",
    "user.suspend": "userSuspend",
    "user.unsuspend": "userUnsuspend",
    "user.role": "userRole",
    "job.cancel": "jobCancel",
    "report.resolve": "reportResolve",
    "report.dismiss": "reportDismiss",
    "key.revoke": "keyRevoke",
    "purchase.refund": "purchaseRefund",
    "report.refund": "reportRefund",
    "model.toggle": "modelToggle",
    "asset.remove": "assetRemove",
    "feed.create": "feedCreate",
    "feed.update": "feedUpdate",
    "feed.remove": "feedRemove",
    "feed.discard": "feedDiscard",
    "provider.key": "providerKey",
    "provider.keyRemove": "providerKeyRemove",
    "model.routes": "modelRoutes",
    "model.routesReset": "modelRoutesReset",
};

export function AuditPage() {
    const { t } = useTranslation("admin");
    const [action, setAction] = useParam("action");
    const [actorId, setActorId] = useParam("actorId");
    const [userId, setUserId] = useParam("userId");
    const period = usePeriod();
    const filters = query({ action, actorId, userId, ...period.params });
    const { items, error, loading, hasMore, more, reload } = usePaged((cursor) =>
        api<AdminPage<AdminAuditEntry>>(`/v1/admin/audit${filters}${cursor ? `${filters ? "&" : "?"}cursor=${encodeURIComponent(cursor)}` : ""}`), [filters]);
    return (
        <>
            <PageHead title={t("audit.title")} subtitle={t("audit.subtitle")}>
                <ExportButton path={`/v1/admin/audit${filters}`} name="audit" />
                <button type="button" onClick={reload} disabled={loading}>{t("common.refresh")}</button>
            </PageHead>
            <div className="toolbar">
                <select aria-label={t("audit.columns.action")} value={action} onChange={(event) => setAction(event.target.value)}>
                    <option value="">{t("audit.columns.action")}: {t("common.all")}</option>
                    {ADMIN_ACTIONS.map((value) => <option key={value} value={value}>{t(`audit.actions.${ACTION_KEYS[value]}` as "audit.actions.creditsAdjust")}</option>)}
                </select>
                <FilterInput label={t("audit.filters.actor")} value={actorId} onChange={setActorId} />
                <FilterInput label={t("audit.filters.target")} value={userId} onChange={setUserId} />
                <DateRange {...period} />
            </div>
            {error ? <ErrorNote error={error} onRetry={reload} /> : null}
            {items.length ? <AuditRows entries={items} /> : !loading && !error && <Empty />}
            <ShowMore hasMore={hasMore} loading={loading} onMore={() => void more()} />
        </>
    );
}

export function AuditRows({ entries, hideTarget }: { entries: AdminAuditEntry[]; hideTarget?: boolean }) {
    const { t } = useTranslation("admin");
    const format = useFormat();
    const role = (value: unknown) => value === "admin" || value === "operator" ? t(`app.role.${value}`) : t("user.role.none");
    const describe = (entry: AdminAuditEntry): string[] => {
        const d = entry.details;
        const lines: string[] = [];
        if (typeof d.delta === "number") lines.push(t("audit.detail.delta", { delta: `${d.delta > 0 ? "+" : ""}${format.n(d.delta)}` }));
        if (entry.action === "user.role") lines.push(t("audit.detail.role", { from: role(d.previous), to: role(d.role) }));
        if (typeof d.reason === "string") lines.push(t("audit.detail.reason", { reason: d.reason }));
        if (typeof d.note === "string") lines.push(t("audit.detail.note", { note: d.note }));
        if (typeof d.enabled === "boolean") lines.push(t(d.enabled ? "audit.detail.enabled" : "audit.detail.disabled"));
        if (typeof d.modelId === "string") lines.push(t("audit.detail.model", { model: d.modelId }));
        if (typeof d.title === "string") lines.push(t("audit.detail.title", { title: d.title }));
        if (typeof d.name === "string") lines.push(t(typeof d.hint === "string" ? "audit.detail.keyHint" : "audit.detail.setting", { name: d.name, hint: d.hint }));
        const order = (routes: unknown) => Array.isArray(routes) ? routes.map((route: { provider?: string; providerModel?: string }) => `${route.provider} (${route.providerModel})`).join(" → ") : "";
        if (Array.isArray(d.routes)) lines.push(t("audit.detail.order", { order: order(d.routes) }));
        if (Array.isArray(d.previous)) lines.push(t("audit.detail.previousOrder", { order: order(d.previous) }));
        return lines;
    };
    return (
        <div className="table-wrap">
            <table>
                <thead>
                    <tr>
                        <th>{t("audit.columns.time")}</th>
                        <th>{t("audit.columns.staff")}</th>
                        <th>{t("audit.columns.action")}</th>
                        {!hideTarget && <th>{t("audit.columns.target")}</th>}
                        <th>{t("audit.columns.details")}</th>
                    </tr>
                </thead>
                <tbody>
                    {entries.map((entry) => (
                        <tr key={entry.id}>
                            <td><When value={entry.createdAt} /></td>
                            <td><UserLink id={entry.actorId} email={entry.actorEmail} /></td>
                            <td>{t(`audit.actions.${ACTION_KEYS[entry.action] ?? "creditsAdjust"}` as "audit.actions.creditsAdjust")}</td>
                            {!hideTarget && <td>{entry.targetUserId ? <UserLink id={entry.targetUserId} /> : <span className="faint">—</span>}</td>}
                            <td>{describe(entry).map((line, index) => <div key={index}>{line}</div>)}{entry.targetId && <div className="faint mono">{entry.targetId}</div>}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
