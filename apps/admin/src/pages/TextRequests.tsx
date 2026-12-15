import { TEXT_PURPOSES, type AdminPage, type AdminTextRequest } from "@fantasmai/contracts";
import { useTranslation } from "react-i18next";
import { api, query } from "../api";
import { Badge, DateRange, Empty, ErrorNote, ExportButton, PageHead, ShowMore, STATUS_TONE, UserLink, When, useFormat, useParam, usePaged, usePeriod } from "../ui";
import { FilterInput } from "./Jobs";

const STATUSES = ["succeeded", "failed", "canceled"] as const;

export function TextRequestsPage() {
    const { t } = useTranslation(["admin", "errors"]);
    const format = useFormat();
    const [status, setStatus] = useParam("status");
    const [modelId, setModelId] = useParam("modelId");
    const [userId, setUserId] = useParam("userId");
    const [provider, setProvider] = useParam("provider");
    const [errorCode, setErrorCode] = useParam("errorCode");
    const [apiKeyId, setApiKeyId] = useParam("apiKeyId");
    const [purpose, setPurpose] = useParam("purpose");
    const period = usePeriod();
    const filters = query({ status, modelId, userId, provider, errorCode, apiKeyId, purpose, ...period.params });
    const { items, error, loading, hasMore, more, reload } = usePaged((cursor) =>
        api<AdminPage<AdminTextRequest>>(`/v1/admin/text-requests${filters}${cursor ? `${filters ? "&" : "?"}cursor=${encodeURIComponent(cursor)}` : ""}`), [filters]);

    return (
        <>
            <PageHead title={t("text.title")} subtitle={t("text.subtitle")}>
                <ExportButton path={`/v1/admin/text-requests${filters}`} name="text-requests" />
                <button type="button" onClick={reload} disabled={loading}>{t("common.refresh")}</button>
            </PageHead>
            <div className="toolbar">
                <select aria-label={t("text.columns.status")} value={status} onChange={(event) => setStatus(event.target.value)}>
                    <option value="">{t("text.columns.status")}: {t("common.all")}</option>
                    {STATUSES.map((value) => <option key={value} value={value}>{t(`text.status.${value}`)}</option>)}
                </select>
                <select aria-label={t("text.columns.purpose")} value={purpose} onChange={(event) => setPurpose(event.target.value)}>
                    <option value="">{t("text.columns.purpose")}: {t("common.all")}</option>
                    {TEXT_PURPOSES.map((value) => <option key={value} value={value}>{t(`text.purpose.${value}`)}</option>)}
                </select>
                <FilterInput label={t("jobs.filters.model")} value={modelId} onChange={setModelId} />
                <FilterInput label={t("jobs.filters.provider")} value={provider} onChange={setProvider} />
                <FilterInput label={t("jobs.filters.errorCode")} value={errorCode} onChange={setErrorCode} />
                <FilterInput label={t("jobs.filters.user")} value={userId} onChange={setUserId} />
                <FilterInput label={t("jobs.filters.apiKey")} value={apiKeyId} onChange={setApiKeyId} />
                <DateRange {...period} />
            </div>
            {error ? <ErrorNote error={error} onRetry={reload} /> : null}
            <div className="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>{t("text.columns.time")}</th>
                            <th>{t("text.columns.user")}</th>
                            <th>{t("text.columns.purpose")}</th>
                            <th>{t("text.columns.model")}</th>
                            <th>{t("text.columns.provider")}</th>
                            <th className="num">{t("text.columns.promptTokens")}</th>
                            <th className="num">{t("text.columns.completionTokens")}</th>
                            <th className="num">{t("text.columns.credits")}</th>
                            <th className="num">{t("usage.columns.cost")}</th>
                            <th className="num">{t("text.columns.duration")}</th>
                            <th>{t("text.columns.status")}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {items.map((request) => (
                            <tr key={request.id}>
                                <td><When value={request.createdAt} /></td>
                                <td><UserLink id={request.userId} email={request.userEmail} /></td>
                                <td>{t(`text.purpose.${request.purpose}`)}</td>
                                <td><code>{request.modelId}</code></td>
                                <td className="muted">{request.provider}</td>
                                <td className="num">{format.n(request.promptTokens)}</td>
                                <td className="num">
                                    {format.n(request.completionTokens)}
                                    {request.estimated && <> <Badge tone="warning" title={t("text.estimatedHint")}>{t("text.estimated")}</Badge></>}
                                </td>
                                <td className="num">{format.n(request.credits)}</td>
                                <td className="num">{request.providerCostMicrousd !== undefined ? format.usd(request.providerCostMicrousd) : "—"}</td>
                                <td className="num">{t("common.duration", { seconds: format.seconds(request.durationMs) })}</td>
                                <td>
                                    <Badge tone={STATUS_TONE[request.status]}>{t(`text.status.${request.status}`)}</Badge>
                                    {request.errorCode && <> <code title={t(`errors:${request.errorCode}` as "errors:INTERNAL", { defaultValue: request.errorCode })}>{request.errorCode}</code></>}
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
