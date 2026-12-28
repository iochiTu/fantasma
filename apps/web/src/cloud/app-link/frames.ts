import { APP_LINK_LIMITS, type AspectRatio } from "@fantasmai/contracts";
import { storage } from "@workbench/services/storage/runtime";
import { mediaInfo, videoSheet, videoStill } from "@fantasmai/story-render";
import { readFile } from "../stories/files";
import { libraryAsset } from "../stories/local-store";
import { drawSheet } from "./picture";
import { CommandProblem } from "./problem";

/** Pictures of files for assistants to look at. They work in a hidden tab, where a `<video>` may never load. */

const SMALL = 640;

/** One picture of a file: a clip's from its middle. Undefined when it can't be read. */
export async function pictureOf(assetId: string | undefined, signal: AbortSignal): Promise<Blob | undefined> {
    const asset = assetId && libraryAsset(assetId);
    if (!asset || (asset.kind !== "image" && asset.kind !== "video")) return undefined;
    try {
        const blob = await readFile(assetId, signal);
        return asset.kind === "image" ? blob : await stillAt(blob, undefined, SMALL);
    } catch (error) {
        signal.throwIfAborted();
        console.warn("[assistants] a file can't be looked at", assetId, error);
        return asset.kind === "video" && asset.data.storageKey ? await storage.previews.getItem<Blob>(asset.data.storageKey).catch(() => null) ?? undefined : undefined;
    }
}

/** A frame of a video, its longer side at most this long. */
export async function stillAt(blob: Blob, atSec: number | undefined, longest: number): Promise<Blob> {
    const { width = 1, height = 1, durationSec } = await mediaInfo(blob, "video"), scale = Math.min(1, longest / Math.max(width, height));
    return videoStill(blob, { atSec: Math.min(atSec ?? durationSec / 2, durationSec), width: Math.round(width * scale), height: Math.round(height * scale), type: "image/jpeg", quality: 0.85 });
}

/** Frames spread over a video, or the part of it that plays, in one picture. */
export async function framesOf(blob: Blob, count: number, columns: number, width: number, part?: { startSec: number; endSec: number }): Promise<{ picture: Blob; times: number[] }> {
    const { durationSec } = await mediaInfo(blob, "video"), start = part?.startSec ?? 0, length = (part?.endSec ?? durationSec) - start;
    const times = Array.from({ length: count }, (_, index) => start + length * ((index + 0.5) / count));
    return { picture: await videoSheet(blob, times, { width, columns }), times };
}

export const shapeOf = (aspectRatio: AspectRatio) => { const [width, height] = aspectRatio.split(":").map(Number); return width! / height!; };

type Shown = { id: string; text: string; assetId?: string; trim?: { startSec: number; endSec: number } };
type Film = { id: string; title: string; shape: number; shots: readonly Shown[]; video?: { assetId: string; shape: number } };

/** What a Short or story looks like: a sheet of its shots, some of them larger, or frames of its finished video (ids ["video"]). */
export async function viewShots({ id, title: name, shape, shots, video }: Film, ids: readonly string[] | undefined, signal: AbortSignal) {
    const title = name.slice(0, 200), result = { id, title };
    if (ids?.includes("video")) {
        if (!video) throw new CommandProblem("nothing_to_see", "ids");
        const columns = video.shape > 1 ? 3 : 4, { picture, times } = await framesOf(await readFile(video.assetId, signal), 12, columns, 1200);
        const drawn = await drawSheet([{ label: title, picture }], (columns * video.shape) / (12 / columns), signal);
        return { result: { ...result, video: `file/${video.assetId}`, framesAtSec: times.map((time) => Math.round(time * 10) / 10) }, picture: drawn && { data: drawn.data, label: `Frames of the finished video "${title}", in the order they are seen` } };
    }
    for (const [index, shot] of (ids ?? []).entries()) if (!shots.some((item) => item.id === shot)) throw new CommandProblem("no_such_shot", `ids.${index}`);
    const wanted = shots.map((shot, index) => ({ ...shot, number: index + 1 })).filter((shot) => !ids || ids.includes(shot.id));
    if (!wanted.some(({ assetId }) => assetId && libraryAsset(assetId))) throw new CommandProblem("no_picture_yet", "id");
    // A clip looked at by itself is shown from start to end: what looks wrong may come late.
    const wide = Boolean(ids) && wanted.some(({ assetId }) => assetId && libraryAsset(assetId)?.kind === "video"), cells = [];
    for (const { id: shot, number, assetId, text, trim } of wanted.slice(0, APP_LINK_LIMITS.viewItems)) {
        signal.throwIfAborted();
        const frames = wide && assetId && libraryAsset(assetId)?.kind === "video" ? await framesOf(await readFile(assetId, signal), 3, 3, 1200, trim).catch(() => undefined) : undefined;
        cells.push({ label: `${number} · ${shot}`, text, picture: frames?.picture ?? await pictureOf(assetId, signal) });
    }
    const drawn = await drawSheet(cells, wide ? shape * 3 : shape, signal), left = wanted.length - cells.length;
    return { result: { ...result, ...(left ? { notShown: wanted.slice(cells.length).map((shot) => shot.id) } : {}) }, picture: drawn && { data: drawn.data, label: `Shots of "${title}"${wide ? ", each clip's start, middle and end" : ""}` } };
}
