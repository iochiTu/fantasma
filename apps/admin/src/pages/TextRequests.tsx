import type { AdminPage, AdminTextRequest } from "@fantasmai/contracts";
import { useTranslation } from "react-i18next";
import { api, query } from "../api";
import { Badge, Empty, ErrorNote, PageHead, ShowMore, STATUS_TONE, UserLink, When, useFormat, useParam, usePaged } from "../ui";
import { FilterInput } from "./Jobs";

const STATUSES = ["succeeded", "failed", "canceled"] as const;

export function TextRequestsPage() {
    const { t } = useTranslation(["admin", "errors"]);
    const format = useFormat();
    const [status, setStatus] = useParam("status");
    const [modelId, setModelId] = useParam("modelId");
    const [userId, setUserId] = useParam("userId");
    const { items, error, loading, hasMore, more, reload } = usePaged((cursor) =>
        api<AdminPage<AdminTextRequest>>(`/v1/admin/text-requests${query({ status, modelId, userId, cursor })}`), [status, modelId, userId]);

    return (
        <>
            <PageHead title={t("text.title")} subtitle={t("text.subtitle")}>
                <button type="button" onClick={reload} disabled={loading}>{t("common.refresh")}</button>
            </PageHead>
            <div className="toolbar">
                <select aria-label={t("text.columns.status")} value={status} onChange={(event) => setStatus(event.target.value)}>
                    <option value="">{t("text.columns.status")}: {t("common.all")}</option>
                    {STATUSES.map((value) => <option key={value} value={value}>{t(`text.status.${value}`)}</option>)}
                </select>
                <FilterInput label={t("jobs.filters.model")} value={modelId} onChange={setModelId} />
                <FilterInput label={t("jobs.filters.user")} value={userId} onChange={setUserId} />
            </div>
            {error ? <ErrorNote error={error} onRetry={reload} /> : null}
            <div className="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>{t("text.columns.time")}</th>
                            <th>{t("text.columns.user")}</th>
                            <th>{t("text.columns.model")}</th>
                            <th>{t("text.columns.provider")}</th>
                            <th className="num">{t("text.columns.promptTokens")}</th>
                            <th className="num">{t("text.columns.completionTokens")}</th>
                            <th className="num">{t("text.columns.credits")}</th>
                            <th className="num">{t("text.columns.duration")}</th>
                            <th>{t("text.columns.status")}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {items.map((request) => (
                            <tr key={request.id}>
                                <td><When value={request.createdAt} /></td>
                                <td><UserLink id={request.userId} email={request.userEmail} /></td>
                                <td><code>{request.modelId}</code></td>
                                <td className="muted">{request.provider}</td>
                                <td className="num">{format.n(request.promptTokens)}</td>
                                <td className="num">
                                    {format.n(request.completionTokens)}
                                    {request.estimated && <> <Badge tone="warning" title={t("text.estimatedHint")}>{t("text.estimated")}</Badge></>}
                                </td>
                                <td className="num">{format.n(request.credits)}</td>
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
