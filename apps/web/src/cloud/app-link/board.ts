import type { AppCommandProblem, CanvasEdit } from "@fantasmai/contracts";
import { applyOps, type CanvasDocumentOp } from "@infinite-canvas/shared/canvas/ops/apply";
import { CanvasNodeType, type CanvasConnection, type CanvasGraph, type CanvasNodeData, type CanvasNodeMetadata } from "@infinite-canvas/shared/canvas/schema/canvas";
import { NODE_DEFAULT_SIZE } from "@infinite-canvas/shared/canvas/schema/node-specs";

/**
 * What an assistant sees of a canvas and does to it, apart from the page (pure, tested in tests/app-link-board.test.ts): its edits
 * become the canvas's own operations, all or none, and `undoneGraph` takes one back without touching what the user did since.
 */

export class CommandProblem extends Error {
    constructor(readonly issue: AppCommandProblem, readonly field = "_") {
        super(`${field}: ${issue}`);
        this.name = "CommandProblem";
    }
}

/** A file ready to be placed: what the canvas keeps of it. */
export type BoardFile = { type: "image" | "video" | "audio" | "text"; title: string; width: number; height: number; metadata: CanvasNodeMetadata };
export type EditTools = {
    newId: () => string;
    /** The files named by add_file, already in the Library. */
    files: ReadonlyMap<string, BoardFile>;
    /** The workbench's name for a model of this kind, or undefined when there is none. */
    model: (kind: "image" | "video" | "audio", modelId: string) => string | undefined;
    groupTitle: string;
    /** The nearest shape this model (or the user's own choice) can make, and the size of an empty picture or clip of it: what is made then fits its place. */
    shapeOf: (shape: string, kind: "image" | "video", model?: string) => { shape: string; width: number; height: number } | null;
};

/** Room between items: more than two groups' frames take, so frames don't touch either. */
const GAP = 80;
const ARRANGE_GAP = 40;
const PER_ROW = 4;
const GENERATORS = new Set<string>([CanvasNodeType.Image, CanvasNodeType.Video, CanvasNodeType.Audio]);

const hasMedia = ({ metadata }: CanvasNodeData) => Boolean(metadata?.storageKey || metadata?.content || metadata?.images?.some(({ status }) => status === "success"));
export const isGenerator = (node: CanvasNodeData) => GENERATORS.has(node.type) && (!hasMedia(node) || Boolean(node.metadata?.prompt || node.metadata?.composerContent || node.metadata?.generationType));
export const isMaking = ({ metadata }: CanvasNodeData) => metadata?.status === "loading";
export const promptOf = ({ metadata }: CanvasNodeData) => metadata?.composerContent || metadata?.prompt || "";
/** Asked for, and nothing made yet. */
export const isToMake = (node: CanvasNodeData) => GENERATORS.has(node.type) && !hasMedia(node) && !isMaking(node) && Boolean(promptOf(node).trim());

/** About how high a text is at this width: the canvas shows it as it is, in a type where all letters are as wide. */
export function textHeight(text: string, width: number, fontSize = 14): number {
    const across = Math.max(40, width - 36);
    const lines = text.split("\n").reduce((sum, line) => {
        const wide = [...line].reduce((size, character) => size + (/[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(character) ? 1 : 0.62), 0) * fontSize;
        // Words don't break, so lines fill up only partly.
        return sum + (wide <= across ? 1 : Math.ceil((wide * 1.12) / across));
    }, 0);
    return Math.round(Math.min(900, Math.max(80, lines * Math.round(fontSize * 1.65) + 40)));
}

const bounds = (nodes: readonly CanvasNodeData[]) => ({
    left: Math.min(...nodes.map(({ position }) => position.x)), top: Math.min(...nodes.map(({ position }) => position.y)),
    right: Math.max(...nodes.map(({ position, width }) => position.x + width)), bottom: Math.max(...nodes.map(({ position, height }) => position.y + height)),
});
const overlap = (a: CanvasNodeData, b: CanvasNodeData) => a.position.x < b.position.x + b.width && b.position.x < a.position.x + a.width && a.position.y < b.position.y + b.height && b.position.y < a.position.y + a.height;

/** Turns an assistant's edits into the canvas's operations. `ids` says what its own names became. */
export function boardEdits(start: CanvasGraph, edits: readonly CanvasEdit[], tools: EditTools): { ops: CanvasDocumentOp[]; graph: CanvasGraph; ids: Record<string, string> } {
    let graph: CanvasGraph = { nodes: start.nodes, connections: start.connections };
    const ops: CanvasDocumentOp[] = [], names = new Map<string, string>();
    const apply = (...next: CanvasDocumentOp[]) => { graph = applyOps(graph, next); ops.push(...next); };

    // New items without a place go beside what was there, in rows.
    const taken = start.nodes.length ? bounds(start.nodes) : undefined;
    const from = { x: taken ? taken.right + GAP * 1.5 : 0, y: taken?.top ?? 0 };
    const cursor = { x: from.x, y: from.y, high: 0, inRow: 0 };
    const nextPlace = (width: number, height: number) => {
        if (cursor.inRow === PER_ROW) Object.assign(cursor, { x: from.x, y: cursor.y + cursor.high + GAP, high: 0, inRow: 0 });
        const place = { x: cursor.x, y: cursor.y };
        Object.assign(cursor, { x: cursor.x + width + GAP, high: Math.max(cursor.high, height), inRow: cursor.inRow + 1 });
        return place;
    };

    for (const [index, edit] of edits.entries()) {
        const at = (field: string) => `edits.${index}.${field}`;
        const real = (id: string) => names.get(id) ?? id;
        const node = (id: string, field: string) => {
            const found = graph.nodes.find((item) => item.id === real(id));
            if (!found) throw new CommandProblem("no_such_item", at(field));
            return found;
        };
        const each = () => [...new Set((edit.ids ?? []).map((id) => node(id, "ids").id))];
        const name = () => {
            const id = tools.newId();
            if (edit.id !== undefined) {
                if (names.has(edit.id) || graph.nodes.some((item) => item.id === edit.id)) throw new CommandProblem("name_taken", at("id"));
                names.set(edit.id, id);
            }
            return id;
        };
        const modelValue = (kind: string) => {
            if (edit.modelId === undefined) return {};
            const model = GENERATORS.has(kind) ? tools.model(kind as "image", edit.modelId) : undefined;
            if (!model) throw new CommandProblem("no_such_model", at("modelId"));
            return { model };
        };
        /** How it is made, as the canvas's own panel keeps it. */
        const shapeFor = (kind: string, model?: string) => edit.shape !== undefined && (kind === "image" || kind === "video") ? tools.shapeOf(edit.shape, kind, modelValue(kind).model ?? model) : null;
        const settings = (kind: string, model?: string): CanvasNodeMetadata => ({
            ...modelValue(kind),
            ...(edit.shape !== undefined ? { size: shapeFor(kind, model)?.shape ?? edit.shape } : {}), ...(edit.count !== undefined ? { count: edit.count } : {}),
            ...(edit.seconds !== undefined ? { seconds: String(edit.seconds) } : {}), ...(edit.voice !== undefined ? { audioVoice: edit.voice } : {}),
        });
        const add = (type: string, size: { width: number; height: number }, title: string, metadata: CanvasNodeMetadata) => {
            const id = name();
            const place = edit.x === undefined && edit.y === undefined ? nextPlace(size.width, size.height) : { x: edit.x ?? from.x, y: edit.y ?? from.y };
            apply({ type: "add_node", node: { id, type, title: edit.name ?? title, position: place, ...size, metadata } });
            return id;
        };
        const connect = (fromId: string, toId: string, field: string) => {
            const source = graph.nodes.find((item) => item.id === fromId)!, target = graph.nodes.find((item) => item.id === toId)!;
            if (source.id === target.id || !GENERATORS.has(target.type)) throw new CommandProblem("cant_connect", at(field));
            if (!graph.connections.some((edge) => edge.fromNodeId === fromId && edge.toNodeId === toId)) apply({ type: "connect_nodes", connection: { id: tools.newId(), fromNodeId: fromId, toNodeId: toId } });
        };
        /** Fits the frames of the groups these items are in around them again. */
        const fitGroups = (ids: readonly string[]) => {
            const groups = new Set(graph.nodes.flatMap((item) => ids.includes(item.id) && item.metadata?.groupId ? [item.metadata.groupId] : []));
            for (const groupId of groups) apply({ type: "set_group_members", groupId, nodeIds: graph.nodes.filter((item) => item.metadata?.groupId === groupId).map(({ id }) => id) });
        };

        switch (edit.do) {
            case "add_text": {
                const width = edit.width ?? NODE_DEFAULT_SIZE[CanvasNodeType.Text].width, fontSize = edit.fontSize ?? 14;
                add(CanvasNodeType.Text, { width, height: edit.height ?? textHeight(edit.text!, width, fontSize) }, NODE_DEFAULT_SIZE[CanvasNodeType.Text].title, { content: edit.text, status: "success", fontSize });
                break;
            }
            case "add_file": {
                const file = tools.files.get(edit.file!);
                if (!file) throw new CommandProblem("no_such_file", at("file"));
                add(file.type, { width: file.width, height: file.height }, file.title, file.metadata);
                break;
            }
            case "add_generator": {
                const kind = edit.kind!, spec = NODE_DEFAULT_SIZE[kind as CanvasNodeType.Image];
                const size = shapeFor(kind);
                const id = add(kind, { width: size?.width ?? spec.width, height: size?.height ?? spec.height }, spec.title, { content: "", status: "idle", prompt: edit.prompt, composerContent: edit.prompt, ...(kind === "image" ? { count: 1 } : {}), ...settings(kind) });
                for (const reference of edit.references ?? []) connect(node(reference, "references").id, id, "references");
                break;
            }
            case "change": {
                const item = node(edit.id!, "id"), generator = GENERATORS.has(item.type);
                const written = edit.text !== undefined || edit.fontSize !== undefined;
                if (written && item.type !== CanvasNodeType.Text) throw new CommandProblem("cant_change", at(edit.text !== undefined ? "text" : "fontSize"));
                const howMade = settings(item.type, item.metadata?.model), shape = hasMedia(item) ? null : shapeFor(item.type, item.metadata?.model);
                const asks = edit.prompt !== undefined || Object.keys(howMade).length > 0;
                if (asks && !generator) throw new CommandProblem("not_a_generator", at("id"));
                if (asks && isMaking(item)) throw new CommandProblem("already_running", at("id"));
                const width = edit.width ?? item.width;
                const height = edit.height ?? (written ? Math.max(item.height, textHeight(edit.text ?? item.metadata?.content ?? "", width, edit.fontSize ?? item.metadata?.fontSize)) : item.height);
                apply({
                    type: "update_node", id: item.id,
                    patch: {
                        ...(edit.name !== undefined ? { title: edit.name } : {}),
                        ...(edit.x !== undefined || edit.y !== undefined ? { position: { x: edit.x ?? item.position.x, y: edit.y ?? item.position.y } } : {}),
                        width: shape?.width ?? width, height: shape?.height ?? height,
                    },
                    metadata: {
                        ...(edit.text !== undefined ? { content: edit.text, status: "success", texts: undefined, primaryTextId: undefined } : {}),
                        ...(edit.fontSize !== undefined ? { fontSize: edit.fontSize } : {}),
                        ...(edit.prompt !== undefined ? { prompt: edit.prompt, composerContent: edit.prompt } : {}), ...howMade,
                    },
                });
                fitGroups([item.id]);
                break;
            }
            case "connect": connect(node(edit.from!, "from").id, node(edit.to!, "to").id, "to"); break;
            case "disconnect": {
                const a = node(edit.from!, "from").id, b = node(edit.to!, "to").id;
                apply({ type: "delete_connections", ids: graph.connections.filter((edge) => edge.fromNodeId === a && edge.toNodeId === b).map(({ id }) => id) });
                break;
            }
            case "group": {
                const ids = each();
                if (graph.nodes.filter((item) => ids.includes(item.id) && item.type !== CanvasNodeType.Group).length < 2) throw new CommandProblem("group_needs_two", at("ids"));
                apply({ type: "group_nodes", ids, id: name(), title: edit.name ?? tools.groupTitle });
                break;
            }
            case "ungroup": {
                const ids = each();
                if (!graph.nodes.some((item) => ids.includes(item.id) && (item.type === CanvasNodeType.Group || item.metadata?.groupId))) throw new CommandProblem("no_such_item", at("ids"));
                apply({ type: "ungroup_nodes", ids });
                break;
            }
            case "arrange": {
                const ids = each(), items = ids.map((id) => graph.nodes.find((item) => item.id === id)!);
                const columns = edit.as === "row" ? items.length : edit.as === "column" ? 1 : Math.min(items.length, edit.columns ?? Math.ceil(Math.sqrt(items.length)));
                const wide = Array.from({ length: columns }, (_, column) => Math.max(...items.filter((_item, order) => order % columns === column).map(({ width }) => width)));
                const box = bounds(items);
                const place = (left: number, top: number) => {
                    let y = top;
                    const moves: { id: string; x: number; y: number }[] = [];
                    for (let row = 0; row * columns < items.length; row += 1) {
                        const inRow = items.slice(row * columns, (row + 1) * columns);
                        let x = left;
                        inRow.forEach((item, column) => { moves.push({ id: item.id, x, y }); x += wide[column]! + ARRANGE_GAP; });
                        y += Math.max(...inRow.map(({ height }) => height)) + (inRow.some(({ type }) => type === CanvasNodeType.Group) ? GAP : ARRANGE_GAP);
                    }
                    return moves;
                };
                apply({ type: "move_nodes", items: place(edit.x ?? box.left, edit.y ?? box.top) });
                // In their old place they may now lie over something else: then they go beside everything.
                const members = new Set(graph.nodes.flatMap((item) => ids.includes(item.id) || (item.metadata?.groupId && ids.includes(item.metadata.groupId)) ? [item.id] : []));
                const inGroups = new Set(graph.nodes.flatMap((item) => ids.includes(item.id) && item.metadata?.groupId ? [item.metadata.groupId] : []));
                const others = graph.nodes.filter((item) => !members.has(item.id) && !inGroups.has(item.id));
                if (edit.x === undefined && edit.y === undefined && graph.nodes.some((item) => members.has(item.id) && others.some((other) => overlap(item, other)))) {
                    const edge = bounds(others);
                    apply({ type: "move_nodes", items: place(edge.right + GAP * 1.5, edge.top) });
                }
                fitGroups(ids);
                break;
            }
            case "remove": {
                const ids = each();
                if (graph.nodes.some((item) => ids.includes(item.id) && isMaking(item))) throw new CommandProblem("already_running", at("ids"));
                apply({ type: "delete_node", ids });
                break;
            }
        }
    }
    return { ops, graph, ids: Object.fromEntries(names) };
}

/** What looks wrong about the items an edit placed or changed, in words an assistant can act on. The user's own overlaps are theirs. */
export function boardProblems(before: CanvasGraph, after: CanvasGraph): string[] {
    const old = new Map(before.nodes.map((node) => [node.id, node])), items = after.nodes.filter(({ type }) => type !== CanvasNodeType.Group);
    const placed = (node: CanvasNodeData) => { const was = old.get(node.id); return !was || was.position.x !== node.position.x || was.position.y !== node.position.y || was.width !== node.width || was.height !== node.height || was.metadata?.content !== node.metadata?.content || was.metadata?.fontSize !== node.metadata?.fontSize; };
    const called = (node: CanvasNodeData) => `"${(node.type === CanvasNodeType.Text ? node.metadata?.content || node.title : node.title).slice(0, 40)}" (${node.id})`;
    const touched = new Set(items.filter(placed).map(({ id }) => id)), problems: string[] = [];
    for (const node of items) {
        const needed = touched.has(node.id) && node.type === CanvasNodeType.Text ? textHeight(node.metadata?.content ?? "", node.width, node.metadata?.fontSize) : 0;
        if (node.height < needed - 8) problems.push(`${called(node)} is cut off: it needs a height of ${needed}`);
    }
    items.forEach((node, index) => {
        for (const other of items.slice(index + 1)) if ((touched.has(node.id) || touched.has(other.id)) && overlap(node, other)) problems.push(`${called(other)} covers ${called(node)}`);
    });
    return problems.slice(0, 10);
}

// ── Reading ─────────────────────────────────────────────────────────────────

const SHORT_TEXT = 160;

export type BoardItem = {
    id: string; type: string; name: string; text?: string; prompt?: string; state?: "not_made" | "making" | "made" | "failed" | "file" | "empty"; error?: string; versions?: number;
    x: number; y: number; width: number; height: number; group?: string; uses?: string[]; model?: string; shape?: string; count?: number; seconds?: number; voice?: string; credits?: number; textCut?: true;
};

/** A canvas as assistants read it. `full`: the whole texts and prompts. */
export function readBoard({ nodes, connections }: CanvasGraph, { ids, creditsOf, modelId }: { ids?: readonly string[]; creditsOf: (node: CanvasNodeData) => number | null; modelId: (model: string) => string }): BoardItem[] {
    const wanted = ids && new Set(ids);
    for (const [index, id] of (ids ?? []).entries()) if (!nodes.some((node) => node.id === id)) throw new CommandProblem("no_such_item", `ids.${index}`);
    return nodes.filter((node) => !wanted || wanted.has(node.id)).map((node) => {
        const { metadata = {} } = node, prompt = promptOf(node), generator = GENERATORS.has(node.type);
        const cut = (text: string) => wanted || text.length <= SHORT_TEXT ? { text } : { text: `${text.slice(0, SHORT_TEXT)}…`, textCut: true as const };
        const uses = connections.filter((edge) => edge.toNodeId === node.id).map(({ fromNodeId }) => fromNodeId);
        const state = !generator ? undefined : isMaking(node) ? "making" : metadata.status === "error" ? "failed" : hasMedia(node) ? (isGenerator(node) ? "made" : "file") : prompt ? "not_made" : "empty";
        const versions = metadata.images?.filter(({ status }) => status === "success").length;
        const credits = isToMake(node) ? creditsOf(node) : null;
        const { text, textCut } = cut(node.type === CanvasNodeType.Text ? metadata.content ?? "" : prompt);
        return {
            id: node.id, type: node.type, name: node.title,
            ...(node.type === CanvasNodeType.Text ? { text } : text ? { prompt: text } : {}), ...(textCut ? { textCut } : {}),
            ...(state ? { state } : {}), ...(state === "failed" && metadata.errorDetails ? { error: metadata.errorDetails.slice(0, 300) } : {}), ...(versions && versions > 1 ? { versions } : {}),
            x: Math.round(node.position.x), y: Math.round(node.position.y), width: Math.round(node.width), height: Math.round(node.height),
            ...(metadata.groupId ? { group: metadata.groupId } : {}), ...(uses.length ? { uses } : {}),
            ...(generator && isGenerator(node) ? {
                ...(metadata.model ? { model: modelId(metadata.model) } : {}), ...(metadata.size ? { shape: metadata.size } : {}), ...(metadata.count ? { count: metadata.count } : {}),
                ...(node.type === CanvasNodeType.Video && metadata.seconds ? { seconds: Number(metadata.seconds) } : {}), ...(node.type === CanvasNodeType.Audio && metadata.audioVoice ? { voice: metadata.audioVoice } : {}),
            } : {}),
            ...(credits !== null ? { credits } : {}),
        };
    });
}

// ── Making ──────────────────────────────────────────────────────────────────

/** The generators to run, or why not. Named ones run again; otherwise those that have made nothing. */
export function toRun({ nodes }: CanvasGraph, ids?: readonly string[]): CanvasNodeData[] {
    if (!ids) {
        const waiting = nodes.filter(isToMake);
        if (!waiting.length) throw new CommandProblem(nodes.some(isMaking) ? "already_running" : "nothing_to_make");
        return waiting;
    }
    return [...new Set(ids)].map((id, index) => {
        const node = nodes.find((item) => item.id === id);
        if (!node) throw new CommandProblem("no_such_item", `ids.${index}`);
        if (isMaking(node)) throw new CommandProblem("already_running", `ids.${index}`);
        if (!GENERATORS.has(node.type) || !promptOf(node).trim()) throw new CommandProblem("not_a_generator", `ids.${index}`);
        return node;
    });
}

/** Of these, the ones each has to wait for: a picture made from another one needs it first. */
export function waitsFor(graph: CanvasGraph, ids: readonly string[]): Map<string, string[]> {
    const wanted = new Set(ids);
    const members = (id: string) => [id, ...graph.nodes.filter((node) => node.metadata?.groupId === id).map((node) => node.id)];
    const before = new Map(ids.map((id) => [id, graph.connections.filter((edge) => edge.toNodeId === id).flatMap((edge) => members(edge.fromNodeId)).filter((source) => wanted.has(source) && source !== id)]));
    // A circle would wait forever: whoever is reached from itself waits for nobody.
    const reaches = (from: string, to: string, seen = new Set<string>()): boolean => (before.get(from) ?? []).some((next) => next === to || (!seen.has(next) && reaches(next, to, seen.add(next))));
    return new Map(ids.map((id) => [id, reaches(id, id) ? [] : before.get(id)!]));
}

// ── Undo ────────────────────────────────────────────────────────────────────

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Each value the assistant changed goes back, unless it was changed again since. */
function mergeBack<T extends Record<string, unknown>>(before: T, after: T, now: T): T {
    const result: Record<string, unknown> = { ...now };
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (same(before[key], after[key]) || !same(now[key], after[key])) continue;
        if (before[key] === undefined) delete result[key];
        else result[key] = before[key];
    }
    return result as T;
}

/**
 * The canvas without one of the assistant's changes: what it added goes, what it changed or removed comes back, and everything the user
 * (or a later change) did since stays. A text the user has rewritten meanwhile stays too. Pictures made are in the Library anyway.
 */
export function undoneGraph(before: CanvasGraph, after: CanvasGraph, now: CanvasGraph): CanvasGraph {
    const was = new Map(before.nodes.map((node) => [node.id, node])), became = new Map(after.nodes.map((node) => [node.id, node])), is = new Set(now.nodes.map(({ id }) => id));
    const nodes = now.nodes.flatMap((node): CanvasNodeData[] => {
        const old = was.get(node.id), changed = became.get(node.id);
        if (!old) return !changed || (node.type === CanvasNodeType.Text && node.metadata?.content !== changed.metadata?.content) ? [node] : [];
        if (!changed || old === changed) return [node];
        const { metadata: oldMetadata = {}, ...oldRest } = old, { metadata: changedMetadata = {}, ...changedRest } = changed, { metadata = {}, ...rest } = node;
        return [{ ...mergeBack(oldRest, changedRest, rest), metadata: mergeBack(oldMetadata as Record<string, unknown>, changedMetadata as Record<string, unknown>, metadata as Record<string, unknown>) }];
    });
    // Back where they were in the order, which is also what lies over what.
    before.nodes.forEach((node, index) => { if (!became.has(node.id) && !is.has(node.id)) nodes.splice(Math.min(index, nodes.length), 0, node); });

    const byId = new Map(nodes.map((node) => [node.id, node]));
    const settled = nodes.map((node) => {
        const groupId = node.metadata?.groupId;
        return groupId && byId.get(groupId)?.type !== CanvasNodeType.Group ? { ...node, metadata: { ...node.metadata, groupId: undefined } } : node;
    });
    const wasEdge = new Set(before.connections.map(({ id }) => id)), becameEdge = new Set(after.connections.map(({ id }) => id));
    const connections: CanvasConnection[] = now.connections.filter(({ id }) => wasEdge.has(id) || !becameEdge.has(id));
    for (const edge of before.connections) {
        if (!becameEdge.has(edge.id) && !connections.some((other) => other.id === edge.id || (other.fromNodeId === edge.fromNodeId && other.toNodeId === edge.toNodeId))) connections.push(edge);
    }
    return { nodes: settled, connections: connections.filter((edge) => byId.has(edge.fromNodeId) && byId.has(edge.toNodeId)) };
}

// ── The view ────────────────────────────────────────────────────────────────

/** The view that shows the whole canvas between the page's bars, never larger than life. */
export function viewOf(nodes: readonly CanvasNodeData[], page: { width: number; height: number }): { x: number; y: number; k: number } | undefined {
    if (!nodes.length) return undefined;
    const box = bounds(nodes), top = 100, space = { width: page.width - 80, height: page.height - top - 170 };
    if (space.width < 100 || space.height < 100) return undefined;
    const wide = box.right - box.left, high = box.bottom - box.top;
    const k = Math.min(1, Math.max(0.1, Math.min(space.width / wide, space.height / high)));
    return { x: 40 + (space.width - wide * k) / 2 - box.left * k, y: top + (space.height - high * k) / 2 - box.top * k, k };
}
