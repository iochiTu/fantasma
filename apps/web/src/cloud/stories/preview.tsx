import { brandMark, captionWordSpans, defaultHighlightColor, renderSize, type AspectRatio, type AudioCue, type CaptionCue, type CaptionStyle, type CaptionWordSpan, type StoryTimeline, type TimelineEntry } from "@fantasmai/contracts";
import { formatDuration } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Loader2, Pause, Play, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { loadAsset } from "./api";
import { ASPECT_CLASS } from "./media";
import { SafeZoneOverlay, SafeZoneToggleButton } from "../shorts/components/safe-zone-overlay";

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

function isBrightHex(hex: string): boolean {
    const clean = hex.replace("#", "");
    if (clean.length !== 6) return true;
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) >= 145;
}

export function AnimatedCaptionText({
    spans,
    activeIndex,
    style,
    sizeClass = "text-sm sm:text-base",
}: {
    spans: readonly Pick<CaptionWordSpan, "text" | "leadingSpace" | "lineBreakBefore">[];
    activeIndex: number;
    style?: Partial<CaptionStyle>;
    sizeClass?: string;
}) {
    const animation = style?.animation ?? "none";
    const baseColor = style?.color ?? "#FFFFFF";
    const outlineColor = style?.outlineColor ?? "#101010";
    const hlColor = style?.highlightColor ?? defaultHighlightColor(baseColor);
    const shadow = `0 0 3px ${outlineColor}, 1px 1px 0 ${outlineColor}, -1px -1px 0 ${outlineColor}`;

    return <span className={`text-center font-bold leading-tight ${sizeClass}`}>
        {spans.map((span, idx) => {
            const isCurrent = idx === activeIndex;
            const spoken = activeIndex >= 0 && idx <= activeIndex;
            let wordStyle: CSSProperties;
            if (animation === "karaoke") {
                wordStyle = { color: spoken ? hlColor : baseColor, opacity: spoken ? 1 : 0.65, textShadow: shadow };
            } else if (animation === "pop" && isCurrent) {
                wordStyle = { color: hlColor, textShadow: shadow, transform: "scale(1.14)", display: "inline-block" };
            } else if (animation === "highlight" && isCurrent) {
                wordStyle = {
                    color: isBrightHex(hlColor) ? "#101010" : "#FFFFFF",
                    backgroundColor: hlColor,
                    borderRadius: "0.25em",
                    paddingInline: "0.2em",
                    display: "inline-block",
                };
            } else {
                wordStyle = { color: baseColor, textShadow: shadow };
            }
            return <Fragment key={idx}>
                {span.lineBreakBefore ? <br /> : span.leadingSpace ? " " : null}
                <span className="transition-transform duration-100" style={wordStyle}>{span.text}</span>
            </Fragment>;
        })}
    </span>;
}

type LiveCaptionState = { key: string; spans: CaptionWordSpan[]; activeIndex: number };

const PREVIEW_SIZE_CLASS = {
    small: "text-xs sm:text-sm",
    medium: "text-sm sm:text-base",
    large: "text-base sm:text-lg",
} as const;

export function Preview({ timeline, aspect, keyframesByShot, musicAssetId, musicVolume, musicStartSec = 0, musicAtSec = 0,
    captions, captionStyle, captionCues, audioCues, controls, clipAudio = true, soundShots, duck = true, watermark, logoAssetId, staticShots, editing }: {
    timeline: StoryTimeline;
    aspect: AspectRatio;
    keyframesByShot: ReadonlyMap<string, string>;
    musicAssetId?: string;
    musicVolume: number;
    musicStartSec?: number;
    musicAtSec?: number;
    audioCues?: AudioCue[];
    captionStyle?: Partial<CaptionStyle>;
    captionCues?: CaptionCue[];
    captions: boolean;
    controls: PreviewControls;
    clipAudio?: boolean;
    /** The shots whose clips are heard; all of them when left out. */
    soundShots?: ReadonlySet<string>;
    duck?: boolean;
    watermark?: string;
    /** The user's logo, where the render puts it (brandMark). */
    logoAssetId?: string;
    staticShots?: ReadonlySet<string>;
    editing?: boolean;
}) {
    const { t } = useTranslation(["workbench", "common"]);
    const { playing, getTime, subscribe, seek, toggle } = controls;
    const entries = timeline.entries;
    const displayTime = editing ? timecode : formatDuration;
    const [clipMuted, setClipMuted] = useState(!clipAudio);
    useEffect(() => setClipMuted(!clipAudio), [clipAudio]);
    const [showSafeZone, setShowSafeZone] = useState(false);
    const [activeShotId, setActiveShotId] = useState<string | undefined>(() => entryAt(entries, getTime())?.shotId);
    const [atStart, setAtStart] = useState(() => getTime() === 0);
    const [liveCaption, setLiveCaption] = useState<LiveCaptionState | null>(null);
    const captionStateRef = useRef<{ key: string; activeIndex: number }>({ key: "", activeIndex: -1 });
    const players = useRef(new Map<number, HTMLAudioElement>());

    const allAssetIds = useMemo(() => [
        ...entries.flatMap((entry) => [
            entry.assetId,
            ...(keyframesByShot.get(entry.shotId) ? [keyframesByShot.get(entry.shotId)!] : []),
            ...(entry.voiceAssetId ? [entry.voiceAssetId] : []),
        ]),
        ...(musicAssetId ? [musicAssetId] : []),
        ...(audioCues ?? []).map((cue) => cue.assetId),
        ...(logoAssetId ? [logoAssetId] : []),
    ], [entries, keyframesByShot, musicAssetId, audioCues, logoAssetId]);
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
        const clipHeard = !state.clipMuted && Boolean(current && (!soundShots || soundShots.has(current.shotId)));
        if (videoRef.current && state.clipUrl && current?.kind === "clip") {
            videoRef.current.muted = !clipHeard;
            follow(videoRef.current, (current.trim?.startSec ?? 0) + offset, state.playing, () => setClipMuted(true));
        }
        if (voiceRef.current && state.voiceUrl) {
            follow(voiceRef.current, offset, state.playing && voiceOn);
        }
        if (captions) {
            const matched = captionCues
                ? captionCues.filter((cue) => time >= cue.startSec && time < cue.endSec)
                : current?.line
                    ? [{ text: current.line, startSec: current.startSec, endSec: current.startSec + current.seconds, spokenSec: current.voiceSec }]
                    : [];
            const nextKey = matched.map((cue) => `${cue.startSec}:${cue.text}`).join("|");
            if (!nextKey) {
                if (captionStateRef.current.key !== "" || captionStateRef.current.activeIndex !== -1) {
                    captionStateRef.current = { key: "", activeIndex: -1 };
                    setLiveCaption(null);
                }
            } else {
                const spans = matched.flatMap((cue, cueIdx) => captionWordSpans(cue).map((span, spanIdx) => (
                    cueIdx > 0 && spanIdx === 0 ? { ...span, lineBreakBefore: true } : span
                )));
                let nextIdx = -1;
                for (let i = 0; i < spans.length; i++) {
                    if (time >= spans[i]!.startSec - 1e-6) nextIdx = i;
                }
                if (captionStateRef.current.key !== nextKey || captionStateRef.current.activeIndex !== nextIdx) {
                    captionStateRef.current = { key: nextKey, activeIndex: nextIdx };
                    setLiveCaption({ key: nextKey, spans, activeIndex: nextIdx });
                }
            }
        } else if (captionStateRef.current.key !== "") {
            captionStateRef.current = { key: "", activeIndex: -1 };
            setLiveCaption(null);
        }
        // The music steps back for the shots picked to be heard, as it does in the export.
        let foreground = voiceOn || Boolean(soundShots && clipHeard && current?.kind === "clip");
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
    }, [duck, staticShots, soundShots, musicStartSec, musicAtSec, displayTime, audioCues, captionCues, captions]);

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
    const captionPos = captionStyle?.position ?? "bottom";
    const captionPosClass = captionPos === "top" ? "top-[12%]" : captionPos === "center" ? "top-1/2 -translate-y-1/2" : aspect === "9:16" ? "bottom-[14%]" : "bottom-[6%]";
    const captionSizeClass = PREVIEW_SIZE_CLASS[captionStyle?.size ?? "medium"];
    const cleanWatermark = watermark?.trim();
    const logoUrl = logoAssetId ? urls.get(logoAssetId) : undefined;
    const frame = renderSize(aspect, "720p"), logoBox = brandMark(frame, true).logo;
    const percent = (value: number, of: number) => `${(100 * value) / of}%`;

    return <div className="flex flex-col gap-2">
        <div className={`relative mx-auto w-full overflow-hidden rounded-lg bg-black ${ASPECT_CLASS[aspect]} ${editing || aspect === "16:9" ? "" : "max-h-[60vh] w-auto"}`}
            style={editing ? { maxWidth: `calc(32dvh * ${aspect.replace(":", " / ")})` } : undefined}>
            {posterUrl && clipUrl ? <img src={posterUrl} alt="" draggable={false} className="pointer-events-none absolute inset-0 size-full object-contain opacity-90" /> : null}
            {clipUrl ? <video ref={videoRef} src={clipUrl} poster={posterUrl} muted={clipMuted || Boolean(soundShots && entry && !soundShots.has(entry.shotId))} playsInline preload="auto"
                onLoadedMetadata={() => syncMedia(getTime())} className="relative z-10 size-full object-contain" /> : null}
            {stillUrl ? <img ref={stillImgRef} src={stillUrl} alt="" draggable={false} className="size-full object-cover will-change-transform" /> : null}
            {loading ? <div className="absolute inset-0 z-20 flex items-center justify-center text-white/70"><Loader2 className="size-6 animate-spin" aria-hidden /></div> : null}
            {!entries.length ? <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-white/70">{t("cloud.stories.noKeyframes")}</div> : null}
            {logoUrl ? <img src={logoUrl} alt="" draggable={false} className="pointer-events-none absolute z-20 object-contain object-left-top"
                style={{ left: percent(logoBox.x, frame.width), top: percent(logoBox.y, frame.height), width: percent(logoBox.width, frame.width), height: percent(logoBox.height, frame.height) }} /> : null}
            {cleanWatermark ? <span className={`pointer-events-none absolute z-20 text-xs font-semibold text-white/80 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] ${aspect === "9:16" ? "top-[10%] left-[6%]" : "top-[6%] left-[4%]"}`}
                style={logoUrl ? { left: percent(logoBox.x, frame.width), top: percent(brandMark(frame, true).handle.y, frame.height) } : undefined}>
                {cleanWatermark}
            </span> : null}
            {captions && liveCaption?.spans.length ? <div className={`pointer-events-none absolute inset-x-0 z-20 flex justify-center px-[8%] ${captionPosClass}`}>
                {captionStyle ? (
                    <AnimatedCaptionText spans={liveCaption.spans} activeIndex={liveCaption.activeIndex} style={captionStyle} sizeClass={captionSizeClass} />
                ) : (
                    <span className="rounded bg-black/60 px-2 py-1 text-center">
                        <AnimatedCaptionText spans={liveCaption.spans} activeIndex={liveCaption.activeIndex} style={{}} sizeClass={captionSizeClass} />
                    </span>
                )}
            </div> : null}
            {showSafeZone && aspect === "9:16" ? <SafeZoneOverlay className="z-30" /> : null}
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
            {aspect === "9:16" ? <SafeZoneToggleButton active={showSafeZone} onToggle={() => setShowSafeZone((value) => !value)} /> : null}
        </div>
        <p className="text-xs text-muted-foreground">{t("cloud.stories.timeline.previewHint")}</p>
    </div>;
}
