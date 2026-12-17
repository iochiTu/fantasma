import { GENERATION_STATUSES, JOB_KINDS, type AdminJob, type AdminPage } from "@fantasmai/contracts";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMe } from "../App";
import { api, query } from "../api";
import { apiProblem, Badge, DateRange, Dialog, Empty, ErrorNote, ExportButton, PageHead, ShowMore, STATUS_TONE, UserLink, When, useFormat, useParam, usePaged, usePeriod } from "../ui";

export function JobsPage() {
    const { t } = useTranslation(["admin", "errors"]);
    const format = useFormat();
    const me = useMe();
    const [status, setStatus] = useParam("status");
    const [kind, setKind] = useParam("kind");
    const [modelId, setModelId] = useParam("modelId");
    const [userId, setUserId] = useParam("userId");
    const [q, setQ] = useParam("q");
    const [provider, setProvider] = useParam("provider");
    const [errorCode, setErrorCode] = useParam("errorCode");
    const [apiKeyId, setApiKeyId] = useParam("apiKeyId");
    const period = usePeriod();
    const filters = query({ status, kind, modelId, userId, q, provider, errorCode, apiKeyId, ...period.params });
    const [open, setOpen] = useState<string | null>(null);
    const [target, setTarget] = useState<string | null>(null);
    const [canceling, setCanceling] = useState(false);
    const [problem, setProblem] = useState<string>();
    const { items, error, loading, hasMore, more, reload } = usePaged((cursor) =>
        api<AdminPage<AdminJob>>(`/v1/admin/jobs${filters}${cursor ? `${filters ? "&" : "?"}cursor=${encodeURIComponent(cursor)}` : ""}`), [filters]);

    const cancel = async () => {
        if (!target || canceling) return;
        setCanceling(true);
        setProblem(undefined);
        try {
            await api(`/v1/admin/jobs/${target}/cancel`, { method: "POST" });
            setTarget(null);
            reload();
        } catch (failure) {
            setProblem(apiProblem(failure));
        } finally {
            setCanceling(false);
        }
    };

    return (
        <>
            <PageHead title={t("jobs.title")} subtitle={t("jobs.subtitle")}>
                <ExportButton path={`/v1/admin/jobs${filters}`} name="jobs" />
                <button type="button" onClick={reload} disabled={loading}>{t("common.refresh")}</button>
            </PageHead>
            <div className="toolbar">
                <select aria-label={t("jobs.filters.status")} value={status} onChange={(event) => setStatus(event.target.value)}>
                    <option value="">{t("jobs.filters.status")}: {t("common.all")}</option>
                    <option value="active">{t("overview.stats.openJobs")}</option>
                    {GENERATION_STATUSES.map((value) => <option key={value} value={value}>{t(`jobs.status.${value}`)}</option>)}
                </select>
                <select aria-label={t("jobs.filters.kind")} value={kind} onChange={(event) => setKind(event.target.value)}>
                    <option value="">{t("jobs.filters.kind")}: {t("common.all")}</option>
                    {JOB_KINDS.map((value) => <option key={value} value={value}>{t(`usage.kinds.${value}`)}</option>)}
                </select>
                <FilterInput label={t("jobs.filters.model")} value={modelId} onChange={setModelId} />
                <FilterInput label={t("jobs.filters.user")} value={userId} onChange={setUserId} />
                <FilterInput label={t("jobs.filters.provider")} value={provider} onChange={setProvider} />
                <FilterInput label={t("jobs.filters.errorCode")} value={errorCode} onChange={setErrorCode} />
                <FilterInput label={t("jobs.filters.apiKey")} value={apiKeyId} onChange={setApiKeyId} />
                <FilterInput label={t("jobs.filters.id")} value={q} onChange={setQ} />
                <DateRange {...period} />
            </div>
            {error ? <ErrorNote error={error} onRetry={reload} /> : null}
            <div className="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>{t("jobs.columns.time")}</th>
                            <th>{t("jobs.columns.user")}</th>
                            <th>{t("jobs.columns.kind")}</th>
                            <th>{t("jobs.columns.model")}</th>
                            <th>{t("jobs.columns.provider")}</th>
                            <th>{t("jobs.columns.status")}</th>
                            <th className="num">{t("jobs.columns.credits")}</th>
                            <th className="num">{t("jobs.columns.duration")}</th>
                            <th>{t("jobs.columns.error")}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {items.map((job) => (
                            <Fragment key={job.id}>
                                <tr className={`clickable${open === job.id ? " expanded" : ""}`} onClick={() => setOpen(open === job.id ? null : job.id)}>
                                    <td>
                                        <button type="button" className="link" aria-expanded={open === job.id}
                                            aria-controls={open === job.id ? `details-${job.id}` : undefined}
                                            aria-label={t("jobs.details", { id: job.id })}>
                                            <When value={job.createdAt} />
                                        </button>
                                    </td>
                                    <td onClick={(event) => event.stopPropagation()}><UserLink id={job.userId} email={job.userEmail} /></td>
                                    <td>{t(`usage.kinds.${job.kind}`)}</td>
                                    <td><code>{job.modelId}</code></td>
                                    <td className="muted">{job.provider}</td>
                                    <td><Badge tone={STATUS_TONE[job.status]}>{t(`jobs.status.${job.status}`)}</Badge></td>
                                    <td className="num">{job.chargedCredits !== undefined ? format.n(job.chargedCredits) : <span className="faint" title={t("jobs.held", { credits: job.heldCredits })}>({format.n(job.heldCredits)})</span>}</td>
                                    <td className="num">{job.durationMs !== undefined ? t("common.duration", { seconds: format.seconds(job.durationMs) }) : "—"}</td>
                                    <td>{job.errorCode ? <code title={t(`errors:${job.errorCode}`)}>{job.errorCode}</code> : null}</td>
                                </tr>
                                {open === job.id && (
                                    <tr id={`details-${job.id}`}>
                                        <td colSpan={9} className="expand-cell">
                                            <div className="grid" style={{ gap: 12 }}>
                                                <dl className="facts">
                                                    <dt>{t("jobs.filters.id")}</dt><dd><code>{job.id}</code></dd>
                                                    {job.apiKeyId && <><dt>{t("jobs.viaKey")}</dt><dd><code>{job.apiKeyId}</code></dd></>}
                                                    {job.providerCostMicrousd !== undefined && <><dt>{t("usage.columns.cost")}</dt><dd>{format.usd(job.providerCostMicrousd)}</dd></>}
                                                </dl>
                                                <div><h3>{t("jobs.prompt")}</h3><pre className="block">{job.prompt}</pre></div>
                                                <div>
                                                    <h3>{t("jobs.tasks")}</h3>
                                                    <ul style={{ margin: "4px 0 0", paddingInlineStart: 18 }}>
                                                        {job.tasks.map((task) => (
                                                            <li key={task.idx}>
                                                                {task.failovers?.map((failover) => (
                                                                    <div key={failover.at} className="muted" title={failover.detail}>
                                                                        {t("jobs.movedFrom", { provider: failover.provider, code: failover.code })} · {format.dateTime(failover.at)}
                                                                    </div>
                                                                ))}
                                                                {t("jobs.taskLine", { idx: task.idx + 1, provider: task.provider, status: t(`jobs.status.${task.status}` as "jobs.status.failed", { defaultValue: task.status }), count: task.attempts })}
                                                                {task.errorCode && <> · <code>{task.errorCode}</code></>}
                                                                {task.errorDetail && <pre className="block" style={{ marginTop: 4 }}>{task.errorDetail}</pre>}
                                                            </li>
                                                        ))}
                                                    </ul>
                                                </div>
                                                {(job.status === "queued" || job.status === "running") && me.permissions.includes("cancel_jobs") && (
                                                    <div><button type="button" className="danger" disabled={canceling} onClick={() => { setProblem(undefined); setTarget(job.id); }}>{t("jobs.cancel")}</button></div>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                )}
                            </Fragment>
                        ))}
                    </tbody>
                </table>
                {!loading && !items.length && !error && <Empty>{t("common.noResults")}</Empty>}
                <ShowMore hasMore={hasMore} loading={loading} onMore={() => void more()} />
            </div>
            <Dialog open={target !== null} title={t("jobs.cancel")} danger busy={canceling}
                submitLabel={t(canceling ? "jobs.canceling" : "jobs.cancel")} onSubmit={cancel} onClose={() => setTarget(null)}>
                <code>{target}</code>
                <p>{t("jobs.cancelConfirm")}</p>
                {problem && <div role="alert" className="note error">{problem}</div>}
            </Dialog>
        </>
    );
}

/** A text filter applied on Enter or when the field loses focus. */
export function FilterInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
    const [draft, setDraft] = useState(value);
    const [seen, setSeen] = useState(value);
    if (value !== seen) { setSeen(value); setDraft(value); }
    return (
        <input type="search" placeholder={label} aria-label={label} value={draft} size={18}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => draft.trim() !== value && onChange(draft.trim())}
            onKeyDown={(event) => { if (event.key === "Enter") onChange(draft.trim()); }} />
    );
}
