import type { AdminPage, AdminPurchase } from "@fantasmai/contracts";
import { useTranslation } from "react-i18next";
import { api, query } from "../api";
import { Badge, Empty, ErrorNote, PageHead, ShowMore, STATUS_TONE, UserLink, When, useFormat, useParam, usePaged } from "../ui";
import { FilterInput } from "./Jobs";

const STATUSES = ["pending", "paid", "expired", "failed", "refunded"] as const;

export function PurchasesPage() {
    const { t } = useTranslation("admin");
    const format = useFormat();
    const [status, setStatus] = useParam("status");
    const [userId, setUserId] = useParam("userId");
    const { items, error, loading, hasMore, more, reload } = usePaged((cursor) =>
        api<AdminPage<AdminPurchase>>(`/v1/admin/purchases${query({ status, userId, cursor })}`), [status, userId]);
    return (
        <>
            <PageHead title={t("purchases.title")} subtitle={t("purchases.subtitle")} />
            <div className="toolbar">
                <select aria-label={t("purchases.columns.status")} value={status} onChange={(event) => setStatus(event.target.value)}>
                    <option value="">{t("purchases.columns.status")}: {t("common.all")}</option>
                    {STATUSES.map((value) => <option key={value} value={value}>{t(`purchases.status.${value}`)}</option>)}
                </select>
                <FilterInput label={t("jobs.filters.user")} value={userId} onChange={setUserId} />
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
                                <td><When value={purchase.createdAt} /></td>
                                <td><UserLink id={purchase.userId} email={purchase.userEmail} /></td>
                                <td><code>{purchase.packId}</code></td>
                                <td className="num">{format.n(purchase.credits)}</td>
                                <td className="num">{format.money(purchase.amount, purchase.currency)}</td>
                                <td className="muted">{purchase.provider}</td>
                                <td>
                                    <Badge tone={STATUS_TONE[purchase.status]}>{t(`purchases.status.${purchase.status}` as "purchases.status.paid", { defaultValue: purchase.status })}</Badge>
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
