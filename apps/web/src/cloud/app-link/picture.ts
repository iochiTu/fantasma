import { CanvasNodeType, type CanvasGraph, type CanvasNodeData } from "@infinite-canvas/shared/canvas/schema/canvas";
import { readImageBlob } from "@workbench/services/image-storage";
import { storage } from "@workbench/services/storage/runtime";
import { isMaking, promptOf } from "./board";

/** A picture of a canvas for assistants to look at: drawn from its data, so it also works for one that isn't open. */

const LONGEST = 1400;
const MARGIN = 40;
/** Under what the server takes for a picture (appAnswerSchema), in bytes before base64. */
const MOST_BYTES = 1_700_000;
const COLORS = { page: "#f5f5f4", card: "#ffffff", line: "#d6d3d1", text: "#1c1917", dim: "#78716c", group: "rgba(120,113,108,0.10)", link: "#a8a29e" };

async function pictureOf(node: CanvasNodeData, long: number, signal: AbortSignal): Promise<ImageBitmap | undefined> {
    const { metadata } = node;
    if (!metadata || (node.type !== CanvasNodeType.Image && node.type !== CanvasNodeType.Video)) return undefined;
    const key = metadata.storageKey;
    try {
        const small = key ? await storage.previews.getItem<Blob>(key) : null;
        const blob = small && (long <= 512 || node.type === CanvasNodeType.Video) ? small : node.type === CanvasNodeType.Image && (key || metadata.content) ? await readImageBlob(key, metadata.content, { signal }) : small;
        return blob ? await createImageBitmap(blob) : undefined;
    } catch {
        signal.throwIfAborted();
        return undefined;
    }
}

function wrapped(context: OffscreenCanvasRenderingContext2D, text: string, width: number, most: number): string[] {
    const lines: string[] = [];
    for (const paragraph of text.split("\n")) {
        let line = "";
        // Words, or single characters where a language has no spaces.
        for (const piece of paragraph.match(/[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]|[^\s\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]+\s*|\s+/g) ?? [""]) {
            if (line && context.measureText(line + piece).width > width) { lines.push(line); line = piece; } else line += piece;
            if (lines.length >= most) return [...lines.slice(0, most - 1), `${lines[most - 1]!.trimEnd()}…`];
        }
        lines.push(line);
        if (lines.length >= most) return lines.slice(0, most);
    }
    return lines;
}

export type Drawn = { data: string; width: number; height: number };

async function jpegOf(canvas: OffscreenCanvas): Promise<Drawn | undefined> {
    for (const quality of [0.85, 0.6, 0.35]) {
        const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
        if (blob.size > MOST_BYTES && quality > 0.35) continue;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = "";
        for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
        return { data: btoa(binary), width: canvas.width, height: canvas.height };
    }
    return undefined;
}

export type SheetCell = { label: string; text?: string; picture?: Blob };
const CELL_GAP = 16;
const LABEL_HEIGHT = 44;

/** Shots or clips beside each other, each with its label, in the order they are read. `shape`: width by height of a cell's picture. */
export async function drawSheet(cells: readonly SheetCell[], shape: number, signal: AbortSignal): Promise<Drawn | undefined> {
    if (!cells.length) return undefined;
    // As many beside each other as makes the whole about as wide as high.
    const columns = Math.max(1, Math.min(cells.length, Math.round(Math.sqrt(cells.length / shape)))), rows = Math.ceil(cells.length / columns);
    const width = Math.floor(Math.min(cells.length === 1 ? 900 : 640, (LONGEST - CELL_GAP * (columns + 1)) / columns, ((LONGEST - CELL_GAP) / rows - LABEL_HEIGHT - CELL_GAP) * shape)), height = Math.round(width / shape);
    const canvas = new OffscreenCanvas(columns * (width + CELL_GAP) + CELL_GAP, rows * (height + LABEL_HEIGHT + CELL_GAP) + CELL_GAP), context = canvas.getContext("2d")!;
    context.fillStyle = COLORS.page;
    context.fillRect(0, 0, canvas.width, canvas.height);
    for (const [index, { label, text, picture }] of cells.entries()) {
        const x = CELL_GAP + (index % columns) * (width + CELL_GAP), y = CELL_GAP + Math.floor(index / columns) * (height + LABEL_HEIGHT + CELL_GAP);
        context.fillStyle = COLORS.card;
        context.fillRect(x, y + LABEL_HEIGHT, width, height);
        const image = picture && await createImageBitmap(picture).catch(() => undefined);
        signal.throwIfAborted();
        if (image) {
            const fit = Math.min(width / image.width, height / image.height);
            context.drawImage(image, x + (width - image.width * fit) / 2, y + LABEL_HEIGHT + (height - image.height * fit) / 2, image.width * fit, image.height * fit);
            image.close();
        }
        context.save();
        context.beginPath();
        context.rect(x, y, width, LABEL_HEIGHT + height);
        context.clip();
        context.fillStyle = COLORS.text;
        context.font = "600 14px system-ui, sans-serif";
        context.fillText(label, x, y + 16);
        context.fillStyle = COLORS.dim;
        context.font = "12px system-ui, sans-serif";
        if (text) wrapped(context, text, width, image ? 1 : 12).forEach((line, row) => context.fillText(line, x + (image ? 0 : 12), y + (image ? 34 : LABEL_HEIGHT + 24 + row * 18)));
        context.restore();
    }
    return jpegOf(canvas);
}

export async function drawBoard(graph: CanvasGraph, ids: readonly string[] | undefined, signal: AbortSignal): Promise<Drawn | undefined> {
    const wanted = ids && new Set(ids);
    const nodes = graph.nodes.filter((node) => !wanted || wanted.has(node.id) || (node.metadata?.groupId && wanted.has(node.metadata.groupId)));
    if (!nodes.length) return undefined;
    const left = Math.min(...nodes.map(({ position }) => position.x)) - MARGIN, top = Math.min(...nodes.map(({ position }) => position.y)) - MARGIN - 20;
    const right = Math.max(...nodes.map(({ position, width }) => position.x + width)) + MARGIN, bottom = Math.max(...nodes.map(({ position, height }) => position.y + height)) + MARGIN;
    const scale = Math.min(2, LONGEST / Math.max(right - left, bottom - top));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round((right - left) * scale)), Math.max(1, Math.round((bottom - top) * scale)));
    const context = canvas.getContext("2d")!;
    context.fillStyle = COLORS.page;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.scale(scale, scale);
    context.translate(-left, -top);

    const byId = new Map(nodes.map((node) => [node.id, node]));
    const title = (node: CanvasNodeData) => {
        context.fillStyle = COLORS.dim;
        context.font = "12px system-ui, sans-serif";
        context.fillText(node.title.slice(0, 80), node.position.x, node.position.y - 7, node.width);
    };
    const card = ({ position, width, height }: CanvasNodeData, fill: string, dashed = false) => {
        context.beginPath();
        context.roundRect(position.x, position.y, width, height, 12);
        context.fillStyle = fill;
        context.fill();
        context.setLineDash(dashed ? [6, 5] : []);
        context.strokeStyle = COLORS.line;
        context.lineWidth = 1;
        context.stroke();
        context.setLineDash([]);
    };
    for (const node of nodes) if (node.type === CanvasNodeType.Group) { card(node, COLORS.group); title(node); }
    context.strokeStyle = COLORS.link;
    context.lineWidth = 1.5;
    for (const edge of graph.connections) {
        const from = byId.get(edge.fromNodeId), to = byId.get(edge.toNodeId);
        if (!from || !to) continue;
        const x1 = from.position.x + from.width, y1 = from.position.y + from.height / 2, x2 = to.position.x, y2 = to.position.y + to.height / 2, bend = Math.max(40, Math.abs(x2 - x1) / 2);
        context.beginPath();
        context.moveTo(x1, y1);
        context.bezierCurveTo(x1 + bend, y1, x2 - bend, y2, x2, y2);
        context.stroke();
    }
    for (const node of nodes) {
        if (node.type === CanvasNodeType.Group) continue;
        const { position: { x, y }, width, height, metadata } = node;
        const picture = await pictureOf(node, Math.max(width, height) * scale, signal);
        signal.throwIfAborted();
        title(node);
        context.save();
        if (picture) {
            card(node, COLORS.card);
            context.clip();
            const fit = Math.min(width / picture.width, height / picture.height);
            context.drawImage(picture, x + (width - picture.width * fit) / 2, y + (height - picture.height * fit) / 2, picture.width * fit, picture.height * fit);
            picture.close();
        } else {
            const isText = node.type === CanvasNodeType.Text;
            card(node, COLORS.card, !isText && metadata?.status !== "success");
            context.clip();
            const text = isText ? metadata?.content ?? "" : `${isMaking(node) ? "… " : metadata?.status === "error" ? "✕ " : ""}${node.type}: ${promptOf(node)}`;
            const size = isText ? metadata?.fontSize ?? 14 : 14;
            context.font = `${size}px ui-monospace, Menlo, Consolas, monospace`;
            context.fillStyle = isText ? COLORS.text : COLORS.dim;
            wrapped(context, text, width - 32, 60).forEach((part, index) => {
                const line = y + 16 + size + index * Math.round(size * 1.65);
                if (line <= y + height) context.fillText(part, x + 16, line);
            });
        }
        context.restore();
    }
    return jpegOf(canvas);
}
