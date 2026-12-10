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
import { Preview, usePreview, type PreviewControls } from "./preview";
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

/**
 * The Timeline (PLAN.md §5, Assembly): the story laid out as the render will play it, in tracks (video, voice lines,
 * captions, music) under a preview that plays it in the browser. A shot's clip can be trimmed, its transition changed and
 * the shot left out; captions turned off and the music made quieter. The render follows all of it.
 */
export function TimelineView({ story, busy, actions }: { story: StoryRecord; busy: boolean; actions: ShotActions }) {
    const { t } = useTranslation(["workbench", "common"]);
    const timeline = useMemo(() => storyTimeline(story, { clips: true }), [story]);
    const preview = usePreview(timeline);
    const labels = useShotLabels(story);
    const [selected, setSelected] = useState<string>();
    const shots = storyShots(story);
    const shot = shots.find((item) => item.id === selected);
    const select = (entry: TimelineEntry) => {
        setSelected(entry.shotId);
        preview.seek(entry.startSec);
    };
    return <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4">
            <Preview timeline={timeline} aspect={story.aspect} musicAssetId={story.style.musicAssetId} musicVolume={storyMusicVolume(story)} captions={storyCaptions(story)} controls={preview} />
            <Tracks story={story} timeline={timeline} labels={labels} selected={selected} onSelect={select} controls={preview} />
        </div>
        <aside className="flex flex-col gap-4">
            {shot ? <ShotInspector key={shot.id} story={story} shot={shot} entry={timeline.entries.find((entry) => entry.shotId === shot.id)} label={labels.get(shot.id) ?? ""}
                actions={actions} onClose={() => setSelected(undefined)} />
                : <Card title={t("cloud.stories.timeline.shotTitle")}><p className="text-sm text-muted-foreground">{t("cloud.stories.timeline.pickShot")}</p></Card>}
            <AssemblyCard story={story} timeline={timeline} labels={labels} actions={actions} />
            <RenderCard story={story} busy={busy} actions={actions} />
        </aside>
    </div>;
}

function Tracks({ story, timeline, labels, selected, onSelect, controls }: {
    story: StoryRecord; timeline: StoryTimeline; labels: Labels; selected?: string; onSelect: (entry: TimelineEntry) => void; controls: PreviewControls;
}) {
    const { t, i18n } = useTranslation(["workbench"]);
    const [zoom, setZoom] = useState(3);
    const scale = ZOOMS[zoom]!;
    const length = Math.max(timeline.durationSec, 1);
    const width = Math.ceil(length * scale) + 24;
    const step = scale >= 72 ? 1 : scale >= 32 ? 2 : scale >= 20 ? 5 : 10;
    const ticks = Array.from({ length: Math.floor(length / step) + 1 }, (_, index) => index * step);
    const captions = storyCaptions(story);
    const scroller = useRef<HTMLDivElement>(null);
    const shots = useMemo(() => new Map(storyShots(story).map((shot) => [shot.id, shot])), [story]);
    // Keep the playhead in view while it plays.
    useEffect(() => {
        const element = scroller.current;
        if (!element || !controls.playing) return;
        const x = controls.time * scale;
        if (x < element.scrollLeft || x > element.scrollLeft + element.clientWidth - 40) element.scrollLeft = Math.max(0, x - 40);
    }, [controls.time, controls.playing, scale]);
    const seekAt = (event: React.MouseEvent<HTMLDivElement>) => {
        const box = event.currentTarget.getBoundingClientRect();
        controls.seek((event.clientX - box.left) / scale);
    };
    const place = (start: number, seconds: number) => ({ left: start * scale, width: Math.max(2, seconds * scale) });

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
            </div>
            <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto pb-2">
                <div className="relative" style={{ width }}>
                    {/* Ruler: click to move the playhead. */}
                    <div className="relative h-5 cursor-pointer border-b border-border" onClick={seekAt}>
                        {ticks.map((tick) => <span key={tick} className="absolute top-0 h-full border-l border-border pl-1 text-[10px] leading-5 text-muted-foreground" style={{ left: tick * scale }}>{formatDuration(tick)}</span>)}
                    </div>
                    <div className={LANE} onClick={seekAt}>
                        {timeline.entries.map((entry) => {
                            const shot = shots.get(entry.shotId);
                            return <button key={entry.shotId} type="button" onClick={(event) => { event.stopPropagation(); onSelect(entry); }}
                                aria-pressed={selected === entry.shotId} aria-label={`${labels.get(entry.shotId)}, ${t(entry.kind === "clip" ? "cloud.stories.timeline.clip" : "cloud.stories.timeline.still")}`}
                                title={labels.get(entry.shotId)}
                                className={`absolute top-1 bottom-1 overflow-hidden rounded-md border text-left ${selected === entry.shotId ? "z-10 border-primary ring-2 ring-primary" : "border-border"} ${entry.kind === "clip" ? "bg-primary/15" : "bg-muted"}`}
                                style={place(entry.startSec, entry.seconds)}>
                                {shot?.keyframeAssetId ? <Thumb assetId={shot.keyframeAssetId} /> : null}
                                <span className="absolute inset-x-0 bottom-0 flex items-center gap-1 truncate bg-gradient-to-t from-black/70 to-transparent px-1.5 pt-3 text-[10px] text-white">
                                    {entry.kind === "clip" ? <Clapperboard className="size-3 shrink-0" aria-hidden /> : <ImageIcon className="size-3 shrink-0" aria-hidden />}
                                    <span className="truncate">{labels.get(entry.shotId)}</span>
                                </span>
                                {entry.crossfade ? <span className="absolute inset-y-0 left-0 bg-gradient-to-r from-background/80 to-transparent" style={{ width: entry.overlapSec * scale }} /> : null}
                            </button>;
                        })}
                    </div>
                    <div className={LANE} onClick={seekAt}>
                        {timeline.entries.filter((entry) => entry.voiceAssetId).map((entry) => {
                            const spoken = entry.voiceSec ?? entry.seconds;
                            const over = Math.max(0, spoken - entry.seconds);
                            return <span key={entry.shotId} className="absolute top-2 bottom-2 flex overflow-hidden rounded bg-sky-500/25" style={place(entry.startSec, Math.min(spoken, entry.seconds))}
                                title={over ? t("cloud.stories.timeline.lineCut", { seconds: formatNumber(i18n.language, over, { style: "unit", unit: "second", unitDisplay: "short", maximumFractionDigits: 1 }) }) : entry.line}>
                                <span className="truncate px-1.5 text-[10px] leading-8">{entry.line}</span>
                                {over ? <span className="absolute inset-y-0 right-0 w-1 bg-destructive" aria-hidden /> : null}
                            </span>;
                        })}
                    </div>
                    <div className={LANE} onClick={seekAt}>
                        {captions ? timeline.entries.filter((entry) => entry.line).map((entry) =>
                            <span key={entry.shotId} className="absolute top-2 bottom-2 truncate rounded bg-amber-500/20 px-1.5 text-[10px] leading-8" style={place(entry.startSec, entry.seconds)}>{entry.line}</span>)
                            : <span className="absolute inset-y-2 left-0 flex items-center text-xs text-muted-foreground">{t("cloud.stories.timeline.captionsOff")}</span>}
                    </div>
                    <div className={LANE} onClick={seekAt}>
                        {story.style.musicAssetId ? <span className="absolute top-2 bottom-2 left-0 rounded bg-emerald-500/20 px-1.5 text-[10px] leading-8" style={{ width: timeline.durationSec * scale }}>
                            {t("cloud.stories.timeline.musicAt", { volume: Math.round(storyMusicVolume(story) * 100) })}
                        </span> : <span className="absolute inset-y-2 left-0 flex items-center text-xs text-muted-foreground">{t("cloud.stories.timeline.noMusic")}</span>}
                    </div>
                    {/* Playhead */}
                    <span className="pointer-events-none absolute top-0 bottom-2 z-20 w-px bg-destructive" style={{ left: controls.time * scale }} aria-hidden />
                </div>
            </div>
        </div>
    </section>;
}

function Thumb({ assetId }: { assetId: string }) {
    const asset = useAsset(assetId);
    return asset ? <img src={asset.url} alt="" draggable={false} className="absolute inset-0 size-full object-cover opacity-80" /> : null;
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
    // Plays the kept part once.
    const playPart = () => {
        const element = video.current;
        if (!element) return;
        element.currentTime = start;
        void element.play().catch(() => undefined);
    };
    return <Row label={t("cloud.stories.timeline.trim")}>
        {asset ? <video ref={video} src={asset.url} muted playsInline preload="auto" className="max-h-56 w-full rounded-md bg-black object-contain"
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

/** Captions on or off, how loud the music plays, and the shots left out (with Put back). */
function AssemblyCard({ story, timeline, labels, actions }: { story: StoryRecord; timeline: StoryTimeline; labels: Labels; actions: ShotActions }) {
    const { t } = useTranslation(["workbench", "common"]);
    const [saving, setSaving] = useState(false);
    const [volume, setVolume] = useState(Math.round(storyMusicVolume(story) * 100));
    useEffect(() => setVolume(Math.round(storyMusicVolume(story) * 100)), [story]);
    const run = (request: Promise<{ story: StoryRecord }>) => {
        actions.onFailure(undefined);
        setSaving(true);
        void request.then(({ story: next }) => actions.onStory(next), actions.onFailure).finally(() => setSaving(false));
    };
    const style = (change: Partial<StoryRecord["style"]>) => run(storiesApi.update(story.id, { version: story.version, style: { ...story.style, ...change } }));
    const hidden = storyShots(story).filter((shot) => shot.hidden);
    return <Card title={t("cloud.stories.timeline.assembly")}>
        <label className="flex items-center justify-between gap-3 text-sm">
            <span>{t("cloud.stories.timeline.captionsLabel")}</span>
            <Switch aria-label={t("cloud.stories.timeline.captionsLabel")} checked={storyCaptions(story)} disabled={saving} onCheckedChange={(checked) => style({ captions: checked })} />
        </label>
        <Row label={t("cloud.stories.timeline.musicVolume")}>
            {story.style.musicAssetId ? <div className="flex items-center gap-2">
                <input type="range" min={0} max={100} step={5} value={volume} disabled={saving} aria-label={t("cloud.stories.timeline.musicVolume")} className="flex-1 accent-primary"
                    onChange={(event) => setVolume(Number(event.target.value))}
                    onPointerUp={() => { if (volume !== Math.round(storyMusicVolume(story) * 100)) style({ musicVolume: volume / 100 }); }}
                    onKeyUp={() => { if (volume !== Math.round(storyMusicVolume(story) * 100)) style({ musicVolume: volume / 100 }); }} />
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
