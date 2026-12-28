import {
    MIN_TRIM_SEC, SHOT_TRANSITIONS, storyCaptions, storyMusicVolume, storyShots, storyTimeline,
    type Shot, type ShotTransition, type StoryRecord, type StoryTimeline, type TimelineEntry,
} from "@fantasmai/contracts";
import { formatDuration, formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { Clapperboard, EyeOff, ImageIcon, Minus, Plus, Undo2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { storiesApi, useAsset } from "./api";
import { Card, RenderCard } from "./cards";
import { AssetImage } from "./media";
import { Preview, entryAt, usePreview, type PreviewControls } from "./preview";
import type { ShotActions } from "./shot";

const ZOOMS = [12, 20, 32, 48, 72, 110, 160];
const LANE = "relative h-12";

type Labels = ReadonlyMap<string, string>;

/** "Scene 2 · Shot 3" for every shot, by id. */
function useShotLabels(story: StoryRecord): Labels {
    const { t } = useTranslation(["story"]);
    return useMemo(() => {
        const labels = new Map<string, string>();
        [...story.scenes].sort((a, b) => a.order - b.order).forEach((scene, sceneIndex) => [...scene.shots].sort((a, b) => a.order - b.order).forEach((shot, shotIndex) =>
            labels.set(shot.id, `${t("story:scene.label", { number: sceneIndex + 1 })} · ${t("story:shot.label", { number: shotIndex + 1 })}`)));
        return labels;
    }, [story.scenes, t]);
}

function isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    if (target.isContentEditable) return true;
    const tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON";
}

/** Moves `fromShotId` to the position of `toShotId` across scenes and builds the PUT /script payload. */
function reorderStoryScenes(story: StoryRecord, fromShotId: string, toShotId: string) {
    if (fromShotId === toShotId) return null;
    const scenes = [...story.scenes].sort((a, b) => a.order - b.order).map((scene) => ({
        ...scene,
        shots: [...scene.shots].sort((a, b) => a.order - b.order),
    }));
    let picked: Shot | undefined;
    for (const scene of scenes) {
        const index = scene.shots.findIndex((shot) => shot.id === fromShotId);
        if (index >= 0) {
            [picked] = scene.shots.splice(index, 1);
            break;
        }
    }
    if (!picked) return null;
    let inserted = false;
    for (const scene of scenes) {
        const targetIndex = scene.shots.findIndex((shot) => shot.id === toShotId);
        if (targetIndex >= 0) {
            scene.shots.splice(targetIndex, 0, picked);
            inserted = true;
            break;
        }
    }
    if (!inserted) return null;
    return scenes.map((scene) => ({
        id: scene.id,
        title: scene.title,
        summary: scene.summary,
        ...(scene.targetSec ? { targetSec: scene.targetSec } : {}),
        ...(scene.locationId ? { locationId: scene.locationId } : {}),
        shots: scene.shots.map((shot) => ({
            id: shot.id,
            description: shot.description,
            camera: shot.camera,
            durationSec: shot.durationSec,
            characterIds: shot.characterIds,
            ...(shot.dialogue ? { dialogue: shot.dialogue } : {}),
            ...(shot.voiceover ? { voiceover: shot.voiceover } : {}),
            transition: shot.transition,
        })),
    }));
}

/**
 * The Timeline (PLAN.md §5, Assembly): the story laid out as the render will play it, in tracks (video, voice lines,
 * captions, music) under a preview that plays it in the browser. Supports 60fps isolated playhead, Spacebar playback,
 * drag-scrubbing, direct on-track trim handles, drag-to-reorder shots, and live music volume preview.
 */
export function TimelineView({ story, busy, actions }: { story: StoryRecord; busy: boolean; actions: ShotActions }) {
    const { t } = useTranslation(["workbench", "common"]);
    const timeline = useMemo(() => storyTimeline(story, { clips: true }), [story]);
    const preview = usePreview(timeline);
    const labels = useShotLabels(story);
    const [selected, setSelected] = useState<string>();
    const [liveMusicVolume, setLiveMusicVolume] = useState<number | null>(null);
    const shots = useMemo(() => storyShots(story), [story]);
    const keyframesByShot = useMemo(() => {
        const map = new Map<string, string>();
        for (const shot of shots) if (shot.keyframeAssetId) map.set(shot.id, shot.keyframeAssetId);
        return map;
    }, [shots]);
    const shot = shots.find((item) => item.id === selected);
    const select = (entry: TimelineEntry) => {
        setSelected(entry.shotId);
        preview.seek(entry.startSec);
    };

    // Spacebar toggles play/pause while Timeline is open (ignoring focused form inputs).
    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.code !== "Space" || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
            if (isEditableTarget(event.target)) return;
            if (!timeline.entries.length) return;
            event.preventDefault();
            preview.toggle();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [preview, timeline.entries.length]);

    const handleReorder = (fromShotId: string, toShotId: string) => {
        const reordered = reorderStoryScenes(story, fromShotId, toShotId);
        if (!reordered) return;
        actions.onFailure(undefined);
        void storiesApi.saveScript(story.id, { version: story.version, scenes: reordered })
            .then(({ story: next }) => actions.onStory(next), actions.onFailure);
    };

    const handleInlineTrim = (shotId: string, trim: { startSec: number; endSec: number } | null) => {
        actions.onFailure(undefined);
        void storiesApi.updateShot(story.id, shotId, { version: story.version, clipTrim: trim })
            .then(({ story: next }) => actions.onStory(next), actions.onFailure);
    };

    return <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4">
            <Preview timeline={timeline} aspect={story.aspect} keyframesByShot={keyframesByShot}
                musicAssetId={story.style.musicAssetId} musicVolume={liveMusicVolume ?? storyMusicVolume(story)}
                captions={storyCaptions(story)} controls={preview} watermark={story.style.watermark} logoAssetId={story.style.logoAssetId} />
            <Tracks shots={shots} captions={storyCaptions(story)} musicVolume={story.style.musicAssetId ? liveMusicVolume ?? storyMusicVolume(story) : undefined}
                timeline={timeline} labels={labels} selected={selected} onSelect={select}
                onInlineTrim={handleInlineTrim} onReorder={handleReorder} controls={preview} />
        </div>
        <aside className="flex flex-col gap-4">
            {shot ? <ShotInspector key={shot.id} story={story} shot={shot} entry={timeline.entries.find((entry) => entry.shotId === shot.id)} label={labels.get(shot.id) ?? ""}
                actions={actions} onClose={() => setSelected(undefined)} />
                : <Card title={t("cloud.stories.timeline.shotTitle")}><p className="text-sm text-muted-foreground">{t("cloud.stories.timeline.pickShot")}</p></Card>}
            <AssemblyCard story={story} timeline={timeline} labels={labels} actions={actions} onPreviewVolume={setLiveMusicVolume} />
            <RenderCard story={story} busy={busy} actions={actions} />
        </aside>
    </div>;
}

/** Isolated 60fps playhead indicator that moves via DOM style ref without re-rendering Tracks. */
function PlayheadLine({ controls, scale, scroller }: { controls: PreviewControls; scale: number; scroller: React.RefObject<HTMLDivElement | null> }) {
    const lineRef = useRef<HTMLSpanElement>(null);
    const playingRef = useRef(controls.playing);
    playingRef.current = controls.playing;

    useEffect(() => {
        const position = (time: number) => {
            const x = time * scale;
            if (lineRef.current) lineRef.current.style.left = `${x}px`;
            const container = scroller.current;
            if (container && playingRef.current) {
                if (x < container.scrollLeft || x > container.scrollLeft + container.clientWidth - 40) {
                    container.scrollLeft = Math.max(0, x - 40);
                }
            }
        };
        position(controls.getTime());
        return controls.subscribe(position);
    }, [controls, scale, scroller]);

    return <span ref={lineRef} className="pointer-events-none absolute top-0 bottom-2 z-20 w-px bg-destructive" style={{ left: controls.getTime() * scale }} aria-hidden />;
}

type TrackShot = Pick<Shot, "id" | "clipSec" | "keyframeAssetId"> & {
    narration?: string; voiceAtSec?: number; captionAtSec?: number; captionSec?: number;
};
type CueLane = "voice" | "captions" | "music" | "effects";

export function Tracks({ shots: sources, captions, musicVolume, musicAtSec = 0, effects, timeline, labels, selected, onSelect, onCue, onInlineTrim, onReorder, controls }: {
    shots: readonly TrackShot[];
    captions: boolean;
    musicVolume?: number;
    musicAtSec?: number;
    effects?: readonly { id: string; title: string; atSec: number; durationSec?: number }[];
    timeline: StoryTimeline;
    labels: Labels;
    selected?: string;
    onSelect: (entry: TimelineEntry) => void;
    onCue?: (lane: CueLane, id: string, atSec?: number) => void;
    onInlineTrim: (shotId: string, trim: { startSec: number; endSec: number } | null) => void;
    onReorder: (fromShotId: string, toShotId: string) => void;
    controls: PreviewControls;
}) {
    const { t, i18n } = useTranslation(["workbench"]);
    const [zoom, setZoom] = useState(3);
    const [dragShotId, setDragShotId] = useState<string | null>(null);
    const [dropShotId, setDropShotId] = useState<string | null>(null);
    const [trimDraft, setTrimDraft] = useState<{ shotId: string; startSec: number; endSec: number; clipLen: number; edge: "left" | "right" } | null>(null);

    const scale = ZOOMS[zoom]!;
    const length = Math.max(timeline.durationSec, 1);
    const width = Math.ceil(length * scale) + 24;
    const step = scale >= 72 ? 1 : scale >= 32 ? 2 : scale >= 20 ? 5 : 10;
    const ticks = Array.from({ length: Math.floor(length / step) + 1 }, (_, index) => index * step);
    const scroller = useRef<HTMLDivElement>(null);
    const trackGridRef = useRef<HTMLDivElement>(null);
    const scrubbingRef = useRef(false);
    const shots = useMemo(() => new Map(sources.map((shot) => [shot.id, shot])), [sources]);

    const seekClientX = (clientX: number) => {
        const box = trackGridRef.current?.getBoundingClientRect();
        if (!box) return;
        controls.seek((clientX - box.left) / scale);
    };

    const startScrub = (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        scrubbingRef.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        seekClientX(event.clientX);
        const lane = event.currentTarget.dataset.lane;
        if (onCue && (lane === "voice" || lane === "captions" || lane === "music" || lane === "effects")) {
            const entry = entryAt(timeline.entries, controls.getTime());
            if (entry) onCue(lane, lane === "effects" ? "" : entry.shotId);
        }
    };
    const moveScrub = (event: React.PointerEvent<HTMLDivElement>) => {
        if (!scrubbingRef.current) return;
        seekClientX(event.clientX);
    };
    const endScrub = (event: React.PointerEvent<HTMLDivElement>) => {
        if (!scrubbingRef.current) return;
        scrubbingRef.current = false;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    };

    const startTrimDrag = (event: React.PointerEvent<HTMLSpanElement>, entry: TimelineEntry, shot: TrackShot, edge: "left" | "right") => {
        event.stopPropagation();
        event.preventDefault();
        const clipLen = shot.clipSec ?? entry.seconds;
        if (clipLen <= MIN_TRIM_SEC) return;
        const initStart = entry.trim?.startSec ?? 0;
        const initEnd = entry.trim?.endSec ?? clipLen;
        const originX = event.clientX;
        const target = event.currentTarget;
        target.setPointerCapture(event.pointerId);
        const draft = { shotId: shot.id, startSec: initStart, endSec: initEnd, clipLen, edge };
        setTrimDraft({ ...draft });

        const onMove = (moveEvent: PointerEvent) => {
            const deltaSec = (moveEvent.clientX - originX) / scale;
            if (edge === "left") {
                draft.startSec = Math.max(0, Math.min(initEnd - MIN_TRIM_SEC, initStart + deltaSec));
            } else {
                draft.endSec = Math.min(clipLen, Math.max(initStart + MIN_TRIM_SEC, initEnd + deltaSec));
            }
            setTrimDraft({ ...draft });
        };
        const onUp = (up: PointerEvent) => {
            target.removeEventListener("pointermove", onMove);
            target.removeEventListener("pointerup", onUp);
            target.removeEventListener("pointercancel", onUp);
            setTrimDraft(null);
            if (up.type === "pointercancel") return;
            const roundedStart = edge === "left" ? Math.min(initEnd - MIN_TRIM_SEC, Math.round(draft.startSec * 10) / 10) : initStart;
            const roundedEnd = edge === "right" ? Math.min(clipLen, Math.max(initStart + MIN_TRIM_SEC, Math.round(draft.endSec * 10) / 10)) : initEnd;
            const unchanged = Math.abs(roundedStart - initStart) < 0.05 && Math.abs(roundedEnd - initEnd) < 0.05;
            if (unchanged) return;
            const full = roundedStart <= 0.05 && roundedEnd >= clipLen - 0.05;
            onInlineTrim(shot.id, full ? null : { startSec: roundedStart, endSec: roundedEnd });
        };
        target.addEventListener("pointermove", onMove);
        target.addEventListener("pointerup", onUp);
        target.addEventListener("pointercancel", onUp);
    };

    const place = (start: number, seconds: number) => ({ left: start * scale, width: Math.max(2, seconds * scale) });
    const cueProps = (lane: CueLane, id: string, at: number, seconds: number) => ({
        style: place(at, Math.min(seconds, timeline.durationSec - at)),
        onPointerDown: onCue ? (event: React.PointerEvent<HTMLSpanElement>) => {
            if (event.button !== 0) return;
            event.stopPropagation();
            const block = event.currentTarget;
            block.setPointerCapture(event.pointerId);
            const origin = event.clientX;
            const position = (x: number) => Math.max(0, Math.min(timeline.durationSec - 0.1, Math.round((at + (x - origin) / scale) * 10) / 10));
            const move = (e: PointerEvent) => { block.style.left = `${position(e.clientX) * scale}px`; };
            const finish = (e: PointerEvent) => {
                block.removeEventListener("pointermove", move);
                block.removeEventListener("pointerup", finish);
                block.removeEventListener("pointercancel", finish);
                block.style.left = `${at * scale}px`;
                if (e.type === "pointercancel") return;
                const moved = e.clientX !== origin && position(e.clientX) !== position(origin);
                if (moved) controls.seek(position(e.clientX));
                else seekClientX(e.clientX);
                onCue(lane, id, moved ? position(e.clientX) : undefined);
            };
            block.addEventListener("pointermove", move);
            block.addEventListener("pointerup", finish);
            block.addEventListener("pointercancel", finish);
        } : undefined,
    });
    const cueClass = `absolute top-2 bottom-2 overflow-hidden rounded text-[10px] leading-8 ${onCue ? "touch-none cursor-grab active:cursor-grabbing active:z-10" : "pointer-events-none"}`;

    return <section className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3" aria-label={t("cloud.stories.timeline.tracks")}>
        <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-muted-foreground">
                {t("cloud.stories.timeline.length", { length: formatDuration(timeline.durationSec), count: timeline.entries.length })}
            </span>
            <div className="flex items-center gap-1">
                <Button type="button" size="icon-xs" variant="ghost" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)} aria-label={t("cloud.stories.timeline.zoomOut")}><Minus aria-hidden /></Button>
                <Button type="button" size="icon-xs" variant="ghost" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)} aria-label={t("cloud.stories.timeline.zoomIn")}><Plus aria-hidden /></Button>
            </div>
        </div>
        <div className="flex">
            <div className="flex w-20 shrink-0 flex-col pt-5 text-xs text-muted-foreground">
                {[t("cloud.stories.timeline.video"), t("cloud.stories.timeline.voice"), t("cloud.stories.timeline.captions"), t("cloud.stories.timeline.music")].map((name) =>
                    <span key={name} className="flex h-12 items-center">{name}</span>)}
                {effects && <span className="flex h-12 items-center">{t("cloud.shorts.mix.effects")}</span>}
            </div>
            <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto pb-2">
                <div ref={trackGridRef} className="relative select-none" style={{ width }}>
                    {/* Ruler: click or drag to scrub the playhead smoothly. */}
                    <div className="relative h-5 touch-none cursor-ew-resize border-b border-border"
                        onPointerDown={startScrub} onPointerMove={moveScrub} onPointerUp={endScrub} onPointerCancel={endScrub}>
                        {ticks.map((tick) => <span key={tick} className="pointer-events-none absolute top-0 h-full border-l border-border pl-1 text-[10px] leading-5 text-muted-foreground" style={{ left: tick * scale }}>{formatDuration(tick)}</span>)}
                    </div>
                    <div className={LANE} onPointerDown={startScrub} onPointerMove={moveScrub} onPointerUp={endScrub} onPointerCancel={endScrub}>
                        {timeline.entries.map((entry) => {
                            const shot = shots.get(entry.shotId);
                            const activeTrim = trimDraft?.shotId === entry.shotId ? trimDraft : null;
                            const initStart = entry.trim?.startSec ?? 0;
                            const drawStart = activeTrim && activeTrim.edge === "left" ? entry.startSec + (activeTrim.startSec - initStart) : entry.startSec;
                            const drawSeconds = activeTrim ? Math.max(MIN_TRIM_SEC, activeTrim.endSec - activeTrim.startSec) : entry.seconds;
                            const isDropTarget = dropShotId === entry.shotId && dragShotId && dragShotId !== entry.shotId;
                            return <div key={entry.shotId}
                                draggable={!activeTrim}
                                onDragStart={(event) => {
                                    setDragShotId(entry.shotId);
                                    event.dataTransfer.effectAllowed = "move";
                                    event.dataTransfer.setData("text/plain", entry.shotId);
                                }}
                                onDragOver={(event) => {
                                    if (!dragShotId || dragShotId === entry.shotId) return;
                                    event.preventDefault();
                                    event.dataTransfer.dropEffect = "move";
                                    setDropShotId(entry.shotId);
                                }}
                                onDragLeave={() => { if (dropShotId === entry.shotId) setDropShotId(null); }}
                                onDrop={(event) => {
                                    event.preventDefault();
                                    const source = dragShotId || event.dataTransfer.getData("text/plain");
                                    setDragShotId(null);
                                    setDropShotId(null);
                                    if (source && source !== entry.shotId) onReorder(source, entry.shotId);
                                }}
                                onDragEnd={() => { setDragShotId(null); setDropShotId(null); }}
                                onPointerDown={(event) => event.stopPropagation()}
                                onClick={(event) => { event.stopPropagation(); onSelect(entry); }}
                                role="button" tabIndex={0}
                                onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); onSelect(entry); } }}
                                aria-pressed={selected === entry.shotId}
                                aria-label={`${labels.get(entry.shotId)}, ${t(entry.kind === "clip" ? "cloud.stories.timeline.clip" : "cloud.stories.timeline.still")}`}
                                title={labels.get(entry.shotId)}
                                className={`group absolute top-1 bottom-1 cursor-pointer overflow-hidden rounded-md border text-left ${selected === entry.shotId ? "z-10 border-primary ring-2 ring-primary" : "border-border"} ${entry.kind === "clip" ? "bg-primary/15" : "bg-muted"} ${isDropTarget ? "border-l-4 border-l-primary" : ""}`}
                                style={place(drawStart, drawSeconds)}>
                                {shot ? <Thumb assetId={shot.keyframeAssetId ?? entry.assetId} /> : null}
                                <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-1 truncate bg-gradient-to-t from-black/70 to-transparent px-1.5 pt-3 text-[10px] text-white">
                                    {entry.kind === "clip" ? <Clapperboard className="size-3 shrink-0" aria-hidden /> : <ImageIcon className="size-3 shrink-0" aria-hidden />}
                                    <span className="truncate">{labels.get(entry.shotId)}</span>
                                </span>
                                {entry.crossfade ? <span className="pointer-events-none absolute inset-y-0 left-0 bg-gradient-to-r from-background/80 to-transparent" style={{ width: entry.overlapSec * scale }} /> : null}
                                {entry.kind === "clip" && shot ? <>
                                    <span aria-hidden onClick={(event) => event.stopPropagation()}
                                        onPointerDown={(event) => startTrimDrag(event, entry, shot, "left")}
                                        className="absolute inset-y-0 left-0 z-20 w-2 touch-none cursor-ew-resize bg-primary/0 transition hover:bg-primary/60 group-hover:bg-primary/35" />
                                    <span aria-hidden onClick={(event) => event.stopPropagation()}
                                        onPointerDown={(event) => startTrimDrag(event, entry, shot, "right")}
                                        className="absolute inset-y-0 right-0 z-20 w-2 touch-none cursor-ew-resize bg-primary/0 transition hover:bg-primary/60 group-hover:bg-primary/35" />
                                </> : null}
                            </div>;
                        })}
                    </div>
                    <div data-lane="voice" className={LANE} onPointerDown={startScrub} onPointerMove={moveScrub} onPointerUp={endScrub} onPointerCancel={endScrub}>
                        {timeline.entries.filter((entry) => entry.voiceAssetId || shots.get(entry.shotId)?.voiceAtSec !== undefined).map((entry) => {
                            const spoken = entry.voiceSec ?? entry.seconds;
                            const narration = shots.get(entry.shotId)?.narration ?? entry.line;
                            const at = shots.get(entry.shotId)?.voiceAtSec;
                            const available = at === undefined ? entry.seconds : timeline.durationSec - at;
                            const over = Math.max(0, spoken - available);
                            return <span key={entry.shotId} className={`${cueClass} flex bg-sky-500/25`}
                                {...cueProps("voice", entry.shotId, at ?? entry.startSec, Math.min(spoken, available))}
                                title={over ? t("cloud.stories.timeline.lineCut", { seconds: formatNumber(i18n.language, over, { style: "unit", unit: "second", unitDisplay: "short", maximumFractionDigits: 1 }) }) : narration}>
                                <span className="truncate px-1.5 text-[10px] leading-8">{narration}</span>
                                {over ? <span className="absolute inset-y-0 right-0 w-1 bg-destructive" aria-hidden /> : null}
                            </span>;
                        })}
                    </div>
                    <div data-lane="captions" className={LANE} onPointerDown={startScrub} onPointerMove={moveScrub} onPointerUp={endScrub} onPointerCancel={endScrub}>
                        {captions ? timeline.entries.filter((entry) => entry.line).map((entry) => {
                            const shot = shots.get(entry.shotId);
                            return <span key={entry.shotId} className={`${cueClass} truncate bg-amber-500/20 px-1.5`}
                                {...cueProps("captions", entry.shotId, shot?.captionAtSec ?? entry.startSec, shot?.captionSec ?? entry.seconds)}>{entry.line}</span>;
                        })
                            : <span className="pointer-events-none absolute inset-y-2 left-0 flex items-center text-xs text-muted-foreground">{t("cloud.stories.timeline.captionsOff")}</span>}
                    </div>
                    <div data-lane="music" className={LANE} onPointerDown={startScrub} onPointerMove={moveScrub} onPointerUp={endScrub} onPointerCancel={endScrub}>
                        {musicVolume !== undefined ? <span className={`${cueClass} bg-emerald-500/20 px-1.5`} {...cueProps("music", "", musicAtSec, timeline.durationSec)}>
                            {t("cloud.stories.timeline.musicAt", { volume: Math.round(musicVolume * 100) })}
                        </span> : <span className="pointer-events-none absolute inset-y-2 left-0 flex items-center text-xs text-muted-foreground">{t("cloud.stories.timeline.noMusic")}</span>}
                    </div>
                    {effects && <div data-lane="effects" className={LANE} onPointerDown={startScrub} onPointerMove={moveScrub} onPointerUp={endScrub} onPointerCancel={endScrub}>
                        {effects.map((effect) => <span key={effect.id} title={effect.title} className={`${cueClass} truncate bg-violet-500/25 px-1.5`}
                            {...cueProps("effects", effect.id, effect.atSec, effect.durationSec ?? timeline.durationSec)}>{effect.title}</span>)}
                    </div>}
                    <PlayheadLine controls={controls} scale={scale} scroller={scroller} />
                </div>
            </div>
        </div>
    </section>;
}

function Thumb({ assetId }: { assetId: string }) {
    const asset = useAsset(assetId);
    const src = asset?.thumbnailUrl ?? (asset?.kind === "image" ? asset.url : undefined);
    return src ? <img src={src} alt="" draggable={false} className="pointer-events-none absolute inset-0 size-full object-cover opacity-80" /> : null;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
    return <div className="flex flex-col gap-1.5"><span className="text-xs font-medium text-muted-foreground">{label}</span>{children}</div>;
}

/** The selected shot: trim its clip, change its transition, leave it out. */
function ShotInspector({ story, shot, entry, label, actions, onClose }: {
    story: StoryRecord; shot: Shot; entry?: TimelineEntry; label: string; actions: ShotActions; onClose: () => void;
}) {
    const { t, i18n } = useTranslation(["workbench", "common", "story"]);
    const [saving, setSaving] = useState(false);
    const seconds = (value: number) => formatNumber(i18n.language, value, { style: "unit", unit: "second", unitDisplay: "short", maximumFractionDigits: 1 });
    const save = (body: { transition?: ShotTransition; clipTrim?: { startSec: number; endSec: number } | null; hidden?: boolean }) => {
        actions.onFailure(undefined);
        setSaving(true);
        return storiesApi.updateShot(story.id, shot.id, { version: story.version, ...body }).then(({ story: next }) => actions.onStory(next), actions.onFailure).finally(() => setSaving(false));
    };
    const over = entry?.kind === "clip" && entry.voiceSec ? entry.voiceSec - entry.seconds : 0;
    return <Card title={label}>
        <p className="line-clamp-3 text-sm text-muted-foreground">{shot.description}</p>
        {entry?.kind === "clip" && shot.clipAssetId ? <Trim key={`${shot.clipAssetId}:${shot.clipTrim?.startSec}:${shot.clipTrim?.endSec}`} story={story} shot={shot} saving={saving}
            onSave={(trim) => save({ clipTrim: trim })} />
            : entry ? <p className="text-sm">{t("cloud.stories.timeline.holds", { seconds: seconds(entry.seconds) })}</p> : null}
        {over > 0.05 ? <p className="text-sm text-destructive">{t("cloud.stories.timeline.lineCut", { seconds: seconds(over) })}</p> : null}
        <Row label={t("cloud.stories.timeline.transition")}>
            <div className="flex flex-wrap gap-1.5">
                {SHOT_TRANSITIONS.map((value) => <Button key={value} type="button" size="xs" variant={shot.transition === value ? "default" : "outline"} aria-pressed={shot.transition === value}
                    disabled={saving} onClick={() => { if (value !== shot.transition) void save({ transition: value }); }}>{t(`story:transition.${value}`)}</Button>)}
            </div>
            <p className="text-xs text-muted-foreground">{t(`cloud.stories.timeline.transitionHint.${shot.transition}`)}</p>
        </Row>
        <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => void save({ hidden: true }).then(onClose)}>
                <EyeOff aria-hidden />{t("cloud.stories.timeline.leaveOut")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={onClose}>{t("common:actions.close")}</Button>
        </div>
    </Card>;
}

/** Two handles over the clip: where it starts and stops playing. The clip shows the frame at the handle moved last. */
function Trim({ story, shot, saving, onSave }: { story: StoryRecord; shot: Shot; saving: boolean; onSave: (trim: { startSec: number; endSec: number } | null) => void }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const asset = useAsset(shot.clipAssetId);
    const video = useRef<HTMLVideoElement>(null);
    const [length, setLength] = useState(shot.clipSec ?? 0);
    const [start, setStart] = useState(shot.clipTrim?.startSec ?? 0);
    const [end, setEnd] = useState(shot.clipTrim?.endSec ?? shot.clipSec ?? 0);
    const seconds = (value: number) => formatNumber(i18n.language, value, { style: "unit", unit: "second", unitDisplay: "short", minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const show = (time: number) => { if (video.current) video.current.currentTime = time; };
    const changed = Math.abs(start - (shot.clipTrim?.startSec ?? 0)) > 0.01 || Math.abs(end - (shot.clipTrim?.endSec ?? length)) > 0.01;
    const playPart = () => {
        const element = video.current;
        if (!element) return;
        element.currentTime = start;
        void element.play().catch(() => undefined);
    };
    return <Row label={t("cloud.stories.timeline.trim")}>
        {asset ? <video ref={video} src={asset.url} playsInline preload="auto" className="max-h-56 w-full rounded-md bg-black object-contain"
            onLoadedMetadata={(event) => {
                const duration = event.currentTarget.duration;
                if (!Number.isFinite(duration)) return;
                setLength(duration);
                if (!shot.clipTrim) setEnd(duration);
                event.currentTarget.currentTime = start;
            }}
            onTimeUpdate={(event) => { if (event.currentTarget.currentTime >= end) event.currentTarget.pause(); }} />
            : <AssetImage assetId={shot.keyframeAssetId} aspect={story.aspect} alt="" className="max-h-56" />}
        {length > 0 ? <>
            <label className="flex items-center gap-2 text-xs">
                <span className="w-14 text-muted-foreground">{t("cloud.stories.timeline.trimStart")}</span>
                <input type="range" min={0} max={length} step={0.1} value={start} aria-label={t("cloud.stories.timeline.trimStart")} className="flex-1 accent-primary"
                    onChange={(event) => { const value = Math.min(Number(event.target.value), end - MIN_TRIM_SEC); setStart(Math.max(0, value)); show(Math.max(0, value)); }} />
                <span className="w-12 text-right tabular-nums">{seconds(start)}</span>
            </label>
            <label className="flex items-center gap-2 text-xs">
                <span className="w-14 text-muted-foreground">{t("cloud.stories.timeline.trimEnd")}</span>
                <input type="range" min={0} max={length} step={0.1} value={end} aria-label={t("cloud.stories.timeline.trimEnd")} className="flex-1 accent-primary"
                    onChange={(event) => { const value = Math.max(Number(event.target.value), start + MIN_TRIM_SEC); setEnd(Math.min(length, value)); show(Math.min(length, value)); }} />
                <span className="w-12 text-right tabular-nums">{seconds(end)}</span>
            </label>
            <p className="text-xs text-muted-foreground">{t("cloud.stories.timeline.trimKept", { kept: seconds(end - start), length: seconds(length) })}</p>
            <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="secondary" onClick={playPart}>{t("cloud.stories.timeline.playPart")}</Button>
                <Button type="button" size="sm" disabled={!changed || saving}
                    onClick={() => onSave(start <= 0.01 && end >= length - 0.01 ? null : { startSec: Math.round(start * 10) / 10, endSec: Math.round(end * 10) / 10 })}>
                    {t("cloud.stories.timeline.saveTrim")}
                </Button>
                {shot.clipTrim ? <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => onSave(null)}><Undo2 aria-hidden />{t("cloud.stories.timeline.untrim")}</Button> : null}
            </div>
        </> : null}
    </Row>;
}

/** Captions on or off, how loud the music plays (with live preview during drag), and the shots left out. */
function AssemblyCard({ story, timeline, labels, actions, onPreviewVolume }: {
    story: StoryRecord; timeline: StoryTimeline; labels: Labels; actions: ShotActions; onPreviewVolume: (volume: number | null) => void;
}) {
    const { t } = useTranslation(["workbench", "common"]);
    const [saving, setSaving] = useState(false);
    const [volume, setVolume] = useState(Math.round(storyMusicVolume(story) * 100));
    useEffect(() => {
        setVolume(Math.round(storyMusicVolume(story) * 100));
        onPreviewVolume(null);
    }, [story, onPreviewVolume]);
    const run = (request: Promise<{ story: StoryRecord }>) => {
        actions.onFailure(undefined);
        setSaving(true);
        void request.then(({ story: next }) => actions.onStory(next), actions.onFailure).finally(() => setSaving(false));
    };
    const style = (change: Partial<StoryRecord["style"]>) => run(storiesApi.update(story.id, { version: story.version, style: { ...story.style, ...change } }));
    const commitVolume = () => {
        if (volume !== Math.round(storyMusicVolume(story) * 100)) style({ musicVolume: volume / 100 });
        else onPreviewVolume(null);
    };
    const hidden = storyShots(story).filter((shot) => shot.hidden);
    return <Card title={t("cloud.stories.timeline.assembly")}>
        <label className="flex items-center justify-between gap-3 text-sm">
            <span>{t("cloud.stories.timeline.captionsLabel")}</span>
            <Switch aria-label={t("cloud.stories.timeline.captionsLabel")} checked={storyCaptions(story)} disabled={saving} onCheckedChange={(checked) => style({ captions: checked })} />
        </label>
        <Row label={t("cloud.stories.timeline.musicVolume")}>
            {story.style.musicAssetId ? <div className="flex items-center gap-2">
                <input type="range" min={0} max={100} step={5} value={volume} disabled={saving} aria-label={t("cloud.stories.timeline.musicVolume")} className="flex-1 accent-primary"
                    onChange={(event) => {
                        const next = Number(event.target.value);
                        setVolume(next);
                        onPreviewVolume(next / 100);
                    }}
                    onPointerUp={commitVolume}
                    onKeyUp={commitVolume} />
                <span className="w-10 text-right text-sm tabular-nums">{volume}%</span>
            </div> : <p className="text-sm text-muted-foreground">{t("cloud.stories.timeline.musicNone")}</p>}
        </Row>
        {timeline.skipped ? <p className="text-sm text-muted-foreground">{t("cloud.stories.skipped", { count: timeline.skipped })}</p> : null}
        {hidden.length ? <Row label={t("cloud.stories.timeline.leftOut")}>
            <ul className="flex flex-col gap-1">
                {hidden.map((shot) => <li key={shot.id} className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate">{labels.get(shot.id)}</span>
                    <Button type="button" size="xs" variant="outline" disabled={saving}
                        onClick={() => run(storiesApi.updateShot(story.id, shot.id, { version: story.version, hidden: false }))}>{t("cloud.stories.timeline.putBack")}</Button>
                </li>)}
            </ul>
        </Row> : null}
    </Card>;
}
