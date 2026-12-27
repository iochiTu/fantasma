import {
    FRAME_MODES, RENDER_RESOLUTIONS,
    type AspectRatio, type FrameMode, type RenderResolution,
} from "@fantasmai/contracts";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@infinite-canvas/plugin-sdk/ui/tabs";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { AlertCircle, CheckCircle2, Loader2, Play, Share2, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { openBuyCredits } from "../../billing";
import { shortRenderCredits, useShortRenderSupport } from "../render-price";
import { useCredits } from "../../credits";
import {
    estimateShortCredits, isShortsOwnKey, plannedSeconds, problemMessage, renderProjectAspects, runFullShortPipeline,
} from "../pipeline";
import { defaultPublishDraft, shortPublishItem } from "../publish";
import { seriesEpisodes } from "../series";
import { scriptProblem } from "../script";
import { patchShortProject, type ShortProject, type ShortPublishDraft } from "../store";
import { PublishKit } from "./publish-kit";

const ALL_ASPECTS: readonly AspectRatio[] = ["9:16", "16:9", "1:1"];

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
            {open && <Tabs defaultValue="produce" className="min-w-0 gap-3">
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
    const { t } = useTranslation("workbench");
    const items = useMemo(() => projects.map(shortPublishItem), [projects]), item = useMemo(() => shortPublishItem(project), [project]);
    const schedule = useMemo(() => seriesEpisodes(projects, project).map((episode) => ({
        item: shortPublishItem(episode),
        label: `${episode.episodeNumber ? `${t("cloud.shorts.series.episodeBadge", { number: episode.episodeNumber })} · ` : ""}${episode.title || episode.topic || t("cloud.shorts.defaultTitle")}`,
    })), [projects, project, t]);
    const change = (id: string, fields: Partial<ShortPublishDraft>) => patchShortProject(id, (current) => ({ ...current, publish: { ...defaultPublishDraft(current), ...fields } }));
    return <PublishKit item={item} items={items} schedule={schedule} textModelId={project.textModelId} bundle={{ app: "fantasmai-shorts", idKey: "projectId" }}
        copyTitle={t("cloud.shorts.batch.copyTitle")} scheduleHint={t("cloud.shorts.batch.scheduleHint")}
        onDraft={(id, fields) => void change(id, { ...fields, updatedAt: new Date().toISOString() })}
        onExported={async (ids) => { for (const id of ids) await change(id, { exportedAt: new Date().toISOString() }); }}
        onExportingChange={onExportingChange} />;
}
