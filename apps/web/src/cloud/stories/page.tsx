import { ASPECT_RATIO_KEYS, STORY_LIMITS, STORY_TARGETS_SEC, type AspectRatio, type StorySummary } from "@fantasmai/contracts";
import { formatDuration, formatRelativeTime } from "@fantasmai/i18n";
import type { PluginPage } from "@infinite-canvas/plugin-sdk";
import { pages } from "@infinite-canvas/plugin-sdk/builtin";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { t } from "@workbench/lib/i18n";
import { builtinPlugin } from "@workbench/lib/plugins/registry";
import { Dialog } from "radix-ui";
import { Clapperboard, Cloud, Film, Loader2, Plus, RefreshCw, Smartphone, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { storiesApi, useAsset } from "./api";
import { importCloudStoryAsShort, pullStoryFromCloud, useCloudStories } from "./cloud-sync";
import { isOwnKeyMode } from "../mode";
import { readStories } from "./local-store";
import { PhoneImportDialog } from "./phone";
import { STYLE_PRESETS } from "./cast";
import { useStories } from "./state";
import { Storyboard, problemText } from "./storyboard";

export const STORIES_PAGE_ID = "builtin:fantasmai-stories";

const ASPECTS: readonly AspectRatio[] = ["9:16", "16:9", "1:1"];
/** First-class `/stories` and `/stories/:id` route component. */
export function StoriesRoute() {
    const { id } = useParams<{ id?: string }>();
    const navigate = useNavigate();
    return <div className="studio-surface h-full overflow-y-auto">
        {id ? <Storyboard storyId={id} onBack={() => navigate("/stories")} />
            : <StoryList onOpen={(storyId, view) => navigate(view ? `/stories/${encodeURIComponent(storyId)}?view=${view}` : `/stories/${encodeURIComponent(storyId)}`)} />}
    </div>;
}

/** Legacy `/extensions/builtin%3Afantasmai-stories` redirect so older bookmarks open the first-class route. */
function LegacyStoriesRedirect() {
    const [params] = useSearchParams();
    const storyId = params.get("story");
    const view = params.get("view");
    const to = storyId
        ? `/stories/${encodeURIComponent(storyId)}${view ? `?view=${encodeURIComponent(view)}` : ""}`
        : "/stories";
    return <Navigate to={to} replace />;
}

function StoryList({ onOpen }: { onOpen: (id: string, view?: string) => void }) {
    const { t: translate, i18n } = useTranslation(["workbench", "common", "story"]);
    const navigate = useNavigate();
    const ownKey = isOwnKeyMode();
    const { stories, error, reload } = useStories();
    const cloud = useCloudStories(!ownKey);
    const [params, setParams] = useSearchParams();
    const [createOpen, setCreateOpen] = useState(() => params.get("new") === "1");
    const [phoneOpen, setPhoneOpen] = useState(false);
    const [deleteTarget, setDeleteTarget] = useState<StorySummary | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [linkedByServerId, setLinkedByServerId] = useState<ReadonlyMap<string, { localId: string; syncedAt?: string }>>(new Map());
    const [syncBusyId, setSyncBusyId] = useState<string | null>(null);

    useEffect(() => {
        if (ownKey) return;
        let active = true;
        void readStories().then((docs) => {
            if (!active) return;
            const next = new Map<string, { localId: string; syncedAt?: string }>();
            for (const doc of docs) {
                if (doc.importedFrom) next.set(doc.importedFrom, { localId: doc.id, syncedAt: doc.cloudSyncedAt });
            }
            setLinkedByServerId(next);
        }, () => undefined);
        return () => { active = false; };
    }, [ownKey, stories, cloud.stories]);

    useEffect(() => {
        if (params.get("new") === "1") {
            setCreateOpen(true);
            setParams((current) => {
                const next = new URLSearchParams(current);
                next.delete("new");
                return next;
            }, { replace: true });
        }
    }, [params, setParams]);

    const confirmDelete = async () => {
        if (!deleteTarget || deleting) return;
        setDeleting(true);
        try {
            await storiesApi.delete(deleteTarget.id);
            toast.success(translate("cloud.stories.deleted"), workbenchMessageOptions.success);
            setDeleteTarget(null);
            reload();
        } catch (err) {
            toast.error(problemText(err, translate("common:status.error")), workbenchMessageOptions.error);
        } finally {
            setDeleting(false);
        }
    };

    const openCloudInStories = async (serverId: string) => {
        if (syncBusyId) return;
        setSyncBusyId(`story:${serverId}`);
        try {
            const existingLocalId = linkedByServerId.get(serverId)?.localId;
            const { id } = await pullStoryFromCloud(serverId, existingLocalId);
            toast.success(translate("cloud.cloudSync.pulledToast"), workbenchMessageOptions.success);
            reload();
            void cloud.reload();
            onOpen(id);
        } catch (err) {
            toast.error(problemText(err, translate("cloud.cloudSync.syncFailed")), workbenchMessageOptions.error);
        } finally {
            setSyncBusyId(null);
        }
    };

    const openCloudInShorts = async (serverId: string) => {
        if (syncBusyId) return;
        setSyncBusyId(`short:${serverId}`);
        try {
            const { id } = await importCloudStoryAsShort(serverId);
            toast.success(translate("cloud.cloudSync.pulledToast"), workbenchMessageOptions.success);
            navigate(`/shorts/${encodeURIComponent(id)}`);
        } catch (err) {
            toast.error(problemText(err, translate("cloud.cloudSync.syncFailed")), workbenchMessageOptions.error);
        } finally {
            setSyncBusyId(null);
        }
    };

    return <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 sm:p-6">
        <header className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex flex-col gap-1">
                <h1 className="studio-title">{translate("cloud.stories.title")}</h1>
                <p className="text-sm text-muted-foreground">{translate("cloud.stories.listHint")}</p>
            </div>
            <div className="flex max-w-full flex-wrap items-center gap-2 [&_button]:h-auto [&_button]:min-h-11 [&_button]:max-w-full [&_button]:whitespace-normal">
                {!ownKey ? <Button type="button" variant="outline" onClick={() => setPhoneOpen(true)}>
                    <Smartphone className="size-4" aria-hidden />{translate("cloud.stories.phone.button")}
                </Button> : null}
                {stories?.length !== 0 && <Button type="button" onClick={() => setCreateOpen(true)}>
                    <Plus className="size-4" aria-hidden />{translate("cloud.stories.newStory")}
                </Button>}
            </div>
        </header>

        {error && !stories ? <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-destructive">{problemText(error, translate("cloud.stories.loadFailed"))}</p>
            <Button type="button" variant="outline" onClick={reload}>{translate("common:actions.retry")}</Button>
        </div> : !stories ? <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden />{translate("common:status.loading")}</div>
            : stories.length ? <ul className="flex flex-col gap-2">
                {stories.map((story) => <StoryItem key={story.id} story={story} onOpen={() => onOpen(story.id)} onDelete={() => setDeleteTarget(story)} />)}
            </ul>
            : <div className="flex flex-col items-center gap-4 rounded-xl border border-border bg-card px-5 py-8 text-center">
                <img src="/studio/storybook.webp" alt="" className="w-32 sm:w-40" />
                <p className="max-w-md text-balance">{translate("cloud.stories.empty")}</p>
                <Button type="button" className="min-h-11" onClick={() => setCreateOpen(true)}>
                    <Plus className="size-4" aria-hidden />{translate("cloud.stories.newStory")}
                </Button>
            </div>}

        {!ownKey ? <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
            <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                        <Cloud className="size-4" aria-hidden />
                    </span>
                    <div>
                        <h2 className="text-sm font-semibold">{translate("cloud.cloudSync.sectionTitle")}</h2>
                        <p className="mt-0.5 text-xs text-muted-foreground">{translate("cloud.cloudSync.sectionHint")}</p>
                    </div>
                </div>
                <Button type="button" size="icon-sm" variant="ghost" disabled={cloud.loading || Boolean(syncBusyId)}
                    aria-label={translate("common:actions.retry")} onClick={() => void cloud.reload()}>
                    <RefreshCw className={`size-4 ${cloud.loading ? "animate-spin" : ""}`} aria-hidden />
                </Button>
            </div>

            {cloud.error && !cloud.stories ? <div className="flex items-center justify-between gap-2 text-xs text-destructive">
                <span>{problemText(cloud.error, translate("cloud.stories.loadFailed"))}</span>
                <Button type="button" size="xs" variant="outline" onClick={() => void cloud.reload()}>{translate("common:actions.retry")}</Button>
            </div> : !cloud.stories ? <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
                {translate("common:status.loading")}
            </div> : !cloud.stories.length ? <p className="text-xs text-muted-foreground">{translate("cloud.cloudSync.empty")}</p>
                : <ul className="flex flex-col gap-2">
                    {cloud.stories.map((item) => {
                        const linked = linkedByServerId.get(item.id);
                        const hasCloudUpdate = Boolean(linked && (!linked.syncedAt || item.updatedAt > linked.syncedAt));
                        const badgeKey = !linked ? "cloudOnlyBadge" : hasCloudUpdate ? "updatedInCloudBadge" : "syncedBadge";
                        const busyStory = syncBusyId === `story:${item.id}`;
                        const busyShort = syncBusyId === `short:${item.id}`;
                        return <li key={item.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-background/60 p-3">
                            {item.coverUrl
                                ? <img src={item.coverUrl} alt="" draggable={false} className="size-11 shrink-0 rounded-md bg-muted object-cover" />
                                : <Clapperboard className="size-5 shrink-0 text-muted-foreground" aria-hidden />}
                            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="truncate text-sm font-medium">{item.title || item.idea}</span>
                                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${hasCloudUpdate ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"}`}>
                                        {translate(`cloud.cloudSync.${badgeKey}`)}
                                    </span>
                                </div>
                                <span className="text-xs text-muted-foreground">
                                    {[
                                        translate(`story:aspect.${ASPECT_RATIO_KEYS[item.aspect]}`),
                                        translate("cloud.stories.shots", { count: item.shotCount }),
                                        translate("cloud.stories.updated", { time: formatRelativeTime(i18n.language, item.updatedAt) }),
                                    ].join(" · ")}
                                </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                                <Button type="button" size="xs" variant="outline" disabled={Boolean(syncBusyId)} onClick={() => void openCloudInShorts(item.id)}>
                                    {busyShort ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <Film className="size-3" aria-hidden />}
                                    {translate("cloud.cloudSync.openInShorts")}
                                </Button>
                                <Button type="button" size="xs" variant={hasCloudUpdate || !linked ? "secondary" : "outline"} disabled={Boolean(syncBusyId)} onClick={() => void openCloudInStories(item.id)}>
                                    {busyStory ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
                                    {translate(linked && hasCloudUpdate ? "cloud.cloudSync.pullFromCloud" : "cloud.cloudSync.openInStories")}
                                </Button>
                            </div>
                        </li>;
                    })}
                </ul>}
        </section> : null}

        {!ownKey ? <PhoneImportDialog open={phoneOpen} onOpenChange={setPhoneOpen} onOpenStory={(id) => onOpen(id)} /> : null}

        <NewStoryDialog open={createOpen} onOpenChange={setCreateOpen} locale={i18n.language}
            onCreated={(createdId) => { setCreateOpen(false); onOpen(createdId, "script"); }} />

        <Dialog.Root open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open && !deleting) setDeleteTarget(null); }}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-[1100] bg-black/45" />
                <Dialog.Content className="fixed left-1/2 top-1/2 z-[1100] w-[min(420px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl outline-none">
                    <Dialog.Title className="text-base font-semibold">{translate("cloud.stories.deleteTitle")}</Dialog.Title>
                    <Dialog.Description className="mt-2 text-sm text-muted-foreground">
                        {translate("cloud.stories.deleteBody", { title: deleteTarget?.title || deleteTarget?.idea || "" })}
                    </Dialog.Description>
                    <footer className="mt-5 flex justify-end gap-2">
                        <Button type="button" variant="outline" disabled={deleting} onClick={() => setDeleteTarget(null)}>{translate("common:actions.cancel")}</Button>
                        <Button type="button" variant="destructive" disabled={deleting} onClick={() => void confirmDelete()}>
                            {deleting ? translate("common:actions.deleting") : translate("common:actions.confirmDelete")}
                        </Button>
                    </footer>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    </div>;
}

function NewStoryDialog({ open, onOpenChange, locale, onCreated }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    locale: string;
    onCreated: (storyId: string) => void;
}) {
    const { t: translate } = useTranslation(["workbench", "common", "story"]);
    const [idea, setIdea] = useState("");
    const [title, setTitle] = useState("");
    const [aspect, setAspect] = useState<AspectRatio>("9:16");
    const [targetSec, setTargetSec] = useState<number>(60);
    const [preset, setPreset] = useState<string>("cinematic");
    const returnFocus = useRef<HTMLElement | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string>();

    const submit = async () => {
        if (!idea.trim() || submitting) return;
        setError(undefined);
        setSubmitting(true);
        try {
            const { story } = await storiesApi.create({
                idea: idea.trim(),
                ...(title.trim() ? { title: title.trim() } : {}),
                aspect,
                targetSec,
                contentLocale: locale,
                style: { preset },
            });
            setIdea("");
            setTitle("");
            onCreated(story.id);
        } catch (err) {
            setError(problemText(err, translate("common:status.error")));
        } finally {
            setSubmitting(false);
        }
    };

    return <Dialog.Root open={open} onOpenChange={(next) => { if (!submitting) onOpenChange(next); }}>
        <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-[1100] bg-black/45" />
            <Dialog.Content className="fixed left-1/2 top-1/2 z-[1100] flex max-h-[calc(100dvh-24px)] w-[min(560px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl outline-none sm:p-5"
                onOpenAutoFocus={() => { if (document.activeElement instanceof HTMLElement) returnFocus.current = document.activeElement; }}
                onCloseAutoFocus={(event) => { event.preventDefault(); returnFocus.current?.focus({ preventScroll: true }); }}>
                <Dialog.Title className="text-base font-semibold">{translate("cloud.stories.newStory")}</Dialog.Title>
                <div className="-mx-1 mt-3 flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain p-1 [&_button]:h-auto [&_button]:min-h-10 [&_button]:max-w-full [&_button]:whitespace-normal">
                    <Dialog.Description className="pr-7 text-sm text-muted-foreground">{translate("cloud.stories.newStoryHint")}</Dialog.Description>
                    <label className="flex flex-col gap-1.5 text-sm">
                        <span className="text-xs font-medium text-muted-foreground">{translate("cloud.stories.author.ideaLabel")}</span>
                        <Textarea rows={3} value={idea} maxLength={STORY_LIMITS.ideaChars}
                            placeholder={translate("cloud.stories.author.ideaPlaceholder")}
                            onChange={(event) => setIdea(event.target.value)} />
                    </label>
                    <label className="flex flex-col gap-1.5 text-sm">
                        <span className="text-xs font-medium text-muted-foreground">{translate("cloud.stories.author.titleLabel")}</span>
                        <Input value={title} maxLength={STORY_LIMITS.titleChars}
                            placeholder={translate("cloud.stories.author.titlePlaceholder")}
                            onChange={(event) => setTitle(event.target.value)} />
                    </label>
                    <div className="grid gap-4">
                        <div className="flex flex-col gap-1.5">
                            <span className="text-xs font-medium text-muted-foreground">{translate("cloud.stories.author.aspectLabel")}</span>
                            <div className="flex flex-wrap gap-1.5">
                                {ASPECTS.map((value) => <Button key={value} type="button" aria-pressed={aspect === value} size="sm" variant={aspect === value ? "default" : "outline"}
                                    onClick={() => setAspect(value)}>{translate(`story:aspect.${ASPECT_RATIO_KEYS[value]}`)}</Button>)}
                            </div>
                        </div>
                        <div className="flex flex-col gap-1.5">
                            <span className="text-xs font-medium text-muted-foreground">{translate("cloud.stories.author.lengthLabel")}</span>
                            <div className="flex flex-wrap gap-1.5">
                                {STORY_TARGETS_SEC.map((sec) => <Button key={sec} type="button" aria-pressed={targetSec === sec} size="sm" variant={targetSec === sec ? "default" : "outline"}
                                    onClick={() => setTargetSec(sec)}>{formatDuration(sec)}</Button>)}
                            </div>
                        </div>
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">{translate("cloud.stories.cast.styleTitle")}</span>
                        <div className="flex flex-wrap gap-1.5">
                            {STYLE_PRESETS.map((item) => <Button key={item.value} type="button" aria-pressed={preset === item.value} size="sm" variant={preset === item.value ? "default" : "outline"}
                                onClick={() => setPreset(item.value)}>{translate(`story:stylePresets.${item.key}`)}</Button>)}
                        </div>
                    </div>
                    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
                </div>
                <footer className="mt-3 flex flex-wrap justify-end gap-2 [&_button]:min-h-11">
                    <Button type="button" variant="outline" disabled={submitting} onClick={() => onOpenChange(false)}>{translate("common:actions.cancel")}</Button>
                    <Button type="button" disabled={submitting || !idea.trim()} onClick={() => void submit()}>
                        {submitting ? <Loader2 className="animate-spin" aria-hidden /> : null}{translate("cloud.stories.createStory")}
                    </Button>
                </footer>
                <Dialog.Close className="absolute top-1.5 right-2 grid size-11 place-items-center rounded-lg hover:bg-accent" aria-label={translate("common:actions.close")} disabled={submitting}><X className="size-5" aria-hidden /></Dialog.Close>
            </Dialog.Content>
        </Dialog.Portal>
    </Dialog.Root>;
}

function StoryItem({ story, onOpen, onDelete }: { story: StorySummary; onOpen: () => void; onDelete: () => void }) {
    const { t: translate, i18n } = useTranslation(["workbench", "common", "story"]);
    const cover = useAsset(story.coverAssetId);
    const details = [
        translate(`story:steps.${story.step}`),
        translate("cloud.stories.shots", { count: story.shotCount }),
        story.durationSec ? formatDuration(story.durationSec) : "",
        translate("cloud.stories.updated", { time: formatRelativeTime(i18n.language, story.updatedAt) }),
    ].filter(Boolean);
    return <li className="group flex items-start gap-2 rounded-lg border border-border bg-card transition hover:bg-accent/40">
        <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-start gap-4 p-4 text-left">
            {cover
                ? <img src={cover.thumbnailUrl ?? cover.url} alt="" draggable={false} className="mt-0.5 size-14 shrink-0 rounded-md bg-muted object-cover" />
                : <Clapperboard className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />}
            <span className="flex min-w-0 flex-col gap-1">
                <span className="font-medium">{story.title || story.idea}</span>
                {story.title && story.idea && story.idea !== story.title ? <span className="line-clamp-2 text-sm text-muted-foreground">{story.idea}</span> : null}
                <span className="text-xs text-muted-foreground">{details.join(" · ")}</span>
            </span>
        </button>
        <Button type="button" size="icon-sm" variant="ghost" aria-label={translate("cloud.stories.deleteStory")} onClick={onDelete}
            className="mr-2 mt-3 shrink-0 text-muted-foreground opacity-60 hover:text-destructive group-hover:opacity-100">
            <Trash2 className="size-4" aria-hidden />
        </Button>
    </li>;
}

/** Keeps the legacy plugin URL working as a redirect without duplicating the first-class `/stories` nav item. */
export function registerStoriesPage() {
    const page: PluginPage = {
        id: STORIES_PAGE_ID,
        get title() { return t("workbench:cloud.stories.title"); },
        icon: <Clapperboard className="size-4" aria-hidden />,
        navigation: false,
        Content: LegacyStoriesRedirect,
    };
    return builtinPlugin.extensions.contribute(pages, { id: STORIES_PAGE_ID, value: page });
}
