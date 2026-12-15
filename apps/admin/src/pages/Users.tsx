import type { AdminPage, AdminUserSummary } from "@fantasmai/contracts";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { api, query } from "../api";
import { Badge, Empty, ErrorNote, PageHead, Segmented, ShowMore, STATUS_TONE, When, useFormat, useParam, usePaged } from "../ui";

const FILTERS = ["all", "active", "suspended", "deleted", "staff"] as const;

export function UsersPage() {
    const { t } = useTranslation("admin");
    const format = useFormat();
    const navigate = useNavigate();
    const [q, setQ] = useParam("q");
    const [status, setStatus] = useParam("status", "all");
    const [draft, setDraft] = useState(q);
    const { items, error, loading, hasMore, more, reload } = usePaged((cursor) =>
        api<AdminPage<AdminUserSummary>>(`/v1/admin/users${query({ q, status: status === "all" ? undefined : status, cursor })}`), [q, status]);

    return (
        <>
            <PageHead title={t("users.title")}>
                <button type="button" onClick={reload} disabled={loading}>{t("common.refresh")}</button>
            </PageHead>
            <div className="toolbar">
                <form role="search" onSubmit={(event) => { event.preventDefault(); setQ(draft.trim()); }} className="toolbar">
                    <input className="search" type="search" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={t("users.searchPlaceholder")} aria-label={t("common.search")} />
                    <button type="submit">{t("common.search")}</button>
                    {q && <button type="button" className="link" onClick={() => { setDraft(""); setQ(""); }}>{t("common.clear")}</button>}
                </form>
                <Segmented label={t("users.columns.status")} value={status} onChange={setStatus} options={FILTERS.map((value) => ({ value, label: t(`users.filters.${value}`) }))} />
            </div>
            {error ? <ErrorNote error={error} onRetry={reload} /> : null}
            <div className="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>{t("users.columns.user")}</th>
                            <th>{t("users.columns.status")}</th>
                            <th>{t("users.columns.role")}</th>
                            <th className="num">{t("users.columns.balance")}</th>
                            <th className="num">{t("users.columns.spent")}</th>
                            <th>{t("users.columns.created")}</th>
                            <th>{t("users.columns.lastActive")}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {items.map((user) => (
                            <tr key={user.id} className="clickable" onClick={() => navigate(`/users/${encodeURIComponent(user.id)}`)}>
                                <td>
                                    <a href={`/users/${encodeURIComponent(user.id)}`} onClick={(event) => { event.preventDefault(); navigate(`/users/${encodeURIComponent(user.id)}`); }}>
                                        {user.email || user.displayName || <span className="mono">{user.externalId}</span>}
                                    </a>
                                    <div className="faint mono">{user.id}</div>
                                </td>
                                <td><Badge tone={STATUS_TONE[user.status]}>{t(`users.status.${user.status}`)}</Badge></td>
                                <td>{user.role ? t(`app.role.${user.role}`) : <span className="faint">—</span>}</td>
                                <td className="num">{format.n(user.balance)}</td>
                                <td className="num">{format.n(user.creditsSpent)}</td>
                                <td><When value={user.createdAt} /></td>
                                <td>{user.lastActiveAt ? <When value={user.lastActiveAt} /> : <span className="faint">{t("users.never")}</span>}</td>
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
