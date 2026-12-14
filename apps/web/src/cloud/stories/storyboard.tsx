import {
    clippableShots, continuesFrom, shotClipCredits, shotClipRunning, shotNeedsKeyframe, shotNeedsVoice, shotVoiceLine, speechCredits,
    storyImageModel, storySpeechModel, storyVideoModel, takeIsRunning, type ModelCatalogEntry, type Shot, type StoryRecord, type Take, ASPECT_RATIO_KEYS,
} from "@fantasmai/contracts";
import { formatDuration, formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@infinite-canvas/plugin-sdk/ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@infinite-canvas/plugin-sdk/ui/tooltip";
import { ArrowLeft, LayoutGrid, Loader2, SquareArrowOutUpRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { CloudApiError } from "../api";
import { refreshActiveJobs } from "../active-jobs";
import { openBuyCredits } from "../billing";
import { catalogEntries } from "../channels";
import { storiesApi } from "./api";
import { layOutStoryOnCanvas, storyCanvasExists } from "./canvas";
import { AnimaticCard, BatchCard, RenderCard, VoicePicker } from "./cards";
import { ShotRow, type ShotActions, type StoryModels } from "./shot";
import { TimelineView } from "./timeline";
import { useStory } from "./state";

type Kind = "keyframe" | "voice" | "clip";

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
 * A story's Storyboard on the web (PLAN.md §6.3–6.4): every shot's keyframe, voice line and clip with their takes,
 * "Make missing …" batches that name their price first and start a few at a time while the page is open, the animatic,
 * and the finished render with music, quality and what it cost. The script and cast are written on the phone.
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
    const catalog = catalogEntries() as ModelCatalogEntry[];
    const models: StoryModels = useMemo(() => ({ image: storyImageModel(catalog), speech: storySpeechModel(catalog), video: storyVideoModel(catalog) }), [catalog]);
    const actions: ShotActions = { onStory: apply, onFailure: setFailure };
    const scenes = byOrder(story.scenes);
    const shots = scenes.flatMap((scene) => byOrder(scene.shots));
    const [open, setOpen] = useState<string>();
    const [layingOut, setLayingOut] = useState(false);
    // Storyboard or Timeline, kept in the address (?view=timeline) so a reload stays put.
    const [params, setParams] = useSearchParams();
    const view = params.get("view") === "timeline" ? "timeline" : "storyboard";
    const setView = (next: "storyboard" | "timeline") => setParams((current) => {
        const updated = new URLSearchParams(current);
        if (next === "timeline") updated.set("view", next);
        else updated.delete("view");
        return updated;
    });
    const number = (value: number) => formatNumber(i18n.language, value);

    const keyframesRunning = count(shots, (shot) => shot.takes);
    const voicesRunning = count(shots, (shot) => shot.voiceTakes);
    const clipsRunning = count(shots, (shot) => shot.clipTakes);
    const clippable = clippableShots(shots);
    const needs = (kind: Kind, shot: Shot) => kind === "keyframe" ? shotNeedsKeyframe(shot) : kind === "voice" ? shotNeedsVoice(shot)
        : clippable.has(shot.id) && !shot.clipAssetId && !shotClipRunning(shot);

    const activeBatch = (kind: Kind) => story.batches.find((batch) => batch.kind === kind && batch.status === "running");
    const keyframeBatch = activeBatch("keyframe");
    const voiceBatch = activeBatch("voice");
    const clipBatch = activeBatch("clip");
    const batchBusy = Boolean(keyframeBatch || voiceBatch || clipBatch || keyframesRunning || voicesRunning || clipsRunning);

    const startBatch = (kind: Kind, shotIds: string[], modelId?: string) => {
        setFailure(undefined);
        void storiesApi.startBatch(story.id, { kind, shotIds, modelId, notify: true }).then(({ story: next }) => {
            apply(next, { charged: true });
            void refreshActiveJobs();
        }, setFailure);
    };
    const cancelBatch = (batchId: string | undefined) => {
        if (!batchId) return;
        setFailure(undefined);
        void storiesApi.cancelBatch(story.id, batchId).then(({ story: next }) => apply(next), setFailure);
    };

    const missingKeyframes = shots.filter(shotNeedsKeyframe);
    const missingVoices = shots.filter(shotNeedsVoice);
    const missingClips = shots.filter((shot) => needs("clip", shot));
    const lined = shots.filter((shot) => shotVoiceLine(shot));
    const imagePrice = models.image?.pricing.unit === "image" ? Math.ceil(models.image.pricing.credits) : undefined;
    const canvasOpen = storyCanvasExists(story.projectId);

    const layOut = () => {
        setLayingOut(true);
        const title = story.title || story.idea;
        layOutStoryOnCanvas(story, {
            canvasTitle: title.slice(0, 80),
            scene: (index, sceneTitle) => [t("story:scene.label", { number: index }), sceneTitle].filter(Boolean).join(" · "),
            shot: (index) => t("story:shot.label", { number: index }),
            render: t("cloud.stories.render.title"),
        }, AbortSignal.timeout(10 * 60_000)).then(({ projectId, story: linked }) => {
            apply(linked);
            navigate(`/canvas/${projectId}`);
        }, (error: unknown) => {
            toast.error(problemText(error, t("cloud.stories.layOutFailed")), workbenchMessageOptions.error);
        }).finally(() => setLayingOut(false));
    };

    return <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 p-6">
        <header className="flex flex-col gap-3">
            <div><Button type="button" variant="ghost" size="sm" onClick={onBack}><ArrowLeft aria-hidden />{t("cloud.stories.back")}</Button></div>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex min-w-0 flex-col gap-1">
                    <h1 className="text-2xl font-semibold">{story.title || story.idea}</h1>
                    {story.logline && story.logline !== (story.title || story.idea) ? <p className="max-w-3xl text-sm text-muted-foreground">{story.logline}</p> : null}
                    <p className="text-xs text-muted-foreground">
                        {[t("cloud.stories.shots", { count: shots.length }), formatDuration(shots.reduce((sum, shot) => sum + shot.durationSec, 0)), t(`story:aspect.${ASPECT_RATIO_KEYS[story.aspect]}`)].join(" · ")}
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    {canvasOpen ? <Button type="button" variant="outline" onClick={() => navigate(`/canvas/${story.projectId}`)}><SquareArrowOutUpRight aria-hidden />{t("cloud.stories.openCanvas")}</Button> : null}
                    <TooltipProvider>
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button type="button" variant={canvasOpen ? "ghost" : "outline"} disabled={layingOut || !shots.length} onClick={layOut}>
                                    {layingOut ? <Loader2 className="animate-spin" aria-hidden /> : <LayoutGrid aria-hidden />}
                                    {layingOut ? t("cloud.stories.layingOut") : t(canvasOpen ? "cloud.stories.layOutAgain" : "cloud.stories.layOut")}
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent>{t("cloud.stories.layOutHint")}</TooltipContent>
                        </Tooltip>
                    </TooltipProvider>
                </div>
            </div>
        </header>
        {failure ? <div ref={failureRef} role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
            <span>{problemText(failure, t("common:status.error"))}</span>
            <span className="flex flex-wrap gap-2">
                {failure instanceof CloudApiError && failure.code === "INSUFFICIENT_CREDITS"
                    ? <Button type="button" size="sm" onClick={() => openBuyCredits("buy")}>{t("common:credits.buyAction")}</Button>
                    : null}
                <Button type="button" size="sm" variant="outline" onClick={() => { setFailure(undefined); void reload(); }}>{t("common:actions.retry")}</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setFailure(undefined)}>{t("common:actions.close")}</Button>
            </span>
        </div> : null}
        {!shots.length ? <p className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">{t("cloud.stories.noShots")}</p> : null}
        <Tabs value={view} onValueChange={(value) => setView(value === "timeline" ? "timeline" : "storyboard")}>
            <TabsList>
                <TabsTrigger value="storyboard">{t("story:steps.storyboard")}</TabsTrigger>
                <TabsTrigger value="timeline">{t("cloud.stories.timeline.title")}</TabsTrigger>
            </TabsList>
        </Tabs>
        {view === "timeline" ? <TimelineView story={story} busy={batchBusy} actions={actions} /> : <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="flex flex-col gap-6">
                {scenes.map((scene, index) => {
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
                    missing={missingKeyframes.length} running={keyframesRunning} waiting={keyframeBatch ? Math.max(0, keyframeBatch.pending - keyframesRunning) : 0}
                    cost={imagePrice === undefined ? undefined : imagePrice * missingKeyframes.length} unavailable={!models.image}
                    labels={{ make: t("cloud.stories.keyframes.make", { count: missingKeyframes.length }), confirm: t("cloud.stories.keyframes.confirm", { count: missingKeyframes.length }) }}
                    onStart={() => startBatch("keyframe", missingKeyframes.map((shot) => shot.id), models.image?.id)} onStop={() => cancelBatch(keyframeBatch?.id)} />
                <BatchCard title={t("cloud.stories.voice.title")} hint={t("cloud.stories.voice.hint")}
                    done={lined.length ? t("cloud.stories.voice.done", { done: number(lined.filter((shot) => shot.voiceAssetId).length), total: number(lined.length) }) : t("cloud.stories.voice.none")}
                    missing={missingVoices.length} running={voicesRunning} waiting={voiceBatch ? Math.max(0, voiceBatch.pending - voicesRunning) : 0}
                    cost={models.speech ? total(missingVoices, (shot) => speechCredits(models.speech!, shotVoiceLine(shot))) : undefined} unavailable={!models.speech}
                    labels={{ make: t("cloud.stories.voice.make", { count: missingVoices.length }), confirm: t("cloud.stories.voice.confirm", { count: missingVoices.length }) }}
                    onStart={() => startBatch("voice", missingVoices.map((shot) => shot.id))} onStop={() => cancelBatch(voiceBatch?.id)}>
                    <VoicePicker story={story} disabled={voicesRunning > 0 || Boolean(voiceBatch)} actions={actions} />
                </BatchCard>
                <AnimaticCard story={story} busy={batchBusy} actions={actions} />
                <BatchCard title={t("cloud.stories.clips.title")} hint={t("cloud.stories.clips.hint")}
                    done={t("cloud.stories.clips.done", { done: number(shots.filter((shot) => shot.clipAssetId).length), total: number(shots.length) })}
                    missing={missingClips.length} running={clipsRunning} waiting={clipBatch ? Math.max(0, clipBatch.pending - clipsRunning) : 0}
                    cost={models.video ? total(missingClips, (shot) => shotClipCredits(models.video!, shot)) : undefined} unavailable={!models.video}
                    labels={{ make: t("cloud.stories.clips.make", { count: missingClips.length }), confirm: t("cloud.stories.clips.confirm", { count: missingClips.length }) }}
                    onStart={() => startBatch("clip", missingClips.map((shot) => shot.id), models.video?.id)} onStop={() => cancelBatch(clipBatch?.id)} />
                <RenderCard story={story} busy={batchBusy} actions={actions} />
            </aside>
        </div>}
    </div>;
}
