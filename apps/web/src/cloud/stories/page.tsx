import type { StorySummary } from "@fantasmai/contracts";
import { formatDuration, formatRelativeTime } from "@fantasmai/i18n";
import type { PluginPage } from "@infinite-canvas/plugin-sdk";
import { pages } from "@infinite-canvas/plugin-sdk/builtin";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { t } from "@workbench/lib/i18n";
import { builtinPlugin } from "@workbench/lib/plugins/registry";
import { Clapperboard, Loader2, Smartphone } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { useStories } from "./state";
import { Storyboard, problemText } from "./storyboard";

export const STORIES_PAGE_ID = "builtin:fantasmai-stories";

/** The Stories page: the user's long-form stories; `?story=<id>` opens one's Storyboard. */
function StoriesPage() {
    const [params, setParams] = useSearchParams();
    const storyId = params.get("story");
    const open = (id: string | null) => setParams(id ? { story: id } : {});
    return <div className="h-full overflow-y-auto">
        {storyId ? <Storyboard storyId={storyId} onBack={() => open(null)} /> : <StoryList onOpen={open} />}
    </div>;
}

function StoryList({ onOpen }: { onOpen: (id: string) => void }) {
    const { t: translate } = useTranslation(["workbench", "common"]);
    const { stories, error, reload } = useStories();
    return <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-6">
        <header className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold">{translate("cloud.stories.title")}</h1>
            <p className="text-sm text-muted-foreground">{translate("cloud.stories.listHint")}</p>
        </header>
        {error && !stories ? <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-destructive">{problemText(error, translate("cloud.stories.loadFailed"))}</p>
            <Button type="button" variant="outline" onClick={reload}>{translate("common:actions.retry")}</Button>
        </div> : !stories ? <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden />{translate("common:status.loading")}</div>
            : stories.length ? <ul className="flex flex-col gap-2">{stories.map((story) => <StoryItem key={story.id} story={story} onOpen={() => onOpen(story.id)} />)}</ul>
            : <div className="flex items-start gap-3 rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
                <Smartphone className="mt-0.5 size-5 shrink-0" aria-hidden />
                <p>{translate("cloud.stories.empty")}</p>
            </div>}
    </div>;
}

function StoryItem({ story, onOpen }: { story: StorySummary; onOpen: () => void }) {
    const { t: translate, i18n } = useTranslation(["workbench", "story"]);
    const details = [
        translate(`story:steps.${story.step}`),
        translate("cloud.stories.shots", { count: story.shotCount }),
        story.durationSec ? formatDuration(story.durationSec) : "",
        translate("cloud.stories.updated", { time: formatRelativeTime(i18n.language, story.updatedAt) }),
    ].filter(Boolean);
    return <li>
        <button type="button" onClick={onOpen} className="flex w-full items-start gap-4 rounded-lg border border-border bg-card p-4 text-left hover:bg-accent/40">
            <Clapperboard className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="flex min-w-0 flex-col gap-1">
                <span className="font-medium">{story.title || story.idea}</span>
                {story.title && story.idea && story.idea !== story.title ? <span className="line-clamp-2 text-sm text-muted-foreground">{story.idea}</span> : null}
                <span className="text-xs text-muted-foreground">{details.join(" · ")}</span>
            </span>
        </button>
    </li>;
}

/** Adds Stories to the sidebar (cloud mode only: stories live on the server). */
export function registerStoriesPage() {
    const page: PluginPage = {
        id: STORIES_PAGE_ID,
        get title() { return t("workbench:cloud.stories.title"); },
        icon: <Clapperboard className="size-4" aria-hidden />,
        navigation: true,
        Content: StoriesPage,
    };
    return builtinPlugin.extensions.contribute(pages, { id: STORIES_PAGE_ID, value: page });
}
