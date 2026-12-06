import { useState } from "react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@infinite-canvas/plugin-sdk/ui/tabs";
import dayjs from "dayjs";
import { duration, kindLabel, number, statusLabel, type CallRecord } from "../lib/statistics";
import { useT } from "../i18n";

type DetailTab = "request" | "upstream" | "response";

export function CallDetailDialog({ record, onClose }: { record: CallRecord | null; onClose: () => void }) {
    return (
        <Dialog open={Boolean(record)} onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent className="api-stats-detail-dialog z-[1200]" overlayClassName="z-[1190]">
                {record ? <CallDetail key={record.id} record={record} /> : null}
            </DialogContent>
        </Dialog>
    );
}

function CallDetail({ record }: { record: CallRecord }) {
    // 有实际请求时默认打开，排查参数问题最常用。
    const t = useT();
    const [tab, setTab] = useState<DetailTab>(record.upstream?.length ? "upstream" : "request");
    const [copied, setCopied] = useState<DetailTab>();
    const value = tab === "request" ? record.request : tab === "upstream" ? (record.upstream?.length ? record.upstream : undefined) : record.response;
    const emptyText = tab === "upstream"
        ? ["text", "chat", "summary"].includes(record.kind) ? t("detail.upstreamText") : record.upstream ? t("detail.upstreamNotSent") : record.status === "running" ? t("detail.upstreamPending") : t("detail.upstreamMissing")
        : tab === "request" ? t("detail.requestMissing") : t("detail.responseMissing");
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(JSON.stringify(value, null, 2));
            setCopied(tab);
            setTimeout(() => setCopied((current) => current === tab ? undefined : current), 1500);
        } catch { /* 剪贴板不可用时保留文本供手动选择 */ }
    };
    return <>
        <DialogHeader>
            <DialogTitle>{t("detail.title")}</DialogTitle>
            <DialogDescription>{kindLabel(record.kind)} · {record.model} · {statusLabel(record.status)}</DialogDescription>
        </DialogHeader>
        <dl className="api-stats-detail-meta">
            <DetailTerm label={t("detail.channelGroup")}>{record.channelName || record.channelId || "—"}{record.groupName ? ` · ${record.groupName}` : ""}</DetailTerm>
            <DetailTerm label={t("columns.startedAt")}>{dayjs(record.startedAt).format("YYYY-MM-DD HH:mm:ss")}</DetailTerm>
            <DetailTerm label={t("columns.duration")}>{duration(record.durationMs)}</DetailTerm>
            <DetailTerm label={t("detail.tokens")}>{record.usage?.inputTokens === undefined && record.usage?.outputTokens === undefined ? "—" : t("detail.tokenUsage", { input: record.usage?.inputTokens === undefined ? "—" : number.format(record.usage.inputTokens), output: record.usage?.outputTokens === undefined ? "—" : number.format(record.usage.outputTokens) })}</DetailTerm>
            {record.errorCode || record.errorMessage ? <DetailTerm label={t("detail.error")}><span className="api-stats-error-text" title={record.errorMessage}>{record.errorMessage || "—"}{record.errorCode ? ` (${record.errorCode})` : ""}</span></DetailTerm> : null}
        </dl>
        <div className="api-stats-detail-tabs">
            <Tabs value={tab} onValueChange={(next) => setTab(next as DetailTab)}>
                <TabsList variant="line">
                    <TabsTrigger value="request">{t("detail.request")}</TabsTrigger>
                    <TabsTrigger value="upstream">{t("detail.upstream")}{record.upstream?.length ? ` ${record.upstream.length}` : ""}</TabsTrigger>
                    <TabsTrigger value="response">{t("detail.response")}</TabsTrigger>
                </TabsList>
            </Tabs>
            {value ? <Button type="button" variant="ghost" size="xs" onClick={() => void copy()}>{copied === tab ? t("detail.copied") : t("detail.copy")}</Button> : null}
        </div>
        {value ? <pre className="api-stats-detail-pre">{JSON.stringify(value, null, 2)}</pre> : <p className="api-stats-caption">{emptyText}</p>}
    </>;
}

function DetailTerm({ label, children }: { label: string; children: React.ReactNode }) {
    return <><dt>{label}</dt><dd>{children}</dd></>;
}
