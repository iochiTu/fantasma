import type { AdminPage, AdminPurchase } from "@fantasmai/contracts";
import { useState } from "react";
import { useMe } from "../App";
import { useTranslation } from "react-i18next";
import { api, query } from "../api";
import { Badge, ConfirmAction, DateRange, Empty, ErrorNote, ExportButton, PageHead, ShowMore, STATUS_TONE, UserLink, When, useFormat, useParam, usePaged, usePeriod } from "../ui";
import { FilterInput } from "./Jobs";

const STATUSES = ["pending", "paid", "expired", "failed", "refunded"] as const;

export function PurchasesPage() {
    const { t } = useTranslation("admin");
    const format = useFormat();
    const me = useMe();
    const [sandbox, setSandbox] = useParam("sandbox");
    const [pending, setPending] = useState<string>();
    const [status, setStatus] = useParam("status");
    const [userId, setUserId] = useParam("userId");
    const period = usePeriod();
    const filters = query({ status, userId, sandbox, ...period.params });
    const { items, error, loading, hasMore, more, reload } = usePaged((cursor) =>
        api<AdminPage<AdminPurchase>>(`/v1/admin/purchases${filters}${cursor ? `${filters ? "&" : "?"}cursor=${encodeURIComponent(cursor)}` : ""}`), [filters]);
    return (
        <>
            <PageHead title={t("purchases.title")} subtitle={t("purchases.subtitle")}>
                <ExportButton path={`/v1/admin/purchases${filters}`} name="purchases" />
                <button type="button" onClick={reload} disabled={loading}>{t("common.refresh")}</button>
            </PageHead>
            {pending && <div role="status" className="note">{t("ops.pending", { id: pending })}</div>}
            <div className="toolbar">
                <select aria-label={t("purchases.columns.status")} value={status} onChange={(event) => setStatus(event.target.value)}>
                    <option value="">{t("purchases.columns.status")}: {t("common.all")}</option>
                    {STATUSES.map((value) => <option key={value} value={value}>{t(`purchases.status.${value}`)}</option>)}
                </select>
                <select value={sandbox} aria-label={t("purchases.sandbox")} onChange={(e) => setSandbox(e.target.value)}>
                    <option value="">{t("common.all")}</option><option value="false">{t("system.values.production")}</option><option value="true">{t("purchases.sandbox")}</option>
                </select>
                <FilterInput label={t("jobs.filters.user")} value={userId} onChange={setUserId} />
                <DateRange {...period} />
            </div>
            {error ? <ErrorNote error={error} onRetry={reload} /> : null}
            <div className="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>{t("purchases.columns.time")}</th>
                            <th>{t("purchases.columns.user")}</th>
                            <th>{t("purchases.columns.pack")}</th>
                            <th className="num">{t("purchases.columns.credits")}</th>
                            <th className="num">{t("purchases.columns.amount")}</th>
                            <th>{t("purchases.columns.provider")}</th>
                            <th>{t("purchases.columns.status")}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {items.map((purchase) => (
                            <tr key={purchase.id}>
                                <td><When value={purchase.createdAt} />
                                    {purchase.paidAt && <div className="muted">{t("purchases.status.paid")} · {format.dateTime(purchase.paidAt)}</div>}
                                    {purchase.refundedAt && <div className="muted">{t("purchases.status.refunded")} · {format.dateTime(purchase.refundedAt)}</div>}
                                </td>
                                <td><UserLink id={purchase.userId} email={purchase.userEmail} /></td>
                                <td><code>{purchase.packId}</code></td>
                                <td className="num">{format.n(purchase.credits)}
                                    {purchase.refundedCredits ? <div className="muted">{format.n(-purchase.refundedCredits)}</div> : null}
                                </td>
                                <td className="num">{format.money(purchase.amount, purchase.currency)}</td>
                                <td className="muted">{purchase.provider}<div><code>{purchase.transactionId}</code></div></td>
                                <td>
                                    <Badge tone={STATUS_TONE[purchase.status]}>{t(`purchases.status.${purchase.status}` as "purchases.status.paid", { defaultValue: purchase.status })}</Badge>
                                    {purchase.refundable && me.permissions.includes("refund") && <ConfirmAction label={t("ops.refund")}
                                        detail={t("ops.refundInfo", {
                                            // What a partial refund left of it.
                                            amount: format.money(Math.round(purchase.amount * (1 - (purchase.refundedCredits ?? 0) / purchase.credits)), purchase.currency),
                                            id: purchase.transactionId, credits: format.n(purchase.credits - (purchase.refundedCredits ?? 0)),
                                        })}
                                        run={async () => {
                                            const result = await api<{ status: string }>(`/v1/admin/purchases/${purchase.id}/refund`, { method: "POST" });
                                            setPending(result.status === "pending" ? purchase.transactionId : undefined);
                                        }} onDone={reload} />}
                                    {purchase.sandbox && <> <Badge tone="info">{t("purchases.sandbox")}</Badge></>}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {!loading && !items.length && !error && <Empty>{t("common.noResults")}</Empty>}
                <ShowMore hasMore={hasMore} loading={loading} onMore={() => void more()} />
            </div>
        </>
    );
}
