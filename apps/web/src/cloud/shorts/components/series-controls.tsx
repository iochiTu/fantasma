import { SHORT_LIMITS } from "@fantasmai/contracts";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { Layers, Loader2, Music, Sparkles, Users } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { createNextEpisode, nextEpisodeNumber, seriesEpisodes } from "../series";
import type { ShortProject } from "../store";

export function NextEpisodeButton({
    project,
    projects,
    busy,
    size = "sm",
    variant = "outline",
    onCreated,
}: {
    project: ShortProject;
    projects: readonly ShortProject[];
    busy?: boolean;
    size?: "xs" | "sm";
    variant?: "outline" | "secondary" | "default";
    onCreated: (id: string, autodraft: boolean) => void;
}) {
    const { t } = useTranslation(["workbench", "common"]);
    const [open, setOpen] = useState(false);
    const [twist, setTwist] = useState("");
    const [saving, setSaving] = useState(false);

    const nextEp = nextEpisodeNumber(projects, project);
    const castCount = project.cast?.length ?? 0;

    const create = async () => {
        if (busy || saving) return;
        setSaving(true);
        try {
            const created = await createNextEpisode(project, { allProjects: projects, twist });
            setTwist("");
            setOpen(false);
            onCreated(created.id, true);
        } catch {
            toast.error(t("cloud.stories.saveFailed"), workbenchMessageOptions.error);
        } finally {
            setSaving(false);
        }
    };

    return <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
        <DialogTrigger asChild>
            <Button type="button" size={size} variant={variant} disabled={busy}>
                <Layers className="size-3.5" aria-hidden />
                {t("cloud.shorts.series.nextEpisode")}
            </Button>
        </DialogTrigger>
        <DialogContent className="workbench-dialog sm:max-w-lg">
            <DialogHeader>
                <DialogTitle>{t("cloud.shorts.series.nextEpisodeTitle", { number: nextEp })}</DialogTitle>
                <DialogDescription>{t("cloud.shorts.series.nextEpisodeHint")}</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-3">
                <div className="flex flex-wrap gap-2 text-xs">
                    {castCount > 0 ? <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-muted-foreground">
                        <Users className="size-3" aria-hidden />
                        {t("cloud.shorts.series.carriedCast", { count: castCount })}
                    </span> : null}
                    {project.bgm ? <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-muted-foreground">
                        <Music className="size-3" aria-hidden />
                        {project.bgm.title}
                    </span> : null}
                </div>
                <label className="flex flex-col gap-1.5 text-sm">
                    <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.series.twistLabel")}</span>
                    <Textarea
                        rows={3}
                        disabled={saving}
                        maxLength={SHORT_LIMITS.ideaChars}
                        value={twist}
                        placeholder={t("cloud.shorts.series.twistPlaceholder")}
                        onChange={(event) => setTwist(event.target.value)}
                    />
                </label>
                <div className="flex justify-end gap-2 pt-1">
                    <Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>
                        {t("common:actions.cancel")}
                    </Button>
                    <Button type="button" disabled={saving} onClick={() => void create()}>
                        {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
                        {t("cloud.shorts.series.createAndDraft", { number: nextEp })}
                    </Button>
                </div>
            </div>
        </DialogContent>
    </Dialog>;
}

export function SeriesEpisodeBar({
    project,
    projects,
    busy,
    onSelectProject,
    onCreated,
}: {
    project: ShortProject;
    projects: readonly ShortProject[];
    busy?: boolean;
    onSelectProject: (id: string) => void;
    onCreated: (id: string, autodraft: boolean) => void;
}) {
    const { t } = useTranslation("workbench");
    if (!project.seriesId) return null;
    const episodes = seriesEpisodes(projects, project);

    return <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Layers className="size-3.5 text-primary" aria-hidden />
                {project.seriesTitle || project.title || t("cloud.shorts.defaultTitle")}
            </span>
            <div className="flex flex-wrap items-center gap-1">
                {episodes.map((ep, idx) => {
                    const active = ep.id === project.id;
                    return <button
                        key={ep.id}
                        type="button"
                        disabled={busy || active}
                        aria-current={active ? "page" : undefined}
                        onClick={() => onSelectProject(ep.id)}
                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors ${active ? "bg-primary text-primary-foreground" : "border border-border text-muted-foreground hover:bg-accent hover:text-foreground"}`}
                    >
                        {t("cloud.shorts.series.episodeBadge", { number: ep.episodeNumber ?? idx + 1 })}
                    </button>;
                })}
            </div>
        </div>
        <NextEpisodeButton project={project} projects={projects} busy={busy} size="xs" onCreated={onCreated} />
    </div>;
}
