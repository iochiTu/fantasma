import { ASPECT_RATIO_KEYS, SHORT_LIMITS, type AspectRatio } from "@fantasmai/contracts";
import { formatNumber, formatRelativeTime } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { t } from "@workbench/lib/i18n";
import type { HostHomeMode } from "@workbench/services/host-features";
import { ArrowRight, Clapperboard, Cloud, Film, Loader2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { AgentSpotlightCard } from "../agents";
import { CreateBox, YourVideos } from "../create/box";
import { importCloudStoryAsShort, pullStoryFromCloud, useCloudStories } from "../stories/cloud-sync";
import { useVideos } from "../video/api";
import { QuickTemplateChips } from "./components/commercial-templates";
import { isShortsOwnKey } from "./pipeline";
import { makeShortProject, saveShortProject, useShortProjects } from "./store";

const HOME_ASPECTS: readonly AspectRatio[] = ["9:16", "16:9", "1:1"];
const HOME_DURATIONS = [15, 30, 60] as const;

/** Home page "Shorts" tab injected into HomePage via HostFeatures. */
export function HomeShortsTab() {
    const { t: translate, i18n } = useTranslation(["workbench", "common", "story"]);
    const navigate = useNavigate();
    const { projects } = useShortProjects();
    const ownKey = isShortsOwnKey();
    const cloud = useCloudStories(!ownKey);
    const videos = useVideos(!ownKey);
    // Whole videos have their own list, with their own page.
    const stories = videos.data ? (cloud.stories ?? []).filter(({ id }) => !videos.data!.videos.some(({ storyId }) => storyId === id)) : [];
    const [topic, setTopic] = useState("");
    const [aspectRatio, setAspectRatio] = useState<AspectRatio>("9:16");
    const [targetSec, setTargetSec] = useState<number>(30);
    const [creating, setCreating] = useState(false);
    const [importingCloudId, setImportingCloudId] = useState<string | null>(null);

    const startNew = () => {
        if (creating) return;
        setCreating(true);
        const trimmed = topic.trim();
        const project = { ...makeShortProject(i18n.language), topic: trimmed, aspectRatio, targetSec };
        void saveShortProject(project)
            .then((created) => navigate(`/shorts/${encodeURIComponent(created.id)}${trimmed ? "?autodraft=1" : ""}`))
            .finally(() => setCreating(false));
    };

    const chipClass = (selected: boolean) =>
        `inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors disabled:opacity-60 ${selected ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`;

    const secondsText = (value: number) => formatNumber(i18n.language, value, { style: "unit", unit: "second", unitDisplay: "short" });

    return <div className="flex flex-col gap-5">
        {!ownKey ? <>
            <CreateBox known={videos.data} problem={videos.problem} onRetry={videos.again} />
            <YourVideos videos={videos.data?.videos ?? []} />
            <AgentSpotlightCard />
        </> : <>
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div>
                <h2 className="text-base font-semibold">{translate("cloud.shorts.home.title")}</h2>
                <p className="mt-1 text-xs text-muted-foreground">{translate("cloud.shorts.home.subtitle")}</p>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={() => navigate("/shorts")}>
                {translate("common:actions.viewAll")}
            </Button>
        </div>

        <ol className="grid gap-2 sm:grid-cols-3">
            {(["step1", "step2", "step3"] as const).map((key, index) => (
                <li key={key} className="flex items-center gap-2 rounded-lg border border-border/70 bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">
                        {index + 1}
                    </span>
                    <span className="font-medium text-foreground">{translate(`cloud.shorts.home.${key}`)}</span>
                </li>
            ))}
        </ol>

        <div className="flex flex-col gap-3">
            <Textarea
                rows={3}
                disabled={creating}
                maxLength={SHORT_LIMITS.ideaChars}
                value={topic}
                placeholder={translate("cloud.shorts.home.ideaPlaceholder")}
                aria-label={translate("cloud.shorts.home.title")}
                onChange={(event) => setTopic(event.target.value)}
                className="min-h-22 resize-none text-sm"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                    <div role="group" aria-label={translate("cloud.shorts.settings.aspectLabel")} className="flex flex-wrap gap-1.5">
                        {HOME_ASPECTS.map((ratio) => (
                            <button key={ratio} type="button" disabled={creating} aria-pressed={aspectRatio === ratio}
                                onClick={() => setAspectRatio(ratio)} className={chipClass(aspectRatio === ratio)}>
                                {translate(`story:aspect.${ASPECT_RATIO_KEYS[ratio]}`)}
                            </button>
                        ))}
                    </div>
                    <div role="group" aria-label={translate("cloud.shorts.script.durationLabel")} className="flex flex-wrap gap-1.5">
                        {HOME_DURATIONS.map((sec) => (
                            <button key={sec} type="button" disabled={creating} aria-pressed={targetSec === sec}
                                onClick={() => setTargetSec(sec)} className={chipClass(targetSec === sec)}>
                                {secondsText(sec)}
                            </button>
                        ))}
                    </div>
                </div>
                <Button type="button" disabled={creating} onClick={startNew}>
                    {creating ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                    {translate(topic.trim() ? "cloud.shorts.home.createVideo" : "cloud.shorts.newShort")}
                    {!creating ? <ArrowRight className="size-4" aria-hidden /> : null}
                </Button>
            </div>
        </div>
        </>}

        <div className="flex flex-col gap-2.5 border-t border-border pt-4">
            <span className="text-xs font-medium text-muted-foreground">{translate(ownKey ? "cloud.shorts.home.templatesLabel" : "cloud.box.editors")}</span>
            <QuickTemplateChips variant="cards" disabled={creating} onCreated={(createdId) => navigate(`/shorts/${encodeURIComponent(createdId)}`)} />
        </div>

        {!ownKey && stories.length ? <div className="flex flex-col gap-2.5 border-t border-border pt-4">
            <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Cloud className="size-3.5 text-primary" aria-hidden />
                    {translate("cloud.cloudSync.homeTitle")}
                </span>
                <Button type="button" variant="ghost" size="xs" onClick={() => navigate("/stories")}>
                    {translate("common:actions.viewAll")}
                </Button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {stories.slice(0, 3).map((item) => {
                    const busyShort = importingCloudId === `short:${item.id}`;
                    const busyStory = importingCloudId === `story:${item.id}`;
                    return <div key={item.id} className="flex flex-col gap-2 rounded-xl border border-border bg-background/60 p-3.5">
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            <Clapperboard className="size-3.5 shrink-0" aria-hidden />
                            <span>{translate(`story:aspect.${ASPECT_RATIO_KEYS[item.aspect]}`)}</span>
                            <span>· {translate("cloud.stories.shots", { count: item.shotCount })}</span>
                        </div>
                        <p className="line-clamp-1 text-sm font-medium">{item.title || item.idea}</p>
                        <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
                            <Button type="button" size="xs" variant="secondary" disabled={Boolean(importingCloudId)} onClick={() => {
                                setImportingCloudId(`short:${item.id}`);
                                void importCloudStoryAsShort(item.id).then(
                                    ({ id }) => navigate(`/shorts/${encodeURIComponent(id)}`),
                                    (err) => toast.error(err instanceof Error ? err.message : translate("cloud.cloudSync.syncFailed"), workbenchMessageOptions.error),
                                ).finally(() => setImportingCloudId(null));
                            }}>
                                {busyShort ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
                                {translate("cloud.cloudSync.openInShorts")}
                            </Button>
                            <Button type="button" size="xs" variant="outline" disabled={Boolean(importingCloudId)} onClick={() => {
                                setImportingCloudId(`story:${item.id}`);
                                void pullStoryFromCloud(item.id).then(
                                    ({ id }) => navigate(`/stories/${encodeURIComponent(id)}`),
                                    (err) => toast.error(err instanceof Error ? err.message : translate("cloud.cloudSync.syncFailed"), workbenchMessageOptions.error),
                                ).finally(() => setImportingCloudId(null));
                            }}>
                                {busyStory ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
                                {translate("cloud.cloudSync.openInStories")}
                            </Button>
                        </div>
                    </div>;
                })}
            </div>
        </div> : null}

        {projects && projects.length > 0 ? <div className="flex flex-col gap-2.5 border-t border-border pt-4">
            <span className="text-xs font-medium text-muted-foreground">{translate("cloud.shorts.home.recentLabel")}</span>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {projects.slice(0, 3).map((project) => (
                    <button
                        key={project.id}
                        type="button"
                        onClick={() => navigate(`/shorts/${encodeURIComponent(project.id)}`)}
                        className="flex flex-col gap-1.5 rounded-xl border border-border bg-background/60 p-3.5 text-left transition hover:border-primary/40 hover:bg-accent/40"
                    >
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            <Film className="size-3.5 shrink-0" aria-hidden />
                            <span>{translate(`story:aspect.${ASPECT_RATIO_KEYS[project.aspectRatio]}`)}</span>
                            <span>· {project.resolution}</span>
                        </div>
                        <p className="line-clamp-1 text-sm font-medium">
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
        </div> : null}
    </div>;
}

export const shortsHomeMode: HostHomeMode = {
    id: "shorts",
    label: () => t("workbench:nav.shorts"),
    icon: Film,
    Component: HomeShortsTab,
};
