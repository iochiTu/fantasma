import type { StoryRecord } from "@fantasmai/contracts";
import { PluginError } from "@infinite-canvas/shared/plugins";
import { useCanvasStore } from "@workbench/stores/canvas/use-canvas-store";
import { storiesApi } from "./api";
import { fileDurationSec, libraryAsset, whenFilesLoaded } from "./local-store";
import { storyCanvasGraph, type LayoutLabels, type LayoutMedia } from "./layout";

/** The story's files the canvas shows: each shot's keyframe, clip and voice line, the music, and the finished render. */
function storyAssetIds(story: StoryRecord): string[] {
    const ids = story.scenes.flatMap((scene) => scene.shots.flatMap((shot) => [shot.keyframeAssetId, shot.clipAssetId, shot.voiceAssetId]));
    if (story.style.musicAssetId) ids.push(story.style.musicAssetId);
    if (story.render?.status === "succeeded") ids.push(story.render.assetId);
    return [...new Set(ids.filter((id): id is string => Boolean(id)))];
}

/** The story's files as the canvas names them: by where the Library keeps them. A file that is gone is left out. */
async function savedMedia(ids: string[], signal: AbortSignal, onProgress?: (done: number, total: number) => void): Promise<Map<string, LayoutMedia>> {
    await whenFilesLoaded();
    const saved = new Map<string, LayoutMedia>();
    onProgress?.(0, ids.length);
    for (const [index, id] of ids.entries()) {
        signal.throwIfAborted();
        const asset = libraryAsset(id);
        const media = asset && asset.kind !== "text" ? asset : undefined;
        const storageKey = media?.data.storageKey;
        if (media && storageKey) {
            const { width, height, bytes, mimeType } = media.data;
            const durationSec = fileDurationSec(media);
            const duration = durationSec ? { durationMs: Math.round(durationSec * 1000) } : {};
            if (media.kind === "image") saved.set(id, { kind: "image", storageKey, width, height, bytes, mimeType });
            else if (media.kind === "video") saved.set(id, { kind: "video", storageKey, width, height, bytes, mimeType, ...duration });
            else saved.set(id, { kind: "audio", storageKey, bytes, mimeType, ...duration });
        }
        onProgress?.(index + 1, ids.length);
    }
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
    const media = await savedMedia(storyAssetIds(story), signal, options.onProgress);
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
