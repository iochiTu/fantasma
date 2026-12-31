import { MIN_TRIM_SEC, SHORT_LIMITS, type TimelineEntry } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { useAssetStore } from "@workbench/stores/use-asset-store";
import { ArrowLeft, ArrowRight, PanelsTopLeft, Redo2, Trash2, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { fileDurationSec, libraryAsset } from "../../stories/local-store";
import { Tracks } from "../../stories/timeline";
import { ownFootage } from "../footage";
import { SHOT_DURATIONS } from "../script";
import type { ShortProject, ShortProjectShot } from "../store";
import { BuiltinSfxStrip } from "./builtin-audio-picker";
import { KeepSoundSwitch } from "./own-footage";
import { useStoryboardPreview } from "./storyboard-preview";

const LANES = ["video", "voice", "captions", "music", "effects"] as const;
type Lane = typeof LANES[number];

type TimelineProps = {
    project: ShortProject;
    onUpdate: (updater: (current: ShortProject) => ShortProject) => void;
};

export function TimelineDialog({ project, onUpdate, busy }: TimelineProps & { busy: boolean }) {
    const { t } = useTranslation("workbench");
    return <Dialog>
        <DialogTrigger asChild>
            <Button type="button" variant="outline" className="min-h-10" disabled={busy || !project.shots.length || project.shots.some((shot) => !shot.localAssetId)}>
                <PanelsTopLeft aria-hidden />{t("cloud.shorts.tracks.edit")}
            </Button>
        </DialogTrigger>
        <DialogContent className="workbench-dialog max-h-[94dvh] gap-2 overflow-y-auto p-3 sm:max-w-5xl sm:p-5">
            <DialogTitle className="pr-7">{t("cloud.shorts.tracks.edit")}</DialogTitle>
            <DialogDescription>{t("cloud.shorts.tracks.hint")}</DialogDescription>
            <TimelineEditor key={project.id} project={project} onUpdate={onUpdate} />
        </DialogContent>
    </Dialog>;
}

function TimelineEditor({ project, onUpdate }: TimelineProps) {
    const { t } = useTranslation(["workbench", "common"]);
    const [versions, setVersions] = useState([project]);
    const [cursor, setCursor] = useState(0);
    const draft = versions[cursor]!;
    const { preview, timeline, controls, voices } = useStoryboardPreview(draft, true);
    const [effectId, setEffectId] = useState("");
    const [selected, setSelected] = useState(project.shots[0]!.id);
    const [lane, setLane] = useState<Lane>("video");
    const group = useRef<string | undefined>(undefined);
    const seekShot = useRef<{ id: string; end?: boolean } | undefined>(undefined);
    const index = draft.shots.findIndex((shot) => shot.id === selected);
    const entry = timeline.entries[index];
    const labels = new Map(draft.shots.map((shot, i) => [shot.id, t("cloud.shorts.shots.shotNumber", { number: i + 1 })]));
    const sources = draft.shots.map((shot, i) => ({
        id: shot.id, narration: shot.caption,
        voiceAtSec: voices?.has(shot.id) ? shot.voiceAtSec : undefined,
        captionAtSec: shot.captionAtSec ?? (timeline.entries[i]?.startSec ?? 0) + 0.1,
        captionSec: shot.captionSec ?? (timeline.entries[i]?.seconds ?? 0) - 0.25,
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
            if (!(event.target instanceof HTMLElement) || event.target.closest("textarea, input, select, [contenteditable], [role=combobox], [role=slider], [role=listbox]")) return;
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
                    {LANES.map((name) => <Button key={name} size="sm" className="min-h-10" type="button" variant={name === lane ? "secondary" : "ghost"}
                        aria-pressed={name === lane} onClick={() => setLane(name)}>{name === "effects" ? t("cloud.shorts.mix.effects") : t(`cloud.stories.timeline.${name}`)}</Button>)}
                </div>
                {lane !== "music" && lane !== "effects" && <div className="flex flex-wrap items-center gap-2">
                    <Select value={selected} onValueChange={(id) => {
                        setSelected(id);
                        const item = timeline.entries.find((shot) => shot.shotId === id);
                        if (item) controls.seek(item.startSec);
                    }}>
                        <SelectTrigger className="min-h-10 min-w-24 flex-1 basis-full sm:basis-0" aria-label={t("cloud.shorts.tracks.choose")}><SelectValue /></SelectTrigger>
                        <SelectContent>
                            {draft.shots.map(({ id }) => <SelectItem key={id} value={id}>{labels.get(id)}</SelectItem>)}
                        </SelectContent>
                    </Select>
                    {lane === "video" && <>
                        <Button type="button" variant="outline" className="min-h-10 grow sm:grow-0" size="sm" disabled={!index}
                            onClick={() => reorder(selected, draft.shots[index - 1]!.id)}><ArrowLeft aria-hidden />{t("cloud.shorts.tracks.earlier")}</Button>
                        <Button type="button" variant="outline" className="min-h-10 grow sm:grow-0" size="sm" disabled={index === draft.shots.length - 1}
                            onClick={() => reorder(selected, draft.shots[index + 1]!.id)}>{t("cloud.shorts.tracks.later")}<ArrowRight aria-hidden /></Button>
                    </>}
                </div>}
                <Inspector lane={lane} project={draft} index={index} entry={entry} length={sources[index]!.clipSec}
                    total={timeline.durationSec} getTime={controls.getTime} effectId={effectId} selectEffect={setEffectId} recorded={Boolean(voices?.has(selected))}
                    change={(fields, field) => updateShot(selected, fields, field)} edit={edit} />
            </div>
        </div>
        <Tracks shots={sources} timeline={timeline} labels={labels} controls={controls} selected={selected}
            captions={draft.captionsEnabled} musicVolume={draft.bgm?.volume} onReorder={reorder}
            onSelect={(item) => { setSelected(item.shotId); setLane("video"); controls.seek(item.startSec); }}
            effects={draft.effects ?? []} musicAtSec={draft.bgm?.atSec}
            onCue={(name, id, atSec) => {
                setLane(name);
                if (name === "effects") {
                    setEffectId(id);
                    if (atSec !== undefined) edit({ effects: draft.effects?.map((item) => item.id === id ? { ...item, atSec } : item) });
                } else if (name === "music") {
                    if (atSec !== undefined && draft.bgm) edit({ bgm: { ...draft.bgm, atSec } });
                } else {
                    setSelected(id);
                    if (atSec !== undefined) updateShot(id, name === "voice" ? { voiceAtSec: atSec } : { captionAtSec: atSec });
                }
            }}
            onInlineTrim={(id, trim) => { setSelected(id); setLane("video"); updateShot(id, { clipTrim: trim ?? undefined }); }} />
        <div className="sticky -bottom-3 z-30 flex flex-wrap items-center gap-1 border-t border-border bg-background py-2 sm:-bottom-5">
            <Button type="button" variant="ghost" size="sm" className="min-h-10" disabled={!cursor} onClick={() => restore(cursor - 1)}
                aria-label={t("canvasShortcuts.actions.undo")}><Undo2 aria-hidden /><span className="hidden sm:inline">{t("canvasShortcuts.actions.undo")}</span></Button>
            <Button type="button" variant="ghost" size="sm" className="mr-auto min-h-10" disabled={cursor === versions.length - 1} onClick={() => restore(cursor + 1)}
                aria-label={t("canvasShortcuts.actions.redo")}><Redo2 aria-hidden /><span className="hidden sm:inline">{t("canvasShortcuts.actions.redo")}</span></Button>
            <DialogClose asChild><Button type="button" className="min-h-10" variant="outline">{t("common:actions.cancel")}</Button></DialogClose>
            <DialogClose asChild><Button type="button" className="min-h-10" disabled={!cursor}
                onClick={() => onUpdate((current) => ({ ...current, shots: draft.shots, bgm: draft.bgm, effects: draft.effects, captionsEnabled: draft.captionsEnabled }))}>
                {t("common:actions.save")}
            </Button></DialogClose>
        </div>
    </div>;
}

function Inspector({ lane, project, index, entry, length, total, getTime, effectId, selectEffect, recorded, change, edit }: {
    lane: Lane; project: ShortProject; index: number; entry: TimelineEntry; length: number;
    total: number; getTime: () => number; effectId: string; selectEffect: (id: string) => void; recorded: boolean;
    change: (fields: Partial<ShortProjectShot>, field?: string) => void;
    edit: (fields: Partial<ShortProject>, field?: string) => void;
}) {
    const { t, i18n } = useTranslation(["workbench", "story", "common"]);
    const shot = project.shots[index]!;
    const assets = useAssetStore((state) => state.assets);
    const endTime = Math.max(0, total - 0.1);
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

    const position = (at: number, move: (time: number) => void) => <>
        {range(t("cloud.shorts.mix.position"), at, 0, endTime, move)}
        {at >= total && <p className="text-xs text-destructive">{t("cloud.shorts.mix.outside")}</p>}
    </>;
    if (lane === "effects") {
        const effects = project.effects ?? [];
        const effect = effects.find((item) => item.id === effectId) ?? effects[0];
        const audio = assets.filter((asset) => asset.kind === "audio");
        const update = (fields: Partial<NonNullable<typeof effect>>, field: string) => edit({
            effects: effects.map((item) => item === effect ? { ...item, ...fields } : item),
        }, field);
        return <>
            <BuiltinSfxStrip onInsert={({ assetId, title, durationSec, volume }) => {
                const id = crypto.randomUUID();
                edit({ effects: [...effects, { id, assetId, title, atSec: Math.min(getTime(), endTime), durationSec, volume }] });
                selectEffect(id);
            }} />
            <Select value="" onValueChange={(assetId) => {
                const asset = audio.find((item) => item.id === assetId);
                if (!asset) return;
                const id = crypto.randomUUID();
                edit({ effects: [...effects, { id, assetId, title: asset.title || t("assetSources.untitled.audio"),
                    atSec: Math.min(getTime(), endTime), durationSec: fileDurationSec(asset), volume: 1 }] });
                selectEffect(id);
            }}>
                <SelectTrigger className="w-full" disabled={!audio.length}><SelectValue placeholder={t(audio.length ? "cloud.shorts.mix.add" : "cloud.shorts.mix.empty")} /></SelectTrigger>
                <SelectContent>{audio.map((asset) => <SelectItem key={asset.id} value={asset.id}>{asset.title || t("assetSources.untitled.audio")}</SelectItem>)}</SelectContent>
            </Select>
            {effect && <>
                {!libraryAsset(effect.assetId) && <p role="alert" className="text-xs text-destructive">{t("cloud.shorts.errors.assetUnavailable")}</p>}
                <div className="flex items-center gap-2">
                    <Select value={effect.id} onValueChange={selectEffect}>
                        <SelectTrigger className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
                        <SelectContent>{effects.map((item) => <SelectItem key={item.id} value={item.id}>{item.title} · {seconds(item.atSec)}</SelectItem>)}</SelectContent>
                    </Select>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={t("common:actions.delete")}
                        onClick={() => edit({ effects: effects.filter((item) => item !== effect) })}><Trash2 aria-hidden /></Button>
                </div>
                {position(effect.atSec, (atSec) => update({ atSec }, "effectTime"))}
                {range(t("cloud.shorts.mix.volume"), effect.volume, 0, 1, (volume) => update({ volume }, "effectVolume"), true)}
            </>}
        </>;
    }
    if (lane === "music") {
        const music = project.bgm;
        if (!music) return <p className="text-sm text-muted-foreground">{t("cloud.shorts.tracks.addMusic")}</p>;
        const duration = fileDurationSec(libraryAsset(music.assetId));
        return <>
            <p className="truncate text-sm font-semibold">{music.title}</p>
            {position(music.atSec ?? 0, (atSec) => edit({ bgm: { ...music, atSec } }, "musicAt"))}
            {duration && range(t("cloud.shorts.tracks.musicStart"), music.startSec ?? 0, 0, duration,
                (startSec) => edit({ bgm: { ...music, startSec } }, "musicStart"))}
            {range(t("cloud.shorts.bgm.volumeLabel"), music.volume, 0, 1, (volume) => edit({ bgm: { ...music, volume } }, "volume"), true)}
            {toggle(t("cloud.shorts.bgm.duckLabel"), music.duck, (duck) => edit({ bgm: { ...music, duck } }))}
        </>;
    }
    if (lane === "captions") return <>
        {toggle(t("cloud.shorts.subtitles.enableLabel"), project.captionsEnabled, (captionsEnabled) => edit({ captionsEnabled }))}
        {position(shot.captionAtSec ?? entry.startSec + 0.1, (captionAtSec) => change({ captionAtSec }, "captionAt"))}
        {range(t("cloud.shorts.mix.duration"), shot.captionSec ?? entry.seconds - 0.25, 0.1, total, (captionSec) => change({ captionSec }, "captionSec"))}
        <Textarea aria-label={t("cloud.shorts.subtitles.title")} className="min-h-16 text-sm" maxLength={SHORT_LIMITS.captionChars}
            value={shot.subtitle ?? shot.caption} disabled={!project.captionsEnabled} placeholder={t("cloud.stories.timeline.captionsOff")}
            onChange={(event) => change({ subtitle: event.target.value }, "subtitle")} />
        <Button type="button" size="xs" variant="ghost" disabled={shot.captionAtSec === undefined && shot.captionSec === undefined}
            onClick={() => change({ captionAtSec: undefined, captionSec: undefined })}>{t("cloud.shorts.mix.link")}</Button>
        <Button type="button" size="xs" variant="outline" disabled={shot.subtitle === undefined}
            onClick={() => change({ subtitle: undefined })}>{t("cloud.shorts.tracks.follow")}</Button>
    </>;
    if (lane === "voice" && ownFootage(shot)?.sound) return <KeepSoundSwitch shot={shot} busy={false} onChange={(updater) => change({ footage: updater(shot).footage })} />;
    if (lane === "voice") {
        const over = recorded ? (entry.voiceSec ?? 0) - (shot.voiceAtSec === undefined ? entry.seconds : total - shot.voiceAtSec) : 0;
        return <>
            <p className="max-h-24 overflow-auto break-words text-sm text-muted-foreground">{shot.caption}</p>
            {project.voiceoverEnabled ? toggle(t("cloud.shorts.tracks.mute"), Boolean(shot.voiceMuted), (voiceMuted) => change({ voiceMuted }))
                : <p className="text-sm">{t("cloud.shorts.tracks.voiceOff")}</p>}
            {position(shot.voiceAtSec ?? entry.startSec, (voiceAtSec) => change({ voiceAtSec }, "voiceAt"))}
            <Button type="button" size="xs" variant="outline" disabled={shot.voiceAtSec === undefined}
                onClick={() => change({ voiceAtSec: undefined })}>{t("cloud.shorts.mix.link")}</Button>
            {project.voiceoverEnabled && !shot.voiceMuted && shot.caption.trim() && !recorded &&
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
            <KeepSoundSwitch shot={shot} busy={false} onChange={(updater) => change({ footage: updater(shot).footage })} />
        </> : <>
            <p className="text-xs">{t("cloud.shorts.shots.lengthLabel")} · {seconds(entry.seconds)}</p>
            <div className="flex flex-wrap gap-1">
                {SHOT_DURATIONS.map((durationSec) => <Button key={durationSec} size="sm" className="min-h-9" type="button"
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
