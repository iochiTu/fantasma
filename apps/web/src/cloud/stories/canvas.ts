import type { StoryRecord } from "@fantasmai/contracts";
import { PluginError } from "@infinite-canvas/shared/plugins";
import { uploadMediaFile } from "@workbench/services/file-storage";
import { uploadImage } from "@workbench/services/image-storage";
import { useCanvasStore } from "@workbench/stores/canvas/use-canvas-store";
import { loadAsset, storiesApi } from "./api";
import { storyCanvasGraph, type LayoutLabels, type LayoutMedia } from "./layout";

const AT_ONCE = 4;

/** The story's files the canvas shows: each shot's keyframe, clip and voice line, the music, and the finished render. */
function storyAssetIds(story: StoryRecord): string[] {
    const ids = story.scenes.flatMap((scene) => scene.shots.flatMap((shot) => [shot.keyframeAssetId, shot.clipAssetId, shot.voiceAssetId]));
    if (story.style.musicAssetId) ids.push(story.style.musicAssetId);
    if (story.render?.status === "succeeded") ids.push(story.render.assetId);
    return [...new Set(ids.filter((id): id is string => Boolean(id)))];
}

/**
 * API file links expire, so the bytes are copied into the browser's workspace storage (like generated results are); the
 * canvas then syncs them with the rest of the workspace. A file that can't be read is left out, not fatal.
 */
async function saveMedia(ids: string[], signal: AbortSignal, onProgress?: (done: number, total: number) => void): Promise<Map<string, LayoutMedia>> {
    const saved = new Map<string, LayoutMedia>();
    const total = ids.length;
    let done = 0;
    onProgress?.(0, total);
    const queue = [...ids];
    const worker = async () => {
        for (let id = queue.shift(); id; id = queue.shift()) {
            signal.throwIfAborted();
            try {
                const asset = await loadAsset(id);
                const response = await fetch(asset.url, { signal });
                if (!response.ok) continue;
                const blob = await response.blob();
                if (asset.kind === "image") {
                    const image = await uploadImage(blob, { signal });
                    if (!image.storageKey) continue;
                    saved.set(id, { kind: "image", storageKey: image.storageKey, width: image.width, height: image.height, bytes: image.bytes, mimeType: image.mimeType || asset.contentType });
                } else if (asset.kind === "video") {
                    const video = await uploadMediaFile(blob, "video", signal);
                    saved.set(id, {
                        kind: "video", storageKey: video.storageKey, width: asset.width, height: asset.height, bytes: video.bytes, mimeType: video.mimeType || asset.contentType,
                        ...(asset.durationSec ? { durationMs: Math.round(asset.durationSec * 1000) } : {}),
                    });
                } else if (asset.kind === "audio") {
                    const audio = await uploadMediaFile(blob, "audio", signal);
                    saved.set(id, {
                        kind: "audio", storageKey: audio.storageKey, bytes: audio.bytes, mimeType: audio.mimeType || asset.contentType,
                        ...(asset.durationSec ? { durationMs: Math.round(asset.durationSec * 1000) } : {}),
                    });
                }
            } catch (error) {
                signal.throwIfAborted();
                console.warn("[stories] a file was left off the canvas", id, error);
            } finally {
                done += 1;
                onProgress?.(done, total);
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, ids.length) }, worker));
    return saved;
}

export type LayOutOptions = {
    mode?: "new" | "update";
    onProgress?: (done: number, total: number) => void;
};

/**
 * Lays the story out on a canvas (updating the linked canvas in place when `mode === "update"` and it still exists, or
 * creating a new one and linking the story to it), reporting file copy progress and honoring AbortSignal cancellation.
 */
export async function layOutStoryOnCanvas(
    story: StoryRecord,
    labels: LayoutLabels & { canvasTitle: string },
    signal: AbortSignal,
    options: LayOutOptions = {},
): Promise<{ projectId: string; story: StoryRecord }> {
    const canvas = useCanvasStore.getState();
    if (!canvas.hydrated) throw new PluginError("PLUGIN_OPERATION_FAILED");
    const media = await saveMedia(storyAssetIds(story), signal, options.onProgress);
    signal.throwIfAborted();
    const graph = storyCanvasGraph(story, media, labels, () => crypto.randomUUID());
    if (options.mode === "update" && story.projectId && canvas.openProject(story.projectId)) {
        canvas.updateProject(story.projectId, { title: labels.canvasTitle, nodes: graph.nodes, connections: graph.connections });
        await useCanvasStore.getState().flush(story.projectId);
        return { projectId: story.projectId, story };
    }
    const projectId = canvas.importProject({ title: labels.canvasTitle, nodes: graph.nodes, connections: graph.connections });
    await useCanvasStore.getState().flush(projectId);
    const { story: linked } = await storiesApi.update(story.id, { version: story.version, projectId });
    return { projectId, story: linked };
}

/** Reactive check whether the canvas the story was laid out on still exists in this workspace. */
export function useStoryCanvasExists(projectId: string | null): boolean {
    return useCanvasStore((state) => Boolean(projectId && state.projects.some((project) => project.id === projectId)));
}
