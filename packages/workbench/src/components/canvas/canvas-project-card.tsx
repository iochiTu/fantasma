import { useRef } from "react";
import { Check, Download, LoaderCircle, Pencil, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatDate } from "@fantasmai/i18n";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { SpotlightCard } from "@workbench/components/ui/react-bits";

import { useCanvasStore, type CanvasProject } from "@workbench/stores/canvas/use-canvas-store";
import { useCanvasUiStore } from "@workbench/stores/canvas/use-canvas-ui-store";
import { useProjectExport } from "@workbench/hooks/use-project-export";
import { useCanvasProjectActions } from "@workbench/hooks/use-canvas-project-actions";

export function CanvasProjectCard({ project }: { project: CanvasProject }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const exportProjects = useProjectExport();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const { scope, renameProject } = useCanvasProjectActions(`project-card:${project.id}`);
    const selectedIds = useCanvasUiStore((state) => state.selectedProjectIds);
    const editingId = useCanvasUiStore((state) => state.editingProjectId);
    const editingTitle = useCanvasUiStore((state) => state.editingProjectTitle);
    const startEditing = useCanvasUiStore((state) => state.startEditingProject);
    const setEditingTitle = useCanvasUiStore((state) => state.setEditingProjectTitle);
    const stopEditing = useCanvasUiStore((state) => state.stopEditingProject);
    const toggleSelected = useCanvasUiStore((state) => state.toggleSelectedProjectId);
    const setDeleteIds = useCanvasUiStore((state) => state.setDeleteProjectIds);
    const deletionStatus = useCanvasStore((state) => state.projectDeletions[project.id]);
    const editing = editingId === project.id && !deletionStatus;
    const titleEdit = useRef<{ title: string; pending: boolean } | null>(editing ? { title: editingTitle, pending: false } : null);
    const selected = selectedIds.includes(project.id);
    const open = () => {
        navigate(`/canvas/${project.id}${searchParams.toString() ? `?${searchParams.toString()}` : ""}`);
    };
    const beginTitleEditing = () => {
        titleEdit.current = { title: project.title, pending: false };
        startEditing(project.id, project.title);
    };
    const changeTitle = (title: string) => {
        titleEdit.current = { title, pending: false };
        setEditingTitle(title);
    };
    const cancelTitleEditing = () => {
        titleEdit.current = null;
        stopEditing();
    };
    const saveTitle = async () => {
        const record = titleEdit.current;
        if (!record || record.pending || useCanvasUiStore.getState().editingProjectId !== project.id) return;
        record.pending = true;
        const saved = await renameProject(project.id, record.title);
        if (titleEdit.current !== record || scope?.signal.aborted) return;
        record.pending = false;
        const current = useCanvasUiStore.getState();
        if (saved && current.editingProjectId === project.id && current.editingProjectTitle === record.title) {
            titleEdit.current = null;
            stopEditing();
        }
    };

    return (
        <SpotlightCard
            className="group flex min-h-44 cursor-pointer flex-col justify-between rounded-2xl border border-border bg-card p-5 transition-[transform,background-color] duration-200 hover:-translate-y-0.5 hover:bg-accent"
            onClick={() => !editing && open()}
        >
            <div className="flex items-start gap-3">
                <input
                    type="checkbox"
                    checked={selected}
                    onClick={(event) => event.stopPropagation()}
                    onChange={(event) => toggleSelected(project.id, event.target.checked)}
                    className="mt-1 size-4 accent-stone-950 dark:accent-stone-100"
                    aria-label={t("projectCard.select", { title: project.title })}
                />
                {editing ? (
                    <Input aria-label={t("projectCard.name")} value={editingTitle} onClick={(event) => event.stopPropagation()} onChange={(event) => changeTitle(event.target.value)} onKeyDown={(event) => event.key === "Enter" && !event.nativeEvent.isComposing && saveTitle()} autoFocus />
                ) : (
                    <button
                        type="button"
                        className="min-w-0 cursor-pointer text-left"
                        onClick={(event) => {
                            event.stopPropagation();
                            open();
                        }}
                    >
                        <h2 className="truncate text-xl font-semibold">{project.title}</h2>
                        <p className="mt-3 text-sm leading-6 text-muted-foreground">
                            {deletionStatus === "pending" ? t("projectCard.deleting") : deletionStatus === "error" ? t("projectCard.deleteFailed") : `${t("canvasLibrary.items", { count: project.nodes.length })} · ${t("projectCard.connections", { count: project.connections.length })}`}
                        </p>
                    </button>
                )}
            </div>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">{t("projectCard.updated", { date: formatDate(i18n.language, project.updatedAt, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) })}</p>
                <div className="ml-auto flex items-center gap-1 [&_button]:size-10" onClick={(event) => event.stopPropagation()}>
                    {editing ? (
                        <>
                            <Button variant="ghost" size="icon-xs" onClick={saveTitle} aria-label={t("projectCard.saveName")}><Check className="size-4" /></Button>
                            <Button variant="ghost" size="icon-xs" onClick={cancelTitleEditing} aria-label={t("projectCard.cancelRename")}><X className="size-4" /></Button>
                        </>
                    ) : (
                        <>
                            <Button variant="ghost" size="icon-xs" disabled={Boolean(deletionStatus)} onClick={() => void exportProjects([project], project.title || t("sidebar.untitledCanvas"))} aria-label={t("common:actions.export")}><Download className="size-4" /></Button>
                            <Button variant="ghost" size="icon-xs" disabled={Boolean(deletionStatus)} onClick={beginTitleEditing} aria-label={t("common:actions.rename")}><Pencil className="size-4" /></Button>
                            <Button variant="ghost" size="icon-xs" disabled={deletionStatus === "pending"} aria-busy={deletionStatus === "pending"} onClick={() => setDeleteIds([project.id])} aria-label={deletionStatus === "error" ? t("deleteCanvases.retry") : t("common:actions.delete")}>
                                {deletionStatus === "pending" ? <LoaderCircle className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
                            </Button>
                        </>
                    )}
                </div>
            </div>
        </SpotlightCard>
    );
}
