import { ADMIN_REPORT_STATUSES, type AdminPage, type AdminReport } from "@fantasmai/contracts";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMe } from "../App";
import { api, query } from "../api";
import { apiProblem, Badge, Empty, ErrorNote, PageHead, Segmented, ShowMore, STATUS_TONE, UserLink, When, useFormat, useParam, usePaged } from "../ui";

export function ReportsPage() {
    const { t } = useTranslation("admin");
    const [status, setStatus] = useParam("status", "open");
    const { items, error, loading, hasMore, more, reload } = usePaged((cursor) =>
        api<AdminPage<AdminReport>>(`/v1/admin/reports${query({ status, cursor })}`), [status]);
    return (
        <>
            <PageHead title={t("reports.title")} subtitle={t("reports.subtitle")}>
                <Segmented label={t("purchases.columns.status")} value={status} onChange={setStatus} options={ADMIN_REPORT_STATUSES.map((value) => ({ value, label: t(`reports.status.${value}`) }))} />
            </PageHead>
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
        <article className="card" style={{ display: "grid", gridTemplateColumns: "minmax(160px, 240px) 1fr", gap: 16 }}>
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
                    <span className="muted">{t("reports.reportedBy", { user: report.userEmail ?? report.userId })}</span>
                    <When value={report.createdAt} />
                </div>
                <dl className="facts">
                    <dt>{t("reports.details")}</dt><dd>{report.details || <span className="faint">{t("reports.noDetails")}</span>}</dd>
                    {report.modelId && <><dt>{t("reports.model")}</dt><dd><code>{report.modelId}</code></dd></>}
                    {report.asset && <><dt>{t("users.columns.user")}</dt><dd><UserLink id={report.asset.ownerId} email={report.asset.ownerId === report.userId ? report.userEmail : undefined} /></dd></>}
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
                        {problem && <div className="note error" role="alert">{problem}</div>}
                    </div>
                )}
            </div>
        </article>
    );
}
