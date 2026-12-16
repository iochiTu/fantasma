import type { Asset } from "@fantasmai/contracts";
import { File as LocalFile, Paths } from "expo-file-system";
import { Asset as LibraryAsset, requestPermissionsAsync } from "expo-media-library";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";

/** Why saving or sharing failed. Translated under mobile:media.errors.<code>. */
export class MediaActionError extends Error {
    constructor(readonly code: "permission" | "unavailable" | "failed") {
        super(code);
        this.name = "MediaActionError";
    }
}

const EXTENSIONS: Record<string, string> = {
    "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "video/mp4": "mp4", "video/quicktime": "mov",
    "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac", "audio/wav": "wav", "audio/ogg": "ogg",
};

function fileName(asset: Asset): string {
    return `fantasmai-${asset.id}.${EXTENSIONS[asset.contentType] ?? ({ video: "mp4", audio: "m4a", image: "png" }[asset.kind])}`;
}

/** Native: the asset as a file in the cache. Assets never change, so a copy from earlier is reused. */
export async function localCopy(asset: Asset): Promise<LocalFile> {
    const file = new LocalFile(Paths.cache, fileName(asset));
    if (file.exists) return file;
    try {
        return await LocalFile.downloadFileAsync(asset.url, file, { idempotent: true });
    } catch {
        throw new MediaActionError("failed");
    }
}

/** Web: the asset's bytes, for a download or the Web Share API. */
async function webBlob(asset: Asset): Promise<Blob> {
    const response = await fetch(asset.url).catch(() => undefined);
    if (!response?.ok) throw new MediaActionError("failed");
    return response.blob();
}

/**
 * Save to the phone's photo library (Photos, Gallery). Asks only to add photos, never to read them.
 * On web, downloads the file instead.
 */
export async function saveToDevice(asset: Asset): Promise<void> {
    if (Platform.OS === "web") {
        const url = URL.createObjectURL(await webBlob(asset));
        const link = document.createElement("a");
        link.href = url;
        link.download = fileName(asset);
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        return;
    }
    const permission = await requestPermissionsAsync(true);
    if (!permission.granted) throw new MediaActionError("permission");
    await addToPhotos(await localCopy(asset));
}

/** Native: adds a file on the phone (a video it rendered) to Photos, asking only to add. */
export async function saveFileToPhotos(file: LocalFile): Promise<void> {
    const permission = await requestPermissionsAsync(true);
    if (!permission.granted) throw new MediaActionError("permission");
    await addToPhotos(file);
}

async function addToPhotos(file: LocalFile) {
    try {
        await LibraryAsset.create(file.uri);
    } catch {
        throw new MediaActionError("failed");
    }
}

/** True where the system share sheet can take the file itself. */
export function canShareFiles(): boolean {
    if (Platform.OS !== "web") return true;
    return typeof navigator !== "undefined" && typeof navigator.share === "function";
}

/** Open the share sheet with the file (not a link), so it can go straight to a chat or a social app. */
export async function shareAsset(asset: Asset, dialogTitle: string): Promise<void> {
    if (Platform.OS === "web") {
        const blob = await webBlob(asset);
        const file = new File([blob], fileName(asset), { type: asset.contentType });
        if (!navigator.canShare?.({ files: [file] })) throw new MediaActionError("unavailable");
        try {
            await navigator.share({ files: [file], title: dialogTitle });
        } catch (error) {
            // Closing the share sheet isn't a failure.
            if (error instanceof DOMException && error.name === "AbortError") return;
            throw new MediaActionError("failed");
        }
        return;
    }
    if (!(await Sharing.isAvailableAsync())) throw new MediaActionError("unavailable");
    await shareFile(await localCopy(asset), asset.contentType, dialogTitle);
}

/** Native: the share sheet with a file on the phone. */
export async function shareFile(file: LocalFile, mimeType: string, dialogTitle: string): Promise<void> {
    if (!(await Sharing.isAvailableAsync())) throw new MediaActionError("unavailable");
    try {
        await Sharing.shareAsync(file.uri, { mimeType, dialogTitle });
    } catch {
        throw new MediaActionError("failed");
    }
}
