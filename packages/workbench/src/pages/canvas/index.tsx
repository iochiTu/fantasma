import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Download, FileUp, LoaderCircle, Plus } from "lucide-react";
import { toast } from "sonner";

import { ArchivePublishError, importProjectArchive } from "@workbench/lib/canvas/work-archive";
import { CanvasDeleteProjectsDialog } from "@workbench/components/canvas/canvas-delete-projects-dialog";
import { CanvasProjectCard } from "@workbench/components/canvas/canvas-project-card";
import { AnimatedContent, ClickSpark, FadeContent, Skeleton } from "@workbench/components/ui/react-bits";
import { useCanvasStore } from "@workbench/stores/canvas/use-canvas-store";
import { useCanvasUiStore } from "@workbench/stores/canvas/use-canvas-ui-store";
import { useProjectExport } from "@workbench/hooks/use-project-export";
import { useCanvasProjectActions } from "@workbench/hooks/use-canvas-project-actions";
import type { ScopeBinding } from "@infinite-canvas/plugin-sdk/runtime";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import "./canvas-library.css";
import { t } from "@workbench/lib/i18n";
import { useTranslation } from "react-i18next";

export default function CanvasPage() {
    useTranslation();
    const exportProjects = useProjectExport();

    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const { scope, createProject, creating } = useCanvasProjectActions(`canvas-library:${searchParams.toString()}`);
    const inputRef = useRef<HTMLInputElement>(null);
    const autoOpenRef = useRef<ScopeBinding | null>(null);
    const [failedAutoScope, setFailedAutoScope] = useState<ScopeBinding | null>(null);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const projects = useCanvasStore((state) => state.projects);
    const selectedIds = useCanvasUiStore((state) => state.selectedProjectIds);
    const setDeleteIds = useCanvasUiStore((state) => state.setDeleteProjectIds);

    const mode = searchParams.get("mode");
    const agentMode = mode === "new" || mode === "recent" || mode === "choose";
    const agentQuery = agentMode ? `?${searchParams.toString()}` : "";
    const createAndEnter = useCallback(async () => {
        if (!scope || scope.signal.aborted) return;
        const query = agentQuery;
        const id = await createProject(t("workbench:canvasLibrary.numbered", { number: useCanvasStore.getState().projects.length + 1 }));
        if (id && !scope.signal.aborted) navigate(`/canvas/${id}${query}`);
    }, [agentQuery, createProject, navigate, scope]);
    const importCanvas = async (file?: File) => {
        if (!file || !scope || scope.signal.aborted) return;
        try {
            const ids = await importProjectArchive(file, scope.signal);
            if (!scope.signal.aborted) toast.success(t("workbench:canvasLibrary.imported", { count: ids.length }), workbenchMessageOptions.success);
        } catch (error) {
            if (!scope.signal.aborted) toast.error(error instanceof ArchivePublishError ? error.message : t("workbench:canvasLibrary.importFailed"), workbenchMessageOptions.error);
        } finally {
            if (inputRef.current) inputRef.current.value = "";
        }
    };

    useEffect(() => {
        if (!hydrated || !scope || autoOpenRef.current === scope || (mode !== "new" && mode !== "recent")) return;
        autoOpenRef.current = scope;
        const recent = mode === "recent" ? projects[0]?.id : undefined;
        const query = agentQuery;
        void Promise.resolve().then(async () => {
            if (scope.signal.aborted) return;
            const id = recent ?? await createProject(t("workbench:canvasLibrary.numbered", { number: useCanvasStore.getState().projects.length + 1 }));
            if (scope.signal.aborted) return;
            if (id) navigate(`/canvas/${id}${query}`);
            else setFailedAutoScope(scope);
        });
    }, [agentQuery, createProject, hydrated, mode, navigate, projects, scope]);

    if (hydrated && (mode === "new" || mode === "recent") && (!scope || failedAutoScope !== scope)) return <main className="flex h-full items-center justify-center bg-background text-sm text-stone-500">{t("workbench:canvasLibrary.opening")}</main>;

    return (
        <main className="canvas-library generation-workspace-controls h-full overflow-auto studio-surface text-foreground">
            <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
                <FadeContent y={6} duration={0.22}>
                    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
                        <h1 className="studio-title">{t("workbench:canvasLibrary.title")}</h1>
                        <div className="flex flex-wrap items-center gap-2">
                            {selectedIds.length ? (
                                <>
                                    <Button variant="outline" disabled={!hydrated} onClick={() => void exportProjects(projects.filter((project) => selectedIds.includes(project.id)), t("workbench:canvasLibrary.exportName", { count: selectedIds.length }))}>
                                        <Download className="size-4" />{t("workbench:sideNodes.exportSelected")}
                                    </Button>
                                    <Button variant="outline" disabled={!hydrated} onClick={() => setDeleteIds(selectedIds)}>
                                        {t("workbench:canvasLibrary.deleteSelected")}
                                    </Button>
                                </>
                            ) : null}
                            {projects.length ? (
                                <Button variant="outline" disabled={!hydrated} onClick={() => setDeleteIds(projects.map((project) => project.id))}>
                                    {t("workbench:canvasLibrary.deleteAll")}
                                </Button>
                            ) : null}
                            <Button variant="outline" disabled={!hydrated} onClick={() => inputRef.current?.click()}>
                                <FileUp className="size-4" />{t("workbench:canvasLibrary.import")}
                            </Button>
                            {projects.length ? (
                                <ClickSpark>
                                    <Button disabled={!hydrated || creating} aria-busy={creating} onClick={createAndEnter}>
                                        {creating ? <LoaderCircle className="size-4 animate-spin" /> : <Plus className="size-4" />}{t("workbench:sidebar.newCanvas")}
                                    </Button>
                                </ClickSpark>
                            ) : null}
                        </div>
                    </header>
                </FadeContent>

                {!hydrated ? (
                    <section role="status" aria-label={t("workbench:canvasLibrary.loading")} className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
                        {Array.from({ length: 6 }, (_, index) => (
                            <div key={index} className="flex min-h-44 flex-col justify-between rounded-2xl bg-[#f1eee8] p-5 dark:bg-white/5">
                                <div className="space-y-3">
                                    <Skeleton className="h-6 w-2/3 rounded-lg" />
                                    <Skeleton className="h-4 w-1/2 rounded" />
                                </div>
                                <div className="mt-8 flex items-center justify-between">
                                    <Skeleton className="h-3.5 w-28 rounded" />
                                    <div className="flex gap-1.5">
                                        <Skeleton className="size-6 rounded-md" />
                                        <Skeleton className="size-6 rounded-md" />
                                    </div>
                                </div>
                            </div>
                        ))}
                    </section>
                ) : projects.length ? (
                    <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
                        {projects.map((project, index) => (
                            <AnimatedContent key={project.id} distance={10} duration={0.24} delay={Math.min(index * 0.03, 0.24)}>
                                <CanvasProjectCard project={project} />
                            </AnimatedContent>
                        ))}
                    </div>
                ) : (
                    <section className="flex min-h-[360px] flex-col items-center justify-center text-center">
                        <img src="/studio/canvas.webp" alt="" className="mb-4 size-36 object-contain" />
                        <h2 className="text-xl font-medium">{t("workbench:canvasLibrary.emptyTitle")}</h2>
                        <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">{t("workbench:canvasLibrary.emptyHint")}</p>
                        <Button disabled={creating} aria-busy={creating} className="mt-5 min-h-11" onClick={createAndEnter}>
                            {creating ? <LoaderCircle className="size-4 animate-spin" /> : <Plus className="size-4" />}{t("workbench:sidebar.newCanvas")}
                        </Button>
                    </section>
                )}
            </div>

            <input ref={inputRef} type="file" accept="application/zip,.zip" className="hidden" onChange={(event) => void importCanvas(event.target.files?.[0])} />
            <CanvasDeleteProjectsDialog />
        </main>
    );
}
