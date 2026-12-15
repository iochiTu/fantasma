import { ADMIN_REPORT_STATUSES, REPORT_REASONS, type AdminPage, type AdminReport } from "@fantasmai/contracts";
import { Link } from "react-router-dom";
import { SuspendDialog } from "./User";
import { FilterInput } from "./Jobs";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMe } from "../App";
import { api, query } from "../api";
import { apiProblem, Badge, ConfirmAction, DateRange, Empty, ErrorNote, PageHead, Segmented, ShowMore, STATUS_TONE, UserLink, When, useFormat, useParam, usePaged, usePeriod } from "../ui";

export function ReportsPage() {
    const { t } = useTranslation("admin");
    const [reason, setReason] = useParam("reason");
    const [userId, setUserId] = useParam("userId");
    const [status, setStatus] = useParam("status", "open");
    const period = usePeriod();
    const filters = query({ status, reason, userId, ...period.params });
    const { items, error, loading, hasMore, more, reload } = usePaged((cursor) =>
        api<AdminPage<AdminReport>>(`/v1/admin/reports${filters}${cursor ? `${filters ? "&" : "?"}cursor=${encodeURIComponent(cursor)}` : ""}`), [filters]);
    return (
        <>
            <PageHead title={t("reports.title")} subtitle={t("reports.subtitle")}>
                <Segmented label={t("purchases.columns.status")} value={status} onChange={setStatus} options={ADMIN_REPORT_STATUSES.map((value) => ({ value, label: t(`reports.status.${value}`) }))} />
                <button type="button" disabled={loading} onClick={reload}>{t("common.refresh")}</button>
            </PageHead>
            <div className="toolbar">
                <select value={reason} onChange={(e) => setReason(e.target.value)} aria-label={t("user.fields.reason")}>
                    <option value="">{t("user.fields.reason")} · {t("common.all")}</option>
                    {REPORT_REASONS.map((value) => <option key={value} value={value}>{t(`reports.reasons.${value}`)}</option>)}
                </select>
                <FilterInput value={userId} label={t("jobs.filters.user")} onChange={setUserId} />
                <DateRange {...period} />
            </div>
            {error ? <ErrorNote error={error} onRetry={reload} /> : null}
            <div className="grid" style={{ gap: 12 }}>
                {items.map((report) => <ReportCard key={report.id} report={report} onClosed={reload} />)}
            </div>
            {!loading && !items.length && !error && <div className="card"><Empty /></div>}
            <ShowMore hasMore={hasMore} loading={loading} onMore={() => void more()} />
        </>
    );
}

function ReportCard({ report, onClosed }: { report: AdminReport; onClosed: () => void }) {
    const { t } = useTranslation("admin");
    const format = useFormat();
    const me = useMe();
    const [suspend, setSuspend] = useState(false);
    const [note, setNote] = useState("");
    const [removeAsset, setRemoveAsset] = useState(false);
    const [revealed, setRevealed] = useState(false);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string>();

    const close = async (status: "resolved" | "dismissed") => {
        setBusy(true);
        setProblem(undefined);
        try {
            await api(`/v1/admin/reports/${report.id}`, { method: "POST", body: { status, removeAsset: status === "resolved" && removeAsset, ...(note.trim() ? { note: note.trim() } : {}) } });
            onClosed();
        } catch (error) {
            setProblem(apiProblem(error));
        } finally {
            setBusy(false);
        }
    };

    return (
        <article className="card report-card">
            <div>
                {report.asset ? (
                    report.asset.kind === "audio" ? <audio src={report.asset.url} controls style={{ width: "100%" }} /> : (
                        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                            <div className={`media-shield${revealed ? "" : " blurred"}`}>
                                {report.asset.kind === "video" ? <video src={report.asset.url} controls={revealed} muted style={{ width: "100%", borderRadius: 6, display: "block" }} />
                                    : revealed ? <a href={report.asset.url} target="_blank" rel="noreferrer noopener"><img src={report.asset.url} alt="" style={{ width: "100%", borderRadius: 6, display: "block" }} /></a>
                                        : <img src={report.asset.url} alt="" style={{ width: "100%", borderRadius: 6, display: "block" }} />}
                                {!revealed && (
                                    <div className="media-shield-overlay">
                                        <span>{t("reports.sensitiveNotice")}</span>
                                        <button type="button" className="small" onClick={() => setRevealed(true)}>{t("reports.revealMedia")}</button>
                                    </div>
                                )}
                            </div>
                            {revealed && <button type="button" className="small" style={{ alignSelf: "flex-start" }} onClick={() => setRevealed(false)}>{t("reports.hideMedia")}</button>}
                        </div>
                    )
                ) : <div className="note">{t("reports.fileGone")}</div>}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
                <div className="toolbar">
                    <Badge tone="critical">{t(`reports.reasons.${report.reason}`)}</Badge>
                    <Badge tone={STATUS_TONE[report.status]}>{t(`reports.status.${report.status}`)}</Badge>
                    <span className="muted">{t("ops.reporter")}</span><UserLink id={report.userId} email={report.userEmail} />
                    <When value={report.createdAt} />
                </div>
                <dl className="facts">
                    <dt>{t("reports.details")}</dt><dd>{report.details || <span className="faint">{t("reports.noDetails")}</span>}</dd>
                    {report.modelId && <><dt>{t("reports.model")}</dt><dd><code>{report.modelId}</code></dd></>}
                    {report.asset && <><dt>{t("ops.owner")}</dt><dd><UserLink id={report.asset.ownerId} email={report.asset.ownerEmail} /></dd></>}
                    {report.jobId && <><dt>{t("ops.job")}</dt><dd><Link to={`/logs/jobs?q=${report.jobId}`}>{report.jobId}</Link></dd></>}
                    {report.resolutionNote && <><dt>{t("reports.note")}</dt><dd>{report.resolutionNote}</dd></>}
                </dl>
                {report.prompt && <div><h3>{t("reports.prompt")}</h3><pre className="block">{report.prompt}</pre></div>}
                {report.status !== "open" ? (
                    <p className="muted" style={{ margin: 0 }}>{t("reports.closedBy", { status: t(`reports.status.${report.status}`), user: report.resolvedBy ?? "—", date: report.resolvedAt ? format.dateTime(report.resolvedAt) : "—" })}</p>
                ) : me.permissions.includes("reports") && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        <label className="field"><span>{t("reports.note")}</span><input value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} /></label>
                        {report.asset && <label className="check"><input type="checkbox" checked={removeAsset} onChange={(event) => setRemoveAsset(event.target.checked)} />{t("reports.removeFile")}</label>}
                        <div className="toolbar">
                            <button type="button" className={removeAsset ? "primary danger" : "primary"} disabled={busy} onClick={() => void close("resolved")}>{t("reports.resolve")}</button>
                            <button type="button" disabled={busy} onClick={() => void close("dismissed")}>{t("reports.dismiss")}</button>
                        </div>
                        <div className="toolbar">
                            {report.asset && report.asset.ownerId !== me.user.id && me.permissions.includes("suspend") && <>
                                <button type="button" className="danger small" onClick={() => setSuspend(true)}>{t("user.actions.suspend")}</button>
                                {suspend && <SuspendDialog open userId={report.asset.ownerId} onClose={() => setSuspend(false)} onDone={onClosed} />}
                            </>}
                            {report.refundableCredits && me.permissions.includes("credits") && <ConfirmAction label={t("ops.refundCredits")}
                                detail={t("ops.creditInfo", { amount: format.n(report.refundableCredits), id: report.jobId })}
                                run={() => api(`/v1/admin/reports/${report.id}/refund`, { method: "POST" })} onDone={onClosed} />}
                        </div>
                        {problem && <div className="note error" role="alert">{problem}</div>}
                    </div>
                )}
            </div>
        </article>
    );
}
