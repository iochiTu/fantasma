import { formatDuration, formatRelativeTime } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog } from "radix-ui";
import { AlertCircle, CheckCircle2, Clapperboard, Download, ExternalLink, Film, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useAsset } from "../../stories/api";
import { Card } from "../../stories/cards";
import { AssetVideo } from "../../stories/media";
import type { PipelinePhase, PipelineProgress } from "../pipeline";
import type { ShortProject } from "../store";

const PIPELINE_STEPS: readonly Exclude<PipelinePhase, "idle" | "done" | "failed" | "canceled">[] = [
    "script",
    "visuals",
    "voiceover",
    "render",
];

type PreviewPanelProps = {
    project: ShortProject;
    projects: ShortProject[];
    progress: PipelineProgress;
    busy: boolean;
    onSelectProject: (id: string) => void;
    onDeleteProject: (id: string) => void;
    onRerender: () => void;
};

function downloadFilename(title: string): string {
    const clean = title.trim().replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").slice(0, 80).trim();
    return `${clean || "short"}.mp4`;
}

export function PreviewPanel({
    project,
    projects,
    progress,
    busy,
    onSelectProject,
    onDeleteProject,
    onRerender,
}: PreviewPanelProps) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const [deleteTarget, setDeleteTarget] = useState<ShortProject | null>(null);
    const latestRender = project.renders[0];
    const renderAsset = useAsset(latestRender?.assetId);
    const hasVisuals = project.shots.some((shot) => Boolean(shot.localAssetId));

    const activeIndex = PIPELINE_STEPS.indexOf(progress.phase as (typeof PIPELINE_STEPS)[number]);
    const percent = Math.max(0, Math.min(100, Math.round(progress.progress * 100)));

    return <div className="flex flex-col gap-4">
        <Card title={t("cloud.shorts.preview.pipelineTitle")} hint={t("cloud.shorts.preview.pipelineHint")}>
            <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-2">
                {PIPELINE_STEPS.map((step, index) => {
                    const skipped = step === "voiceover" && !project.voiceoverEnabled;
                    const done = progress.phase === "done"
                        || (step === "script" && project.shots.length > 0 && progress.phase !== "script")
                        || (step === "visuals" && hasVisuals && activeIndex > 1)
                        || (step === "voiceover" && project.voiceoverEnabled && activeIndex > 2)
                        || (step === "render" && Boolean(latestRender) && !busy && progress.phase === "idle");
                    const active = busy && progress.phase === step;
                    return <li key={step} className={`flex items-center gap-2 rounded-md border px-2.5 py-2 text-xs ${active ? "border-primary bg-primary/10 font-medium" : "border-border"}`}>
                        {active ? <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
                            : done ? <CheckCircle2 className="size-3.5 shrink-0 text-primary" aria-hidden />
                                : <span className="flex size-3.5 shrink-0 items-center justify-center rounded-full border border-muted-foreground/40 text-[10px] text-muted-foreground">{index + 1}</span>}
                        <span className="truncate">{skipped ? t("cloud.shorts.steps.voiceoverSkipped") : t(`cloud.shorts.steps.${step}`)}</span>
                    </li>;
                })}
            </ol>

            {busy || progress.phase === "done" ? <div className="flex flex-col gap-1.5 rounded-md bg-muted/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium">{progress.stepLabel}</span>
                    {progress.mcpTool ? <span className="rounded bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        MCP: {progress.mcpTool}
                    </span> : null}
                </div>
                {progress.detail ? <p className="line-clamp-2 text-xs text-muted-foreground">{progress.detail}</p> : null}
                <div role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}
                    className="h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full bg-primary transition-[width] duration-200" style={{ width: `${percent}%` }} />
                </div>
            </div> : null}

            {progress.phase === "failed" && progress.error ? <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>{progress.error}</span>
            </div> : null}
            {progress.phase === "canceled" ? <p className="text-xs text-muted-foreground">{t("cloud.shorts.preview.canceled")}</p> : null}
        </Card>

        <Card title={t("cloud.shorts.preview.outputTitle")}>
            {latestRender ? <div className="flex flex-col gap-3">
                <AssetVideo
                    assetId={latestRender.assetId}
                    aspect={latestRender.aspectRatio}
                    label={project.title || project.topic || t("cloud.shorts.defaultTitle")}
                    className="max-h-[28rem] w-auto max-w-full self-center"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                        {latestRender.resolution} · {formatDuration(latestRender.durationSec)} · {t(`cloud.shorts.preview.via_${latestRender.via}`)}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                        {renderAsset ? <a href={renderAsset.url} download={downloadFilename(project.title || project.topic)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium text-foreground hover:bg-accent">
                            <Download className="size-3.5" aria-hidden />
                            {t("common:actions.download")}
                        </a> : null}
                        <Button type="button" size="sm" variant="outline" disabled={busy || !hasVisuals} onClick={onRerender}>
                            <RefreshCw className="size-3.5" aria-hidden />
                            {t("cloud.shorts.preview.rerender")}
                        </Button>
                        <Link to="/assets" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium text-foreground hover:bg-accent">
                            <ExternalLink className="size-3.5" aria-hidden />
                            {t("cloud.shorts.preview.openAssets")}
                        </Link>
                    </div>
                </div>
            </div> : <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                <Film className="size-8 opacity-50" aria-hidden />
                <p>{t("cloud.shorts.preview.empty")}</p>
                {hasVisuals ? <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onRerender}>
                    <Clapperboard className="size-4" aria-hidden />
                    {t("cloud.shorts.preview.renderNow")}
                </Button> : null}
            </div>}
        </Card>

        <Card title={t("cloud.shorts.history.title")}>
            {!projects.length ? <p className="text-xs text-muted-foreground">{t("cloud.shorts.history.empty")}</p> : <ul className="flex flex-col gap-2">
                {projects.slice(0, 12).map((item) => {
                    const active = item.id === project.id;
                    return <li key={item.id} className={`flex items-center gap-2 rounded-md border px-3 py-2 transition-colors ${active ? "border-primary bg-accent/50" : "border-border hover:bg-accent/30"}`}>
                        <button type="button" disabled={busy} onClick={() => onSelectProject(item.id)}
                            className="flex min-w-0 flex-1 flex-col gap-0.5 text-left disabled:opacity-60">
                            <span className="truncate text-sm font-medium">
                                {item.title || item.topic || t("cloud.shorts.defaultTitle")}
                            </span>
                            <span className="truncate text-xs text-muted-foreground">
                                {t("cloud.stories.shots", { count: item.shots.length })} · {formatRelativeTime(i18n.language, item.updatedAt)}
                            </span>
                        </button>
                        <Button type="button" size="icon-sm" variant="ghost" disabled={busy}
                            aria-label={t("cloud.shorts.history.delete")} onClick={() => setDeleteTarget(item)}>
                            <Trash2 className="size-3.5" aria-hidden />
                        </Button>
                    </li>;
                })}
            </ul>}
        </Card>

        <Dialog.Root open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-[1100] bg-black/45" />
                <Dialog.Content className="fixed left-1/2 top-1/2 z-[1100] w-[min(400px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl outline-none">
                    <Dialog.Title className="text-base font-semibold">{t("cloud.shorts.history.deleteTitle")}</Dialog.Title>
                    <Dialog.Description className="mt-2 text-sm text-muted-foreground">
                        {t("cloud.shorts.history.deleteBody", { title: deleteTarget?.title || deleteTarget?.topic || t("cloud.shorts.defaultTitle") })}
                    </Dialog.Description>
                    <footer className="mt-5 flex justify-end gap-2">
                        <Button type="button" variant="outline" onClick={() => setDeleteTarget(null)}>{t("common:actions.cancel")}</Button>
                        <Button type="button" variant="destructive" onClick={() => {
                            if (deleteTarget) onDeleteProject(deleteTarget.id);
                            setDeleteTarget(null);
                        }}>
                            {t("common:actions.confirmDelete")}
                        </Button>
                    </footer>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    </div>;
}
