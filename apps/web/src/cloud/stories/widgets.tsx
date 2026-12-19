import { ASPECT_RATIO_KEYS, STORY_LIMITS, type AspectRatio } from "@fantasmai/contracts";
import { formatDuration, formatRelativeTime } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { ArrowRight, Clapperboard, Film, Loader2, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useShortProjects } from "../shorts/store";
import { storiesApi } from "./api";
import { useStories } from "./state";

const RECENT_LIMIT = 5;
const STORY_HOME_ASPECTS: readonly AspectRatio[] = ["9:16", "16:9", "1:1"];
const STORY_HOME_DURATIONS = [60, 180] as const;

/** Sidebar "Shorts" + "Stories" sections injected into AppSidebar via HostFeatures. */
export function SidebarStoriesSection() {
    const { t } = useTranslation(["workbench", "common"]);
    const { pathname } = useLocation();
    const { stories } = useStories();
    const { projects: shorts } = useShortProjects();

    return <>
        <section className="mt-4">
            <div className="flex h-8 items-center justify-between px-2">
                <h2 className="text-[11px] font-medium tracking-wide text-muted-foreground">{t("nav.shorts")}</h2>
                <div className="flex items-center gap-1">
                    <Link to="/shorts" aria-label={t("sidebar.viewAllSection", { section: t("nav.shorts") })}
                        className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition hover:bg-foreground/[0.06] hover:text-foreground">
                        {t("common:actions.viewAll")}
                    </Link>
                    <Link to="/shorts" aria-label={t("cloud.shorts.newShort")} title={t("cloud.shorts.newShort")}
                        className="grid size-6 place-items-center rounded text-muted-foreground transition hover:bg-foreground/[0.06] hover:text-foreground">
                        <Plus className="size-3.5" />
                    </Link>
                </div>
            </div>
            {!shorts ? <p className="px-2 py-2 text-xs text-muted-foreground/65">{t("common:status.loading")}</p>
                : shorts.length ? shorts.slice(0, RECENT_LIMIT).map((short) => {
                    const to = `/shorts/${encodeURIComponent(short.id)}`;
                    return <Link key={short.id} to={to}
                        className={cn("flex h-8 items-center gap-2 rounded-md px-2 text-sm text-muted-foreground transition hover:bg-foreground/[0.045] hover:text-foreground",
                            pathname === to && "bg-foreground/[0.07] font-medium text-foreground")}>
                        <Film className="size-3.5 shrink-0 opacity-55" />
                        <span className="min-w-0 flex-1 truncate">{short.title || short.topic || t("cloud.shorts.defaultTitle")}</span>
                    </Link>;
                }) : <p className="px-2 py-2 text-xs text-muted-foreground/65">{t("cloud.shorts.history.empty")}</p>}
        </section>

        <section className="mt-4">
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
        </section>
    </>;
}

/** Home page "Stories" tab injected into HomePage via HostFeatures. */
export function HomeStoriesTab() {
    const { t, i18n } = useTranslation(["workbench", "common", "story"]);
    const navigate = useNavigate();
    const { stories } = useStories();
    const [idea, setIdea] = useState("");
    const [aspect, setAspect] = useState<AspectRatio>("9:16");
    const [targetSec, setTargetSec] = useState<number>(60);
    const [creating, setCreating] = useState(false);

    const startStory = async () => {
        if (creating) return;
        const trimmed = idea.trim();
        if (!trimmed) {
            navigate("/stories?new=1");
            return;
        }
        setCreating(true);
        try {
            const { story } = await storiesApi.create({
                idea: trimmed,
                aspect,
                targetSec,
                contentLocale: i18n.language,
                style: { preset: "cinematic" },
            });
            setIdea("");
            navigate(`/stories/${encodeURIComponent(story.id)}?view=script`);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : t("common:status.error"), workbenchMessageOptions.error);
        } finally {
            setCreating(false);
        }
    };

    const chipClass = (selected: boolean) =>
        `inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors disabled:opacity-60 ${selected ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`;

    return <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
                <h2 className="text-base font-semibold">{t("cloud.stories.title")}</h2>
                <p className="mt-1 text-xs text-muted-foreground">{t("cloud.stories.home.quickHint")}</p>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={() => navigate("/stories")}>
                {t("cloud.stories.back")}
            </Button>
        </div>

        <div className="flex flex-col gap-3">
            <Textarea
                rows={3}
                disabled={creating}
                maxLength={STORY_LIMITS.ideaChars}
                value={idea}
                placeholder={t("cloud.stories.author.ideaPlaceholder")}
                aria-label={t("cloud.stories.author.ideaLabel")}
                onChange={(event) => setIdea(event.target.value)}
                className="min-h-22 resize-none text-sm"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                    <div role="group" aria-label={t("cloud.stories.author.aspectLabel")} className="flex flex-wrap gap-1.5">
                        {STORY_HOME_ASPECTS.map((ratio) => (
                            <button key={ratio} type="button" disabled={creating} aria-pressed={aspect === ratio}
                                onClick={() => setAspect(ratio)} className={chipClass(aspect === ratio)}>
                                {t(`story:aspect.${ASPECT_RATIO_KEYS[ratio]}`)}
                            </button>
                        ))}
                    </div>
                    <div role="group" aria-label={t("cloud.stories.author.lengthLabel")} className="flex flex-wrap gap-1.5">
                        {STORY_HOME_DURATIONS.map((sec) => (
                            <button key={sec} type="button" disabled={creating} aria-pressed={targetSec === sec}
                                onClick={() => setTargetSec(sec)} className={chipClass(targetSec === sec)}>
                                {formatDuration(sec)}
                            </button>
                        ))}
                    </div>
                </div>
                <Button type="button" disabled={creating} onClick={() => void startStory()}>
                    {creating ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                    {t(idea.trim() ? "cloud.stories.home.startStory" : "cloud.stories.newStory")}
                    {!creating ? <ArrowRight className="size-4" aria-hidden /> : null}
                </Button>
            </div>
        </div>

        {!stories ? <p className="py-6 text-center text-sm text-muted-foreground">{t("common:status.loading")}</p>
            : stories.length ? <div className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2 xl:grid-cols-3">
                {stories.slice(0, 3).map((story) => <button key={story.id} type="button" onClick={() => navigate(`/stories/${encodeURIComponent(story.id)}`)}
                    className="flex flex-col gap-2 rounded-xl border border-border bg-background/60 p-3.5 text-left transition hover:border-primary/40 hover:bg-accent/40">
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Clapperboard className="size-3.5 shrink-0" aria-hidden />
                        <span>{t(`story:steps.${story.step}`)}</span>
                        {story.durationSec ? <span>· {formatDuration(story.durationSec)}</span> : null}
                    </div>
                    <p className="line-clamp-1 text-sm font-medium">{story.title || story.idea}</p>
                    <p className="text-xs text-muted-foreground">
                        {[t("cloud.stories.shots", { count: story.shotCount }), t("cloud.stories.updated", { time: formatRelativeTime(i18n.language, story.updatedAt) })].join(" · ")}
                    </p>
                </button>)}
            </div> : <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border py-8 text-center">
                <p className="text-sm text-muted-foreground">{t("cloud.stories.empty")}</p>
                <Button type="button" size="sm" onClick={() => navigate("/stories?new=1")}><Plus className="size-4" />{t("cloud.stories.newStory")}</Button>
            </div>}
    </div>;
}
