import { formatDuration, formatRelativeTime } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Clapperboard, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { useStories } from "./state";

const RECENT_LIMIT = 5;

/** Sidebar "Stories" section injected into AppSidebar via HostFeatures (cloud mode only). */
export function SidebarStoriesSection() {
    const { t } = useTranslation(["workbench", "common"]);
    const { pathname } = useLocation();
    const { stories } = useStories();

    return <section className="mt-4">
        <div className="flex h-8 items-center justify-between px-2">
            <h2 className="text-[11px] font-medium tracking-wide text-muted-foreground">{t("cloud.stories.title")}</h2>
            <div className="flex items-center gap-1">
                <Link to="/stories" aria-label={t("sidebar.viewAllSection", { section: t("cloud.stories.title") })}
                    className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition hover:bg-foreground/[0.06] hover:text-foreground">
                    {t("common:actions.viewAll")}
                </Link>
                <Link to="/stories?new=1" aria-label={t("cloud.stories.newStory")} title={t("cloud.stories.newStory")}
                    className="grid size-6 place-items-center rounded text-muted-foreground transition hover:bg-foreground/[0.06] hover:text-foreground">
                    <Plus className="size-3.5" />
                </Link>
            </div>
        </div>
        {!stories ? <p className="px-2 py-2 text-xs text-muted-foreground/65">{t("common:status.loading")}</p>
            : stories.length ? stories.slice(0, RECENT_LIMIT).map((story) => {
                const to = `/stories/${encodeURIComponent(story.id)}`;
                return <Link key={story.id} to={to}
                    className={cn("flex h-8 items-center gap-2 rounded-md px-2 text-sm text-muted-foreground transition hover:bg-foreground/[0.045] hover:text-foreground",
                        pathname === to && "bg-foreground/[0.07] font-medium text-foreground")}>
                    <Clapperboard className="size-3.5 shrink-0 opacity-55" />
                    <span className="min-w-0 flex-1 truncate">{story.title || story.idea}</span>
                </Link>;
            }) : <p className="px-2 py-2 text-xs text-muted-foreground/65">{t("cloud.stories.sidebarEmpty")}</p>}
    </section>;
}

/** Home page "Stories" tab injected into HomePage via HostFeatures (cloud mode only). */
export function HomeStoriesTab() {
    const { t, i18n } = useTranslation(["workbench", "common", "story"]);
    const navigate = useNavigate();
    const { stories } = useStories();

    return <div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-1">
            <div>
                <h2 className="text-base font-semibold">{t("cloud.stories.title")}</h2>
                <p className="mt-1 text-xs text-muted-foreground">{t("cloud.stories.listHint")}</p>
            </div>
            <div className="flex items-center gap-1.5">
                <Button type="button" variant="ghost" size="sm" onClick={() => navigate("/stories")}>{t("cloud.stories.back")}</Button>
                <Button type="button" size="sm" onClick={() => navigate("/stories?new=1")}><Plus className="size-4" />{t("cloud.stories.newStory")}</Button>
            </div>
        </div>
        {!stories ? <p className="py-10 text-center text-sm text-muted-foreground">{t("common:status.loading")}</p>
            : stories.length ? <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {stories.slice(0, 3).map((story) => <button key={story.id} type="button" onClick={() => navigate(`/stories/${encodeURIComponent(story.id)}`)}
                    className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-left transition hover:border-primary/40 hover:bg-accent/40">
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Clapperboard className="size-3.5 shrink-0" aria-hidden />
                        <span>{t(`story:steps.${story.step}`)}</span>
                        {story.durationSec ? <span>· {formatDuration(story.durationSec)}</span> : null}
                    </div>
                    <p className="line-clamp-1 font-medium">{story.title || story.idea}</p>
                    <p className="text-xs text-muted-foreground">
                        {[t("cloud.stories.shots", { count: story.shotCount }), t("cloud.stories.updated", { time: formatRelativeTime(i18n.language, story.updatedAt) })].join(" · ")}
                    </p>
                </button>)}
            </div> : <div className="mt-5 flex flex-col items-center gap-3 rounded-xl border border-dashed border-border py-10 text-center">
                <p className="text-sm text-muted-foreground">{t("cloud.stories.empty")}</p>
                <Button type="button" size="sm" onClick={() => navigate("/stories?new=1")}><Plus className="size-4" />{t("cloud.stories.newStory")}</Button>
            </div>}
    </div>;
}
