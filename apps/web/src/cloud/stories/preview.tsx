import { type AspectRatio, type StoryTimeline, type TimelineEntry } from "@fantasmai/contracts";
import { formatDuration } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Loader2, Pause, Play, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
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

/** Links for the timeline's files, fetched (and refreshed before they expire) as they are needed. */
function useAssetUrls(ids: string[]): ReadonlyMap<string, string> {
    const [urls, setUrls] = useState<ReadonlyMap<string, string>>(new Map());
    const key = [...new Set(ids)].sort().join(",");
    useEffect(() => {
        let live = true;
        const wanted = key ? key.split(",") : [];
        void Promise.all(wanted.map((id) => loadAsset(id).then((asset) => [id, asset.url] as const, () => undefined))).then((pairs) => {
            if (live) setUrls(new Map(pairs.filter((pair): pair is readonly [string, string] => Boolean(pair))));
        });
        return () => { live = false; };
    }, [key]);
    return urls;
}

export type PreviewControls = { time: number; playing: boolean; seek: (time: number) => void; toggle: () => void };

/**
 * The story's cut played in the browser: each shot's clip (from its trim) or its keyframe held with a slow zoom, its voice
 * line over it, its caption, and the music under it all. A preview of the render, not the render: crossfades play as cuts
 * and levels aren't matched. The time is shared with the timeline's playhead.
 */
export function usePreview(timeline: StoryTimeline): PreviewControls {
    const [time, setTime] = useState(0);
    const [playing, setPlaying] = useState(false);
    const duration = timeline.durationSec;
    useEffect(() => {
        if (!playing) return;
        let last = performance.now();
        let frame = requestAnimationFrame(function tick(now) {
            const dt = (now - last) / 1000;
            last = now;
            setTime((current) => {
                const next = current + dt;
                if (next >= duration) {
                    setPlaying(false);
                    return duration;
                }
                return next;
            });
            frame = requestAnimationFrame(tick);
        });
        return () => cancelAnimationFrame(frame);
    }, [playing, duration]);
    useEffect(() => { if (time > duration) setTime(duration); }, [time, duration]);
    const seek = useCallback((next: number) => setTime(Math.max(0, Math.min(duration, next))), [duration]);
    const toggle = useCallback(() => {
        setPlaying((current) => {
            if (!current && time >= duration - 0.05) setTime(0);
            return !current;
        });
    }, [time, duration]);
    return { time, playing, seek, toggle };
}

/**
 * Keeps a media element with the clock: closely while paused (scrubbing), loosely while playing (a seek is a big jump),
 * and never while it is still loading or seeking, which would keep it from ever playing.
 */
function follow(element: HTMLMediaElement, target: number, playing: boolean) {
    if (element.readyState >= HTMLMediaElement.HAVE_METADATA && !element.seeking && Math.abs(element.currentTime - target) > (playing ? 0.75 : 0.05)) {
        element.currentTime = target;
    }
    if (playing && element.paused) void element.play().catch(() => undefined);
    if (!playing && !element.paused) element.pause();
}

export function Preview({ timeline, aspect, musicAssetId, musicVolume, captions, controls }: {
    timeline: StoryTimeline; aspect: AspectRatio; musicAssetId?: string; musicVolume: number; captions: boolean; controls: PreviewControls;
}) {
    const { t } = useTranslation(["workbench", "common"]);
    const { time, playing, seek, toggle } = controls;
    const entries = timeline.entries;
    const urls = useAssetUrls([...entries.flatMap((entry) => [entry.assetId, ...(entry.voiceAssetId ? [entry.voiceAssetId] : [])]), ...(musicAssetId ? [musicAssetId] : [])]);
    const entry = entryAt(entries, time);
    const offset = entry ? time - entry.startSec : 0;
    const video = useRef<HTMLVideoElement>(null);
    const voice = useRef<HTMLAudioElement>(null);
    const music = useRef<HTMLAudioElement>(null);
    const clipUrl = entry?.kind === "clip" ? urls.get(entry.assetId) : undefined;
    const voiceUrl = entry?.voiceAssetId ? urls.get(entry.voiceAssetId) : undefined;
    const voiceOn = Boolean(voiceUrl && entry && offset < Math.min(entry.voiceSec ?? entry.seconds, entry.seconds));

    // Media load after they are mounted: render again then, so a paused preview shows the right frame.
    const [, loaded] = useReducer((count: number) => count + 1, 0);

    // The clip: from its trim's start, following the clock when paused or seeking; left to play on its own otherwise.
    useEffect(() => {
        if (clipUrl && entry && video.current) follow(video.current, (entry.trim?.startSec ?? 0) + offset, playing);
    });
    useEffect(() => {
        if (voice.current) follow(voice.current, offset, playing && voiceOn);
    });
    useEffect(() => {
        const element = music.current;
        if (!element) return;
        element.volume = Math.min(1, musicVolume * (voiceOn ? DUCK : 1));
        follow(element, element.duration ? time % element.duration : time, playing);
    });

    const still = entry?.kind === "still" ? urls.get(entry.assetId) : undefined;
    const loading = entry && !(clipUrl || still);
    const caption = captions && entry?.line ? entry.line : undefined;

    return <div className="flex flex-col gap-2">
        <div className={`relative mx-auto w-full overflow-hidden rounded-lg bg-black ${ASPECT_CLASS[aspect]} ${aspect === "16:9" ? "" : "max-h-[60vh] w-auto"}`}>
            {clipUrl ? <video key={clipUrl} ref={video} src={clipUrl} muted playsInline preload="auto" onLoadedMetadata={loaded} className="size-full object-contain" /> : null}
            {still ? <img src={still} alt="" draggable={false} className="size-full object-cover"
                style={{ transform: `scale(${1 + ZOOM * Math.min(1, offset / Math.max(0.1, entry!.seconds))})` }} /> : null}
            {loading ? <div className="absolute inset-0 flex items-center justify-center text-white/70"><Loader2 className="size-6 animate-spin" aria-hidden /></div> : null}
            {!entries.length ? <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-white/70">{t("cloud.stories.noKeyframes")}</div> : null}
            {caption ? <div className="pointer-events-none absolute inset-x-0 bottom-[6%] flex justify-center px-[8%]">
                <span className="rounded bg-black/60 px-2 py-1 text-center text-sm text-white sm:text-base">{caption}</span>
            </div> : null}
        </div>
        {voiceUrl ? <audio key={voiceUrl} ref={voice} src={voiceUrl} preload="auto" onLoadedMetadata={loaded} className="hidden" /> : null}
        {musicAssetId && urls.get(musicAssetId) ? <audio ref={music} src={urls.get(musicAssetId)} preload="auto" loop onLoadedMetadata={loaded} className="hidden" /> : null}
        <div className="flex items-center gap-3">
            <Button type="button" size="icon-sm" variant="secondary" disabled={!entries.length} onClick={toggle}
                aria-label={t(playing ? "cloud.stories.timeline.pause" : "cloud.stories.timeline.play")}>
                {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
            </Button>
            <Button type="button" size="icon-sm" variant="ghost" disabled={!entries.length || time === 0} onClick={() => seek(0)} aria-label={t("cloud.stories.timeline.restart")}>
                <RotateCcw aria-hidden />
            </Button>
            <span className="whitespace-nowrap text-sm tabular-nums text-muted-foreground" aria-live="off">{formatDuration(time)} / {formatDuration(timeline.durationSec)}</span>
        </div>
        <p className="text-xs text-muted-foreground">{t("cloud.stories.timeline.previewHint")}</p>
    </div>;
}
