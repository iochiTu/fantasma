import { takeIsRunning, type Asset, type GenerationJob, type StoryRecord } from "@fantasmai/contracts";

/**
 * What the page behind an assistant's link shows (page.tsx). `making`: more may come, so it looks again. `note`: why there is nothing more to see,
 * as a key of `cloud.made`.
 */
export type Made = {
    title?: string;
    /** Shown large: the finished video, or the files that were asked for. */
    files: Asset[];
    /** A story's pictures, small. */
    pictures: Asset[];
    storyId?: string;
    /** A story without a video, which Fantasmai can finish. */
    finish?: true;
    making?: boolean;
    note?: "making" | "failed" | "canceled" | "onDevice" | "noVideo";
};

export const madeOfAsset = (asset: Asset): Made => ({ files: [asset], pictures: [] });

export function madeOfJob({ status, results, render }: GenerationJob): Made {
    const making = status === "queued" || status === "running";
    const note = making ? "making" : status === "failed" ? "failed" : status === "canceled" ? "canceled" : render?.on === "device" && !results.length ? "onDevice" : undefined;
    return { files: results, pictures: [], ...(making ? { making } : {}), ...(note ? { note } : {}) };
}

/** `now`: a story nobody has worked on for a while isn't being made, whatever is missing. */
export function madeOfStory(story: StoryRecord, now: number): Made {
    const assets = story.assets ?? {}, shots = story.scenes.flatMap((scene) => scene.shots);
    const pictures = shots.filter((shot) => !shot.hidden).flatMap((shot) => (shot.keyframeAssetId ? assets[shot.keyframeAssetId] ?? [] : []));
    const { render } = story, video = render?.status === "succeeded" && render.assetId ? assets[render.assetId] : undefined;
    const running = [render, ...shots.flatMap((shot) => [...shot.takes, ...shot.voiceTakes, ...shot.clipTakes])].some((take) => take && takeIsRunning(take)) || story.batches.some(({ status }) => status === "running");
    // One whose pictures and voices were never asked for waits for someone: it isn't being made.
    const begun = shots.some((shot) => shot.keyframeAssetId || shot.takes.length || shot.voiceTakes.length || shot.clipTakes.length) || !shots.length;
    const making = running || (!video && begun && now - Date.parse(story.updatedAt) < 10 * 60_000);
    const note = running || (making && !video) ? "making" : video ? undefined : render?.renderedOn === "device" ? "onDevice" : "noVideo";
    return { title: story.title || story.idea, ...(!running && !video && !render?.renderedOn && shots.length ? { finish: true as const } : {}), files: video ? [video] : [], pictures, storyId: story.id, ...(making ? { making } : {}), ...(note ? { note } : {}) };
}

/** The soonest any of the links runs out, in ms since 1970. */
export const linksUntil = ({ files, pictures }: Made): number => Math.min(...[...files, ...pictures].map(({ urlExpiresAt }) => Date.parse(urlExpiresAt)));

/** A name for a downloaded file: what it shows, or the video's title. */
export function fileName({ contentType, kind, prompt }: Asset, title?: string): string {
    const known: Record<string, string> = { "image/jpeg": "jpg", "image/svg+xml": "svg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/wav": "wav", "audio/x-wav": "wav", "video/quicktime": "mov" };
    const extension = known[contentType] ?? contentType.split("/")[1]?.replace(/[^a-z0-9]/g, "") ?? (kind === "video" ? "mp4" : "bin");
    const name = [...(title || prompt || "Fantasmai").replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim()].slice(0, 60).join("").trim();
    return `${name || "Fantasmai"}.${extension}`;
}
