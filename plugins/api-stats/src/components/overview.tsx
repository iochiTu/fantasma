import { useMemo, useState, useSyncExternalStore } from "react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Calendar } from "@infinite-canvas/plugin-sdk/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@infinite-canvas/plugin-sdk/ui/popover";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@infinite-canvas/plugin-sdk/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@infinite-canvas/plugin-sdk/ui/tabs";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@infinite-canvas/plugin-sdk/ui/alert-dialog";
import { enUS, es, ja, ptBR, zhCN } from "date-fns/locale";
import { FilterSelect } from "./filter-select";
import { CallDetailDialog } from "./call-detail-dialog";
import type { PluginContext } from "@infinite-canvas/plugin-sdk";
import dayjs from "dayjs";
import { dateRange, duration, groupByDay, groupByModel, kindLabel, kinds, number, statusLabel, statuses, summarize, type CallRecord } from "../lib/statistics";
import { statistics } from "../setup";
import { t, useT } from "../i18n";
import { getLocale } from "@infinite-canvas/plugin-sdk/i18n";

const calendarLocales = { en: enUS, es, ja, "pt-BR": ptBR, "zh-CN": zhCN } as const;
const calendarLocale = (locale: string) => calendarLocales[locale as keyof typeof calendarLocales] ?? calendarLocales[(Object.keys(calendarLocales) as (keyof typeof calendarLocales)[]).find((name) => name.split("-")[0] === locale.split("-")[0]) ?? "en"];

function exportRecords(records: CallRecord[]) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(records, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${t("export.fileName")}-${dayjs().format("YYYY-MM-DD-HHmmss")}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function Overview({ ctx, embedded }: { ctx: PluginContext; embedded?: boolean }) {
    const t = useT();
    const { records, saving, storageError, settings } = useSyncExternalStore(statistics.subscribe, statistics.getSnapshot);
    const [period, setPeriod] = useState<string>(settings.defaultPeriod);
    const today = dayjs().format("YYYY-MM-DD");
    const [from, setFrom] = useState(today);
    const [until, setUntil] = useState(today);
    const [range, setRange] = useState<{ from: Date | undefined; to?: Date }>({ from: dayjs(today).toDate(), to: dayjs(today).toDate() });
    const [kind, setKind] = useState("");
    const [channel, setChannel] = useState("");
    const [model, setModel] = useState("");
    const [status, setStatus] = useState("");
    const [page, setPage] = useState(0);
    const [tab, setTab] = useState("records");
    const [openFilter, setOpenFilter] = useState<string | null>(null);
    const [detailRecord, setDetailRecord] = useState<CallRecord | null>(null);
    function changeOpenFilter(filter: string, open: boolean) {
        setOpenFilter((current) => open ? filter : current === filter ? null : current);
    }
    const { start, end } = dateRange(period, today, from, until);
    const filtered = useMemo(() => records.filter((record) => record.startedAt >= start && record.startedAt < end && (!kind || record.kind === kind) && (!channel || record.channelId === channel) && (!model || record.model === model) && (!status || record.status === status)), [records, start, end, kind, channel, model, status]);
    const totals = useMemo(() => summarize(filtered), [filtered]);
    const groups = useMemo(() => tab === "models" ? groupByModel(filtered) : [], [filtered, tab]);
    const days = useMemo(() => tab === "days" ? groupByDay(filtered) : [], [filtered, tab]);
    const channels = useMemo(() => [...new Map(records.filter((record) => record.channelId).map((record) => [record.channelId!, record.channelName])).entries()], [records]);
    const models = useMemo(() => [...new Set(records.filter((record) => !channel || record.channelId === channel).map((record) => record.model))], [records, channel]);
    const count = tab === "records" ? filtered.length : tab === "days" ? days.length : groups.length;
    const currentPage = Math.min(page, Math.max(0, Math.ceil(count / 20) - 1));
    const offset = currentPage * 20;
    const actions = (
        <div className="api-stats-actions">
            <Button variant="outline" size="sm" disabled={!filtered.length} onClick={() => exportRecords(filtered)}>{t("export.button", { count: number.format(filtered.length) })}</Button>
            <AlertDialog><AlertDialogTrigger asChild><Button variant="ghost" size="sm" disabled={!records.length || saving}>{t("clear.button")}</Button></AlertDialogTrigger><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{t("clear.title")}</AlertDialogTitle><AlertDialogDescription>{t("clear.description")}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>{t("clear.cancel")}</AlertDialogCancel><AlertDialogAction onClick={() => { void statistics.clear(); setPage(0); }}>{t("clear.confirm")}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
        </div>
    );
    return <div className={embedded ? "api-stats api-stats-embedded" : "api-stats"}>
        {embedded ? null : <header className="api-stats-header"><h1>{t("title")}</h1>{actions}</header>}
        {!settings.recordingEnabled ? <p className="api-stats-paused">{t("paused")}</p> : null}
        <div className="api-stats-filters">
            <FilterSelect label={t("filters.period")} open={openFilter === "period"} onOpenChange={(open) => changeOpenFilter("period", open)} value={period} onChange={(value) => { setPeriod(value); setPage(0); }} options={(["today", "week", "month", "all", "custom"] as const).map((value) => ({ value, label: t(`periods.${value}`) }))} />
            {period === "custom" ? <Popover open={openFilter === "date"} onOpenChange={(open) => changeOpenFilter("date", open)}><PopoverTrigger asChild><Button variant="outline">{t("filters.range", { from, until })}</Button></PopoverTrigger><PopoverContent align="start" className="api-stats-date-popup"><Calendar mode="range" locale={calendarLocale(getLocale())} selected={range} onSelect={(value) => { setRange(value!); if (value?.from && value.to) { setFrom(dayjs(value.from).format("YYYY-MM-DD")); setUntil(dayjs(value.to).format("YYYY-MM-DD")); setPage(0); } }} required /></PopoverContent></Popover> : null}
            <FilterSelect label={t("filters.kind")} open={openFilter === "kind"} onOpenChange={(open) => changeOpenFilter("kind", open)} value={kind} onChange={(value) => { setKind(value); setPage(0); }} options={[{ value: "", label: t("filters.allKinds") }, ...kinds.filter((value) => value !== "video-query").map((value) => ({ value, label: kindLabel(value) }))]} />
            <FilterSelect label={t("filters.channel")} open={openFilter === "channel"} onOpenChange={(open) => changeOpenFilter("channel", open)} value={channel} onChange={(value) => { setChannel(value); setModel(""); setPage(0); }} options={[{ value: "", label: t("filters.allChannels") }, ...channels.map(([value, label]) => ({ value, label: label! }))]} />
            <FilterSelect label={t("filters.model")} open={openFilter === "model"} onOpenChange={(open) => changeOpenFilter("model", open)} value={model} onChange={(value) => { setModel(value); setPage(0); }} options={[{ value: "", label: t("filters.allModels") }, ...models.map((value) => ({ value, label: value }))]} />
            <FilterSelect label={t("filters.status")} open={openFilter === "status"} onOpenChange={(open) => changeOpenFilter("status", open)} value={status} onChange={(value) => { setStatus(value); setPage(0); }} options={[{ value: "", label: t("filters.allStatuses") }, ...statuses.map((value) => ({ value, label: statusLabel(value) }))]} />
            {embedded ? actions : null}
        </div>
        <div className="api-stats-summary">
            <div><p className="api-stats-caption">{t("summary.calls")}</p><p className="api-stats-value">{number.format(totals.total)}</p><p className="api-stats-meta">{t("summary.runningFailed", { running: totals.running, failed: totals.failed })}</p></div>
            <div><p className="api-stats-caption">{t("summary.successRate")}</p><p className="api-stats-value">{totals.successRate === null ? "—" : `${number.format(totals.successRate * 100)}%`}</p><p className="api-stats-meta">{t("summary.successCancelled", { success: totals.success, cancelled: totals.cancelled })}</p></div>
            <div><p className="api-stats-caption">{t("summary.averageDuration")}</p><p className="api-stats-value">{duration(totals.averageMs)}</p><p className="api-stats-meta" title={t("summary.p95Hint")}>{t("summary.p95", { value: duration(totals.p95Ms) })}</p></div>
            <div><p className="api-stats-caption">{t("summary.tokens")}</p><p className="api-stats-value">{totals.usageCount ? number.format(totals.inputTokens + totals.outputTokens) : "—"}</p><p className="api-stats-meta">{totals.usageCount ? t("summary.inputOutput", { input: totals.inputUsageCount ? number.format(totals.inputTokens) : "—", output: totals.outputUsageCount ? number.format(totals.outputTokens) : "—" }) : t("summary.noUsage")}</p></div>
        </div>
        {totals.interrupted ? <p className="api-stats-note">{t("summary.interrupted", { count: totals.interrupted })}</p> : null}
        {storageError ? <div role="alert" className="api-stats-error"><span>{t("storageError")}</span><Button variant="outline" size="sm" disabled={saving || ctx.signal.aborted} onClick={() => void statistics.save()}>{t("retrySave")}</Button></div> : null}
        <Tabs value={tab} onValueChange={(value) => { setTab(value); setPage(0); }}><TabsList variant="line" className="api-stats-tabs"><TabsTrigger value="records">{t("tabs.records")}</TabsTrigger><TabsTrigger value="days">{t("tabs.days")}</TabsTrigger><TabsTrigger value="models">{t("tabs.models")}</TabsTrigger></TabsList></Tabs>
        {!count ? <div className="api-stats-empty">{records.length ? t("empty.filtered") : t("empty.none")}</div>
            : tab === "records" ? <Table><TableHeader><TableRow><TableHead>{t("columns.modelChannel")}</TableHead><TableHead>{t("columns.kind")}</TableHead><TableHead>{t("columns.status")}</TableHead><TableHead>{t("columns.startedAt")}</TableHead><TableHead>{t("columns.duration")}</TableHead><TableHead>{t("columns.tokens")}</TableHead><TableHead>{t("columns.details")}</TableHead></TableRow></TableHeader><TableBody>
                {filtered.slice(offset, offset + 20).map((record) => <TableRow key={record.id}>
                    <TableCell><p className="api-stats-model-name">{record.model}</p><p className="api-stats-meta">{[record.channelName, record.groupName].filter(Boolean).join(" · ")}</p>{record.status === "failed" && record.errorMessage ? <p className="api-stats-meta api-stats-error-text" title={record.errorMessage}>{record.errorMessage}{record.errorCode ? ` (${record.errorCode})` : ""}</p> : null}</TableCell>
                    <TableCell>{kindLabel(record.kind)}</TableCell><TableCell><span className="api-stats-status">{statusLabel(record.status)}</span></TableCell><TableCell>{dayjs(record.startedAt).format("YYYY-MM-DD HH:mm:ss")}</TableCell><TableCell>{duration(record.durationMs)}</TableCell><TableCell>{record.usage?.inputTokens === undefined ? "—" : number.format(record.usage.inputTokens)} / {record.usage?.outputTokens === undefined ? "—" : number.format(record.usage.outputTokens)}</TableCell>
                    <TableCell><Button type="button" variant="ghost" size="xs" onClick={() => setDetailRecord(record)}>{t("columns.view")}</Button></TableCell>
                </TableRow>)}
            </TableBody></Table> : tab === "days" ? <Table><TableHeader><TableRow><TableHead>{t("columns.date")}</TableHead><TableHead>{t("columns.calls")}</TableHead><TableHead>{t("columns.failed")}</TableHead><TableHead>{t("summary.successRate")}</TableHead><TableHead>{t("columns.knownTokens")}</TableHead></TableRow></TableHeader><TableBody>
                {days.slice(offset, offset + 20).map((day) => <TableRow key={day.date}><TableCell><Button variant="link" size="sm" onClick={() => { setPeriod("custom"); setFrom(day.date); setUntil(day.date); setRange({ from: dayjs(day.date).toDate(), to: dayjs(day.date).toDate() }); setTab("records"); setPage(0); }}>{day.date}</Button></TableCell><TableCell>{day.total}</TableCell><TableCell>{day.failed}</TableCell><TableCell>{day.successRate === null ? "—" : `${number.format(day.successRate * 100)}%`}</TableCell><TableCell>{day.usageCount ? number.format(day.inputTokens + day.outputTokens) : "—"}</TableCell></TableRow>)}
            </TableBody></Table> : <Table><TableHeader><TableRow><TableHead>{t("columns.modelChannel")}</TableHead><TableHead>{t("columns.calls")}</TableHead><TableHead>{t("summary.successRate")}</TableHead><TableHead>{t("summary.averageDuration")}</TableHead><TableHead>{t("columns.p95")}</TableHead></TableRow></TableHeader><TableBody>
                {groups.slice(offset, offset + 20).map((group) => <TableRow key={group.key}><TableCell><p className="api-stats-model-name">{group.model}</p><p className="api-stats-meta">{[group.channelName, group.groupName].filter(Boolean).join(" · ")}</p></TableCell><TableCell>{group.total}</TableCell><TableCell>{group.successRate === null ? "—" : `${number.format(group.successRate * 100)}%`}</TableCell><TableCell>{duration(group.averageMs)}</TableCell><TableCell>{duration(group.p95Ms)}</TableCell></TableRow>)}
            </TableBody></Table>}
        {count > 20 ? <nav aria-label={t("pagination.label")} className="api-stats-pagination"><Button variant="outline" size="sm" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>{t("pagination.previous")}</Button><span className="api-stats-caption">{currentPage + 1} / {Math.ceil(count / 20)}</span><Button variant="outline" size="sm" disabled={offset + 20 >= count} onClick={() => setPage(currentPage + 1)}>{t("pagination.next")}</Button></nav> : null}
        <CallDetailDialog record={detailRecord} onClose={() => setDetailRecord(null)} />
    </div>;
}
