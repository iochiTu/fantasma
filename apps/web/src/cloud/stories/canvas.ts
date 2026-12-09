import type { StoryRecord } from "@fantasmai/contracts";
import { PluginError } from "@infinite-canvas/shared/plugins";
import { uploadMediaFile } from "@workbench/services/file-storage";
import { uploadImage } from "@workbench/services/image-storage";
import { useCanvasStore } from "@workbench/stores/canvas/use-canvas-store";
import { loadAsset, storiesApi } from "./api";
import { storyCanvasGraph, type LayoutLabels, type LayoutMedia } from "./layout";

const AT_ONCE = 4;

/** The story's files the canvas shows: each shot's keyframe and clip, and the finished render. */
function storyAssetIds(story: StoryRecord): string[] {
    const ids = story.scenes.flatMap((scene) => scene.shots.flatMap((shot) => [shot.keyframeAssetId, shot.clipAssetId]));
    if (story.render?.status === "succeeded") ids.push(story.render.assetId);
    return [...new Set(ids.filter((id): id is string => Boolean(id)))];
}

/**
 * API file links expire, so the bytes are copied into the browser's workspace storage (like generated results are); the
 * canvas then syncs them with the rest of the workspace. A file that can't be read is left out, not fatal.
 */
async function saveMedia(ids: string[], signal: AbortSignal): Promise<Map<string, LayoutMedia>> {
    const saved = new Map<string, LayoutMedia>();
    const queue = [...ids];
    const worker = async () => {
        for (let id = queue.shift(); id; id = queue.shift()) {
            signal.throwIfAborted();
            try {
                const asset = await loadAsset(id);
                if (asset.kind !== "image" && asset.kind !== "video") continue;
                const response = await fetch(asset.url, { signal });
                if (!response.ok) continue;
                const blob = await response.blob();
                if (asset.kind === "image") {
                    const image = await uploadImage(blob, { signal });
                    if (!image.storageKey) continue;
                    saved.set(id, { kind: "image", storageKey: image.storageKey, width: image.width, height: image.height, bytes: image.bytes, mimeType: image.mimeType || asset.contentType });
                } else {
                    const video = await uploadMediaFile(blob, "video", signal);
                    saved.set(id, {
                        kind: "video", storageKey: video.storageKey, width: asset.width, height: asset.height, bytes: video.bytes, mimeType: video.mimeType || asset.contentType,
                        ...(asset.durationSec ? { durationMs: Math.round(asset.durationSec * 1000) } : {}),
                    });
                }
            } catch (error) {
                signal.throwIfAborted();
                console.warn("[stories] a file was left off the canvas", id, error);
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, ids.length) }, worker));
    return saved;
}

/** Lays the story out on a new canvas, links the story to it, and answers with the canvas's project id and the updated story. */
export async function layOutStoryOnCanvas(story: StoryRecord, labels: LayoutLabels & { canvasTitle: string }, signal: AbortSignal): Promise<{ projectId: string; story: StoryRecord }> {
    const canvas = useCanvasStore.getState();
    if (!canvas.hydrated) throw new PluginError("PLUGIN_OPERATION_FAILED");
    const media = await saveMedia(storyAssetIds(story), signal);
    signal.throwIfAborted();
    const graph = storyCanvasGraph(story, media, labels, () => crypto.randomUUID());
    const projectId = canvas.importProject({ title: labels.canvasTitle, nodes: graph.nodes, connections: graph.connections });
    await useCanvasStore.getState().flush(projectId);
    const { story: linked } = await storiesApi.update(story.id, { version: story.version, projectId });
    return { projectId, story: linked };
}

/** Whether the canvas the story was laid out on is still in this workspace. */
export function storyCanvasExists(projectId: string | null): boolean {
    return Boolean(projectId && useCanvasStore.getState().openProject(projectId));
}
