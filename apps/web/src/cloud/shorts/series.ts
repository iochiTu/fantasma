import { SHORT_LIMITS } from "@fantasmai/contracts";
import { t } from "@workbench/lib/i18n";
import { defaultOutroTitle } from "./branding";
import { makeShortProject, patchShortProject, saveShortProject, type ShortBranding, type ShortProject } from "./store";

export function seriesEpisodes(projects: readonly ShortProject[], project: ShortProject): ShortProject[] {
    if (!project.seriesId) return [project];
    return projects
        .filter((item) => item.seriesId === project.seriesId)
        .sort((a, b) => (a.episodeNumber ?? 1) - (b.episodeNumber ?? 1) || a.createdAt.localeCompare(b.createdAt));
}

export function nextEpisodeNumber(projects: readonly ShortProject[], project: ShortProject): number {
    const episodes = seriesEpisodes(projects, project);
    const highest = Math.max(project.episodeNumber ?? 1, ...episodes.map((item) => item.episodeNumber ?? 1));
    return highest + 1;
}

export function buildNextEpisodeIdea(previous: ShortProject, nextEp: number, twist?: string): string {
    const prevTitle = (previous.seriesTitle || previous.title || previous.topic || t("workbench:cloud.shorts.defaultTitle")).trim();
    const castNames = (previous.cast ?? []).map((member) => member.name.trim()).filter(Boolean).join(", ");
    const endingLines = previous.shots.map((shot) => shot.caption.trim()).filter(Boolean).slice(-2).join(" ");
    const epTag = t("workbench:cloud.shorts.series.episodeBadge", { number: nextEp });
    const parts = [
        `${epTag} continuing "${prevTitle}"`,
        castNames ? `Cast: ${castNames}` : "",
        endingLines ? `Previous ending: "${endingLines}"` : previous.topic.trim() ? `Previous premise: ${previous.topic.trim()}` : "",
        twist?.trim() ? `Next plot twist: ${twist.trim()}` : "Pick up immediately after the cliffhanger and escalate the drama with a sharp twist ending.",
    ].filter(Boolean);
    return parts.join(". ").slice(0, SHORT_LIMITS.ideaChars);
}

/** Creates Episode N+1 in this browser carrying over cast, visual style, voice, captions style, and BGM. */
export async function createNextEpisode(
    previous: ShortProject,
    { allProjects, twist }: { allProjects: readonly ShortProject[]; twist?: string },
): Promise<ShortProject> {
    const seriesId = previous.seriesId ?? crypto.randomUUID();
    const seriesTitle = (previous.seriesTitle || previous.title || previous.topic || t("workbench:cloud.shorts.defaultTitle")).trim();
    const prevNumber = previous.episodeNumber ?? 1;
    if (!previous.seriesId || previous.episodeNumber === undefined) {
        await patchShortProject(previous.id, (current) => ({
            ...current,
            seriesId,
            seriesTitle,
            episodeNumber: prevNumber,
        }));
    }
    const nextNumber = nextEpisodeNumber(allProjects, { ...previous, seriesId, episodeNumber: prevNumber });
    const epBadge = t("workbench:cloud.shorts.series.episodeBadge", { number: nextNumber });
    const base = makeShortProject(previous.contentLocale);
    let branding: ShortBranding | undefined;
    if (previous.branding) {
        const prevTitle = previous.branding.outroTitle?.trim();
        const keepCustomTitle = Boolean(prevTitle && prevTitle !== defaultOutroTitle(previous));
        branding = {
            ...(previous.branding.watermark ? { watermark: previous.branding.watermark } : {}),
            ...(previous.branding.outroEnabled !== undefined ? { outroEnabled: previous.branding.outroEnabled } : {}),
            ...(keepCustomTitle ? { outroTitle: prevTitle } : {}),
            ...(previous.branding.outroSubtitle ? { outroSubtitle: previous.branding.outroSubtitle } : {}),
        };
    }
    const nextProject: ShortProject = {
        ...base,
        title: `${seriesTitle} · ${epBadge}`.slice(0, 120),
        topic: buildNextEpisodeIdea({ ...previous, seriesTitle }, nextNumber, twist),
        stylePreset: previous.stylePreset,
        customStyle: previous.customStyle,
        contentLocale: previous.contentLocale,
        targetSec: previous.targetSec,
        aspectRatio: previous.aspectRatio,
        resolution: previous.resolution,
        visualSource: previous.visualSource,
        cast: (previous.cast ?? []).map((member) => ({ ...member, refAssetIds: [...member.refAssetIds] })),
        videoModelId: previous.videoModelId,
        animationModelId: previous.animationModelId,
        imageModelId: previous.imageModelId,
        speechModelId: previous.speechModelId,
        textModelId: previous.textModelId,
        voiceoverEnabled: previous.voiceoverEnabled,
        voice: previous.voice,
        ...(previous.voiceProfile ? { voiceProfile: { ...previous.voiceProfile } } : {}),
        crossfadeEnabled: previous.crossfadeEnabled,
        captionsEnabled: previous.captionsEnabled,
        captionStyle: { ...previous.captionStyle },
        ...(previous.bgm ? { bgm: { ...previous.bgm } } : {}),
        ...(branding ? { branding } : {}),
        seriesId,
        seriesTitle,
        episodeNumber: nextNumber,
        previousEpisodeId: previous.id,
    };
    return saveShortProject(nextProject);
}
