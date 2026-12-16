import { ASPECT_RATIO_KEYS } from "@fantasmai/contracts";
import { formatRelativeTime } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { t } from "@workbench/lib/i18n";
import type { HostHomeMode } from "@workbench/services/host-features";
import { Film, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { createShortProject, useShortProjects } from "./store";

/** Home page "Shorts" tab injected into HomePage via HostFeatures. */
export function HomeShortsTab() {
    const { t: translate, i18n } = useTranslation(["workbench", "common", "story"]);
    const navigate = useNavigate();
    const { projects } = useShortProjects();
    const [creating, setCreating] = useState(false);

    const startNew = () => {
        if (creating) return;
        setCreating(true);
        void createShortProject(i18n.language)
            .then((created) => navigate(`/shorts/${encodeURIComponent(created.id)}`))
            .finally(() => setCreating(false));
    };

    return <div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-1">
            <div>
                <h2 className="text-base font-semibold">{translate("cloud.shorts.title")}</h2>
                <p className="mt-1 text-xs text-muted-foreground">{translate("cloud.shorts.subtitle")}</p>
            </div>
            <div className="flex items-center gap-1.5">
                <Button type="button" variant="ghost" size="sm" onClick={() => navigate("/shorts")}>
                    {translate("common:actions.viewAll")}
                </Button>
                <Button type="button" size="sm" disabled={creating} onClick={startNew}>
                    <Plus className="size-4" aria-hidden />
                    {translate("cloud.shorts.newShort")}
                </Button>
            </div>
        </div>
        {!projects ? (
            <p className="py-10 text-center text-sm text-muted-foreground">{translate("common:status.loading")}</p>
        ) : projects.length ? (
            <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {projects.slice(0, 3).map((project) => (
                    <button
                        key={project.id}
                        type="button"
                        onClick={() => navigate(`/shorts/${encodeURIComponent(project.id)}`)}
                        className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-left transition hover:border-primary/40 hover:bg-accent/40"
                    >
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            <Film className="size-3.5 shrink-0" aria-hidden />
                            <span>{translate(`story:aspect.${ASPECT_RATIO_KEYS[project.aspectRatio]}`)}</span>
                            <span>· {project.resolution}</span>
                        </div>
                        <p className="line-clamp-1 font-medium">
                            {project.title || project.topic || translate("cloud.shorts.defaultTitle")}
                        </p>
                        <p className="text-xs text-muted-foreground">
                            {[
                                translate("cloud.stories.shots", { count: project.shots.length }),
                                translate("cloud.stories.updated", { time: formatRelativeTime(i18n.language, project.updatedAt) }),
                            ].join(" · ")}
                        </p>
                    </button>
                ))}
            </div>
        ) : (
            <div className="mt-5 flex flex-col items-center gap-3 rounded-xl border border-dashed border-border py-10 text-center">
                <p className="text-sm text-muted-foreground">{translate("cloud.shorts.history.empty")}</p>
                <Button type="button" size="sm" disabled={creating} onClick={startNew}>
                    <Plus className="size-4" aria-hidden />
                    {translate("cloud.shorts.newShort")}
                </Button>
            </div>
        )}
    </div>;
}

export const shortsHomeMode: HostHomeMode = {
    id: "shorts",
    label: () => t("workbench:nav.shorts"),
    icon: Film,
    Component: HomeShortsTab,
};
