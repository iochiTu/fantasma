import type { AdminSystem } from "@fantasmai/contracts";
import { useTranslation } from "react-i18next";
import { api } from "../api";
import { Badge, ErrorNote, PageHead, When, useAsync, useFormat } from "../ui";

export function SystemPage() {
    const { t } = useTranslation("admin");
    const format = useFormat();
    const { data, error, loading, reload } = useAsync(() => api<AdminSystem>("/v1/admin/system"), []);
    const onOff = (value: boolean) => value ? <Badge tone="good">{t("common.on")}</Badge> : <Badge>{t("common.off")}</Badge>;
    return (
        <>
            <PageHead title={t("system.title")} subtitle={t("system.subtitle")}>
                <button type="button" onClick={reload} disabled={loading}>{loading ? t("common.refreshing") : t("common.refresh")}</button>
            </PageHead>
            {error ? <ErrorNote error={error} onRetry={reload} /> : null}
            {data && (
                <>
                    <div className={`grid two${loading ? " loading-frame" : ""}`}>
                        <section className="card">
                            <div className="card-head"><h2>{t("system.setup")}</h2></div>
                            <dl className="facts">
                                <dt>{t("system.fields.environment")}</dt><dd>{data.production ? t("system.values.production") : t("system.values.development")}</dd>
                                <dt>{t("system.fields.auth")}</dt><dd>{t(`system.values.${data.auth}`)}</dd>
                                <dt>{t("system.fields.storage")}</dt><dd>{t(`system.values.${data.storage}`)}</dd>
                                <dt>{t("system.fields.renders")}</dt><dd>{onOff(data.renders)}</dd>
                                <dt>{t("system.fields.webPayments")}</dt><dd>{onOff(data.payments.web)}</dd>
                                <dt>{t("system.fields.storePayments")}</dt><dd>{onOff(data.payments.store)}</dd>
                                <dt>{t("system.fields.signupCredits")}</dt><dd>{format.n(data.limits.signupCredits)}</dd>
                                <dt>{t("system.fields.maxJobs")}</dt><dd>{format.n(data.limits.maxActiveJobsPerUser)}</dd>
                                <dt>{t("system.fields.maxText")}</dt><dd>{format.n(data.limits.maxActiveTextPerUser)}</dd>
                            </dl>
                        </section>
                        <section className="card">
                            <div className="card-head"><h2>{t("system.queue")}</h2></div>
                            <dl className="facts">
                                <dt>{t("system.queueFields.queued")}</dt><dd>{format.n(data.queue.queuedJobs)}</dd>
                                <dt>{t("system.queueFields.running")}</dt><dd>{format.n(data.queue.runningJobs)}</dd>
                                <dt>{t("system.queueFields.due")}</dt><dd>{format.n(data.queue.dueTasks)}</dd>
                                <dt>{t("system.queueFields.submitted")}</dt><dd>{format.n(data.queue.submittedTasks)}</dd>
                                <dt>{t("system.queueFields.oldest")}</dt><dd><When value={data.queue.oldestOpenAt} /></dd>
                            </dl>
                        </section>
                    </div>
                    <section>
                        <h2 style={{ marginBottom: 8 }}>{t("system.models")}</h2>
                        <div className="table-wrap">
                            <table>
                                <thead>
                                    <tr>
                                        <th>{t("system.modelFields.id")}</th>
                                        <th>{t("system.modelFields.name")}</th>
                                        <th>{t("system.modelFields.kind")}</th>
                                        <th>{t("system.modelFields.provider")}</th>
                                        <th>{t("system.modelFields.tier")}</th>
                                        <th>{t("system.modelFields.enabled")}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {data.models.map((model) => (
                                        <tr key={model.id}>
                                            <td><code>{model.id}</code></td>
                                            <td>{model.displayName}</td>
                                            <td>{t(`usage.kinds.${model.kind}` as "usage.kinds.text", { defaultValue: model.kind })}</td>
                                            <td className="muted">{model.provider}</td>
                                            <td className="muted">{model.tier}</td>
                                            <td>{model.enabled ? <Badge tone="good">{t("common.yes")}</Badge> : <Badge>{t("common.no")}</Badge>}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </section>
                </>
            )}
        </>
    );
}
