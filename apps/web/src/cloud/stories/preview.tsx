import { type AspectRatio, type AudioCue, type CaptionCue, type StoryTimeline, type TimelineEntry } from "@fantasmai/contracts";
import { formatDuration } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Loader2, Pause, Play, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { loadAsset } from "./api";
import { ASPECT_CLASS } from "./media";

/** Music plays this much quieter while a voice line plays (the render ducks it with a compressor). */
const DUCK = 0.4;
/** How far a held keyframe zooms in over its length (the render's `zoom_in`, roughly). */
const ZOOM = 0.08;

/** The entry playing at `time`: the last that has started (in a crossfade the next one takes over, as a cut). */
export function entryAt(entries: TimelineEntry[], time: number): TimelineEntry | undefined {
    let found: TimelineEntry | undefined;
    for (const entry of entries) if (entry.startSec <= time + 1e-6) found = entry;
    return found;
}

/** Links for the timeline's files (in this browser's storage, read once per page). */
function useAssetUrls(ids: string[]): ReadonlyMap<string, string> {
    const [urls, setUrls] = useState<ReadonlyMap<string, string>>(new Map());
    const key = [...new Set(ids)].sort().join(",");
    useEffect(() => {
        let live = true;
        const wanted = key ? key.split(",") : [];
        void Promise.all(wanted.map((id) => loadAsset(id).catch(() => undefined))).then((loaded) => {
            if (live) setUrls(new Map(loaded.filter((file) => file !== undefined).map((file) => [file.id, file.url])));
        });
        return () => { live = false; };
    }, [key]);
    return urls;
}

export type PreviewControls = {
    playing: boolean;
    duration: number;
    getTime: () => number;
    subscribe: (listener: (time: number) => void) => () => void;
    seek: (time: number) => void;
    toggle: () => void;
};

/**
 * Isolated 60fps playhead clock: subscribers (Preview media sync, Playhead line, timecode readout) receive
 * frame updates without re-rendering TimelineView, Tracks, or sidebars on every animation frame.
 */
export function usePreview(timeline: StoryTimeline): PreviewControls {
    const duration = timeline.durationSec;
    const [playing, setPlaying] = useState(false);
    const timeRef = useRef(0);
    const durationRef = useRef(duration);
    durationRef.current = duration;
    const listenersRef = useRef(new Set<(time: number) => void>());

    const emit = useCallback((next: number) => {
        timeRef.current = next;
        listenersRef.current.forEach((listener) => listener(next));
    }, []);

    useEffect(() => {
        if (timeRef.current > duration) emit(duration);
    }, [duration, emit]);

    useEffect(() => {
        if (!playing) return;
        let last = performance.now();
        let frame = requestAnimationFrame(function tick(now) {
            const dt = (now - last) / 1000;
            last = now;
            const limit = durationRef.current;
            const next = timeRef.current + dt;
            if (next >= limit) {
                emit(limit);
                setPlaying(false);
                return;
            }
            emit(next);
            frame = requestAnimationFrame(tick);
        });
        return () => cancelAnimationFrame(frame);
    }, [playing, emit]);

    const getTime = useCallback(() => timeRef.current, []);
    const subscribe = useCallback((listener: (time: number) => void) => {
        listenersRef.current.add(listener);
        return () => { listenersRef.current.delete(listener); };
    }, []);
    const seek = useCallback((next: number) => {
        emit(Math.max(0, Math.min(durationRef.current, next)));
    }, [emit]);
    const toggle = useCallback(() => {
        setPlaying((current) => {
            if (!current && timeRef.current >= durationRef.current - 0.05) emit(0);
            return !current;
        });
    }, [emit]);

    return useMemo(() => ({ playing, duration, getTime, subscribe, seek, toggle }), [playing, duration, getTime, subscribe, seek, toggle]);
}

/**
 * Keeps a media element with the clock: closely while paused (scrubbing), loosely while playing (a seek is a big jump),
 * and never while it is still loading or seeking, which would keep it from ever playing.
 */
function follow(element: HTMLMediaElement, target: number, playing: boolean, onAutoplayBlocked?: () => void) {
    if (element.readyState >= HTMLMediaElement.HAVE_METADATA && !element.seeking && Math.abs(element.currentTime - target) > (playing ? 0.75 : 0.05)) {
        element.currentTime = target;
    }
    if (playing && element.paused) {
        void element.play().catch(() => {
            if (onAutoplayBlocked && !element.muted) {
                element.muted = true;
                onAutoplayBlocked();
                void element.play().catch(() => undefined);
            }
        });
    }
    if (!playing && !element.paused) element.pause();
}

function timecode(time: number) {
    const tenths = Math.round(time * 10);
    return `${formatDuration(Math.floor(tenths / 10))}.${tenths % 10}`;
}

export function Preview({ timeline, aspect, keyframesByShot, musicAssetId, musicVolume, musicStartSec = 0, musicAtSec = 0,
    captions, captionCues, audioCues, controls, clipAudio = true, duck = true, staticShots, editing }: {
    timeline: StoryTimeline;
    aspect: AspectRatio;
    keyframesByShot: ReadonlyMap<string, string>;
    musicAssetId?: string;
    musicVolume: number;
    musicStartSec?: number;
    musicAtSec?: number;
    audioCues?: AudioCue[];
    captionCues?: CaptionCue[];
    captions: boolean;
    controls: PreviewControls;
    clipAudio?: boolean;
    duck?: boolean;
    staticShots?: ReadonlySet<string>;
    editing?: boolean;
}) {
    const { t } = useTranslation(["workbench", "common"]);
    const { playing, getTime, subscribe, seek, toggle } = controls;
    const entries = timeline.entries;
    const displayTime = editing ? timecode : formatDuration;
    const [clipMuted, setClipMuted] = useState(!clipAudio);
    const [activeShotId, setActiveShotId] = useState<string | undefined>(() => entryAt(entries, getTime())?.shotId);
    const [atStart, setAtStart] = useState(() => getTime() === 0);
    const [cueText, setCueText] = useState("");
    const players = useRef(new Map<number, HTMLAudioElement>());

    const allAssetIds = useMemo(() => [
        ...entries.flatMap((entry) => [
            entry.assetId,
            ...(keyframesByShot.get(entry.shotId) ? [keyframesByShot.get(entry.shotId)!] : []),
            ...(entry.voiceAssetId ? [entry.voiceAssetId] : []),
        ]),
        ...(musicAssetId ? [musicAssetId] : []),
        ...(audioCues ?? []).map((cue) => cue.assetId),
    ], [entries, keyframesByShot, musicAssetId, audioCues]);
    const urls = useAssetUrls(allAssetIds);

    const activeIndex = useMemo(() => {
        const idx = activeShotId ? entries.findIndex((entry) => entry.shotId === activeShotId) : -1;
        return idx >= 0 ? idx : entries.length ? 0 : -1;
    }, [entries, activeShotId]);
    const entry = activeIndex >= 0 ? entries[activeIndex] : undefined;
    const nextEntry = activeIndex >= 0 ? entries[activeIndex + 1] : undefined;

    const videoRef = useRef<HTMLVideoElement>(null);
    const stillImgRef = useRef<HTMLImageElement>(null);
    const voiceRef = useRef<HTMLAudioElement>(null);
    const musicRef = useRef<HTMLAudioElement>(null);
    const timeLabelRef = useRef<HTMLSpanElement>(null);

    const clipUrl = entry?.kind === "clip" ? urls.get(entry.assetId) : undefined;
    const posterUrl = entry ? urls.get(keyframesByShot.get(entry.shotId) ?? "") : undefined;
    const stillUrl = entry?.kind === "still" ? urls.get(entry.assetId) : undefined;
    const voiceUrl = entry?.voiceAssetId ? urls.get(entry.voiceAssetId) : undefined;
    const nextClipUrl = nextEntry?.kind === "clip" ? urls.get(nextEntry.assetId) : undefined;
    const nextVoiceUrl = nextEntry?.voiceAssetId ? urls.get(nextEntry.voiceAssetId) : undefined;
    const musicUrl = musicAssetId ? urls.get(musicAssetId) : undefined;

    const latestRef = useRef({ entries, entry, clipUrl, voiceUrl, musicVolume, playing, clipMuted });
    latestRef.current = { entries, entry, clipUrl, voiceUrl, musicVolume, playing, clipMuted };

    const syncMedia = useCallback((time: number) => {
        const state = latestRef.current;
        if (timeLabelRef.current) timeLabelRef.current.textContent = displayTime(time);
        const nowAtStart = time <= 0.001;
        setAtStart((prev) => prev === nowAtStart ? prev : nowAtStart);

        const current = entryAt(state.entries, time);
        if (current?.shotId !== state.entry?.shotId) {
            setActiveShotId(current?.shotId);
        }
        const offset = current ? Math.max(0, time - current.startSec) : 0;
        const voiceOn = Boolean(current?.voiceAssetId && offset < Math.min(current.voiceSec ?? current.seconds, current.seconds));

        if (stillImgRef.current && current?.kind === "still") {
            const scale = staticShots?.has(current.shotId) ? 1 : 1 + ZOOM * Math.min(1, offset / Math.max(0.1, current.seconds));
            stillImgRef.current.style.transform = `scale(${scale})`;
        }
        if (videoRef.current && state.clipUrl && current?.kind === "clip") {
            videoRef.current.muted = state.clipMuted;
            follow(videoRef.current, (current.trim?.startSec ?? 0) + offset, state.playing, () => setClipMuted(true));
        }
        if (voiceRef.current && state.voiceUrl) {
            follow(voiceRef.current, offset, state.playing && voiceOn);
        }
        if (captionCues) setCueText(captionCues.filter((cue) => time >= cue.startSec && time < cue.endSec).map((cue) => cue.text).join("\n"));
        let foreground = voiceOn;
        audioCues?.forEach((cue, index) => {
            const player = players.current.get(index);
            if (!player) return;
            const elapsed = time - cue.atSec;
            if (elapsed < 0 || elapsed >= player.duration || !cue.volume) {
                if (!player.paused) player.pause();
                return;
            }
            foreground = true;
            player.volume = cue.volume;
            follow(player, elapsed, state.playing);
        });
        if (musicRef.current) {
            musicRef.current.volume = Math.max(0, Math.min(1, state.musicVolume * (duck && foreground ? DUCK : 1)));
            const musicTime = Math.max(0, time - musicAtSec) + musicStartSec;
            follow(musicRef.current, musicRef.current.duration ? musicTime % musicRef.current.duration : musicTime, state.playing && time >= musicAtSec);
        }
    }, [duck, staticShots, musicStartSec, musicAtSec, displayTime, audioCues, captionCues]);

    // Subscribe to 60fps clock updates without re-rendering React on every tick.
    useEffect(() => {
        syncMedia(getTime());
        return subscribe(syncMedia);
    }, [subscribe, getTime, syncMedia]);

    // Sync immediately when playback state, active media, volume, or mute changes.
    useEffect(() => {
        syncMedia(getTime());
    }, [playing, clipUrl, stillUrl, voiceUrl, musicUrl, musicVolume, clipMuted, entries, entry?.shotId, getTime, syncMedia]);

    const loading = entry && !(clipUrl || stillUrl);
    const caption = captions && (captionCues ? cueText : entry?.line);

    return <div className="flex flex-col gap-2">
        <div className={`relative mx-auto w-full overflow-hidden rounded-lg bg-black ${ASPECT_CLASS[aspect]} ${editing || aspect === "16:9" ? "" : "max-h-[60vh] w-auto"}`}
            style={editing ? { maxWidth: `calc(32dvh * ${aspect.replace(":", " / ")})` } : undefined}>
            {posterUrl && clipUrl ? <img src={posterUrl} alt="" draggable={false} className="pointer-events-none absolute inset-0 size-full object-contain opacity-90" /> : null}
            {clipUrl ? <video ref={videoRef} src={clipUrl} poster={posterUrl} muted={clipMuted} playsInline preload="auto"
                onLoadedMetadata={() => syncMedia(getTime())} className="relative z-10 size-full object-contain" /> : null}
            {stillUrl ? <img ref={stillImgRef} src={stillUrl} alt="" draggable={false} className="size-full object-cover will-change-transform" /> : null}
            {loading ? <div className="absolute inset-0 z-20 flex items-center justify-center text-white/70"><Loader2 className="size-6 animate-spin" aria-hidden /></div> : null}
            {!entries.length ? <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-white/70">{t("cloud.stories.noKeyframes")}</div> : null}
            {caption ? <div className="pointer-events-none absolute inset-x-0 bottom-[6%] z-20 flex justify-center px-[8%]">
                <span className="whitespace-pre-line rounded bg-black/60 px-2 py-1 text-center text-sm text-white sm:text-base">{caption}</span>
            </div> : null}
        </div>
        {/* Active audio tracks */}
        {audioCues?.map((cue, index) => <audio key={`${cue.assetId}:${index}`} src={urls.get(cue.assetId)} preload="auto"
            ref={(player) => { if (player) players.current.set(index, player); else players.current.delete(index); }}
            onLoadedMetadata={() => syncMedia(getTime())} className="hidden" />)}
        {voiceUrl ? <audio ref={voiceRef} src={voiceUrl} preload="auto" onLoadedMetadata={() => syncMedia(getTime())} className="hidden" /> : null}
        {musicUrl ? <audio ref={musicRef} src={musicUrl} preload="auto" loop onLoadedMetadata={() => syncMedia(getTime())} className="hidden" /> : null}
        {/* Preload the upcoming shot's clip and voice line offscreen so cuts play seamlessly without stalls */}
        {nextClipUrl && nextClipUrl !== clipUrl ? <video key={`pre:${nextClipUrl}`} src={nextClipUrl} muted playsInline preload="auto" className="hidden" aria-hidden /> : null}
        {nextVoiceUrl && nextVoiceUrl !== voiceUrl ? <audio key={`pre-v:${nextVoiceUrl}`} src={nextVoiceUrl} preload="auto" className="hidden" aria-hidden /> : null}

        <div className="flex flex-wrap items-center gap-3">
            <Button type="button" size="icon-sm" variant="secondary" disabled={!entries.length} onClick={toggle}
                aria-label={t(playing ? "cloud.stories.timeline.pause" : "cloud.stories.timeline.play")}>
                {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
            </Button>
            <Button type="button" size="icon-sm" variant="ghost" disabled={!entries.length || atStart} onClick={() => seek(0)} aria-label={t("cloud.stories.timeline.restart")}>
                <RotateCcw aria-hidden />
            </Button>
            <Button type="button" size="icon-sm" variant="ghost" disabled={!entries.length} onClick={() => setClipMuted((value) => !value)}
                aria-label={t(clipMuted ? "cloud.stories.timeline.unmuteClips" : "cloud.stories.timeline.muteClips")}
                title={t(clipMuted ? "cloud.stories.timeline.unmuteClips" : "cloud.stories.timeline.muteClips")}>
                {clipMuted ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}
            </Button>
            <span className="whitespace-nowrap text-sm tabular-nums text-muted-foreground" aria-live="off">
                <span ref={timeLabelRef}>{displayTime(getTime())}</span> / {displayTime(timeline.durationSec)}
            </span>
        </div>
        <p className="text-xs text-muted-foreground">{t("cloud.stories.timeline.previewHint")}</p>
    </div>;
}
