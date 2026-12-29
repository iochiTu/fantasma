import {
    STORY_LIMITS, clippableShots, continuesFrom, hasPicture, pictureToWaitFor, shotClipCredits, shotClipRunning, shotNeedsKeyframe, shotNeedsVoice, shotVoiceLine, speechCredits,
    storyImageModel, storySpeechModel, storyVideoModel, takeIsRunning, type ModelCatalogEntry, type Shot, type StoryRecord, type Take, ASPECT_RATIO_KEYS,
} from "@fantasmai/contracts";
import { formatDuration, formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@infinite-canvas/plugin-sdk/ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@infinite-canvas/plugin-sdk/ui/tooltip";
import { Dialog } from "radix-ui";
import { ArrowLeft, CloudDownload, CloudUpload, Layers, LayoutGrid, Loader2, SquareArrowOutUpRight, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { CloudApiError } from "../api";
import { openBuyCredits } from "../billing";
import { catalogEntries } from "../channels";
import { isOwnKeyMode } from "../mode";
import { storiesApi } from "./api";
import { pullStoryFromCloud, syncStoryToCloud } from "./cloud-sync";
import { layOutStoryOnCanvas, useStoryCanvasExists } from "./canvas";
import { readStory } from "./local-store";
import { AnimaticCard, BatchCard, ModelSelect, RenderCard, VoicePicker } from "./cards";
import { CastAndLookEditor } from "./cast";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { isLocalModel } from "../this-computer/models";
import { preferredLocalEntry } from "../this-computer/offer";
import { localEntries, useThisComputer } from "../this-computer/state";
import { useOwnKeyStoryModels, type StoryModelOption } from "./own-key";
import { ScriptEditor } from "./script";
import { ShotRow, type ShotActions, type StoryModels } from "./shot";
import { TimelineView } from "./timeline";
import { useStartQueue, useStory } from "./state";

type Kind = "keyframe" | "voice" | "clip";
type StoryView = "script" | "cast" | "storyboard" | "timeline";

const byOrder = <T extends { order: number }>(items: T[]) => [...items].sort((a, b) => a.order - b.order);
const count = (shots: Shot[], pick: (shot: Shot) => Take[]) => shots.reduce((sum, shot) => sum + pick(shot).filter(takeIsRunning).length, 0);

/** The total of a per-shot price, or undefined when any shot has none (the model isn't priced that way). */
function total(shots: Shot[], price: (shot: Shot) => number | null): number | undefined {
    let sum = 0;
    for (const shot of shots) {
        const credits = price(shot);
        if (credits === null) return undefined;
        sum += credits;
    }
    return sum;
}

export function problemText(error: unknown, fallback: string) {
    return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * Full Web Story Studio (Script, Cast & Look, Storyboard, and Timeline), kept in this browser: "Make missing …" starts
 * takes from the page, with selectable Fast/Quality model tiers, canvas export progress + in-place update, and deletion.
 */
export function Storyboard({ storyId, onBack }: { storyId: string; onBack: () => void }) {
    const { t } = useTranslation(["workbench", "common", "story"]);
    const { story, error, apply, reload } = useStory(storyId);
    const [failure, setFailure] = useState<unknown>();
    const failureRef = useRef<HTMLDivElement>(null);
    useEffect(() => { if (failure) failureRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [failure]);
    // A change made on another device first: show the story as it is now.
    useEffect(() => { if (failure instanceof CloudApiError && failure.code === "STORY_CHANGED") void reload(); }, [failure, reload]);

    if (error && !story) return <div className="flex flex-col items-start gap-3 p-8">
        <Button type="button" variant="ghost" size="sm" onClick={onBack}><ArrowLeft aria-hidden />{t("cloud.stories.back")}</Button>
        <p className="text-sm text-destructive">{problemText(error, t("cloud.stories.loadFailed"))}</p>
        <Button type="button" variant="outline" onClick={() => void reload()}>{t("common:actions.retry")}</Button>
    </div>;
    if (!story) return <div className="flex items-center gap-2 p-8 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden />{t("common:status.loading")}</div>;
    return <Board story={story} apply={apply} failure={failure} setFailure={setFailure} failureRef={failureRef} onBack={onBack} reload={reload} key={story.id} />;
}

function Board({ story, apply, failure, setFailure, failureRef, onBack, reload }: {
    story: StoryRecord; apply: ShotActions["onStory"]; failure: unknown; setFailure: (error: unknown) => void; failureRef: React.RefObject<HTMLDivElement | null>;
    onBack: () => void; reload: () => Promise<void>;
}) {
    const { t, i18n } = useTranslation(["workbench", "common", "story"]);
    const navigate = useNavigate();
    const ownKey = isOwnKeyMode();
    const catalog = useMemo(() => (ownKey ? [] : catalogEntries() as ModelCatalogEntry[]), [ownKey]);
    const here = useThisComputer(), firstImage = useConfigStore((state) => state.config.imageModel), firstVideo = useConfigStore((state) => state.config.videoModel);
    // The user's own graphics card makes pictures and clips for the story too, without credits.
    const offered = useMemo(() => (ownKey ? [] : [...catalog, ...localEntries()]), [ownKey, catalog, here]);
    const ownKeyModels = useOwnKeyStoryModels();
    const toCatalogOption = useMemo(() => (m: ModelCatalogEntry): StoryModelOption => ({
        id: m.id,
        label: m.displayName,
        badge: isLocalModel(m.id) ? t("cloud.thisComputer.title") : t(`cloud.modelsPage.tiers.${m.tier}`),
        catalog: m,
    }), [t]);
    const imageModels = useMemo(() => (ownKey
        ? ownKeyModels.imageModels
        : offered.filter((m) => m.enabled && m.capabilities.includes("image_edit_multi_ref")).map(toCatalogOption)),
    [ownKey, ownKeyModels.imageModels, offered, toCatalogOption]);
    const videoModels = useMemo(() => (ownKey
        ? ownKeyModels.videoModels
        : offered.filter((m) => m.enabled && m.capabilities.includes("image_to_video_first")).map(toCatalogOption)),
    [ownKey, ownKeyModels.videoModels, offered, toCatalogOption]);
    const speechModels = useMemo(() => {
        if (ownKey) return ownKeyModels.speechModels;
        const entry = storySpeechModel(catalog);
        return entry ? [toCatalogOption(entry)] : [];
    }, [ownKey, ownKeyModels.speechModels, catalog, toCatalogOption]);
    const textModels = useMemo(() => (ownKey ? ownKeyModels.textModels : []), [ownKey, ownKeyModels.textModels]);

    const defaultImage = useMemo(() => {
        if (ownKey) return ownKeyModels.defaultImage;
        const entry = preferredLocalEntry("image") ?? storyImageModel(catalog);
        return entry ? toCatalogOption(entry) : undefined;
    }, [ownKey, ownKeyModels.defaultImage, catalog, toCatalogOption, here, firstImage]);
    const defaultVideo = useMemo(() => {
        if (ownKey) return ownKeyModels.defaultVideo;
        const entry = preferredLocalEntry("video") ?? storyVideoModel(catalog);
        return entry ? toCatalogOption(entry) : undefined;
    }, [ownKey, ownKeyModels.defaultVideo, catalog, toCatalogOption, here, firstVideo]);
    const defaultSpeech = ownKey ? ownKeyModels.defaultSpeech : speechModels[0];
    const defaultText = ownKey ? ownKeyModels.defaultText : undefined;

    const [imageModelId, setImageModelId] = useState<string | undefined>(() => defaultImage?.id);
    const [videoModelId, setVideoModelId] = useState<string | undefined>(() => defaultVideo?.id);
    const [speechModelId, setSpeechModelId] = useState<string | undefined>(() => defaultSpeech?.id);
    const [textModelId, setTextModelId] = useState<string | undefined>(() => defaultText?.id);

    const models: StoryModels = useMemo(() => ({
        image: imageModels.find((m) => m.id === imageModelId) ?? defaultImage,
        speech: speechModels.find((m) => m.id === speechModelId) ?? defaultSpeech,
        video: videoModels.find((m) => m.id === videoModelId) ?? defaultVideo,
        text: textModels.find((m) => m.id === textModelId) ?? defaultText,
    }), [imageModels, speechModels, videoModels, textModels, imageModelId, speechModelId, videoModelId, textModelId, defaultImage, defaultSpeech, defaultVideo, defaultText]);

    const actions: ShotActions = { onStory: apply, onFailure: setFailure };
    const scenes = byOrder(story.scenes);
    const shots = scenes.flatMap((scene) => byOrder(scene.shots));
    const [open, setOpen] = useState<string>();
    const [layingOut, setLayingOut] = useState<{ done: number; total: number } | null>(null);
    const [layOutChoiceOpen, setLayOutChoiceOpen] = useState(false);
    const layOutAbort = useRef<AbortController | null>(null);
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [creatingNext, setCreatingNext] = useState(false);
    const [syncMeta, setSyncMeta] = useState<{ importedFrom?: string; cloudSyncedAt?: string } | null>(null);
    const [syncingCloud, setSyncingCloud] = useState<"push" | "pull" | null>(null);

    useEffect(() => () => layOutAbort.current?.abort(), []);
    useEffect(() => {
        if (ownKey) return;
        let active = true;
        void readStory(story.id).then((doc) => {
            if (active) setSyncMeta(doc ? { importedFrom: doc.importedFrom, cloudSyncedAt: doc.cloudSyncedAt } : null);
        }, () => undefined);
        return () => { active = false; };
    }, [ownKey, story.id, story.version]);

    const pushToCloud = async () => {
        if (ownKey || syncingCloud) return;
        setSyncingCloud("push");
        try {
            const { cloudStoryId, syncedAt } = await syncStoryToCloud(story.id);
            setSyncMeta({ importedFrom: cloudStoryId, cloudSyncedAt: syncedAt });
            toast.success(t("cloud.cloudSync.syncedToast"), workbenchMessageOptions.success);
        } catch (error) {
            toast.error(problemText(error, t("cloud.cloudSync.syncFailed")), workbenchMessageOptions.error);
        } finally {
            setSyncingCloud(null);
        }
    };

    const pullFromCloud = async () => {
        if (ownKey || syncingCloud || !syncMeta?.importedFrom) return;
        setSyncingCloud("pull");
        try {
            await pullStoryFromCloud(syncMeta.importedFrom, story.id);
            await reload();
            toast.success(t("cloud.cloudSync.pulledToast"), workbenchMessageOptions.success);
        } catch (error) {
            toast.error(problemText(error, t("cloud.cloudSync.syncFailed")), workbenchMessageOptions.error);
        } finally {
            setSyncingCloud(null);
        }
    };

    const createNextStoryEpisode = async () => {
        if (creatingNext) return;
        setCreatingNext(true);
        try {
            const rawTitle = (story.title || story.idea).trim();
            const epMatch = rawTitle.match(/\s*·\s*Ep\s+(\d+)$/i);
            const nextEp = epMatch ? Number(epMatch[1]) + 1 : 2;
            const seriesRoot = rawTitle.replace(/\s*·\s*Ep\s+\d+$/i, "").trim();
            const nextTitle = `${seriesRoot} · ${t("cloud.shorts.series.episodeBadge", { number: nextEp })}`.slice(0, STORY_LIMITS.titleChars);
            const nextIdea = t("cloud.shorts.series.storyNextIdea", { number: nextEp, title: seriesRoot }).slice(0, STORY_LIMITS.ideaChars);
            const { story: created } = await storiesApi.create({
                previousStoryId: story.id,
                title: nextTitle,
                idea: nextIdea,
                aspect: story.aspect,
                targetSec: story.targetSec,
                contentLocale: story.contentLocale,
            });
            navigate(`/stories/${encodeURIComponent(created.id)}?view=script`);
        } catch (error) {
            setFailure(error);
        } finally {
            setCreatingNext(false);
        }
    };

    // Active tab kept in ?view=script|cast|storyboard|timeline (defaults to script when story has no shots yet).
    const [params, setParams] = useSearchParams();
    const rawView = params.get("view");
    const view: StoryView = rawView === "script" || rawView === "cast" || rawView === "storyboard" || rawView === "timeline"
        ? rawView
        : shots.length ? "storyboard" : "script";
    const setView = (next: StoryView) => setParams((current) => {
        const updated = new URLSearchParams(current);
        updated.set("view", next);
        return updated;
    }, { replace: true });
    const number = (value: number) => formatNumber(i18n.language, value);

    const keyframesRunning = count(shots, (shot) => shot.takes);
    const voicesRunning = count(shots, (shot) => shot.voiceTakes);
    const clipsRunning = count(shots, (shot) => shot.clipTakes);
    const clippable = clippableShots(shots);
    const needs = (kind: Kind, shot: Shot) => kind === "keyframe" ? shotNeedsKeyframe(shot) : kind === "voice" ? shotNeedsVoice(shot)
        : clippable.has(shot.id) && !shot.clipAssetId && !shotClipRunning(shot);

    // "Make missing …" starts takes from this page a few at a time (the rest wait here, and are dropped if it closes).
    // A "continue" shot's clip waits for the clip before it, whose last frame it starts from, and a scene's pictures for its
    // main one, which they follow.
    const queue = useStartQueue<Kind>({
        shots, running: keyframesRunning + voicesRunning + clipsRunning, needs,
        ready: (kind, shot, pending) => {
            if (kind === "keyframe") {
                return !pictureToWaitFor(story.scenes.find((scene) => scene.shots.some((entry) => entry.id === shot.id))!, shot,
                    (entry) => entry.takes.some(takeIsRunning) || pending.some((item) => item.kind === "keyframe" && item.shotId === entry.id) ? "coming"
                        : hasPicture(entry) ? "there" : entry.takes[0]?.status === "failed" ? "failed" : undefined);
            }
            const previous = kind === "clip" ? continuesFrom(shots, shot) : undefined;
            if (!previous || previous.clipAssetId) return true;
            return !shotClipRunning(previous) && !pending.some((item) => item.kind === "clip" && item.shotId === previous.id);
        },
        start: (kind, shot) => kind === "keyframe" ? storiesApi.keyframe(story.id, shot.id, { modelId: models.image?.id })
            : kind === "voice" ? storiesApi.voice(story.id, shot.id, models.speech?.id)
            : storiesApi.clip(story.id, shot.id, { modelId: models.video?.id }),
        onStarted: (next) => apply(next, { charged: !ownKey }),
        onFailure: setFailure,
    });
    const keyframeBatch = queue.waiting("keyframe") > 0;
    const voiceBatch = queue.waiting("voice") > 0;
    const clipBatch = queue.waiting("clip") > 0;
    const batchBusy = queue.busy || Boolean(keyframesRunning || voicesRunning || clipsRunning);

    const missingKeyframes = shots.filter(shotNeedsKeyframe);
    const missingVoices = shots.filter(shotNeedsVoice);
    const missingClips = shots.filter((shot) => needs("clip", shot));
    const lined = shots.filter((shot) => shotVoiceLine(shot));
    const imageCatalog = models.image?.catalog;
    const speechCatalog = models.speech?.catalog;
    const videoCatalog = models.video?.catalog;
    const imagePrice = imageCatalog?.pricing.unit === "image" ? Math.ceil(imageCatalog.pricing.credits) : undefined;
    const canvasOpen = useStoryCanvasExists(story.projectId);

    const runLayOut = (mode: "new" | "update") => {
        setLayOutChoiceOpen(false);
        layOutAbort.current?.abort();
        const controller = new AbortController();
        layOutAbort.current = controller;
        const timeout = setTimeout(() => controller.abort(), 10 * 60_000);
        setLayingOut({ done: 0, total: 0 });
        const title = story.title || story.idea;
        layOutStoryOnCanvas(story, {
            canvasTitle: title.slice(0, 80),
            scene: (index, sceneTitle) => [t("story:scene.label", { number: index }), sceneTitle].filter(Boolean).join(" · "),
            shot: (index) => t("story:shot.label", { number: index }),
            voice: (index) => `${t("story:shot.label", { number: index })} · ${t("cloud.stories.timeline.voice")}`,
            music: t("cloud.stories.music.label"),
            render: t("cloud.stories.render.title"),
        }, controller.signal, {
            mode,
            onProgress: (done, totalFiles) => setLayingOut({ done, total: totalFiles }),
        }).then(({ projectId, story: linked }) => {
            apply(linked);
            navigate(`/canvas/${projectId}`);
        }, (error: unknown) => {
            if (controller.signal.aborted) return;
            toast.error(problemText(error, t("cloud.stories.layOutFailed")), workbenchMessageOptions.error);
        }).finally(() => {
            clearTimeout(timeout);
            if (layOutAbort.current === controller) layOutAbort.current = null;
            setLayingOut(null);
        });
    };

    const confirmDeleteStory = async () => {
        if (deleting) return;
        setDeleting(true);
        try {
            await storiesApi.delete(story.id);
            toast.success(t("cloud.stories.deleted"), workbenchMessageOptions.success);
            onBack();
        } catch (error) {
            setFailure(error);
            setDeleteOpen(false);
        } finally {
            setDeleting(false);
        }
    };

    return <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 p-6">
        <header className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={onBack}><ArrowLeft aria-hidden />{t("cloud.stories.back")}</Button>
                <Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setDeleteOpen(true)}>
                    <Trash2 className="size-4" aria-hidden />{t("cloud.stories.deleteStory")}
                </Button>
            </div>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex min-w-0 flex-col gap-1">
                    <h1 className="text-2xl font-semibold">{story.title || story.idea}</h1>
                    {story.logline && story.logline !== (story.title || story.idea) ? <p className="max-w-3xl text-sm text-muted-foreground">{story.logline}</p> : null}
                    <p className="text-xs text-muted-foreground">
                        {[t("cloud.stories.shots", { count: shots.length }), formatDuration(shots.reduce((sum, shot) => sum + shot.durationSec, 0)), t(`story:aspect.${ASPECT_RATIO_KEYS[story.aspect]}`)].join(" · ")}
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {!ownKey ? <>
                        <Button type="button" variant="outline" disabled={Boolean(syncingCloud)} onClick={() => void pushToCloud()}>
                            {syncingCloud === "push" ? <Loader2 className="animate-spin" aria-hidden /> : <CloudUpload aria-hidden />}
                            {t(syncingCloud === "push" ? "cloud.cloudSync.syncing" : "cloud.cloudSync.syncToCloud")}
                        </Button>
                        {syncMeta?.importedFrom ? <Button type="button" variant="outline" disabled={Boolean(syncingCloud)} onClick={() => void pullFromCloud()}>
                            {syncingCloud === "pull" ? <Loader2 className="animate-spin" aria-hidden /> : <CloudDownload aria-hidden />}
                            {t("cloud.cloudSync.pullFromCloud")}
                        </Button> : null}
                    </> : null}
                    {canvasOpen ? <Button type="button" variant="outline" onClick={() => navigate(`/canvas/${story.projectId}`)}><SquareArrowOutUpRight aria-hidden />{t("cloud.stories.openCanvas")}</Button> : null}
                    <Button type="button" variant="outline" disabled={creatingNext} onClick={() => void createNextStoryEpisode()}>
                        {creatingNext ? <Loader2 className="animate-spin" aria-hidden /> : <Layers aria-hidden />}
                        {t("cloud.shorts.series.storyNextEpisode")}
                    </Button>
                    {layingOut ? <div className="flex items-center gap-1.5">
                        <Button type="button" variant="outline" disabled>
                            <Loader2 className="animate-spin" aria-hidden />
                            {layingOut.total > 0
                                ? t("cloud.stories.layingOutProgress", { done: number(layingOut.done), total: number(layingOut.total) })
                                : t("cloud.stories.layingOut")}
                        </Button>
                        <Button type="button" size="icon-sm" variant="ghost" aria-label={t("common:actions.cancel")} onClick={() => layOutAbort.current?.abort()}>
                            <X className="size-4" aria-hidden />
                        </Button>
                    </div> : <TooltipProvider>
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button type="button" variant={canvasOpen ? "ghost" : "outline"} disabled={!shots.length}
                                    onClick={() => canvasOpen ? setLayOutChoiceOpen(true) : runLayOut("new")}>
                                    <LayoutGrid aria-hidden />
                                    {t(canvasOpen ? "cloud.stories.updateOrNewCanvas" : "cloud.stories.layOut")}
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent>{t("cloud.stories.layOutHint")}</TooltipContent>
                        </Tooltip>
                    </TooltipProvider>}
                </div>
            </div>
        </header>
        {failure ? <div ref={failureRef} role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
            <span>{problemText(failure, t("common:status.error"))}</span>
            <span className="flex flex-wrap gap-2">
                {!ownKey && failure instanceof CloudApiError && failure.code === "INSUFFICIENT_CREDITS"
                    ? <Button type="button" size="sm" onClick={() => openBuyCredits("buy")}>{t("common:credits.buyAction")}</Button>
                    : null}
                <Button type="button" size="sm" variant="outline" onClick={() => { setFailure(undefined); void reload(); }}>{t("common:actions.retry")}</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setFailure(undefined)}>{t("common:actions.close")}</Button>
            </span>
        </div> : null}

        <Tabs value={view} onValueChange={(value) => setView(value as StoryView)}>
            <TabsList>
                <TabsTrigger value="script">{t("story:steps.script")}</TabsTrigger>
                <TabsTrigger value="cast">{t("story:steps.cast")}</TabsTrigger>
                <TabsTrigger value="storyboard">{t("story:steps.storyboard")}</TabsTrigger>
                <TabsTrigger value="timeline">{t("cloud.stories.timeline.title")}</TabsTrigger>
            </TabsList>
        </Tabs>

        {view === "script" ? <ScriptEditor story={story} videoModelId={models.video?.id} textModels={textModels} textModel={models.text} onTextModelChange={setTextModelId} actions={actions} />
            : view === "cast" ? <CastAndLookEditor story={story} imageModel={models.image} actions={actions} />
            : view === "timeline" ? <TimelineView story={story} busy={batchBusy} actions={actions} />
            : <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
                <div className="flex flex-col gap-6">
                    {!shots.length ? <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
                        <p>{t("cloud.stories.noShots")}</p>
                        <Button type="button" size="sm" variant="secondary" onClick={() => setView("script")}>{t("cloud.stories.openScript")}</Button>
                    </div> : scenes.map((scene, index) => {
                        const place = story.locations.find((location) => location.id === scene.locationId);
                        const sceneShots = byOrder(scene.shots);
                        return <section key={scene.id} className="flex flex-col gap-3">
                            <div>
                                <h2 className="text-lg font-semibold">{[t("story:scene.label", { number: index + 1 }), scene.title].filter(Boolean).join(" · ")}</h2>
                                {place || scene.summary ? <p className="text-sm text-muted-foreground">{[place?.name, scene.summary].filter(Boolean).join(" — ")}</p> : null}
                            </div>
                            {sceneShots.length ? <ul className="flex flex-col gap-2">
                                {sceneShots.map((shot, shotIndex) => <ShotRow key={shot.id} story={story} shot={shot} number={shotIndex + 1} previous={continuesFrom(shots, shot)}
                                    models={models} open={open === shot.id} onToggle={() => setOpen(open === shot.id ? undefined : shot.id)} actions={actions} />)}
                            </ul> : <p className="text-sm text-muted-foreground">{t("cloud.stories.sceneNoShots")}</p>}
                        </section>;
                    })}
                </div>
                <aside className="flex flex-col gap-4">
                    <BatchCard title={t("cloud.stories.keyframes.title")} hint={t("cloud.stories.keyframes.hint")}
                        done={t("cloud.stories.keyframes.done", { done: number(shots.filter((shot) => shot.keyframeAssetId).length), total: number(shots.length) })}
                        missing={missingKeyframes.length} running={keyframesRunning} waiting={queue.waiting("keyframe")}
                        cost={imagePrice === undefined ? undefined : imagePrice * missingKeyframes.length} here={isLocalModel(models.image?.id)} unavailable={!models.image}
                        labels={{ make: t("cloud.stories.keyframes.make", { count: missingKeyframes.length }), confirm: t("cloud.stories.keyframes.confirm", { count: missingKeyframes.length }) }}
                        onStart={() => queue.enqueue("keyframe", missingKeyframes.map((shot) => shot.id))} onStop={() => queue.stop("keyframe")}>
                        {imageModels.length > 1 ? <ModelSelect label={t("cloud.stories.modelLabel")} models={imageModels} selected={models.image?.id} disabled={keyframeBatch} onChange={setImageModelId} /> : null}
                    </BatchCard>
                    <BatchCard title={t("cloud.stories.voice.title")} hint={t("cloud.stories.voice.hint")}
                        done={lined.length ? t("cloud.stories.voice.done", { done: number(lined.filter((shot) => shot.voiceAssetId).length), total: number(lined.length) }) : t("cloud.stories.voice.none")}
                        missing={missingVoices.length} running={voicesRunning} waiting={queue.waiting("voice")}
                        cost={speechCatalog ? total(missingVoices, (shot) => speechCredits(speechCatalog, shotVoiceLine(shot))) : undefined} unavailable={!models.speech}
                        labels={{ make: t("cloud.stories.voice.make", { count: missingVoices.length }), confirm: t("cloud.stories.voice.confirm", { count: missingVoices.length }) }}
                        onStart={() => queue.enqueue("voice", missingVoices.map((shot) => shot.id))} onStop={() => queue.stop("voice")}>
                        {speechModels.length > 1 ? <ModelSelect label={t("cloud.stories.modelLabel")} models={speechModels} selected={models.speech?.id} disabled={voiceBatch} onChange={setSpeechModelId} /> : null}
                        <VoicePicker story={story} disabled={voicesRunning > 0 || voiceBatch} actions={actions} />
                    </BatchCard>
                    <AnimaticCard story={story} busy={batchBusy} actions={actions} />
                    <BatchCard title={t("cloud.stories.clips.title")} hint={t("cloud.stories.clips.hint")}
                        done={t("cloud.stories.clips.done", { done: number(shots.filter((shot) => shot.clipAssetId).length), total: number(shots.length) })}
                        missing={missingClips.length} running={clipsRunning} waiting={queue.waiting("clip")}
                        cost={videoCatalog ? total(missingClips, (shot) => shotClipCredits(videoCatalog, shot)) : undefined} here={isLocalModel(models.video?.id)} unavailable={!models.video}
                        labels={{ make: t("cloud.stories.clips.make", { count: missingClips.length }), confirm: t("cloud.stories.clips.confirm", { count: missingClips.length }) }}
                        onStart={() => queue.enqueue("clip", missingClips.map((shot) => shot.id))} onStop={() => queue.stop("clip")}>
                        {videoModels.length > 1 ? <ModelSelect label={t("cloud.stories.modelLabel")} models={videoModels} selected={models.video?.id} disabled={clipBatch} onChange={setVideoModelId} /> : null}
                    </BatchCard>
                    <RenderCard story={story} busy={batchBusy} actions={actions} />
                </aside>
            </div>}

        <Dialog.Root open={layOutChoiceOpen} onOpenChange={setLayOutChoiceOpen}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-[1100] bg-black/45" />
                <Dialog.Content className="fixed left-1/2 top-1/2 z-[1100] w-[min(440px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl outline-none">
                    <Dialog.Title className="text-base font-semibold">{t("cloud.stories.canvasChoiceTitle")}</Dialog.Title>
                    <Dialog.Description className="mt-2 text-sm text-muted-foreground">{t("cloud.stories.canvasChoiceBody")}</Dialog.Description>
                    <footer className="mt-5 flex flex-wrap justify-end gap-2">
                        <Button type="button" variant="ghost" onClick={() => setLayOutChoiceOpen(false)}>{t("common:actions.cancel")}</Button>
                        <Button type="button" variant="outline" onClick={() => runLayOut("new")}>{t("cloud.stories.layOutAgain")}</Button>
                        <Button type="button" onClick={() => runLayOut("update")}>{t("cloud.stories.updateCanvas")}</Button>
                    </footer>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>

        <Dialog.Root open={deleteOpen} onOpenChange={(next) => { if (!deleting) setDeleteOpen(next); }}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-[1100] bg-black/45" />
                <Dialog.Content className="fixed left-1/2 top-1/2 z-[1100] w-[min(420px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl outline-none">
                    <Dialog.Title className="text-base font-semibold">{t("cloud.stories.deleteTitle")}</Dialog.Title>
                    <Dialog.Description className="mt-2 text-sm text-muted-foreground">{t("cloud.stories.deleteBody", { title: story.title || story.idea })}</Dialog.Description>
                    <footer className="mt-5 flex justify-end gap-2">
                        <Button type="button" variant="outline" disabled={deleting} onClick={() => setDeleteOpen(false)}>{t("common:actions.cancel")}</Button>
                        <Button type="button" variant="destructive" disabled={deleting} onClick={() => void confirmDeleteStory()}>
                            {deleting ? t("common:actions.deleting") : t("common:actions.confirmDelete")}
                        </Button>
                    </footer>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    </div>;
}
