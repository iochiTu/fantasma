import type { StoryTimeline, TimelineEntry } from "@fantasmai/contracts";
import { useAssetStore } from "@workbench/stores/use-asset-store";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Preview, usePreview } from "../../stories/preview";
import { clipSoundPlays } from "../footage";
import { shortPlayback } from "../pipeline";
import type { ShortProject } from "../store";

export function useStoryboardPreview(project: ShortProject, editing = false) {
    const { t } = useTranslation("workbench");
    const loaded = useAssetStore((state) => state.hydrated || Boolean(state.loadError));
    const playback = useMemo(() => loaded ? shortPlayback(project) : null, [loaded, project]);
    const timeline = useMemo<StoryTimeline>(() => {
        let end = 0;
        const entries = playback?.readyShots.map((shot, index): TimelineEntry => {
            const clip = playback.clips[index]!;
            const seconds = playback.timeline.seconds[index]!;
            const overlapSec = playback.timeline.overlaps[index]!;
            const startSec = end - overlapSec;
            end = startSec + seconds;
            return {
                shotId: shot.id, assetId: clip.assetId, kind: "durationSec" in clip ? "still" : "clip",
                startSec, seconds, overlapSec, crossfade: Boolean(clip.crossfade),
                trim: shot.clipTrim, line: (shot.subtitle ?? shot.caption).trim(),
                voiceAssetId: clip.voiceAssetId, voiceSec: shot.voiceDurationSec,
            };
        }) ?? [];
        return { entries, durationSec: end, skipped: 0, hidden: 0 };
    }, [playback]);
    const controls = usePreview(timeline);
    const frames = useMemo(() => new Map(project.shots.flatMap((shot) =>
        shot.approvedFrame ? [[shot.id, shot.approvedFrame.assetId] as const] : [])), [project.shots]);
    const staticShots = useMemo(() => new Set(project.shots.filter((shot) => shot.motion === "none").map((shot) => shot.id)), [project.shots]);
    const soundShots = useMemo(() => new Set(project.shots.filter((shot) => clipSoundPlays(project, shot)).map((shot) => shot.id)), [project]);
    const preview = !playback && loaded ? <p role="alert">{t("cloud.shorts.errors.assetUnavailable")}</p>
        : <Preview timeline={timeline} controls={controls} aspect={project.aspectRatio} keyframesByShot={frames}
            editing={editing} musicStartSec={project.bgm?.startSec} musicAtSec={project.bgm?.atSec}
            audioCues={playback?.audioCues} captionCues={playback?.captions} captionStyle={project.captionStyle}
            musicAssetId={project.bgm?.assetId} musicVolume={project.bgm?.volume ?? 0} duck={project.bgm?.duck}
            watermark={project.branding?.watermark} clipAudio={!project.voiceoverEnabled || soundShots.size > 0} soundShots={soundShots}
            captions={project.captionsEnabled} staticShots={staticShots} />;
    return { preview, timeline, controls, voices: playback?.voices };
}

export function StoryboardPreview({ project }: { project: ShortProject }) {
    return useStoryboardPreview(project).preview;
}
