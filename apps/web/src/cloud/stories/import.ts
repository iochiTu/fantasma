import { assetResponseSchema, storyResponseSchema, type Asset } from "@fantasmai/contracts";
import { t } from "@workbench/lib/i18n";
import { cloudJson } from "../api";
import { findFile, saveFile } from "./files";
import { localFromServer, usedFiles } from "./local-model";
import { putStory } from "./local-store";

/**
 * Copies a story (or a single file) made in the phone app, which the server keeps, into this browser. The copy is the
 * browser's own from then on: changing one doesn't change the other. A story comes with the files it uses (reference
 * images, music, and each shot's keyframe, line and clip in use, and the newest animatic and render), not every take.
 */

/** A server file's bytes. */
export async function downloadAsset(asset: Asset, signal?: AbortSignal): Promise<Blob> {
    // Links expire: a listing read a while ago gets a fresh one.
    const fresh = Date.parse(asset.urlExpiresAt) - Date.now() > 60_000 ? asset
        : (await cloudJson(`/v1/assets/${encodeURIComponent(asset.id)}`, assetResponseSchema, { signal })).asset;
    const response = await fetch(fresh.url, { signal });
    if (!response.ok) throw new Error(`[cloud] downloading ${asset.id} failed: ${response.status}`);
    return response.blob();
}

/** A file from the account's Library, saved to this browser's once (a second copy answers the first). `source`: where the Library says it is from. */
export async function copyFile(asset: Asset, signal?: AbortSignal, source?: string): Promise<string> {
    const earlier = await findFile((metadata) => metadata.serverAssetId === asset.id);
    if (earlier) return earlier;
    const kind = asset.kind;
    const blob = await downloadAsset(asset, signal);
    return saveFile(blob.type ? blob : new Blob([blob], { type: asset.contentType }), {
        kind, title: [...(asset.prompt?.trim() || t(`workbench:assetSources.untitled.${kind}`))].slice(0, 80).join(""),
        durationSec: asset.durationSec, width: asset.width, height: asset.height, metadata: { serverAssetId: asset.id }, source,
    });
}

/** Copies a phone story with the files it uses; answers the new story's id and how many files couldn't be copied. */
export async function copyStory(serverId: string, { signal, onProgress }: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {}): Promise<{ id: string; skipped: number }> {
    const { story } = await cloudJson(`/v1/stories/${encodeURIComponent(serverId)}`, storyResponseSchema, { signal });
    const ids = usedFiles(story);
    const files = new Map<string, string>();
    let skipped = 0;
    onProgress?.(0, ids.length);
    for (const [index, assetId] of ids.entries()) {
        signal?.throwIfAborted();
        try {
            const asset = story.assets?.[assetId] ?? (await cloudJson(`/v1/assets/${encodeURIComponent(assetId)}`, assetResponseSchema, { signal })).asset;
            files.set(assetId, await copyFile(asset, signal));
        } catch (error) {
            signal?.throwIfAborted();
            console.warn("[stories] a phone file couldn't be copied", assetId, error);
            skipped += 1;
        }
        onProgress?.(index + 1, ids.length);
    }
    const doc = localFromServer(story, files, { now: new Date().toISOString() });
    await putStory(doc);
    return { id: doc.id, skipped };
}
