import type { AdminSystem, Pricing } from "@fantasmai/contracts";
import { useTranslation } from "react-i18next";
import { useMe } from "../App";
import { api } from "../api";
import { ConfirmAction, Badge, ErrorNote, PageHead, When, useAsync, useFormat } from "../ui";

/** The runner passes at least every 2 s; a heartbeat this old means it stopped. */
const WORKER_STALE_MS = 30_000;

export function SystemPage() {
    const { t } = useTranslation("admin");
    const me = useMe();
    const format = useFormat();
    const { data, error, loading, reload } = useAsync(() => api<AdminSystem>("/v1/admin/system"), []);
    const onOff = (value: boolean) => value ? <Badge tone="good">{t("common.on")}</Badge> : <Badge>{t("common.off")}</Badge>;
    const price = (pricing: Pricing): string => {
        switch (pricing.unit) {
            case "image": return t("ops.price.image", { credits: format.n(pricing.credits) });
            case "megapixel": return t("ops.price.megapixel", { credits: format.n(pricing.credits) });
            case "character": return t("ops.price.character", { credits: format.n(pricing.creditsPer1k) });
            case "token": return t("ops.price.token", { input: format.n(pricing.inputPer1M), output: format.n(pricing.outputPer1M) });
            case "second": return t("ops.price.second", {
                rates: Object.entries(pricing.creditsByResolution).map(([resolution, credits]) => `${resolution} ${format.n(credits)}`).join(" · "),
            });
        }
    };
    const workerStale = data?.workerAt !== undefined && Date.now() - Date.parse(data.workerAt) > WORKER_STALE_MS;
    return (
        <>
            <PageHead title={t("system.title")} subtitle={t("system.subtitle")}>
                <button type="button" onClick={reload} disabled={loading}>{loading ? t("common.refreshing") : t("common.refresh")}</button>
            </PageHead>
            {error ? <ErrorNote error={error} onRetry={reload} /> : null}
            {data && (
                <div className={loading ? "loading-frame" : undefined} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                    <div className="grid two">
                        <section className="card">
                            <div className="card-head"><h2>{t("system.setup")}</h2></div>
                            <dl className="facts">
                                <dt>{t("system.fields.environment")}</dt><dd>{data.production ? t("system.values.production") : t("system.values.development")}</dd>
                                <dt>{t("system.fields.auth")}</dt><dd>{t(`system.values.${data.auth}`)}</dd>
                                <dt>{t("system.fields.storage")}</dt><dd>{t(`system.values.${data.storage}`)}</dd>
                                {data.bucketReachable !== undefined && <><dt>{t("ops.bucket")}</dt><dd>{data.bucketReachable ? <Badge tone="good">{t("common.yes")}</Badge> : <Badge tone="critical">{t("common.no")}</Badge>}</dd></>}
                                <dt>{t("system.fields.renders")}</dt><dd>{onOff(data.renders)}</dd>
                                <dt>{t("ops.vision")}</dt><dd>{onOff(data.mediaModeration)}</dd>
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
                                <dt>{t("ops.worker")}</dt>
                                <dd><When value={data.workerAt} />{workerStale && <> <Badge tone="critical">{t("ops.workerStale")}</Badge></>}</dd>
                                <dt>{t("system.queueFields.queued")}</dt><dd>{format.n(data.queue.queuedJobs)}</dd>
                                <dt>{t("system.queueFields.running")}</dt><dd>{format.n(data.queue.runningJobs)}</dd>
                                <dt>{t("system.queueFields.due")}</dt><dd>{format.n(data.queue.dueTasks)}</dd>
                                <dt>{t("system.queueFields.submitted")}</dt><dd>{format.n(data.queue.submittedTasks)}</dd>
                                <dt>{t("ops.lag")}</dt><dd>{format.seconds(data.queueLagMs)}</dd>
                                <dt>{t("system.queueFields.oldest")}</dt><dd><When value={data.queue.oldestOpenAt} /></dd>
                                <dt>{t("ops.renders")}</dt><dd>{data.renderFailures ? <Badge tone="warning">{format.n(data.renderFailures)}</Badge> : format.n(0)}</dd>
                                <dt>{t("ops.cleanup")}</dt>
                                <dd>{format.n(data.fileCleanup.pending)}{data.fileCleanup.failing ? <> <Badge tone="warning">{t("ops.cleanupFailing", { count: data.fileCleanup.failing })}</Badge></> : null}</dd>
                                {data.fileCleanup.oldestAt && <><dt>{t("ops.cleanupOldest")}</dt><dd><When value={data.fileCleanup.oldestAt} /></dd></>}
                                <dt>{t("ops.db")}</dt><dd>{format.n(data.databaseMs)}</dd>
                                <dt>{t("ops.pool")}</dt><dd>{data.waitingClients ? <Badge tone="warning">{format.n(data.waitingClients)}</Badge> : format.n(0)}</dd>
                            </dl>
                        </section>
                        <section className="card">
                            <div className="card-head">
                                <h2>{t("ops.spend.title")}</h2>
                                {data.spend.anomalous ? <Badge tone="critical">{t("ops.spend.high")}</Badge> : <Badge tone="good">{t("ops.spend.normal")}</Badge>}
                            </div>
                            <dl className="facts">
                                <dt>{t("ops.spend.last24h")}</dt><dd>{format.usd(data.spend.last24hMicrousd)}</dd>
                                <dt>{t("ops.spend.usual")}</dt><dd>{format.usd(data.spend.dailyAverageMicrousd)}</dd>
                                <dt>{t("ops.spend.rule")}</dt>
                                <dd>{data.spend.ratio > 0
                                    ? t("ops.spend.ruleOn", { ratio: format.n(data.spend.ratio), minimum: format.usd(data.spend.minimumMicrousd) })
                                    : t("ops.spend.ruleOff")}</dd>
                            </dl>
                            <p className="muted" style={{ marginBottom: 0 }}>{t("ops.spend.hint")}</p>
                        </section>
                    </div>
                    <section className="card">
                        <div className="card-head"><h2>{t("ops.health")}</h2></div>
                        <p className="muted" style={{ marginTop: 0 }}>{t("ops.healthHint")}</p>
                        <div className="table-wrap">
                            <table>
                                <thead>
                                    <tr>
                                        <th>{t("system.modelFields.provider")}</th>
                                        <th>{t("ops.window")}</th>
                                        <th className="num">{t("usage.columns.requests")}</th>
                                        <th className="num">{t("ops.rate")}</th>
                                        <th className="num">{t("ops.failedOver")}</th>
                                        <th className="num">{t("ops.latency")}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {data.providers.map((row) => (
                                        <tr key={`${row.provider}-${row.hours}`}>
                                            <td>{row.provider}</td>
                                            <td>{t("ops.lastHours", { count: row.hours })}</td>
                                            <td className="num">{format.n(row.requests)}</td>
                                            <td className="num"><Badge tone={row.failed / row.requests >= 0.2 ? "critical" : row.failed ? "warning" : "good"}>{format.pct(row.failed / row.requests)}</Badge></td>
                                            <td className="num">{format.n(row.failedOver)}</td>
                                            <td className="num">{row.p95Ms !== undefined ? format.n(row.p95Ms) : "—"}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            {!data.providers.length && <p className="muted">{t("common.noResults")}</p>}
                        </div>
                    </section>
                    <section className="card">
                        <div className="card-head"><h2>{t("system.models")}</h2></div>
                        <div className="table-wrap">
                            <table>
                                <thead>
                                    <tr>
                                        <th>{t("system.modelFields.id")}</th>
                                        <th>{t("system.modelFields.name")}</th>
                                        <th>{t("system.modelFields.kind")}</th>
                                        <th>{t("system.modelFields.provider")}</th>
                                        <th>{t("system.modelFields.tier")}</th>
                                        <th>{t("ops.price.title")}</th>
                                        <th>{t("system.modelFields.enabled")}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {data.models.map((model) => (
                                        <tr key={model.id}>
                                            <td><code>{model.id}</code></td>
                                            <td>
                                                <details>
                                                    <summary>{model.displayName}</summary>
                                                    <dl className="facts" style={{ marginTop: 6 }}>
                                                        <dt>{t("ops.capabilities")}</dt><dd>{model.capabilities.join(", ")}</dd>
                                                        {model.resolutions?.length ? <><dt>{t("ops.resolutions")}</dt><dd>{model.resolutions.join(", ")}</dd></> : null}
                                                        {model.durationsSec?.length ? <><dt>{t("ops.durations")}</dt><dd>{model.durationsSec.map((seconds) => t("common.duration", { seconds: format.n(seconds) })).join(", ")}</dd></> : null}
                                                        {model.aspectRatios?.length ? <><dt>{t("ops.aspects")}</dt><dd>{model.aspectRatios.join(", ")}</dd></> : null}
                                                        {model.maxReferenceImages !== undefined ? <><dt>{t("ops.references")}</dt><dd>{format.n(model.maxReferenceImages)}</dd></> : null}
                                                    </dl>
                                                </details>
                                            </td>
                                            <td>{t(`usage.kinds.${model.kind}` as "usage.kinds.text", { defaultValue: model.kind })}</td>
                                            <td className="muted">{model.provider}<div><code>{model.providerModel}</code></div></td>
                                            <td className="muted">{model.tier}</td>
                                            <td className="muted">{price(model.pricing)}</td>
                                            <td>
                                                <div className="toolbar" style={{ flexWrap: "nowrap" }}>
                                                    {model.enabled ? <Badge tone="good">{t("common.yes")}</Badge> : <Badge>{t("common.no")}</Badge>}
                                                    {model.configured && me.permissions.includes("models") && (
                                                        <ConfirmAction
                                                            danger={model.enabled}
                                                            label={t(model.enabled ? "ops.disable" : "ops.enable")}
                                                            detail={t(model.enabled ? "ops.disableInfo" : "ops.enableInfo", { name: model.displayName })}
                                                            run={() => api(`/v1/admin/models/${encodeURIComponent(model.id)}/${model.enabled ? "disable" : "enable"}`, { method: "PUT" })}
                                                            onDone={reload} />
                                                    )}
                                                </div>
                                                {!model.configured && <div className="faint" style={{ fontSize: 11 }}>{t("ops.notConfigured")}</div>}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </section>
                </div>
            )}
        </>
    );
}
