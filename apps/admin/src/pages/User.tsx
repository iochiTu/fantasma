import type { AdminLedgerEntry, AdminItem, AdminAuditEntry, AdminPage, AdminUserDetail, StaffRole } from "@fantasmai/contracts";
import { LOCALE_NAMES, isLocale } from "@fantasmai/i18n";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { useMe } from "../App";
import { api, query } from "../api";
import { apiProblem, Badge, ConfirmAction, ShowMore, usePaged, useParam, CopyId, Dialog, Empty, ErrorNote, PageHead, STATUS_TONE, When, useAsync, useFormat } from "../ui";
import { AuditRows } from "./Audit";

type Open = "credits" | "suspend" | "unsuspend" | "role" | null;

export function UserPage() {
    const { t } = useTranslation(["admin", "common"]);
    const format = useFormat();
    const me = useMe();
    const id = useParams().id!;
    const ledger = usePaged((cursor) => api<AdminPage<AdminLedgerEntry>>(`/v1/admin/users/${encodeURIComponent(id)}/ledger${query({ cursor })}`), [id]);
    const [items, setItems] = useParam("items");
    const detail = useAsync(() => api<AdminUserDetail>(`/v1/admin/users/${encodeURIComponent(id)}`), [id]);
    const audit = useAsync(() => api<AdminPage<AdminAuditEntry>>(`/v1/admin/audit${query({ userId: id, limit: 20 })}`), [id]);
    const [open, setOpen] = useState<Open>(null);
    const [flash, setFlash] = useState<string>();

    const done = (message: string) => {
        setOpen(null);
        setFlash(message);
        ledger.reload();
        detail.reload();
        audit.reload();
    };

    if (detail.error && !detail.data) return <><Link to="/users">← {t("user.back")}</Link><ErrorNote error={detail.error} onRetry={detail.reload} /></>;
    const data = detail.data;
    if (!data || data.user.id !== id) return null;
    const { user } = data;
    const self = user.id === me.user.id;
    const live = user.status !== "deleted";
    const can = (permission: string) => me.permissions.includes(permission as never);
    // Operators can't suspend staff; no one suspends a built-in admin or themselves.
    const maySuspend = live && !self && !user.builtInAdmin && can("suspend") && (!user.role || me.role === "admin");

    return (
        <>
            <Link to="/users">← {t("user.back")}</Link>
            <PageHead title={user.email || user.displayName || user.externalId}>
                <button type="button" onClick={() => done("")}>{t("common.refresh")}</button>
                <Link to={`/reports?userId=${encodeURIComponent(id)}`}>{t("reports.title")}</Link>
                {live && can("credits") && <button type="button" onClick={() => setOpen("credits")}>{t("user.actions.adjustCredits")}</button>}
                {live && can("roles") && !self && !user.builtInAdmin && <button type="button" onClick={() => setOpen("role")}>{t("user.actions.role")}</button>}
                {maySuspend && user.status === "active" && <button type="button" className="danger" onClick={() => setOpen("suspend")}>{t("user.actions.suspend")}</button>}
                {maySuspend && user.status === "suspended" && <button type="button" onClick={() => setOpen("unsuspend")}>{t("user.actions.unsuspend")}</button>}
            </PageHead>
            {flash && <div className="note success" role="status">{flash}</div>}
            {user.builtInAdmin && <div className="note">{t("user.builtInNote")}</div>}
            {self && !user.builtInAdmin && <div className="note">{t("user.selfNote")}</div>}

            <div className={`grid two${detail.loading ? " loading-frame" : ""}`}>
                <section className="card">
                    <div className="card-head"><h2>{t("user.profile")}</h2><Badge tone={STATUS_TONE[user.status]}>{t(`users.status.${user.status}`)}</Badge></div>
                    <dl className="facts">
                        <dt>{t("user.fields.id")}</dt><dd><CopyId value={user.id} /></dd>
                        <dt>{t("user.fields.externalId")}</dt><dd><code>{user.externalId}</code></dd>
                        <dt>{t("user.fields.email")}</dt><dd>{user.email ?? <span className="faint">—</span>}</dd>
                        <dt>{t("user.fields.name")}</dt><dd>{user.displayName || <span className="faint">—</span>}</dd>
                        <dt>{t("user.fields.locale")}</dt><dd>{isLocale(user.locale) ? LOCALE_NAMES[user.locale] : user.locale}</dd>
                        <dt>{t("users.columns.role")}</dt><dd>{user.role || user.builtInAdmin ? `${t(`app.role.${user.role ?? "admin"}`)}${user.builtInAdmin ? ` · ${t("app.builtIn")}` : ""}` : <span className="faint">{t("user.role.none")}</span>}</dd>
                        <dt>{t("user.fields.created")}</dt><dd>{format.dateTime(user.createdAt)}</dd>
                        <dt>{t("user.fields.lastActive")}</dt><dd>{user.lastActiveAt ? <When value={user.lastActiveAt} /> : <span className="faint">{t("users.never")}</span>}</dd>
                        {user.suspendedAt && <><dt>{t("user.fields.suspended")}</dt><dd>{format.dateTime(user.suspendedAt)}</dd><dt>{t("user.fields.reason")}</dt><dd>{user.suspendedReason}</dd></>}
                        {user.deletedAt && <><dt>{t("user.fields.deleted")}</dt><dd>{format.dateTime(user.deletedAt)}</dd></>}
                    </dl>
                </section>
                <section className="card">
                    <div className="card-head"><h2>{t("user.usage")}</h2>
                        <span className="toolbar">
                            <Link to={`/logs/jobs?userId=${encodeURIComponent(user.id)}`}>{t("user.viewJobs")}</Link>
                            <Link to={`/logs/text?userId=${encodeURIComponent(user.id)}`}>{t("user.viewText")}</Link>
                        </span>
                    </div>
                    <dl className="facts">
                        <dt>{t("user.usageFields.jobs")}</dt><dd className="num" style={{ textAlign: "start" }}>{format.n(data.usage.jobs)}</dd>
                        <dt>{t("user.usageFields.textRequests")}</dt><dd>{format.n(data.usage.textRequests)}</dd>
                        <dt>{t("user.usageFields.tokens")}</dt><dd>{format.n(data.usage.promptTokens)} / {format.n(data.usage.completionTokens)}</dd>
                        <dt>{t("user.usageFields.spent")}</dt><dd>{format.n(data.usage.creditsSpent)}</dd>
                        <dt>{t("user.usageFields.assets")}</dt><dd><button type="button" className="link" aria-expanded={items === "assets"} onClick={() => setItems(items === "assets" ? "" : "assets")}>{format.n(data.usage.assets)}</button></dd>
                        <dt>{t("user.usageFields.stories")}</dt><dd><button type="button" className="link" aria-expanded={items === "stories"} onClick={() => setItems(items === "stories" ? "" : "stories")}>{format.n(data.usage.stories)}</button></dd>
                    </dl>
                </section>
            </div>

            <section className="card">
                {(items === "assets" || items === "stories") && <AccountItems key={id + items} id={id} kind={items} />}
                <div className="card-head"><h2>{t("user.credits")}</h2></div>
                <div className="grid stats" style={{ marginBottom: 12 }}>
                    <div><div className="stat-label">{t("user.balance")}</div><div className="stat-value">{format.n(data.credits.balance)}</div></div>
                    <div><div className="stat-label">{t("user.held")}</div><div className="stat-value">{format.n(data.credits.held)}</div></div>
                    <div><div className="stat-label">{t("user.available")}</div><div className="stat-value">{format.n(data.credits.available)}</div></div>
                </div>
                <h3 style={{ marginBottom: 6 }}>{t("user.ledger")}</h3>
                {ledger.items.length ? (
                    <div className="table-wrap" style={{ maxHeight: 320, overflowY: "auto" }}>
                        <table>
                            <tbody>
                                {ledger.items.map((entry) => (
                                    <tr key={entry.id}>
                                        <td><When value={entry.createdAt} /></td>
                                        <td>{t(`user.reasons.${entry.reason}`)}{entry.note && <div className="muted">{entry.note}</div>}</td>
                                        <td className="muted">{entry.jobId && <Link to={`/logs/jobs?q=${entry.jobId}`}><code>{entry.jobId.slice(0, 12)}…</code></Link>}</td>
                                        <td className="num" style={{ color: entry.delta < 0 ? "var(--text-secondary)" : "var(--good-text)" }}>{entry.delta > 0 ? "+" : ""}{format.n(entry.delta)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                ) : !ledger.loading && <Empty />}
                {ledger.error ? <ErrorNote error={ledger.error} onRetry={ledger.reload} /> : null}
                <ShowMore hasMore={ledger.hasMore} loading={ledger.loading} onMore={() => void ledger.more()} />
            </section>

            <div className="grid two">
                <section className="card">
                    <div className="card-head"><h2>{t("user.keys")}</h2></div>
                    {data.apiKeys.length ? (
                        <div className="table-wrap">
                            <table>
                                <thead><tr><th>{t("user.keyFields.name")}</th><th>{t("user.keyFields.kind")}</th><th className="num">{t("user.keyFields.limit")}</th><th>{t("user.keyFields.lastUsed")}</th><th>{t("user.keyFields.state")}</th></tr></thead>
                                <tbody>
                                    {data.apiKeys.map((key) => (
                                        <tr key={key.id}>
                                            <td>{key.name} <span className="faint mono">{key.hint}</span></td>
                                            <td>{t(key.oauthClientId ? "user.keyKinds.app" : "user.keyKinds.key")}</td>
                                            <td className="num">{key.creditLimit === null ? <span className="faint">{t("user.noLimit")}</span> : format.n(key.creditLimit)}</td>
                                            <td><When value={key.lastUsedAt} /></td>
                                            <td>{key.revokedAt ? <Badge>{t("user.keyRevoked")}</Badge>
                                                : key.expiresAt && Date.parse(key.expiresAt) <= Date.now() ? <Badge title={format.date(key.expiresAt)}>{t("user.keyExpired")}</Badge>
                                                    : <Badge tone="good" title={key.expiresAt ? t("user.keyExpires", { date: format.date(key.expiresAt) }) : undefined}>{t("user.keyLive")}</Badge>}
                                                {!key.revokedAt && can("revoke") && <ConfirmAction label={t("ops.revoke")} detail={t("ops.revokeInfo", { name: key.name, id: key.hint })}
                                                    run={() => api(`/v1/admin/users/${encodeURIComponent(id)}/keys/${encodeURIComponent(key.id)}`, { method: "DELETE" })}
                                                    onDone={() => done(t("user.keyRevoked"))} />}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    ) : <Empty />}
                </section>
                <section className="card">
                    <div className="card-head"><h2>{t("user.purchases")}</h2><Link to={`/purchases?userId=${encodeURIComponent(user.id)}`}>{t("common:actions.viewAll")}</Link></div>
                    {data.purchases.length ? (
                        <div className="table-wrap">
                            <table>
                                <tbody>
                                    {data.purchases.map((purchase) => (
                                        <tr key={purchase.id}>
                                            <td><When value={purchase.createdAt} /></td>
                                            <td className="num">{format.n(purchase.credits)}</td>
                                            <td className="num">{format.money(purchase.amount, purchase.currency)}</td>
                                            <td><Badge tone={STATUS_TONE[purchase.status]}>{t(`purchases.status.${purchase.status}` as "purchases.status.paid", { defaultValue: purchase.status })}</Badge>{purchase.sandbox && <> <Badge tone="info">{t("purchases.sandbox")}</Badge></>}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    ) : <Empty />}
                </section>
            </div>

            <section className="card">
                <div className="card-head"><h2>{t("user.activity")}</h2></div>
                {audit.data?.items.length ? <AuditRows entries={audit.data.items} hideTarget /> : <Empty />}
            </section>

            <CreditsDialog open={open === "credits"} userId={user.id} onClose={() => setOpen(null)} onDone={(balance) => done(t("user.adjust.done", { balance: format.n(balance) }))} />
            <SuspendDialog open={open === "suspend"} userId={user.id} onClose={() => setOpen(null)} onDone={(count) => done(t("user.suspend.done", { count }))} />
            <UnsuspendDialog open={open === "unsuspend"} userId={user.id} onClose={() => setOpen(null)} onDone={() => done(t("user.unsuspend.done"))} />
            <RoleDialog open={open === "role"} userId={user.id} current={user.role ?? null} onClose={() => setOpen(null)} onDone={() => done(t("user.role.done"))} />
        </>
    );
}

export function useSubmit() {
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string>();
    const submit = async (action: () => Promise<void>) => {
        setBusy(true);
        setProblem(undefined);
        try {
            await action();
        } catch (error) {
            setProblem(apiProblem(error));
        } finally {
            setBusy(false);
        }
    };
    const reset = useCallback(() => setProblem(undefined), []);
    return { busy, problem, submit, reset };
}

type DialogProps = { open: boolean; userId: string; onClose: () => void };

function CreditsDialog({ open, userId, onClose, onDone }: DialogProps & { onDone: (balance: number) => void }) {
    const { t } = useTranslation("admin");
    const [delta, setDelta] = useState("");
    const [note, setNote] = useState("");
    const { busy, problem, submit, reset } = useSubmit();
    useEffect(() => {
        if (open) { setDelta(""); setNote(""); reset(); }
    }, [reset, open, userId]);
    const value = Number(delta);
    const valid = Number.isInteger(value) && value !== 0 && note.trim().length > 0;
    return (
        <Dialog open={open} title={t("user.adjust.title")} onClose={onClose} submitLabel={t("user.adjust.submit")} busy={busy || !valid}
            onSubmit={() => submit(async () => {
                const result = await api<{ credits: { balance: number } }>(`/v1/admin/users/${encodeURIComponent(userId)}/credits`, { method: "POST", body: { delta: value, note: note.trim() } });
                setDelta(""); setNote("");
                onDone(result.credits.balance);
            })}>
            <label className="field"><span>{t("user.adjust.delta")}</span>
                <input type="number" step={1} required value={delta} onChange={(event) => setDelta(event.target.value)} autoFocus />
                <small>{t("user.adjust.deltaHint")}</small>
            </label>
            <label className="field"><span>{t("user.adjust.note")}</span>
                <textarea required maxLength={500} value={note} placeholder={t("user.adjust.notePlaceholder")} onChange={(event) => setNote(event.target.value)} />
            </label>
            {problem && <div className="note error" role="alert">{problem}</div>}
        </Dialog>
    );
}

export function SuspendDialog({ open, userId, onClose, onDone }: DialogProps & { onDone: (canceled: number) => void }) {
    const { t } = useTranslation("admin");
    const [reason, setReason] = useState("");
    const [cancelJobs, setCancelJobs] = useState(true);
    const { busy, problem, submit, reset } = useSubmit();
    useEffect(() => {
        if (open) { setReason(""); setCancelJobs(true); reset(); }
    }, [reset, open, userId]);
    return (
        <Dialog open={open} title={t("user.suspend.title")} onClose={onClose} submitLabel={t("user.suspend.submit")} danger busy={busy || !reason.trim()}
            onSubmit={() => submit(async () => {
                const result = await api<{ canceledJobs: number }>(`/v1/admin/users/${encodeURIComponent(userId)}/suspend`, { method: "POST", body: { reason: reason.trim(), cancelJobs } });
                setReason("");
                onDone(result.canceledJobs);
            })}>
            <p className="muted" style={{ margin: 0 }}>{t("user.suspend.body")}</p>
            <label className="field"><span>{t("user.suspend.reason")}</span>
                <textarea required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} autoFocus />
            </label>
            <label className="check"><input type="checkbox" checked={cancelJobs} onChange={(event) => setCancelJobs(event.target.checked)} />{t("user.suspend.cancelJobs")}</label>
            {problem && <div className="note error" role="alert">{problem}</div>}
        </Dialog>
    );
}

function UnsuspendDialog({ open, userId, onClose, onDone }: DialogProps & { onDone: () => void }) {
    const { t } = useTranslation("admin");
    const { busy, problem, submit, reset } = useSubmit();
    useEffect(() => {
        if (open) reset();
    }, [reset, open, userId]);
    return (
        <Dialog open={open} title={t("user.unsuspend.title")} onClose={onClose} submitLabel={t("user.unsuspend.submit")} busy={busy}
            onSubmit={() => submit(async () => {
                await api(`/v1/admin/users/${encodeURIComponent(userId)}/unsuspend`, { method: "POST", body: {} });
                onDone();
            })}>
            <p className="muted" style={{ margin: 0 }}>{t("user.unsuspend.body")}</p>
            {problem && <div className="note error" role="alert">{problem}</div>}
        </Dialog>
    );
}

function RoleDialog({ open, userId, current, onClose, onDone }: DialogProps & { current: StaffRole | null; onDone: () => void }) {
    const { t } = useTranslation("admin");
    const [role, setRole] = useState<StaffRole | "">(current ?? "");
    const { busy, problem, submit, reset } = useSubmit();
    useEffect(() => {
        if (open) { setRole(current ?? ""); reset(); }
    }, [reset, open, userId, current]);
    return (
        <Dialog open={open} title={t("user.role.title")} onClose={onClose} submitLabel={t("user.role.submit")} busy={busy}
            onSubmit={() => submit(async () => {
                await api(`/v1/admin/users/${encodeURIComponent(userId)}/role`, { method: "PUT", body: { role: role || null } });
                onDone();
            })}>
            <fieldset style={{ border: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 10 }}>
                <legend className="sr-only">{t("user.role.label")}</legend>
                {(["", "operator", "admin"] as const).map((value) => (
                    <label key={value} className="check" style={{ alignItems: "flex-start" }}>
                        <input type="radio" name="role" checked={role === value} onChange={() => setRole(value)} />
                        <span>
                            {value ? t(`app.role.${value}`) : t("user.role.none")}
                            {value && <><br /><small className="muted">{t(`user.role.${value}Hint`)}</small></>}
                        </span>
                    </label>
                ))}
            </fieldset>
            {problem && <div className="note error" role="alert">{problem}</div>}
        </Dialog>
    );
}


function AccountItems({ id, kind }: { id: string; kind: "stories" | "assets" }) {
    const { t } = useTranslation("admin");
    const list = usePaged((cursor) => api<AdminPage<AdminItem>>(`/v1/admin/users/${encodeURIComponent(id)}/items${query({ kind, cursor })}`), [id, kind]);
    return <section>
        <h2>{t(`user.usageFields.${kind}`)}</h2>
        {list.error ? <ErrorNote error={list.error} onRetry={list.reload} /> : null}
        {list.items.map((row) => <div className="toolbar" key={row.id}>
            <When value={row.createdAt} />
            <CopyId value={row.id} />
            {kind === "stories" ? row.label : t(`usage.kinds.${row.label}` as "usage.kinds.image")}
            {row.jobId && <Link to={`/logs/jobs?q=${row.jobId}`}>{row.jobId}</Link>}
        </div>)}
        {!list.items.length && !list.loading && <Empty />}
        <ShowMore hasMore={list.hasMore} loading={list.loading} onMore={() => void list.more()} />
    </section>;
}
