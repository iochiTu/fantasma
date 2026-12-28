import { useEffect, useState } from "react";
import { t } from "@workbench/lib/i18n";
import { readMediaBlob, uploadMediaFile } from "@workbench/services/file-storage";
import { getThumbnailDimensions } from "@workbench/lib/image-thumbnail";
import { loadImagePreview, readImageBlob, uploadImage } from "@workbench/services/image-storage";
import { storage } from "@workbench/services/storage/runtime";
import { flushAssetWrites, registerMediaAsset, useAssetStore } from "@workbench/stores/use-asset-store";
import type { ReferenceImage } from "@workbench/types/image";
import { CloudApiError } from "../api";
import { fileDurationSec, libraryAsset, whenFilesLoaded } from "./local-store";

/**
 * A story's files live in the workbench's Library (this browser's storage), named by their asset ids. This is what the
 * screens need of one: a link to show or play it (an object URL, good for as long as the page is open) and its size.
 */
export type StoryFile = {
    id: string;
    kind: "image" | "video" | "audio";
    url: string;
    thumbnailUrl?: string;
    contentType: string;
    bytes: number;
    width?: number;
    height?: number;
    durationSec?: number;
};

const missing = () => new CloudApiError("NOT_FOUND", t("errors:NOT_FOUND"), 404);

export function localReferenceImage(assetId: string): ReferenceImage {
    const asset = libraryAsset(assetId);
    if (!asset || asset.kind !== "image") throw missing();
    return {
        id: assetId,
        name: asset.title || assetId,
        type: asset.data.mimeType || "image/png",
        storageKey: asset.data.storageKey,
        dataUrl: asset.data.dataUrl,
    };
}

/** The bytes of a file in the Library. */
export async function readFile(id: string, signal?: AbortSignal): Promise<Blob> {
    await whenFilesLoaded();
    const asset = libraryAsset(id);
    if (!asset || asset.kind === "text") throw missing();
    try {
        return asset.kind === "image"
            ? await readImageBlob(asset.data.storageKey, asset.data.dataUrl, { signal })
            : await readMediaBlob(asset.data.storageKey, asset.data.url, { signal });
    } catch (error) {
        signal?.throwIfAborted();
        console.warn("[stories] a file couldn't be read", id, error);
        throw missing();
    }
}

const files = new Map<string, Promise<StoryFile>>();

/** A file with a link to it; read once per page. */
export function loadFile(id: string): Promise<StoryFile> {
    const cached = files.get(id);
    if (cached) return cached;
    const loading = (async (): Promise<StoryFile> => {
        const blob = await readFile(id);
        const asset = libraryAsset(id);
        if (!asset || asset.kind === "text") throw missing();
        const thumbnailUrl = asset.data.storageKey ? await loadImagePreview(asset.data.storageKey).catch(() => undefined) : undefined;
        return {
            id, kind: asset.kind, url: URL.createObjectURL(blob), contentType: blob.type || asset.data.mimeType, bytes: blob.size,
            ...(asset.data.width ? { width: asset.data.width } : {}),
            ...(asset.data.height ? { height: asset.data.height } : {}),
            ...(thumbnailUrl ? { thumbnailUrl } : {}),
            ...(fileDurationSec(asset) ? { durationSec: fileDurationSec(asset) } : {}),
        };
    })();
    files.set(id, loading);
    loading.catch(() => { if (files.get(id) === loading) files.delete(id); });
    return loading;
}

/** The file behind an id, once read (undefined while it loads, or if it was deleted). */
export function useFile(id: string | undefined): StoryFile | undefined {
    const [file, setFile] = useState<StoryFile>();
    // A file saved after the screen asked for it (a take finishing) shows up as soon as the Library has it.
    const known = useAssetStore((state) => Boolean(id && state.assets.some((asset) => asset.id === id)));
    useEffect(() => {
        setFile(undefined);
        if (!id || !known) return;
        let live = true;
        void loadFile(id).then((next) => { if (live) setFile(next); }, () => undefined);
        return () => { live = false; };
    }, [id, known]);
    return file?.id === id ? file : undefined;
}

export type SaveOptions = {
    kind: "image" | "video" | "audio";
    title: string;
    /** A video's or line's length in seconds, and a video's size (read from the file when left out). */
    durationSec?: number;
    width?: number;
    height?: number;
    /** Where the Library says it came from; "Stories" when left out. */
    source?: string;
    /** What else to remember with it (the clip a last frame was read from, say). */
    metadata?: Record<string, unknown>;
};

/**
 * Stores a video or audio file, with a video's cover. Its size and length come from the caller, else from the file itself:
 * uploadMediaFile waits for a `<video>` or `<audio>` element, which a hidden tab may never load. It is only used for a
 * format that can't be read otherwise.
 */
async function storeMedia(blob: Blob, kind: "video" | "audio", known: Pick<SaveOptions, "width" | "height" | "durationSec">) {
    const { mediaInfo, videoStill } = await import("@fantasmai/story-render");
    const complete = known.durationSec && (kind === "audio" || (known.width && known.height));
    const read: Partial<Awaited<ReturnType<typeof mediaInfo>>> | undefined = complete ? {} : await mediaInfo(blob, kind).catch(() => undefined);
    if (!read) {
        const { durationMs, ...media } = await uploadMediaFile(blob, kind);
        return { ...media, durationSec: known.durationSec ?? (durationMs ? durationMs / 1000 : undefined) };
    }
    const width = known.width || read.width, height = known.height || read.height, durationSec = known.durationSec || read.durationSec;
    const storageKey = `${kind}:${crypto.randomUUID()}`;
    await storage.media.setItem(storageKey, blob);
    if (kind === "video" && width && height) {
        // Just after the start, which may be black.
        await videoStill(blob, { atSec: Math.min(0.1, (durationSec ?? 0.2) / 2), ...getThumbnailDimensions(width, height) })
            .then((cover) => storage.previews.setItem(storageKey, cover))
            .catch((error: unknown) => console.warn("[stories] a video has no cover", error));
    }
    return { storageKey, width, height, bytes: blob.size, mimeType: blob.type || "application/octet-stream", durationSec };
}

/** Saves a file to the Library and answers its id. */
export async function saveFile(blob: Blob, { kind, title, metadata, source = t("workbench:cloud.stories.fileSource"), ...known }: SaveOptions): Promise<string> {
    await whenFilesLoaded();
    let id: string | null;
    if (kind === "image") {
        const image = await uploadImage(blob);
        id = await registerMediaAsset({
            kind, storageKey: image.storageKey, url: image.storageKey ? undefined : image.url, width: image.width, height: image.height, bytes: image.bytes,
            mimeType: image.mimeType || blob.type, title, source, ...(metadata ? { metadata } : {}),
        });
    } else {
        const media = await storeMedia(blob, kind, known);
        id = await registerMediaAsset({
            kind, storageKey: media.storageKey, width: media.width ?? 0, height: media.height ?? 0, bytes: media.bytes, mimeType: media.mimeType,
            title, source, metadata: { ...metadata, ...(media.durationSec ? { durationSec: Math.round(media.durationSec * 1000) / 1000 } : {}) },
        });
    }
    if (!id) throw new CloudApiError("INTERNAL", t("workbench:cloud.stories.saveFailed"));
    await flushAssetWrites();
    return id;
}

/** A file already saved from `metadata` (a clip's last frame, a phone file copied before), so it isn't saved twice. */
export async function findFile(match: (metadata: Record<string, unknown>) => boolean): Promise<string | undefined> {
    await whenFilesLoaded();
    return useAssetStore.getState().assets.find((asset) => asset.kind !== "text" && asset.metadata && match(asset.metadata))?.id;
}

/**
 * A single frame of a video in the Library at `atSec` (or near the end when omitted), as a JPEG.
 */
export async function videoFrameAt(videoId: string, atSec?: number): Promise<Blob> {
    const blob = await readFile(videoId);
    // Read from the file itself first: a hidden tab may never load a `<video>`.
    try {
        const { mediaInfo, videoStill } = await import("@fantasmai/story-render");
        const { width, height, durationSec } = await mediaInfo(blob, "video");
        if (width && height) return await videoStill(blob, { atSec: atSec === undefined ? durationSec : Math.max(0, Math.min(durationSec, atSec)), width, height, type: "image/jpeg", quality: 0.92 });
    } catch (error) {
        console.warn("[stories] a frame couldn't be decoded, so the browser's player is asked", videoId, error);
    }
    const url = URL.createObjectURL(blob);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const event = (name: string) => new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`[stories] no ${name} from the clip`)), 20_000);
        video.addEventListener(name, () => { clearTimeout(timer); resolve(); }, { once: true });
        video.addEventListener("error", () => { clearTimeout(timer); reject(video.error ?? new Error("[stories] the clip couldn't be read")); }, { once: true });
    });
    try {
        const loaded = event("loadeddata");
        video.src = url;
        await loaded;
        const end = Number.isFinite(video.duration) ? video.duration : 0;
        const latest = Math.max(0, end - 0.04);
        const seeked = event("seeked");
        // Just before the end: browsers show nothing when asked for the time the video ends at.
        video.currentTime = atSec === undefined ? latest : Math.max(0, Math.min(latest, atSec));
        await seeked;
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const context = canvas.getContext("2d");
        if (!context || !canvas.width || !canvas.height) throw new Error("[stories] the clip has no picture");
        context.drawImage(video, 0, 0);
        const frame = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
        if (!frame) throw new Error("[stories] the frame couldn't be encoded");
        return frame;
    } finally {
        video.removeAttribute("src");
        video.load();
        URL.revokeObjectURL(url);
    }
}

/**
 * The last frame of a video in the Library, as a JPEG: the video is seeked to its end and drawn on a canvas. A
 * "continue" shot starts from it (the server does this with FFmpeg for the phone's stories).
 */
export function lastFrame(videoId: string, endSec?: number): Promise<Blob> {
    return videoFrameAt(videoId, endSec === undefined ? undefined : Math.max(0, endSec - 0.04));
}
