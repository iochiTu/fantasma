import { MIN_TRIM_SEC, SHORT_LIMITS, type TimelineEntry } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { DialogClose } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { ArrowLeft, ArrowRight, Redo2, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { fileDurationSec, libraryAsset } from "../../stories/local-store";
import { Tracks } from "../../stories/timeline";
import { SHOT_DURATIONS } from "../script";
import type { ShortProject, ShortProjectShot } from "../store";
import { useStoryboardPreview } from "./storyboard-preview";

const LANES = ["video", "voice", "captions", "music"] as const;
type Lane = typeof LANES[number];

export function TimelineEditor({ project, onUpdate }: {
    project: ShortProject;
    onUpdate: (updater: (current: ShortProject) => ShortProject) => void;
}) {
    const { t } = useTranslation(["workbench", "common"]);
    const [versions, setVersions] = useState([project]);
    const [cursor, setCursor] = useState(0);
    const draft = versions[cursor]!;
    const { preview, timeline, controls } = useStoryboardPreview(draft, true);
    const [selected, setSelected] = useState(project.shots[0]!.id);
    const [lane, setLane] = useState<Lane>("video");
    const group = useRef<string | undefined>(undefined);
    const seekShot = useRef<{ id: string; end?: boolean } | undefined>(undefined);
    const index = draft.shots.findIndex((shot) => shot.id === selected);
    const entry = timeline.entries[index];
    const labels = new Map(draft.shots.map((shot, i) => [shot.id, t("cloud.shorts.shots.shotNumber", { number: i + 1 })]));
    const sources = draft.shots.map((shot) => ({
        id: shot.id, narration: shot.caption,
        keyframeAssetId: shot.approvedFrame?.assetId ?? shot.localAssetId,
        clipSec: fileDurationSec(libraryAsset(shot.localAssetId!)) ?? shot.durationSec,
    }));

    // Seek after recalculating shot starts. Preview the outgoing shot before a dissolve takes over.
    useEffect(() => {
        const target = seekShot.current;
        if (!target) return;
        seekShot.current = undefined;
        const position = timeline.entries.findIndex((item) => item.shotId === target.id);
        const item = timeline.entries[position];
        if (item) controls.seek(target.end ? (timeline.entries[position + 1]?.startSec ?? timeline.durationSec) - 0.1 : item.startSec);
    }, [timeline, controls]);

    function edit(change: Partial<ShortProject>, field?: string) {
        // A slider drag or a continuous text edit is one undo step. Media stays in the asset library.
        const next = field && group.current === field ? cursor : cursor + 1;
        group.current = field;
        setVersions([...versions.slice(0, next), { ...draft, ...change }]);
        setCursor(next);
    }
    function restore(next: number) {
        if (!versions[next]) return;
        group.current = undefined;
        seekShot.current = { id: selected };
        setCursor(next);
    }
    function updateShot(id: string, change: Partial<ShortProjectShot>, field?: string) {
        if ("clipTrim" in change) {
            const before = draft.shots.find((shot) => shot.id === id)?.clipTrim;
            seekShot.current = { id, end: Boolean(change.clipTrim && change.clipTrim.startSec === (before?.startSec ?? 0)) };
        }
        edit({ shots: draft.shots.map((shot) => shot.id === id ? { ...shot, ...change } : shot) }, field);
    }
    function reorder(from: string, to: string) {
        const shots = [...draft.shots];
        const start = shots.findIndex((shot) => shot.id === from);
        const end = shots.findIndex((shot) => shot.id === to);
        if (start < 0 || end < 0 || start === end) return;
        const [moved] = shots.splice(start, 1);
        shots.splice(end, 0, moved!);
        setSelected(from);
        seekShot.current = { id: from };
        edit({ shots });
    }

    if (!entry) return preview;
    return <div className="min-w-0 space-y-3" onBlur={() => { group.current = undefined; }}
        onPointerUp={() => { group.current = undefined; }}
        onKeyDown={(event) => {
            if (!(event.target instanceof HTMLElement) || event.target.closest("textarea, input, [contenteditable]")) return;
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
                event.preventDefault();
                restore(cursor + (event.shiftKey ? 1 : -1));
            } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                controls.seek(controls.getTime() + (event.key === "ArrowLeft" ? -0.1 : 0.1));
            } else if (event.code === "Space" && !event.repeat && !event.target.closest("button")) {
                event.preventDefault();
                controls.toggle();
            }
        }}>
        <div className="grid min-w-0 gap-4 md:grid-cols-2">
            <div className="min-w-0">{preview}</div>
            <div className="min-w-0 space-y-3 rounded-lg border border-border p-3">
                <div className="flex flex-wrap gap-1">
                    {LANES.map((name) => <Button key={name} size="xs" type="button" variant={name === lane ? "secondary" : "ghost"}
                        aria-pressed={name === lane} onClick={() => setLane(name)}>{t(`cloud.stories.timeline.${name}`)}</Button>)}
                </div>
                {lane !== "music" && <div className="flex items-center gap-2">
                    <span className="mr-auto text-sm font-semibold">{labels.get(selected)}</span>
                    <Button type="button" variant="outline" size="icon-xs" disabled={!index} aria-label={t("cloud.shorts.tracks.earlier")}
                        onClick={() => reorder(selected, draft.shots[index - 1]!.id)}><ArrowLeft aria-hidden /></Button>
                    <Button type="button" variant="outline" size="icon-xs" disabled={index === draft.shots.length - 1} aria-label={t("cloud.shorts.tracks.later")}
                        onClick={() => reorder(selected, draft.shots[index + 1]!.id)}><ArrowRight aria-hidden /></Button>
                </div>}
                <Inspector lane={lane} project={draft} index={index} entry={entry} length={sources[index]!.clipSec}
                    change={(fields, field) => updateShot(selected, fields, field)} edit={edit} />
            </div>
        </div>
        <Tracks shots={sources} timeline={timeline} labels={labels} controls={controls} selected={selected}
            captions={draft.captionsEnabled} musicVolume={draft.bgm?.volume} onReorder={reorder}
            onSelect={(item) => { setSelected(item.shotId); setLane("video"); controls.seek(item.startSec); }}
            onInspect={(item, name) => { setSelected(item.shotId); setLane(name); }}
            onInlineTrim={(id, trim) => { setSelected(id); setLane("video"); updateShot(id, { clipTrim: trim ?? undefined }); }} />
        <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="ghost" size="icon-sm" disabled={!cursor} onClick={() => restore(cursor - 1)}
                aria-label={t("canvasShortcuts.actions.undo")}><Undo2 aria-hidden /></Button>
            <Button type="button" variant="ghost" size="icon-sm" disabled={cursor === versions.length - 1} onClick={() => restore(cursor + 1)}
                aria-label={t("canvasShortcuts.actions.redo")}><Redo2 aria-hidden /></Button>
            <span className="order-last w-full text-xs text-muted-foreground sm:order-none sm:mr-auto sm:w-auto sm:flex-1">{t("cloud.shorts.tracks.hint")}</span>
            <DialogClose asChild><Button type="button" size="sm" variant="outline">{t("common:actions.cancel")}</Button></DialogClose>
            <DialogClose asChild><Button type="button" size="sm" disabled={!cursor}
                onClick={() => onUpdate((current) => ({ ...current, shots: draft.shots, bgm: draft.bgm, captionsEnabled: draft.captionsEnabled }))}>
                {t("common:actions.save")}
            </Button></DialogClose>
        </div>
    </div>;
}

function Inspector({ lane, project, index, entry, length, change, edit }: {
    lane: Lane; project: ShortProject; index: number; entry: TimelineEntry; length: number;
    change: (fields: Partial<ShortProjectShot>, field?: string) => void;
    edit: (fields: Partial<ShortProject>, field?: string) => void;
}) {
    const { t, i18n } = useTranslation(["workbench", "story"]);
    const shot = project.shots[index]!;
    const seconds = (value: number) => formatNumber(i18n.language, value, { style: "unit", unit: "second", unitDisplay: "short", maximumFractionDigits: 1 });
    const toggle = (label: string, checked: boolean, onChange: (checked: boolean) => void) =>
        <label className="flex items-center justify-between gap-3 text-sm">{label}
            <Switch aria-label={label} checked={checked} onCheckedChange={onChange} />
        </label>;
    const range = (label: string, value: number, min: number, max: number, onChange: (value: number) => void, volume = false) =>
        <label className="flex items-center gap-2 text-xs">
            <span className="shrink-0 text-muted-foreground">{label}</span>
            <input type="range" className="min-w-0 flex-1 accent-primary" min={min} max={max} step={volume ? 0.01 : 0.1}
                aria-label={label} value={value} onChange={(event) => onChange(Number(event.target.value))} />
            <span className="w-14 text-right tabular-nums">{volume ? formatNumber(i18n.language, value, { style: "percent" }) : seconds(value)}</span>
        </label>;

    if (lane === "music") {
        const music = project.bgm;
        if (!music) return <p className="text-sm text-muted-foreground">{t("cloud.shorts.tracks.addMusic")}</p>;
        const duration = fileDurationSec(libraryAsset(music.assetId));
        return <>
            <p className="truncate text-sm font-semibold">{music.title}</p>
            {duration && range(t("cloud.shorts.tracks.musicStart"), music.startSec ?? 0, 0, duration,
                (startSec) => edit({ bgm: { ...music, startSec } }, "musicStart"))}
            {range(t("cloud.shorts.bgm.volumeLabel"), music.volume, 0, 1, (volume) => edit({ bgm: { ...music, volume } }, "volume"), true)}
            {toggle(t("cloud.shorts.bgm.duckLabel"), music.duck, (duck) => edit({ bgm: { ...music, duck } }))}
        </>;
    }
    if (lane === "captions") return <>
        {toggle(t("cloud.shorts.subtitles.enableLabel"), project.captionsEnabled, (captionsEnabled) => edit({ captionsEnabled }))}
        <Textarea aria-label={t("cloud.shorts.subtitles.title")} className="min-h-16 text-sm" maxLength={SHORT_LIMITS.captionChars}
            value={shot.subtitle ?? shot.caption} disabled={!project.captionsEnabled} placeholder={t("cloud.stories.timeline.captionsOff")}
            onChange={(event) => change({ subtitle: event.target.value }, "subtitle")} />
        <Button type="button" size="xs" variant="outline" disabled={shot.subtitle === undefined}
            onClick={() => change({ subtitle: undefined })}>{t("cloud.shorts.tracks.follow")}</Button>
    </>;
    if (lane === "voice") {
        const over = entry.voiceAssetId ? (entry.voiceSec ?? 0) - entry.seconds : 0;
        return <>
            <p className="max-h-24 overflow-auto break-words text-sm text-muted-foreground">{shot.caption}</p>
            {project.voiceoverEnabled ? toggle(t("cloud.shorts.tracks.mute"), Boolean(shot.voiceMuted), (voiceMuted) => change({ voiceMuted }))
                : <p className="text-sm">{t("cloud.shorts.tracks.voiceOff")}</p>}
            {project.voiceoverEnabled && !shot.voiceMuted && shot.caption.trim() && !entry.voiceAssetId &&
                <p className="text-xs text-muted-foreground">{t("cloud.shorts.tracks.pending")}</p>}
            {over > 0 && <p className="text-xs text-destructive">{t("cloud.stories.timeline.lineCut", { seconds: seconds(over) })}</p>}
        </>;
    }
    const start = shot.clipTrim?.startSec ?? 0;
    const end = shot.clipTrim?.endSec ?? length;
    return <>
        {entry.kind === "clip" ? <>
            <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="text-xs">{t("cloud.stories.timeline.trimKept", { kept: seconds(entry.seconds), length: seconds(length) })}</span>
                <Button type="button" size="xs" variant="ghost" disabled={!shot.clipTrim}
                    onClick={() => change({ clipTrim: undefined })}>{t("cloud.stories.timeline.untrim")}</Button>
            </div>
            {length > MIN_TRIM_SEC && <>
                {range(t("cloud.stories.timeline.trimStart"), start, 0, end - MIN_TRIM_SEC,
                    (startSec) => change({ clipTrim: { startSec, endSec: end } }, "in"))}
                {range(t("cloud.stories.timeline.trimEnd"), end, start + MIN_TRIM_SEC, length,
                    (endSec) => change({ clipTrim: { startSec: start, endSec } }, "out"))}
            </>}
        </> : <>
            <p className="text-xs">{t("cloud.shorts.shots.lengthLabel")} · {seconds(entry.seconds)}</p>
            <div className="flex flex-wrap gap-1">
                {SHOT_DURATIONS.map((durationSec) => <Button key={durationSec} size="xs" type="button"
                    variant={shot.durationSec === durationSec ? "secondary" : "outline"} aria-pressed={shot.durationSec === durationSec}
                    onClick={() => change({ durationSec })}>{seconds(durationSec)}</Button>)}
            </div>
            {toggle(t("cloud.shorts.shots.motionZoom"), shot.motion === "zoom_in", (zoom) => change({ motion: zoom ? "zoom_in" : "none" }))}
        </>}
        {index > 0 && <div className="flex flex-wrap items-center gap-1 border-t border-border pt-3">
            <span className="mr-auto text-xs text-muted-foreground">{t("cloud.stories.timeline.transition")}</span>
            {[undefined, false, true].map((crossfade) => <Button key={String(crossfade)} type="button" size="xs"
                variant={shot.crossfade === crossfade ? "secondary" : "outline"} aria-pressed={shot.crossfade === crossfade}
                onClick={() => change({ crossfade })}>
                {crossfade === undefined ? t("cloud.shorts.tracks.inherit") : t(crossfade ? "story:transition.crossfade" : "story:transition.cut")}
            </Button>)}
        </div>}
    </>;
}
