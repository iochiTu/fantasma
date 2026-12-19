import {
    FRAME_MODES, RENDER_RESOLUTIONS,
    type AspectRatio, type FrameMode, type RenderResolution,
} from "@fantasmai/contracts";
import { formatDuration } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@infinite-canvas/plugin-sdk/ui/tabs";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { modelOptionLabel, useConfigStore } from "@workbench/stores/use-config-store";
import {
    AlertCircle, Calendar, CheckCircle2, Copy, Download, ExternalLink, FileArchive, Loader2, Play, Share2, Sparkles, Square, Subtitles,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { openBuyCredits } from "../../billing";
import { shortRenderCredits, useShortRenderSupport } from "../render-price";
import { useCredits } from "../../credits";
import { formatModelPrices } from "../../model-settings";
import {
    estimateShortCredits, isShortsOwnKey, plannedSeconds, problemMessage, renderProjectAspects, runFullShortPipeline, shortPlayback,
} from "../pipeline";
import {
    PLATFORM_PRESETS, buildPublishBundle, buildReleaseScheduleIcs, canNativeShareFiles, defaultPublishDraft, draftPublishCopy,
    formatPublishText, formatSrt, resolveShortTextModel, safeSlug, sendToPlatformDraft, shareRenderedVideo, triggerBlobDownload,
} from "../publish";
import { seriesEpisodes } from "../series";
import { scriptProblem } from "../script";
import {
    PUBLISH_PLATFORMS, patchShortProject, type PublishPlatform, type ShortProject, type ShortPublishDraft, type ShortRenderRecord,
} from "../store";

const ALL_ASPECTS: readonly AspectRatio[] = ["9:16", "16:9", "1:1"];
const CADENCE_DAYS = [1, 2, 7] as const;

function tomorrowDateInput(): string {
    const date = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
const PLATFORM_LABELS: Record<PublishPlatform, string> = {
    tiktok: "TikTok",
    youtube: "YouTube",
    instagram: "Instagram",
    x: "X",
};

type BatchItemStatus = "waiting" | "running" | "done" | "failed";
type BatchProduceMode = "full" | "export";

type BatchPublishProps = {
    project: ShortProject;
    projects: ShortProject[];
    busy: boolean;
    onBusyChange: (running: boolean) => void;
};

export function BatchPublishDialog({ project, projects, busy, onBusyChange }: BatchPublishProps) {
    const { t } = useTranslation("workbench");
    const [open, setOpen] = useState(false);
    const [activeWork, setActiveWork] = useState(false);

    useEffect(() => {
        onBusyChange(activeWork);
    }, [activeWork, onBusyChange]);

    return <Dialog open={open} onOpenChange={(next) => { if (!activeWork) setOpen(next); }}>
        <DialogTrigger asChild>
            <Button type="button" variant="outline" disabled={busy}>
                <Share2 className="size-4" aria-hidden />
                {t("cloud.shorts.batch.button")}
            </Button>
        </DialogTrigger>
        <DialogContent className="workbench-dialog max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader>
                <DialogTitle>{t("cloud.shorts.batch.title")}</DialogTitle>
                <DialogDescription>{t("cloud.shorts.batch.hint")}</DialogDescription>
            </DialogHeader>
            {open && <Tabs defaultValue="produce" className="gap-3">
                <TabsList className="grid w-full grid-cols-2">
                    <TabsTrigger value="produce" disabled={activeWork}>{t("cloud.shorts.batch.tabProduce")}</TabsTrigger>
                    <TabsTrigger value="publish" disabled={activeWork}>{t("cloud.shorts.batch.tabPublish")}</TabsTrigger>
                </TabsList>
                <TabsContent value="produce">
                    <BatchProduceTab projects={projects} onRunningChange={setActiveWork} />
                </TabsContent>
                <TabsContent value="publish">
                    <PublishKitTab project={project} projects={projects} onExportingChange={setActiveWork} />
                </TabsContent>
            </Tabs>}
        </DialogContent>
    </Dialog>;
}

function BatchProduceTab({ projects, onRunningChange }: { projects: ShortProject[]; onRunningChange: (running: boolean) => void }) {
    const { t } = useTranslation(["workbench", "common", "errors"]);
    const ownKey = isShortsOwnKey();
    const credits = useCredits();
    const [mode, setMode] = useState<BatchProduceMode>("full");
    const [aspects, setAspects] = useState<AspectRatio[]>(["9:16", "16:9"]);
    const [frameMode, setFrameMode] = useState<FrameMode>("fill");
    const [resolution, setResolution] = useState<RenderResolution>("720p");
    const [selectedIds, setSelectedIds] = useState<string[]>(() =>
        projects.filter((item) => item.shots.length > 0 && !scriptProblem(item)).map((item) => item.id),
    );
    const [statuses, setStatuses] = useState<Record<string, { state: BatchItemStatus; message?: string }>>({});
    const [running, setRunning] = useState(false);
    const controller = useRef<AbortController | null>(null);

    useEffect(() => () => controller.current?.abort(), []);
    useEffect(() => { onRunningChange(running); }, [running, onRunningChange]);

    const isEligible = (item: ShortProject) => {
        if (mode === "export") return item.shots.some((shot) => Boolean(shot.localAssetId));
        return !scriptProblem(item) && Boolean(item.topic.trim() || item.shots.length);
    };

    const chosen = projects.filter((item) => selectedIds.includes(item.id) && isEligible(item));
    const renderSupport = useShortRenderSupport();
    const estimateTotal = useMemo(() => {
        if (ownKey || !chosen.length) return null;
        if (mode === "export" && !aspects.length) return null;
        let total = 0;
        for (const item of chosen) {
            if (mode === "export") {
                const seconds = plannedSeconds(item);
                for (const ratio of aspects) total += shortRenderCredits(seconds, ratio, resolution);
            } else {
                const est = estimateShortCredits(item);
                if (!est) return null;
                total += est.total;
            }
        }
        return total;
    }, [ownKey, chosen, mode, aspects, resolution, renderSupport]);

    const insufficient = !ownKey && estimateTotal !== null && credits !== undefined && estimateTotal > credits.available;
    const chipClass = (selected: boolean) =>
        `inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors disabled:opacity-60 ${selected ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`;

    function toggleId(id: string) {
        setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
    }

    function toggleAspect(ratio: AspectRatio) {
        setAspects((current) => current.includes(ratio) ? current.filter((item) => item !== ratio) : [...current, ratio]);
    }

    async function runBatch() {
        if (running || !chosen.length || (mode === "export" && !aspects.length)) return;
        const task = new AbortController();
        controller.current = task;
        setRunning(true);
        const initial: Record<string, { state: BatchItemStatus; message?: string }> = {};
        for (const item of chosen) initial[item.id] = { state: "waiting" };
        setStatuses(initial);
        let completed = 0;
        try {
            for (const item of chosen) {
                if (task.signal.aborted) break;
                setStatuses((prev) => ({ ...prev, [item.id]: { state: "running" } }));
                try {
                    if (mode === "export") {
                        await renderProjectAspects(item.id, { aspects, resolution, frameMode, signal: task.signal });
                    } else {
                        await runFullShortPipeline(item.id, { signal: task.signal, onProgress: () => undefined });
                    }
                    completed += 1;
                    setStatuses((prev) => ({ ...prev, [item.id]: { state: "done" } }));
                } catch (cause) {
                    if (task.signal.aborted) {
                        setStatuses((prev) => ({ ...prev, [item.id]: { state: "waiting" } }));
                        break;
                    }
                    setStatuses((prev) => ({
                        ...prev,
                        [item.id]: { state: "failed", message: problemMessage(cause, t("common:status.error")) },
                    }));
                }
            }
            if (task.signal.aborted) {
                toast.info(t("cloud.shorts.batch.stopped", { count: completed }), workbenchMessageOptions.warning);
            } else {
                toast.success(t("cloud.shorts.batch.finished", { done: completed, total: chosen.length }), workbenchMessageOptions.success);
            }
        } finally {
            controller.current = null;
            setRunning(false);
        }
    }

    return <div className="flex flex-col gap-3">
        <div role="group" aria-label={t("cloud.shorts.batch.modeLabel")} className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
            {(["full", "export"] as const).map((option) => (
                <button key={option} type="button" disabled={running} aria-pressed={mode === option}
                    onClick={() => setMode(option)}
                    className={`inline-flex min-h-8 items-center justify-center rounded-md px-2 py-1 text-xs font-medium transition-colors disabled:opacity-60 ${mode === option ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
                    {t(`cloud.shorts.batch.mode_${option}`)}
                </button>
            ))}
        </div>

        {mode === "export" && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/40 p-3 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-muted-foreground">{t("cloud.shorts.export.aspectsLabel")}</span>
                    {ALL_ASPECTS.map((ratio) => (
                        <button key={ratio} type="button" disabled={running} aria-pressed={aspects.includes(ratio)}
                            onClick={() => toggleAspect(ratio)} className={chipClass(aspects.includes(ratio))}>
                            {ratio}
                        </button>
                    ))}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                    {FRAME_MODES.map((option) => (
                        <button key={option} type="button" disabled={running} aria-pressed={frameMode === option}
                            onClick={() => setFrameMode(option)} className={chipClass(frameMode === option)}>
                            {t(`cloud.shorts.export.frame_${option}`)}
                        </button>
                    ))}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                    {RENDER_RESOLUTIONS.map((res) => (
                        <button key={res} type="button" disabled={running} aria-pressed={resolution === res}
                            onClick={() => setResolution(res)} className={chipClass(resolution === res)}>
                            {t(`cloud.stories.render.quality_${res}`)}
                        </button>
                    ))}
                </div>
            </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{t("cloud.shorts.batch.selectedCount", { count: chosen.length })}</span>
            <div className="flex items-center gap-2">
                <Button type="button" size="xs" variant="ghost" disabled={running}
                    onClick={() => setSelectedIds(projects.filter(isEligible).map((item) => item.id))}>
                    {t("cloud.shorts.batch.selectAll")}
                </Button>
                <Button type="button" size="xs" variant="ghost" disabled={running} onClick={() => setSelectedIds([])}>
                    {t("cloud.shorts.batch.clearAll")}
                </Button>
            </div>
        </div>

        <ul className="max-h-[34dvh] space-y-1.5 overflow-y-auto pr-1">
            {projects.map((item) => {
                const eligible = isEligible(item);
                const checked = selectedIds.includes(item.id) && eligible;
                const readyVisuals = item.shots.filter((shot) => Boolean(shot.localAssetId)).length;
                const status = statuses[item.id];
                const renderedAspects = [...new Set(item.renders.map((r) => r.aspectRatio))];
                return <li key={item.id} className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-xs ${checked ? "border-primary bg-primary/5" : "border-border"}`}>
                    <input
                        type="checkbox"
                        checked={checked}
                        disabled={running || !eligible}
                        aria-label={item.title || item.topic || t("cloud.shorts.defaultTitle")}
                        onChange={() => toggleId(item.id)}
                        className="mt-0.5 accent-primary"
                    />
                    <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">
                            {item.title || item.topic || t("cloud.shorts.defaultTitle")}
                        </p>
                        <p className="text-muted-foreground">
                            {item.contentLocale} · {t("cloud.shorts.board.ready", { ready: readyVisuals, total: item.shots.length })}
                            {renderedAspects.length ? ` · ${renderedAspects.join(", ")}` : ""}
                        </p>
                        {!eligible && <p className="text-destructive">{t(mode === "export" ? "cloud.shorts.errors.noVisuals" : "cloud.shorts.batch.notReady")}</p>}
                        {status?.message && <p className="text-destructive">{status.message}</p>}
                    </div>
                    {status && (
                        <span className="inline-flex shrink-0 items-center gap-1 text-muted-foreground">
                            {status.state === "running" && <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden />}
                            {status.state === "done" && <CheckCircle2 className="size-3.5 text-primary" aria-hidden />}
                            {status.state === "failed" && <AlertCircle className="size-3.5 text-destructive" aria-hidden />}
                            {t(`cloud.shorts.batch.status_${status.state}`)}
                        </span>
                    )}
                </li>;
            })}
        </ul>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs">
            <span className="text-muted-foreground">
                {ownKey
                    ? t("cloud.shorts.board.channelCost")
                    : estimateTotal !== null
                        ? t("cloud.shorts.estimatedCost", { credits: t("common:credits.amount", { count: estimateTotal }) })
                        : chosen.length ? t("cloud.shorts.board.unpriced") : t("cloud.shorts.batch.selectOne")}
            </span>
            {running ? (
                <Button type="button" size="sm" variant="destructive" onClick={() => controller.current?.abort()}>
                    <Square className="size-3.5" aria-hidden />{t("common:jobs.stop")}
                </Button>
            ) : insufficient ? (
                <Button type="button" size="sm" variant="outline" onClick={() => openBuyCredits("buy")}>
                    {t("common:credits.buyAction")}
                </Button>
            ) : (
                <Button type="button" size="sm" disabled={!chosen.length || (mode === "export" && !aspects.length)} onClick={() => void runBatch()}>
                    <Play className="size-3.5" aria-hidden />
                    {t("cloud.shorts.batch.start", { count: chosen.length })}
                </Button>
            )}
        </div>
    </div>;
}

function PublishKitTab({ project, projects, onExportingChange }: {
    project: ShortProject;
    projects: ShortProject[];
    onExportingChange: (exporting: boolean) => void;
}) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const config = useConfigStore((state) => state.config);
    const ownKey = isShortsOwnKey();
    const { hostedText, textModel } = resolveShortTextModel(config, ownKey, project.textModelId);

    const draft: ShortPublishDraft = defaultPublishDraft(project);
    const preset = PLATFORM_PRESETS[draft.platform];
    const aiNotice = t("cloud.shorts.batch.aiDisclosureText");
    const postText = formatPublishText(draft, aiNotice);
    const currentCaptions = useMemo(() => (project.captionsEnabled ? shortPlayback(project)?.captions ?? [] : []), [project]);
    const currentRender = project.renders.find((render) => preset.aspects.includes(render.aspectRatio)) ?? project.renders[0];

    const availableRenders = useMemo(() => {
        const list: { key: string; project: ShortProject; render: ShortRenderRecord }[] = [];
        for (const item of projects) {
            const seen = new Set<AspectRatio>();
            for (const render of item.renders) {
                if (seen.has(render.aspectRatio)) continue;
                seen.add(render.aspectRatio);
                list.push({ key: `${item.id}:${render.id}`, project: item, render });
            }
        }
        return list;
    }, [projects]);

    const [selectedKeys, setSelectedKeys] = useState<string[]>(() => availableRenders.map((entry) => entry.key));
    const [startDate, setStartDate] = useState<string>(tomorrowDateInput);
    const [postTime, setPostTime] = useState("19:00");
    const [cadenceDays, setCadenceDays] = useState<number>(1);
    const [drafting, setDrafting] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [error, setError] = useState("");
    const controller = useRef<AbortController | null>(null);

    useEffect(() => () => controller.current?.abort(), []);
    useEffect(() => { onExportingChange(exporting); }, [exporting, onExportingChange]);

    const updateDraft = (fields: Partial<ShortPublishDraft>) => {
        void patchShortProject(project.id, (current) => ({
            ...current,
            publish: { ...defaultPublishDraft(current), ...fields, updatedAt: new Date().toISOString() },
        }));
    };

    async function runDraftCopy() {
        if (!textModel || drafting || exporting) return;
        const task = new AbortController();
        controller.current = task;
        setDrafting(true);
        setError("");
        try {
            const generated = await draftPublishCopy(project, draft.platform, textModel, task.signal);
            if (task.signal.aborted) return;
            if (!generated) {
                setError(t("cloud.shorts.batch.invalidCopy"));
                return;
            }
            updateDraft(generated);
        } catch (cause) {
            if (!task.signal.aborted) setError(problemMessage(cause, t("errors:PROVIDER_FAILED")));
        } finally {
            controller.current = null;
            setDrafting(false);
        }
    }

    async function downloadBundle() {
        const chosen = availableRenders.filter((entry) => selectedKeys.includes(entry.key));
        if (!chosen.length || exporting) return;
        const task = new AbortController();
        controller.current = task;
        setExporting(true);
        setError("");
        try {
            const zip = await buildPublishBundle(chosen, aiNotice, task.signal);
            triggerBlobDownload(zip, "fantasmai-publish-bundle.zip");
            const now = new Date().toISOString();
            const ids = new Set(chosen.map((entry) => entry.project.id));
            for (const id of ids) {
                await patchShortProject(id, (current) => ({
                    ...current,
                    publish: { ...defaultPublishDraft(current), exportedAt: now },
                }));
            }
            toast.success(t("cloud.shorts.batch.bundleReady", { count: chosen.length }), workbenchMessageOptions.success);
        } catch (cause) {
            if (!task.signal.aborted) setError(problemMessage(cause, t("common:status.error")));
        } finally {
            controller.current = null;
            setExporting(false);
        }
    }

    async function handleNativeShare() {
        if (!currentRender) return;
        try {
            await shareRenderedVideo(project, currentRender, postText);
        } catch (cause) {
            if (!(cause instanceof DOMException && cause.name === "AbortError")) {
                toast.error(problemMessage(cause, t("common:status.error")), workbenchMessageOptions.error);
            }
        }
    }

    const toggleKey = (key: string) => {
        setSelectedKeys((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
    };
    const chosenCount = availableRenders.filter((entry) => selectedKeys.includes(entry.key)).length;
    const scheduleItems = useMemo(() => {
        const list = seriesEpisodes(projects, project);
        const [yearStr, monthStr, dayStr] = startDate.split("-");
        const [hourStr, minStr] = postTime.split(":");
        const year = Number(yearStr) || new Date().getFullYear();
        const month = (Number(monthStr) || 1) - 1;
        const day = Number(dayStr) || 1;
        const hour = Number(hourStr) || 19;
        const minute = Number(minStr) || 0;
        return list.map((item, idx) => {
            const startAt = new Date(year, month, day + idx * cadenceDays, hour, minute, 0, 0);
            const epPrefix = item.episodeNumber ? `${t("cloud.shorts.series.episodeBadge", { number: item.episodeNumber })} · ` : "";
            const label = `${epPrefix}${item.title || item.topic || t("cloud.shorts.defaultTitle")}`;
            const copy = formatPublishText(defaultPublishDraft(item), aiNotice);
            return {
                id: item.id,
                startAt,
                title: `[${PLATFORM_LABELS[draft.platform]}] ${label}`,
                description: [copy, preset.uploadUrl].filter(Boolean).join("\n\n"),
            };
        });
    }, [projects, project, startDate, postTime, cadenceDays, t, draft.platform, aiNotice, preset.uploadUrl]);

    function downloadSchedule() {
        const ics = buildReleaseScheduleIcs(scheduleItems);
        triggerBlobDownload(new Blob([ics], { type: "text/calendar;charset=utf-8" }), "fantasmai-release-schedule.ics");
        toast.success(t("cloud.shorts.batch.calendarReady"), workbenchMessageOptions.success);
    }

    const chipClass = (selected: boolean) =>
        `inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs transition-colors disabled:opacity-60 ${selected ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`;

    return <div className="flex flex-col gap-4">
        <section className="space-y-3 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold">{t("cloud.shorts.batch.copyTitle")}</span>
                <div className="flex flex-wrap items-center gap-1.5">
                    {PUBLISH_PLATFORMS.map((platform) => (
                        <button key={platform} type="button" disabled={drafting || exporting} aria-pressed={draft.platform === platform}
                            onClick={() => updateDraft({ platform })} className={chipClass(draft.platform === platform)}>
                            {PLATFORM_LABELS[platform]}
                        </button>
                    ))}
                </div>
            </div>
            <p className="text-xs text-muted-foreground">
                {t("cloud.shorts.batch.recommendedAspects", { aspects: preset.aspects.join(" / ") })}
                {" · "}
                {hostedText
                    ? [hostedText.displayName, ...formatModelPrices(hostedText, i18n.language)].join(" · ")
                    : textModel ? modelOptionLabel(config, textModel) : t(ownKey ? "cloud.ownKey.needModel" : "errors:MODEL_UNAVAILABLE")}
            </p>
            <div className="flex flex-wrap gap-2">
                {drafting ? (
                    <Button type="button" size="xs" variant="outline" onClick={() => controller.current?.abort()}>
                        <Loader2 className="animate-spin" aria-hidden />{t("common:actions.cancel")}
                    </Button>
                ) : (
                    <Button type="button" size="xs" variant="secondary" disabled={!textModel || exporting} onClick={() => void runDraftCopy()}>
                        <Sparkles aria-hidden />{t("cloud.shorts.batch.draftCopy")}
                    </Button>
                )}
                <Button type="button" size="xs" variant="outline" disabled={!postText} onClick={() => {
                    navigator.clipboard.writeText(postText).then(
                        () => toast.success(t("workbench:markdown.copied"), workbenchMessageOptions.success),
                        () => toast.error(t("workbench:copyFailed"), workbenchMessageOptions.error),
                    );
                }}>
                    <Copy aria-hidden />{t("cloud.shorts.batch.copyPost")}
                </Button>
                {currentCaptions.length > 0 && (
                    <Button type="button" size="xs" variant="outline"
                        onClick={() => triggerBlobDownload(new Blob([formatSrt(currentCaptions)], { type: "application/x-subrip" }), `${safeSlug(project.title || project.topic)}.srt`)}>
                        <Subtitles aria-hidden />{t("cloud.shorts.batch.downloadSrt")}
                    </Button>
                )}
                {canNativeShareFiles() && currentRender && (
                    <Button type="button" size="xs" variant="outline" onClick={() => void handleNativeShare()}>
                        <Share2 aria-hidden />{t("cloud.shorts.batch.shareVideo")}
                    </Button>
                )}
                {currentRender && (
                    <Button type="button" size="xs" variant="secondary" disabled={exporting} onClick={() => {
                        void sendToPlatformDraft(project, currentRender, draft.platform, postText).then(
                            (outcome) => toast.success(t(
                                outcome === "shared" ? "cloud.shorts.batch.postSharedToast" : "cloud.shorts.batch.postOpenedToast",
                                { platform: PLATFORM_LABELS[draft.platform] },
                            ), workbenchMessageOptions.success),
                            (cause) => toast.error(problemMessage(cause, t("common:status.error")), workbenchMessageOptions.error),
                        );
                    }}>
                        <ExternalLink aria-hidden />{t("cloud.shorts.batch.postToPlatform", { platform: PLATFORM_LABELS[draft.platform] })}
                    </Button>
                )}
                <a href={preset.uploadUrl} target="_blank" rel="noopener noreferrer"
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium text-foreground hover:bg-accent">
                    <ExternalLink className="size-3" aria-hidden />
                    {t("cloud.shorts.batch.openPlatform", { platform: PLATFORM_LABELS[draft.platform] })}
                </a>
            </div>
            <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">{t("cloud.shorts.batch.fieldTitle")}</span>
                <Input maxLength={100} disabled={drafting || exporting} value={draft.title}
                    onChange={(event) => updateDraft({ title: event.target.value })} className="h-8 text-xs md:text-xs" />
            </label>
            <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">{t("cloud.shorts.batch.fieldDescription")}</span>
                <Textarea rows={2} maxLength={500} disabled={drafting || exporting} value={draft.description}
                    onChange={(event) => updateDraft({ description: event.target.value })} className="min-h-14 text-xs md:text-xs" />
            </label>
            <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">{t("cloud.shorts.batch.fieldHashtags")}</span>
                <Input maxLength={200} disabled={drafting || exporting} value={draft.hashtags}
                    onChange={(event) => updateDraft({ hashtags: event.target.value })} className="h-8 text-xs md:text-xs" />
            </label>
            <div className="flex items-center justify-between gap-3">
                <Label htmlFor="shorts-ai-disclosure" className="text-xs font-normal text-muted-foreground">
                    {t("cloud.shorts.batch.discloseAi")}
                </Label>
                <Switch id="shorts-ai-disclosure" checked={draft.discloseAi} disabled={exporting}
                    onCheckedChange={(discloseAi) => updateDraft({ discloseAi })} />
            </div>
        </section>

        <section className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold">{t("cloud.shorts.batch.bundleTitle")}</span>
                <div className="flex items-center gap-2">
                    <Button type="button" size="xs" variant="ghost" disabled={exporting || !availableRenders.length}
                        onClick={() => setSelectedKeys(availableRenders.filter((entry) => preset.aspects.includes(entry.render.aspectRatio)).map((entry) => entry.key))}>
                        {t("cloud.shorts.batch.matchPlatform", { platform: PLATFORM_LABELS[draft.platform] })}
                    </Button>
                    <Button type="button" size="xs" variant="ghost" disabled={exporting || !availableRenders.length}
                        onClick={() => setSelectedKeys(availableRenders.map((entry) => entry.key))}>
                        {t("cloud.shorts.batch.selectAll")}
                    </Button>
                </div>
            </div>
            {!availableRenders.length ? (
                <p className="text-xs text-muted-foreground">{t("cloud.shorts.batch.noRenders")}</p>
            ) : (
                <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                    {availableRenders.map(({ key, project: item, render }) => {
                        const checked = selectedKeys.includes(key);
                        return <li key={key} className="flex items-center gap-2.5 rounded-md border border-border px-2.5 py-2 text-xs">
                            <input type="checkbox" checked={checked} disabled={exporting}
                                aria-label={`${item.title || item.topic || t("cloud.shorts.defaultTitle")} ${render.aspectRatio}`}
                                onChange={() => toggleKey(key)} className="accent-primary" />
                            <span className="min-w-0 flex-1 truncate font-medium">
                                {item.title || item.topic || t("cloud.shorts.defaultTitle")}
                            </span>
                            <span className="shrink-0 tabular-nums text-muted-foreground">
                                {render.aspectRatio} · {render.resolution} · {render.locale ?? item.contentLocale} · {formatDuration(render.durationSec)}
                            </span>
                        </li>;
                    })}
                </ul>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <p className="text-xs text-muted-foreground">{t("cloud.shorts.batch.bundleHint")}</p>
                <Button type="button" size="sm" disabled={exporting || !chosenCount} onClick={() => void downloadBundle()}>
                    {exporting ? <Loader2 className="animate-spin" aria-hidden /> : <FileArchive aria-hidden />}
                    <Download className="sr-only" aria-hidden />
                    {t("cloud.shorts.batch.downloadBundle", { count: chosenCount })}
                </Button>
            </div>
        </section>

        <section className="space-y-2.5 rounded-lg border border-border p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <p className="font-semibold">{t("cloud.shorts.batch.scheduleTitle")}</p>
                    <p className="text-muted-foreground">{t("cloud.shorts.batch.scheduleHint")}</p>
                </div>
                <Button type="button" size="sm" variant="outline" disabled={!scheduleItems.length} onClick={downloadSchedule}>
                    <Calendar className="size-3.5" aria-hidden />
                    {t("cloud.shorts.batch.downloadCalendar")}
                </Button>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
                <label className="flex flex-col gap-1">
                    <span className="text-muted-foreground">{t("cloud.shorts.batch.startDate")}</span>
                    <Input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} className="h-8 text-xs md:text-xs" />
                </label>
                <label className="flex flex-col gap-1">
                    <span className="text-muted-foreground">{t("cloud.shorts.batch.postTime")}</span>
                    <Input type="time" value={postTime} onChange={(event) => setPostTime(event.target.value)} className="h-8 text-xs md:text-xs" />
                </label>
                <div className="flex flex-col gap-1">
                    <span className="text-muted-foreground">{t("cloud.shorts.batch.cadenceLabel")}</span>
                    <div className="flex flex-wrap gap-1">
                        {CADENCE_DAYS.map((days) => (
                            <button key={days} type="button" aria-pressed={cadenceDays === days} onClick={() => setCadenceDays(days)}
                                className={chipClass(cadenceDays === days)}>
                                {t(`cloud.shorts.batch.cadence_${days}`)}
                            </button>
                        ))}
                    </div>
                </div>
            </div>
            <ul className="space-y-1 text-muted-foreground">
                {scheduleItems.slice(0, 5).map((entry) => (
                    <li key={entry.id} className="flex items-center justify-between gap-2 truncate">
                        <span className="truncate font-medium text-foreground">{entry.title}</span>
                        <span className="shrink-0 tabular-nums">{entry.startAt.toLocaleString(i18n.language, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                    </li>
                ))}
            </ul>
        </section>

        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>;
}
