import { CanvasNodeType, type CanvasNodeMetadata } from "./canvas.js";
import { sharedText } from "../../messages.js";

type CanvasNodeSpec = {
    width: number;
    height: number;
    title: string;
    metadata?: CanvasNodeMetadata;
};

/** A node type's default title, in the user's language when the host provides translations. */
export function defaultNodeTitle(type: CanvasNodeType): string {
    const fallback = { [CanvasNodeType.Image]: "Image", [CanvasNodeType.Text]: "Text", [CanvasNodeType.Video]: "Video", [CanvasNodeType.Audio]: "Audio", [CanvasNodeType.Group]: "Group" }[type];
    return sharedText(`nodeTitles.${type}`, fallback);
}

const sized = (type: CanvasNodeType, width: number, height: number) => ({ width, height, get title() { return defaultNodeTitle(type); } });

export const NODE_DEFAULT_SIZE = {
    [CanvasNodeType.Image]: sized(CanvasNodeType.Image, 340, 240),
    [CanvasNodeType.Text]: sized(CanvasNodeType.Text, 340, 240),
    [CanvasNodeType.Video]: sized(CanvasNodeType.Video, 420, 236),
    [CanvasNodeType.Audio]: sized(CanvasNodeType.Audio, 340, 120),
    [CanvasNodeType.Group]: sized(CanvasNodeType.Group, 760, 480),
} satisfies Record<CanvasNodeType, { width: number; height: number; title: string }>;

export const NODE_SPECS = {
    [CanvasNodeType.Image]: {
        width: 340, height: 240, get title() { return defaultNodeTitle(CanvasNodeType.Image); },
        metadata: { content: "", status: "idle" },
    },
    [CanvasNodeType.Text]: {
        width: 340, height: 240, get title() { return defaultNodeTitle(CanvasNodeType.Text); },
        metadata: { content: "", status: "idle", fontSize: 14 },
    },
    [CanvasNodeType.Video]: {
        width: 420, height: 236, get title() { return defaultNodeTitle(CanvasNodeType.Video); },
        metadata: { content: "", status: "idle" },
    },
    [CanvasNodeType.Audio]: {
        width: 340, height: 120, get title() { return defaultNodeTitle(CanvasNodeType.Audio); },
        metadata: { content: "", status: "idle" },
    },
    [CanvasNodeType.Group]: {
        width: 760, height: 480, get title() { return defaultNodeTitle(CanvasNodeType.Group); },
        metadata: { status: "idle" },
    },
} satisfies Record<CanvasNodeType, CanvasNodeSpec>;

