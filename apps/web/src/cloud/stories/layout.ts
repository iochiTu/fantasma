import { shotVoiceLine, type AspectRatio, type Story } from "@fantasmai/contracts";
import { applyOps, type CanvasDocumentOp } from "@infinite-canvas/shared/canvas/ops/apply";
import { CanvasNodeType, type CanvasGraph, type CanvasNodeData } from "@infinite-canvas/shared/canvas/schema/canvas";

/**
 * "Lay out story on canvas" (PLAN.md §6, web): the story as canvas nodes, so it can be reworked with the ordinary canvas
 * tools. A text card with the title and logline, the render and music next to it, then a row per scene, grouped and
 * titled, with a column per shot: its keyframe, its clip, its voice line audio, and a text card with what it shows.
 *
 * Pure: the files are already saved in the browser (`media`, by asset id), so this only places nodes.
 */

/** A story file saved in the browser's workspace storage. */
export type LayoutMedia = { kind: "image" | "video" | "audio"; storageKey: string; width?: number; height?: number; bytes: number; mimeType: string; durationMs?: number };

export type LayoutLabels = {
    scene: (number: number, title: string) => string;
    shot: (number: number) => string;
    render: string;
    voice?: (number: number) => string;
    music?: string;
};

const RATIO: Record<AspectRatio, number> = { "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1 };
const MEDIA_BOX = 340;
const COLUMN = 380;
const GAP = 40;
const TEXT_SIZE = { width: 340, height: 160 };
const AUDIO_SIZE = { width: 340, height: 112 };
const HEADER_SIZE = { width: 520, height: 200 };
const SCENE_GAP = 160;

function fit(width: number, height: number) {
    const scale = Math.min(MEDIA_BOX / width, MEDIA_BOX / height);
    return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

function textNode(id: string, title: string, content: string, x: number, y: number, size = TEXT_SIZE): CanvasNodeData {
    return { id, type: CanvasNodeType.Text, title, position: { x, y }, ...size, metadata: { content, status: "success", fontSize: 14 } };
}

function mediaNode(id: string, title: string, media: LayoutMedia, aspect: AspectRatio, x: number, y: number): CanvasNodeData {
    if (media.kind === "audio") {
        return {
            id, type: CanvasNodeType.Audio, title, position: { x, y }, ...AUDIO_SIZE,
            metadata: {
                storageKey: media.storageKey, status: "success", bytes: media.bytes, mimeType: media.mimeType,
                ...(media.durationMs ? { durationMs: media.durationMs } : {}),
            },
        };
    }
    const size = media.width && media.height ? fit(media.width, media.height) : fit(RATIO[aspect], 1);
    return {
        id, type: media.kind === "image" ? CanvasNodeType.Image : CanvasNodeType.Video, title, position: { x, y }, ...size,
        metadata: {
            storageKey: media.storageKey, status: "success", naturalWidth: media.width, naturalHeight: media.height, bytes: media.bytes, mimeType: media.mimeType,
            ...(media.durationMs ? { durationMs: media.durationMs } : {}),
        },
    };
}

type LayoutStory = Pick<Story, "title" | "idea" | "logline" | "aspect" | "scenes" | "render"> & { style?: Pick<Story["style"], "musicAssetId"> };

export function storyCanvasGraph(story: LayoutStory, media: ReadonlyMap<string, LayoutMedia>, labels: LayoutLabels, newId: () => string): CanvasGraph {
    const ops: CanvasDocumentOp[] = [];
    const add = (node: CanvasNodeData) => { ops.push({ type: "add_node", node }); return node; };
    const title = story.title || story.idea;
    add(textNode(newId(), title.slice(0, 80), [title, story.logline === title ? "" : story.logline].filter(Boolean).join("\n\n"), 0, 0, HEADER_SIZE));
    let headerX = HEADER_SIZE.width + GAP;
    let headerHeight = HEADER_SIZE.height;
    const render = story.render?.status === "succeeded" && story.render.assetId ? media.get(story.render.assetId) : undefined;
    if (render) {
        const renderNode = add(mediaNode(newId(), labels.render, render, story.aspect, headerX, 0));
        headerX += renderNode.width + GAP;
        headerHeight = Math.max(headerHeight, renderNode.height);
    }
    const music = story.style?.musicAssetId ? media.get(story.style.musicAssetId) : undefined;
    if (music) {
        const musicNode = add(mediaNode(newId(), labels.music ?? "Music", music, story.aspect, headerX, 0));
        headerHeight = Math.max(headerHeight, musicNode.height);
    }

    let top = headerHeight + SCENE_GAP;
    const scenes = [...story.scenes].sort((a, b) => a.order - b.order);
    scenes.forEach((scene, sceneIndex) => {
        const members: string[] = [];
        let bottom = top;
        const shots = [...scene.shots].sort((a, b) => a.order - b.order);
        if (scene.summary) {
            members.push(add(textNode(newId(), labels.scene(sceneIndex + 1, scene.title), scene.summary, 0, top)).id);
            bottom = top + TEXT_SIZE.height;
        }
        shots.forEach((shot, shotIndex) => {
            const x = (scene.summary ? COLUMN : 0) + shotIndex * COLUMN;
            const label = labels.shot(shotIndex + 1);
            let y = top;
            for (const assetId of [shot.keyframeAssetId, shot.clipAssetId]) {
                const file = assetId ? media.get(assetId) : undefined;
                if (!file) continue;
                const node = add(mediaNode(newId(), label, file, story.aspect, x, y));
                members.push(node.id);
                y += node.height + GAP;
            }
            const voice = shot.voiceAssetId ? media.get(shot.voiceAssetId) : undefined;
            if (voice) {
                const voiceLabel = labels.voice ? labels.voice(shotIndex + 1) : label;
                const node = add(mediaNode(newId(), voiceLabel, voice, story.aspect, x, y));
                members.push(node.id);
                y += node.height + GAP;
            }
            const text = [shot.description, shotVoiceLine(shot)].filter(Boolean).join("\n\n");
            members.push(add(textNode(newId(), label, text, x, y)).id);
            bottom = Math.max(bottom, y + TEXT_SIZE.height);
        });
        // A group needs two members; a scene with less stays ungrouped.
        if (members.length >= 2) ops.push({ type: "group_nodes", ids: members, id: newId(), title: labels.scene(sceneIndex + 1, scene.title) });
        top = bottom + SCENE_GAP;
    });
    return applyOps({ nodes: [], connections: [] }, ops);
}
