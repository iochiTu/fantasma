import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@infinite-canvas/plugin-sdk/ui/tabs";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { Loader2, Play, Plus, Square } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { openBuyCredits } from "../billing";
import { useCredits } from "../credits";
import { AskDialog, type Question } from "./components/ask-dialog";
import { PreviewPanel } from "./components/preview-panel";
import { ScriptPanel } from "./components/script-panel";
import { SettingsPanel } from "./components/settings-panel";
import {
    draftProjectScript, estimateShortCredits, generateShotVisual, generateShotVoice, isShortsOwnKey,
    problemMessage, renderProjectVideo, runFullShortPipeline, scriptProblemMessage, type PipelineProgress,
} from "./pipeline";
import { fillTopic, scriptProblem, topicIsTyped } from "./script";
import {
    createShortProject, deleteShortProject, patchShortProject, useShortProject, useShortProjects, type ShortProject,
} from "./store";

const IDLE_PROGRESS: PipelineProgress = { phase: "idle", stepLabel: "", progress: 0 };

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
    const navigate = useNavigate();
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const ownKey = isShortsOwnKey();
    const credits = useCredits();
    const isDesktop = useIsDesktopGrid();
    const { projects, loading: listLoading } = useShortProjects();
    const { project, loading: itemLoading } = useShortProject(id);
    const [progress, setProgress] = useState<PipelineProgress>(IDLE_PROGRESS);
    const [busy, setBusy] = useState(false);
    const [mobileTab, setMobileTab] = useState("script");
    const [question, setQuestion] = useState<Question | null>(null);
    const runAbortRef = useRef<AbortController | null>(null);
    const creatingInitialRef = useRef(false);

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

    const runTask = useCallback(async (task: (signal: AbortSignal) => Promise<void>) => {
        if (busy) return;
        const controller = new AbortController();
        runAbortRef.current = controller;
        setBusy(true);
        try {
            await task(controller.signal);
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
        } finally {
            if (runAbortRef.current === controller) runAbortRef.current = null;
            setBusy(false);
        }
    }, [busy, t]);

    const handleNew = async () => {
        if (busy) return;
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

    const estimate = useMemo(() => (project ? estimateShortCredits(project) : null), [project]);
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
        };
        if (!topicIsTyped(project) || project.topic.trim() === text) return fill();
        setQuestion({
            title: t("cloud.shorts.script.topicReplaceTitle"),
            body: t("cloud.shorts.script.topicReplaceBody", { current: project.topic.trim().slice(0, 200), topic: text }),
            actions: [{ label: t("cloud.shorts.script.topicReplaceAction"), run: fill }],
        });
    };

    const scriptNode = <ScriptPanel
        project={project}
        busy={busy}
        onUpdate={updateProject}
        onAsk={setQuestion}
        onFillTopic={suggestTopic}
        onDraftScript={() => void runTask(async (signal) => {
            await draftProjectScript(project.id, { signal, onProgress: setProgress });
            setProgress(IDLE_PROGRESS);
        })}
        onGenerateVisual={(shotId) => void runTask(async (signal) => {
            await generateShotVisual(project.id, shotId, { signal, onProgress: setProgress });
            setProgress(IDLE_PROGRESS);
        })}
        onGenerateVoice={(shotId) => void runTask(async (signal) => {
            await generateShotVoice(project.id, shotId, { signal, onProgress: setProgress });
            setProgress(IDLE_PROGRESS);
        })}
    />;
    const settingsNode = <SettingsPanel project={project} busy={busy} onUpdate={updateProject} />;
    const previewNode = <PreviewPanel
        project={project}
        projects={projects ?? []}
        progress={progress}
        busy={busy}
        onSelectProject={(nextId) => { setProgress(IDLE_PROGRESS); navigate(`/shorts/${encodeURIComponent(nextId)}`); }}
        onDeleteProject={(targetId) => void handleDelete(targetId)}
        onRerender={() => void runTask(async (signal) => {
            await renderProjectVideo(project.id, { signal, onProgress: setProgress });
            setProgress({ phase: "done", stepLabel: t("cloud.shorts.steps.done"), progress: 1 });
        })}
    />;

    return <div className="studio-surface h-full overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 p-4 sm:p-6">
            <header className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <h1 className="studio-title">{t("cloud.shorts.title")}</h1>
                        <span className="rounded-full border border-border bg-card px-2.5 py-0.5 text-xs text-muted-foreground">
                            {t(ownKey ? "cloud.shorts.modeOwnKey" : "cloud.shorts.modeCloudMcp")}
                        </span>
                    </div>
                    <p className="text-sm text-muted-foreground">{t("cloud.shorts.subtitle")}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {estimate ? <span className="text-xs text-muted-foreground">
                        {t("cloud.shorts.estimatedCost", { credits: t("common:credits.amount", { count: estimate.total }) })}
                    </span> : null}
                    {problem && !busy ? <span className="text-xs text-muted-foreground">{scriptProblemMessage(problem)}</span> : null}
                    {shortOfCredits ? <Button type="button" size="sm" variant="outline" onClick={() => openBuyCredits("buy")}>
                        {t("common:credits.buyAction")}
                    </Button> : null}
                    <Button type="button" variant="outline" disabled={busy} onClick={() => void handleNew()}>
                        <Plus className="size-4" aria-hidden />
                        {t("cloud.shorts.newShort")}
                    </Button>
                    {busy ? <Button type="button" variant="destructive" onClick={() => runAbortRef.current?.abort()}>
                        <Square className="size-4" aria-hidden />
                        {t("cloud.shorts.stopPipeline")}
                    </Button> : <Button type="button" disabled={!canStartFull || shortOfCredits} onClick={() => {
                        setMobileTab("preview");
                        void runTask(async (signal) => {
                            await runFullShortPipeline(project.id, { signal, onProgress: setProgress });
                            toast.success(t("cloud.shorts.preview.finishedToast"), workbenchMessageOptions.success);
                        });
                    }}>
                        <Play className="size-4" aria-hidden />
                        {t("cloud.shorts.generateButton")}
                    </Button>}
                </div>
            </header>

            {isDesktop ? (
                <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)_minmax(0,0.95fr)]">
                    {scriptNode}
                    {settingsNode}
                    {previewNode}
                </div>
            ) : (
                <Tabs value={mobileTab} onValueChange={setMobileTab} className="gap-4">
                    <TabsList className="grid w-full grid-cols-3">
                        <TabsTrigger value="script">{t("cloud.shorts.tabs.script")}</TabsTrigger>
                        <TabsTrigger value="settings">{t("cloud.shorts.tabs.settings")}</TabsTrigger>
                        <TabsTrigger value="preview">{t("cloud.shorts.tabs.preview")}</TabsTrigger>
                    </TabsList>
                    <TabsContent value="script">{scriptNode}</TabsContent>
                    <TabsContent value="settings">{settingsNode}</TabsContent>
                    <TabsContent value="preview">{previewNode}</TabsContent>
                </Tabs>
            )}
        </div>
        <AskDialog question={question} onClose={() => setQuestion(null)} />
    </div>;
}
