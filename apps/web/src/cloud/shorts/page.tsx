import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@infinite-canvas/plugin-sdk/ui/tabs";
import { Sheet, SheetContent, SheetTitle } from "@workbench/components/ui/sheet";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { useAssetStore } from "@workbench/stores/use-asset-store";
import { CloudUpload, Loader2, Newspaper, Play, Plus, Square } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { openBuyCredits } from "../billing";
import { useCredits } from "../credits";
import { syncShortToCloud } from "../stories/cloud-sync";
import { AskDialog, type Question } from "./components/ask-dialog";
import { EasyStudio } from "./components/easy-studio";
import { FeedPanel } from "./components/feed-panel";
import { PreviewPanel } from "./components/preview-panel";
import { ScriptPanel, TOPIC_FIELD_ID } from "./components/script-panel";
import { SettingsPanel } from "./components/settings-panel";
import { VoiceLibraryProvider } from "./components/voice-profiles";
import { CommercialTemplates } from "./components/commercial-templates";
import { BatchPublishDialog } from "./components/batch-publish";
import { SeasonSplitterDialog } from "./components/season-dialog";
import { NextEpisodeButton, SeriesEpisodeBar } from "./components/series-controls";
import { useFeed } from "./feed";
import {
    checkShotReferences, draftProjectScript, estimateShortCredits, generateShotVisual, generateShotVoice, isShortsOwnKey,
    problemMessage, renderProjectAspects, renderProjectVideo, runFullShortPipeline, scriptProblemMessage, type PipelineProgress,
} from "./pipeline";
import { useShortRenderSupport } from "./render-price";
import { fillTopic, scriptProblem, topicIsTyped } from "./script";
import {
    createShortProject, deleteShortProject, patchShortProject, useShortProject, useShortProjects, type ShortProject,
} from "./store";

const IDLE_PROGRESS: PipelineProgress = { phase: "idle", stepLabel: "", progress: 0 };
/** "off" once the user has hidden the sidebar with topics and news. */
const FEED_KEY = "fantasmai:shorts-feed";
const STUDIO_MODE_KEY = "fantasmai:shorts-studio-mode";
type StudioMode = "easy" | "pro";

function useIsDesktopGrid() {
    const [isDesktop, setIsDesktop] = useState(
        () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(min-width: 80rem)").matches,
    );
    useEffect(() => {
        if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
        const query = window.matchMedia("(min-width: 80rem)");
        const update = () => setIsDesktop(query.matches);
        update();
        query.addEventListener("change", update);
        return () => query.removeEventListener("change", update);
    }, []);
    return isDesktop;
}

export function ShortsRoute() {
    const { id } = useParams<{ id?: string }>();
    const [searchParams, setSearchParams] = useSearchParams();
    const navigate = useNavigate();
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const ownKey = isShortsOwnKey();
    const credits = useCredits();
    const isDesktop = useIsDesktopGrid();
    const { projects, loading: listLoading } = useShortProjects();
    const { project, loading: itemLoading } = useShortProject(id);
    const [progress, setProgress] = useState<PipelineProgress>(IDLE_PROGRESS);
    const [busy, setBusy] = useState(false);
    const [batchBusy, setBatchBusy] = useState(false);
    const [syncingCloud, setSyncingCloud] = useState(false);
    const pageBusy = busy || batchBusy || syncingCloud;
    const [studioMode, setStudioMode] = useState<StudioMode>(() => (localStorage.getItem(STUDIO_MODE_KEY) === "pro" ? "pro" : "easy"));
    const [mobileTab, setMobileTab] = useState("script");
    const [question, setQuestion] = useState<Question | null>(null);
    /** The topics and news sidebar: beside the studio on wide screens, a drawer on narrow ones. */
    const [feedShown, setFeedShown] = useState(() => localStorage.getItem(FEED_KEY) !== "off");
    const [feedDrawer, setFeedDrawer] = useState(false);
    const feedBeside = studioMode === "pro" && !ownKey && isDesktop && feedShown;
    const feed = useFeed(!ownKey, feedBeside || feedDrawer);
    const runAbortRef = useRef<AbortController | null>(null);
    const creatingInitialRef = useRef(false);
    const autoDraftRef = useRef<string | null>(null);

    const changeStudioMode = (next: StudioMode) => {
        setStudioMode(next);
        localStorage.setItem(STUDIO_MODE_KEY, next);
    };

    useEffect(() => () => runAbortRef.current?.abort(), []);

    useEffect(() => {
        if (id || listLoading || !projects) return;
        if (projects.length) {
            navigate(`/shorts/${encodeURIComponent(projects[0]!.id)}`, { replace: true });
            return;
        }
        if (creatingInitialRef.current) return;
        creatingInitialRef.current = true;
        void createShortProject(i18n.language).then((created) => {
            navigate(`/shorts/${encodeURIComponent(created.id)}`, { replace: true });
        }).finally(() => {
            creatingInitialRef.current = false;
        });
    }, [id, listLoading, projects, navigate, i18n.language]);

    const updateProject = useCallback((updater: (current: ShortProject) => ShortProject) => {
        if (!id) return;
        void patchShortProject(id, updater);
    }, [id]);

    const runTask = useCallback(async (task: (signal: AbortSignal) => Promise<void>): Promise<boolean> => {
        if (busy || batchBusy) return false;
        const controller = new AbortController();
        runAbortRef.current = controller;
        setBusy(true);
        try {
            await task(controller.signal);
            return true;
        } catch (error) {
            const canceled = controller.signal.aborted
                || (error instanceof DOMException && error.name === "AbortError")
                || (error instanceof Error && error.name === "AbortError");
            if (canceled) {
                setProgress({ phase: "canceled", stepLabel: t("cloud.shorts.preview.canceled"), progress: 0 });
            } else {
                const message = problemMessage(error, t("common:status.error"));
                setProgress({ phase: "failed", stepLabel: t("common:status.error"), error: message, progress: 0 });
                toast.error(message, workbenchMessageOptions.error);
            }
            return false;
        } finally {
            if (runAbortRef.current === controller) runAbortRef.current = null;
            setBusy(false);
        }
    }, [busy, batchBusy, t]);

    useEffect(() => {
        if (!project || listLoading || itemLoading) return;
        if (searchParams.get("autodraft") !== "1") return;
        setSearchParams((current) => {
            const next = new URLSearchParams(current);
            next.delete("autodraft");
            return next;
        }, { replace: true });
        if (autoDraftRef.current === project.id) return;
        if (project.topic.trim() && project.shots.length === 0 && !busy && !batchBusy) {
            autoDraftRef.current = project.id;
            void runTask(async (signal) => {
                await draftProjectScript(project.id, { signal, onProgress: setProgress });
                setProgress(IDLE_PROGRESS);
            });
        }
    }, [project, listLoading, itemLoading, searchParams, setSearchParams, busy, batchBusy, runTask]);

    const handleNew = async () => {
        if (pageBusy) return;
        const created = await createShortProject(i18n.language);
        setProgress(IDLE_PROGRESS);
        navigate(`/shorts/${encodeURIComponent(created.id)}`);
    };

    const handleDelete = async (targetId: string) => {
        await deleteShortProject(targetId);
        if (targetId === id) {
            const remaining = (projects ?? []).filter((item) => item.id !== targetId);
            if (remaining[0]) navigate(`/shorts/${encodeURIComponent(remaining[0].id)}`, { replace: true });
            else navigate("/shorts", { replace: true });
        }
    };

    const assets = useAssetStore((state) => state.assets);
    const renderSupport = useShortRenderSupport();
    const estimate = useMemo(() => (project ? estimateShortCredits(project) : null), [project, assets, renderSupport]);
    const shortOfCredits = Boolean(!ownKey && estimate && credits !== undefined && credits.available < estimate.total);

    if (!id || listLoading || itemLoading) {
        return <div className="studio-surface flex h-full items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {t("common:status.loading")}
        </div>;
    }

    if (!project) {
        return <div className="studio-surface flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
            <p className="text-sm text-muted-foreground">{t("cloud.shorts.notFound")}</p>
            <Button type="button" onClick={() => void handleNew()}>
                <Plus className="size-4" aria-hidden />
                {t("cloud.shorts.newShort")}
            </Button>
        </div>;
    }

    const problem = scriptProblem(project);
    const canStartFull = !problem && Boolean(project.topic.trim() || project.shots.length);

    /** Puts a suggested topic in the field, asking first when it would replace the user's own words. */
    const suggestTopic = (text: string) => {
        const fill = () => {
            updateProject((current) => fillTopic(current, text));
            setMobileTab("script");
            requestAnimationFrame(() => document.getElementById(TOPIC_FIELD_ID)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
        };
        if (!topicIsTyped(project) || project.topic.trim() === text) return fill();
        setQuestion({
            title: t("cloud.shorts.script.topicReplaceTitle"),
            body: t("cloud.shorts.script.topicReplaceBody", { current: project.topic.trim().slice(0, 200), topic: text }),
            actions: [{ label: t("cloud.shorts.script.topicReplaceAction"), run: fill }],
        });
    };

    const showFeed = (shown: boolean) => {
        if (!isDesktop) return setFeedDrawer(shown);
        setFeedShown(shown);
        localStorage.setItem(FEED_KEY, shown ? "on" : "off");
    };

    const handleDubbed = (targetId: string, voiceShotIds: string[]) => {
        if (targetId !== project.id) {
            setProgress(IDLE_PROGRESS);
            navigate(`/shorts/${encodeURIComponent(targetId)}`);
        }
        if (voiceShotIds.length) {
            void runTask(async (signal) => {
                for (const [index, shotId] of voiceShotIds.entries()) {
                    signal.throwIfAborted();
                    await generateShotVoice(targetId, shotId, {
                        signal, onProgress: setProgress, progressAt: index / voiceShotIds.length,
                    });
                }
                setProgress(IDLE_PROGRESS);
            });
        }
    };

    const scriptNode = <ScriptPanel
        project={project}
        busy={pageBusy}
        onUpdate={updateProject}
        onAsk={setQuestion}
        onFillTopic={suggestTopic}
        onDraftScript={() => void runTask(async (signal) => {
            await draftProjectScript(project.id, { signal, onProgress: setProgress });
            setProgress(IDLE_PROGRESS);
        })}
        onGenerateVisual={(shots, action, lines = []) => void runTask(async (signal) => {
            const count = shots.length + lines.length;
            if (shots.length) await checkShotReferences(project, shots, action);
            for (const [index, shot] of shots.entries()) {
                signal.throwIfAborted();
                await generateShotVisual(project.id, shot.id, {
                    signal, onProgress: setProgress, action, progressAt: index / count,
                });
            }
            for (const [index, shot] of lines.entries()) {
                signal.throwIfAborted();
                await generateShotVoice(project.id, shot.id, {
                    signal, onProgress: setProgress, progressAt: (shots.length + index) / count,
                });
            }
            setProgress(IDLE_PROGRESS);
        })}
        onGenerateVoice={(shotId) => void runTask(async (signal) => {
            await generateShotVoice(project.id, shotId, { signal, onProgress: setProgress });
            setProgress(IDLE_PROGRESS);
        })}
        onDubbed={handleDubbed}
    />;
    const settingsNode = <SettingsPanel project={project} busy={pageBusy} onUpdate={updateProject} onAsk={setQuestion} />;
    const previewNode = <PreviewPanel
        project={project}
        projects={projects ?? []}
        progress={progress}
        busy={pageBusy}
        onSelectProject={(nextId) => { setProgress(IDLE_PROGRESS); navigate(`/shorts/${encodeURIComponent(nextId)}`); }}
        onDeleteProject={(targetId) => void handleDelete(targetId)}
        onRerender={() => void runTask(async (signal) => {
            await renderProjectVideo(project.id, { signal, onProgress: setProgress });
            setProgress({ phase: "done", stepLabel: t("cloud.shorts.steps.done"), progress: 1 });
        })}
        onExportAspects={({ aspects, resolution, frameMode }) => void runTask(async (signal) => {
            await renderProjectAspects(project.id, { aspects, resolution, frameMode, signal, onProgress: setProgress });
            setProgress({ phase: "done", stepLabel: t("cloud.shorts.steps.done"), progress: 1 });
            toast.success(t("cloud.shorts.export.finishedToast", { count: aspects.length }), workbenchMessageOptions.success);
        })}
    />;

    const handleSyncCloud = async () => {
        if (!project || ownKey || pageBusy) return;
        setSyncingCloud(true);
        try {
            await syncShortToCloud(project);
            toast.success(t("cloud.cloudSync.syncedToast"), workbenchMessageOptions.success);
        } catch (err) {
            toast.error(problemMessage(err, t("cloud.cloudSync.syncFailed")), workbenchMessageOptions.error);
        } finally {
            setSyncingCloud(false);
        }
    };

    const modeToggle = <div role="group" aria-label={t("cloud.shorts.easy.modeSwitchLabel")} className="inline-flex rounded-lg border border-border bg-muted p-0.5">
        {(["easy", "pro"] as const).map((modeOption) => {
            const active = studioMode === modeOption;
            return <button key={modeOption} type="button" aria-pressed={active} onClick={() => changeStudioMode(modeOption)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
                {t(modeOption === "easy" ? "cloud.shorts.easy.modeEasy" : "cloud.shorts.easy.modePro")}
            </button>;
        })}
    </div>;

    return <VoiceLibraryProvider><div className="studio-surface flex h-full">
        <div className="@container h-full min-w-0 flex-1 overflow-y-auto">
            <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 p-4 sm:p-6">
                <header className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                            <h1 className="studio-title">{t("cloud.shorts.title")}</h1>
                            {studioMode === "pro" ? <span className="rounded-full border border-border bg-card px-2.5 py-0.5 text-xs text-muted-foreground">
                                {t(ownKey ? "cloud.shorts.modeOwnKey" : "cloud.shorts.modeCloudMcp")}
                            </span> : null}
                        </div>
                        <p className="text-sm text-muted-foreground">
                            {t(studioMode === "easy" ? "cloud.shorts.easy.subtitle" : "cloud.shorts.subtitle")}
                        </p>
                    </div>

                    {studioMode === "easy" ? <div className="flex flex-wrap items-center gap-2">
                        {modeToggle}
                        {!ownKey ? <Button type="button" size="sm" variant="outline" disabled={pageBusy} onClick={() => void handleSyncCloud()}>
                            {syncingCloud ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <CloudUpload className="size-3.5" aria-hidden />}
                            {t(syncingCloud ? "cloud.cloudSync.syncing" : "cloud.cloudSync.syncToCloud")}
                        </Button> : null}
                        {shortOfCredits ? <Button type="button" size="sm" variant="outline" onClick={() => openBuyCredits("buy")}>
                            {t("common:credits.buyAction")}
                        </Button> : null}
                        <Button type="button" variant="outline" disabled={pageBusy} onClick={() => void handleNew()}>
                            <Plus className="size-4" aria-hidden />
                            {t("cloud.shorts.newShort")}
                        </Button>
                        {busy ? <Button type="button" variant="destructive" onClick={() => runAbortRef.current?.abort()}>
                            <Square className="size-4" aria-hidden />
                            {t("cloud.shorts.stopPipeline")}
                        </Button> : null}
                    </div> : <div className="flex flex-wrap items-center gap-2">
                        {modeToggle}
                        {!ownKey ? <span className="text-xs text-muted-foreground">
                            {estimate ? t("cloud.shorts.estimatedCost", { credits: t("common:credits.amount", { count: estimate.total }) })
                                : t(project.shots.length ? "cloud.shorts.board.unpriced" : "cloud.shorts.board.afterDraft")}
                        </span> : null}
                        {ownKey || feedBeside ? null : <Button type="button" variant="outline" onClick={() => showFeed(true)}>
                            <Newspaper className="size-4" aria-hidden />
                            {t("cloud.shorts.feed.title")}
                            {feed.unseen.size ? <span className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] leading-none font-medium text-primary-foreground">
                                {t("cloud.shorts.feed.newCount", { count: feed.unseen.size })}
                            </span> : null}
                        </Button>}
                        {shortOfCredits ? <Button type="button" size="sm" variant="outline" onClick={() => openBuyCredits("buy")}>
                            {t("common:credits.buyAction")}
                        </Button> : null}
                        {!ownKey ? <Button type="button" variant="outline" disabled={pageBusy} onClick={() => void handleSyncCloud()}>
                            {syncingCloud ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CloudUpload className="size-4" aria-hidden />}
                            {t(syncingCloud ? "cloud.cloudSync.syncing" : "cloud.cloudSync.syncToCloud")}
                        </Button> : null}
                        <BatchPublishDialog project={project} projects={projects ?? []} busy={busy} onBusyChange={setBatchBusy} />
                        <SeasonSplitterDialog project={project} busy={pageBusy} onCreated={(firstId) => {
                            setMobileTab("script");
                            setProgress(IDLE_PROGRESS);
                            navigate(`/shorts/${encodeURIComponent(firstId)}?autodraft=1`);
                        }} />
                        <CommercialTemplates key={project.id} project={project} busy={pageBusy} onCreated={(projectId) => {
                            setMobileTab("script");
                            setProgress(IDLE_PROGRESS);
                            navigate(`/shorts/${encodeURIComponent(projectId)}`);
                        }} />
                        {!project.seriesId ? <NextEpisodeButton project={project} projects={projects ?? []} busy={pageBusy}
                            onCreated={(createdId, autodraft) => {
                                setMobileTab("script");
                                setProgress(IDLE_PROGRESS);
                                navigate(`/shorts/${encodeURIComponent(createdId)}${autodraft ? "?autodraft=1" : ""}`);
                            }} /> : null}
                        <Button type="button" variant="outline" disabled={pageBusy} onClick={() => void handleNew()}>
                            <Plus className="size-4" aria-hidden />
                            {t("cloud.shorts.newShort")}
                        </Button>
                        {busy ? <Button type="button" variant="destructive" onClick={() => runAbortRef.current?.abort()}>
                            <Square className="size-4" aria-hidden />
                            {t("cloud.shorts.stopPipeline")}
                        </Button> : <Button type="button" disabled={batchBusy || !canStartFull || shortOfCredits} onClick={() => {
                            setMobileTab("preview");
                            void runTask(async (signal) => {
                                await runFullShortPipeline(project.id, { signal, onProgress: setProgress });
                                toast.success(t("cloud.shorts.preview.finishedToast"), workbenchMessageOptions.success);
                            });
                        }}>
                            <Play className="size-4" aria-hidden />
                            {t("cloud.shorts.generateButton")}
                        </Button>}
                    </div>}
                    {studioMode === "pro" && problem && !busy ? <p className="w-full text-xs text-muted-foreground sm:text-right">{scriptProblemMessage(problem)}</p> : null}
                </header>

                <SeriesEpisodeBar
                    project={project}
                    projects={projects ?? []}
                    busy={pageBusy}
                    onSelectProject={(nextId) => { setProgress(IDLE_PROGRESS); navigate(`/shorts/${encodeURIComponent(nextId)}`); }}
                    onCreated={(createdId, autodraft) => {
                        setMobileTab("script");
                        setProgress(IDLE_PROGRESS);
                        navigate(`/shorts/${encodeURIComponent(createdId)}${autodraft ? "?autodraft=1" : ""}`);
                    }}
                />

                {studioMode === "easy" ? (
                    <EasyStudio
                        project={project}
                        projects={projects ?? []}
                        progress={progress}
                        busy={pageBusy}
                        onUpdate={updateProject}
                        onAsk={setQuestion}
                        onFillTopic={suggestTopic}
                        onSelectProject={(nextId) => { setProgress(IDLE_PROGRESS); navigate(`/shorts/${encodeURIComponent(nextId)}`); }}
                        onDraftScript={() => runTask(async (signal) => {
                            await draftProjectScript(project.id, { signal, onProgress: setProgress });
                            setProgress(IDLE_PROGRESS);
                        })}
                        onRunFull={() => void runTask(async (signal) => {
                            await runFullShortPipeline(project.id, { signal, onProgress: setProgress });
                            toast.success(t("cloud.shorts.preview.finishedToast"), workbenchMessageOptions.success);
                        })}
                        onRerender={() => void runTask(async (signal) => {
                            await renderProjectVideo(project.id, { signal, onProgress: setProgress });
                            setProgress({ phase: "done", stepLabel: t("cloud.shorts.steps.done"), progress: 1 });
                        })}
                        onNew={() => void handleNew()}
                        onSelectEpisode={(createdId, autodraft) => {
                            setProgress(IDLE_PROGRESS);
                            navigate(`/shorts/${encodeURIComponent(createdId)}${autodraft ? "?autodraft=1" : ""}`);
                        }}
                        onDubbed={handleDubbed}
                        onSyncCloud={!ownKey ? () => void handleSyncCloud() : undefined}
                        syncingCloud={syncingCloud}
                        onSwitchToPro={() => changeStudioMode("pro")}
                    />
                ) : isDesktop ? (
                    // Three columns where they fit beside the sidebar, else the preview above the settings in a second one.
                    <div className="grid grid-cols-2 items-start gap-5 @[60rem]:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)_minmax(0,0.95fr)]">
                        {scriptNode}
                        <div className="flex min-w-0 flex-col gap-5 @[60rem]:contents">
                            <div className="order-2 min-w-0 @[60rem]:order-none">{settingsNode}</div>
                            <div className="min-w-0">{previewNode}</div>
                        </div>
                    </div>
                ) : (
                    <Tabs value={mobileTab} onValueChange={setMobileTab} className="gap-4">
                        <TabsList className="grid w-full grid-cols-3">
                            <TabsTrigger value="script">{t("cloud.shorts.tabs.script")}</TabsTrigger>
                            <TabsTrigger value="settings">{t("cloud.shorts.tabs.settings")}</TabsTrigger>
                            <TabsTrigger value="preview">{t("cloud.shorts.tabs.preview")}</TabsTrigger>
                        </TabsList>
                        <TabsContent value="script" forceMount className="data-[state=inactive]:hidden">{scriptNode}</TabsContent>
                        <TabsContent value="settings">{settingsNode}</TabsContent>
                        <TabsContent value="preview">{previewNode}</TabsContent>
                    </Tabs>
                )}
            </div>
        </div>
        {feedBeside ? <aside aria-label={t("cloud.shorts.feed.title")} className="h-full w-76 shrink-0 overflow-y-auto border-l border-border bg-background">
            <FeedPanel feed={feed} busy={pageBusy} onPick={suggestTopic} onHide={() => showFeed(false)} />
        </aside> : null}
        {studioMode === "pro" ? <Sheet open={feedDrawer} onOpenChange={setFeedDrawer}>
            <SheetContent aria-describedby={undefined} className="overflow-y-auto">
                <SheetTitle className="sr-only">{t("cloud.shorts.feed.title")}</SheetTitle>
                <FeedPanel feed={feed} busy={pageBusy} onPick={(topic) => { setFeedDrawer(false); suggestTopic(topic); }} />
            </SheetContent>
        </Sheet> : null}
        <AskDialog question={question} onClose={() => setQuestion(null)} />
    </div></VoiceLibraryProvider>;
}
