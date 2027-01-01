import {
    appProjectId, type AppCommandInput, type CanvasEdit,
} from "@fantasmai/contracts";
import { nodeGenerate, nodeStop } from "@infinite-canvas/plugin-sdk/builtin";
import type { CanvasGraph, CanvasNodeData } from "@infinite-canvas/shared/canvas/schema/canvas";
import { toCanvasAssetInput } from "@workbench/lib/asset-utils";
import { buildGenerationConfig } from "@workbench/lib/canvas/canvas-generation-helpers";
import { audioMetadata, imageMetadata, videoMetadata } from "@workbench/lib/canvas/canvas-node-factory";
import { fitNodeSize, nodeSizeFromRatio } from "@workbench/lib/canvas/canvas-node-size";
import { CanvasSession } from "@workbench/lib/canvas/canvas-session";
import { createProject, deleteProjects } from "@workbench/lib/canvas/project-actions";
import { t } from "@workbench/lib/i18n";
import { parseVideoResolution } from "@workbench/lib/media-size";
import { executeCommand } from "@workbench/lib/plugins/commands";
import { workspaceBinding } from "@workbench/lib/plugins/registry";
import { useCanvasStore } from "@workbench/stores/canvas/use-canvas-store";
import { useAgentStore } from "@workbench/stores/use-agent-store";
import { flushAssetWrites, useAssetStore, type Asset } from "@workbench/stores/use-asset-store";
import { decodeGroupModel, encodeGroupModel, useConfigStore } from "@workbench/stores/use-config-store";
import { NODE_DEFAULT_SIZE } from "@infinite-canvas/shared/canvas/schema/node-specs";
import { CLOUD_GROUP_ID, catalogEntry, workbenchCapability } from "../channels";
import { localEntryNamed } from "../this-computer/state";
import { closestAspectRatio } from "../generation-options";
import { generationCredits } from "../generation-options";
import { whenFilesLoaded } from "../stories/local-store";
import { boardEdits, boardProblems, isMaking, isToMake, promptOf, readBoard, toRun, undoneGraph, viewOf, waitsFor, type BoardFile } from "./board";
import { madeFor } from "./commands";
import { libraryFile } from "./library";
import { pause, showMaking, whileBusy } from "./making";
import { drawBoard } from "./picture";
import { CommandProblem } from "./problem";
import { setActivity } from "./state";
import type { Work } from "./work";

/** Assistants working on the canvases of this browser. What becomes of a canvas is worked out in board.ts. */

/** How long the user has to open the canvas when they are busy on another page: less than the tool waits. */
const OPEN_WAIT_MS = 38_000;
const FILE_SIZE = 340;
/** Pages people work on: an assistant doesn't take them away from these. */
const AT_WORK = /^\/($|(create|made|shorts|stories|clipping|transcripts|extensions)(\/|$))/;

// ── Canvases ────────────────────────────────────────────────────────────────

const canvasId = (id: string) => appProjectId("canvas", id);

export async function canvasesLoaded(signal: AbortSignal) {
    while (!useCanvasStore.getState().hydrated) await pause(100, signal);
}

/** Reads again what other tabs may have changed: each tab keeps its own copy of the canvases and of Assets. Before this one takes over. */
export async function catchUp() {
    const open = useAgentStore.getState().canvasContext?.session.projectId;
    const before = open ? useCanvasStore.getState().openProject(open) : undefined;
    await useCanvasStore.getState().load();
    const now = open ? useCanvasStore.getState().openProject(open) : undefined;
    // The open page shows its own copy until it is opened again.
    if (before && now && before.updatedAt !== now.updatedAt) useCanvasStore.getState().applyRemoteUpdate(open!);
    await whenFilesLoaded();
    for (let tries = 0, changed = true; changed && tries < 3; tries += 1) {
        await flushAssetWrites();
        const kept = useAssetStore.getState().assets;
        let seen = 0;
        const unsubscribe = useAssetStore.subscribe(({ assets }) => { if (assets !== kept) seen += 1; });
        try { await useAssetStore.persist.rehydrate(); } finally { unsubscribe(); }
        // More than the reading itself: a file was saved meanwhile.
        changed = seen > 1;
    }
}

/** The canvas's own page, while it is open in this tab. */
function openSession(id: string): CanvasSession | undefined {
    const session = useAgentStore.getState().canvasContext?.session;
    return session?.projectId === id && !session.signal.aborted ? session : undefined;
}

function projectOf(id: string) {
    const store = useCanvasStore.getState();
    const project = store.projectDeletions[id] ? undefined : store.openProject(id);
    if (!project) throw new CommandProblem("no_such_project", "id");
    return project;
}

const graphOf = (id: string): CanvasGraph => {
    const { nodes, connections } = openSession(id)?.getSnapshot() ?? projectOf(id);
    return { nodes: nodes as CanvasNodeData[], connections: connections as CanvasGraph["connections"] };
};

/** The views `change` chose, by canvas. */
const shown = new Map<string, { x: number; y: number; k: number }>();

/** Changes a canvas in one step of its history: through its page if that is open, else on its own. */
async function change(id: string, kind: "agent" | "ui", update: (graph: CanvasGraph) => CanvasGraph): Promise<{ before: CanvasGraph; after: CanvasGraph }> {
    const project = projectOf(id), open = openSession(id);
    const session = open ?? new CanvasSession({ project, store: useCanvasStore.getState() });
    try {
        const { nodes, connections, viewport } = session.getSnapshot(), before = { nodes, connections } as CanvasGraph, graph = update(before);
        // An empty canvas shows what the assistant puts on it, and goes on doing so until the user moves the view.
        const last = shown.get(id), follow = kind === "agent" && (!nodes.length || (last && last.x === viewport.x && last.y === viewport.y && last.k === viewport.k));
        const view = follow ? viewOf(graph.nodes, { width: window.innerWidth, height: window.innerHeight }) : undefined;
        if (view) shown.set(id, view);
        const now = session.transact([{ type: "replace_graph", graph }], { source: { kind }, ...(view ? { viewport: view } : {}) });
        await session.flush();
        return { before, after: { nodes: now.nodes, connections: now.connections } as CanvasGraph };
    } finally {
        if (!open) await session.close();
    }
}

// ── Prices ──────────────────────────────────────────────────────────────────

const kindOf = (node: CanvasNodeData) => node.type as "image" | "video" | "audio";

/** The settings an item is made with, and its model among ours. */
function entryFor(node: Pick<CanvasNodeData, "type" | "metadata">, kind: "image" | "video" | "audio") {
    const config = buildGenerationConfig(useConfigStore.getState().config, node as CanvasNodeData, kind), selected = decodeGroupModel(config.model);
    const entry = selected?.groupId === CLOUD_GROUP_ID ? catalogEntry(selected.model) : localEntryNamed(config.model);
    return { config, entry: entry && workbenchCapability(entry) === kind ? entry : undefined };
}

/** The credits an item would use, as models.ts will ask for it. Null when its model can't be priced (or there is none). */
function creditsOf(node: CanvasNodeData, graph: CanvasGraph): number | null {
    const { config, entry } = entryFor(node, kindOf(node));
    if (!entry) return null;
    if (node.type === "image") return generationCredits(entry, { kind: "image", count: Number(config.count) || 1 });
    if (node.type === "video") return generationCredits(entry, { kind: "video", seconds: config.videoSeconds, resolution: `${parseVideoResolution(config.vquality)}p` });
    // Texts connected to a line are read too, after a short label.
    const sources = new Set(graph.connections.filter((edge) => edge.toNodeId === node.id).map(({ fromNodeId }) => fromNodeId));
    const texts = graph.nodes.filter((item) => item.type === "text" && (sources.has(item.id) || sources.has(item.metadata?.groupId ?? ""))).map(({ metadata }) => `\n\n${"-".repeat(20)}${metadata?.content ?? ""}`);
    return generationCredits(entry, { kind: "audio", text: [promptOf(node), ...texts].join("") });
}

const toMake = (graph: CanvasGraph) => graph.nodes.filter((node) => isToMake(node) && !queued.has(node.id));
const waitingPrice = (graph: CanvasGraph) => {
    const waiting = toMake(graph);
    return waiting.length ? { toMake: waiting.length, credits: waiting.reduce((sum, node) => sum + (creditsOf(node, graph) ?? 0), 0) } : { toMake: 0 };
};

// ── Files ───────────────────────────────────────────────────────────────────

function boardFile(asset: Asset): BoardFile {
    const item = toCanvasAssetInput(asset);
    if (item.kind === "text") return { type: "text", title: item.title, width: NODE_DEFAULT_SIZE.text.width, height: NODE_DEFAULT_SIZE.text.height, metadata: { content: item.content, status: "success", fontSize: 14 } };
    if (item.kind === "audio") return { type: "audio", title: item.title, width: NODE_DEFAULT_SIZE.audio.width, height: NODE_DEFAULT_SIZE.audio.height, metadata: audioMetadata(item as never) };
    const size = fitNodeSize(item.width || 640, item.height || 360, FILE_SIZE, FILE_SIZE);
    return { type: item.kind, title: item.title, ...size, metadata: item.kind === "image" ? imageMetadata(item as never) : videoMetadata(item as never) };
}

/** The files the edits name, brought to this browser's Library if they are in the account. */
async function filesOf(edits: readonly CanvasEdit[], signal: AbortSignal): Promise<Map<string, BoardFile>> {
    const files = new Map<string, BoardFile>();
    for (const [index, edit] of edits.entries()) if (edit.do === "add_file" && edit.file && !files.has(edit.file)) files.set(edit.file, boardFile(await libraryFile(edit.file, `edits.${index}.file`, signal)));
    return files;
}

// ── Making ──────────────────────────────────────────────────────────────────

/** Items asked for that are being made or wait for another one, by item id. */
const queued = new Map<string, { projectId: string; stopped: boolean }>();
export const canvasesBusy = () => queued.size > 0;

const show = () => showMaking("canvases", queued.size);

/** After this long without a click, a key or a scroll here, the user is only looking: usually at the chat beside it. */
const STILL_MS = 30_000;
let touchedAt = Date.now();
for (const type of ["pointerdown", "keydown", "wheel"]) window.addEventListener(type, () => { touchedAt = Date.now(); }, { capture: true, passive: true });

/** Whether opening the canvas would take the user away from something. */
function userIsWorking(id: string): boolean {
    if (AT_WORK.test(location.pathname)) return true;
    const open = useAgentStore.getState().canvasContext;
    if (!open || open.snapshot.projectId === id) return false;
    return open.snapshot.nodes.some((node) => node.metadata?.status === "loading") || (!document.hidden && Date.now() - touchedAt < STILL_MS);
}

async function openCanvas(id: string) {
    const { router } = await import("../../router");
    await router.navigate(`/canvas/${encodeURIComponent(id)}`);
}

/** Generating happens on the canvas's page: opens it, or asks the user to when they are busy elsewhere. */
async function pageOf(id: string, title: string, from: string, signal: AbortSignal): Promise<CanvasSession> {
    if (!openSession(id)) {
        if (userIsWorking(id)) setActivity({ wantsOpen: { projectId: canvasId(id), title, from } });
        else await openCanvas(id);
    }
    try {
        for (const until = Date.now() + OPEN_WAIT_MS; ;) {
            const session = openSession(id);
            if (session) return session;
            if (Date.now() > until) throw new CommandProblem("user_is_working");
            await pause(200, signal);
        }
    } finally { setActivity({ wantsOpen: undefined }); }
}

const scopeOf = (session: CanvasSession) => Object.freeze({ ...workspaceBinding, kind: "project" as const, projectId: session.projectId, signal: session.signal });

/** Starts items, each once what it is made from is there. One whose picture to work from failed isn't started: it would come out wrong. */
function start(session: CanvasSession, graph: CanvasGraph, nodes: readonly CanvasNodeData[], commandId: string) {
    const { projectId } = session, before = waitsFor(graph, nodes.map(({ id }) => id)), results = new Map<string, Promise<boolean>>();
    const make = (id: string): Promise<boolean> => {
        const known = results.get(id);
        if (known) return known;
        const mine = { projectId, stopped: false };
        queued.set(id, mine);
        const result = (async () => {
            try {
                const ready = await Promise.all(before.get(id)!.map(make));
                if (ready.includes(false) || mine.stopped || session.signal.aborted) return false;
                const node = session.getSnapshot().nodes.find((item) => item.id === id) as CanvasNodeData | undefined;
                if (!node || isMaking(node)) return false;
                const done = madeFor(projectId, id, commandId);
                try { await executeCommand(nodeGenerate, { nodeId: id, mode: kindOf(node), prompt: promptOf(node) }, { scope: scopeOf(session), session, source: { kind: "agent" } }); } finally { done(); }
                return !session.signal.aborted && session.getSnapshot().nodes.find((item) => item.id === id)?.metadata?.status === "success";
            } catch (error) {
                // The item itself says what went wrong.
                console.warn("[assistants] an item wasn't made", id, error);
                return false;
            } finally {
                if (queued.get(id) === mine) queued.delete(id);
                show();
            }
        })();
        results.set(id, result);
        return result;
    };
    for (const { id } of nodes) void make(id);
    show();
}

/** Stops everything being made on canvases for assistants. */
export async function stopCanvases() {
    const items = [...queued];
    for (const [, item] of items) item.stopped = true;
    queued.clear();
    show();
    for (const [nodeId, { projectId }] of items) {
        const session = openSession(projectId);
        if (!session) continue;
        await executeCommand(nodeStop, { nodeId }, { scope: scopeOf(session), session, source: { kind: "ui" } }).catch(() => undefined);
    }
}

// ── The commands ────────────────────────────────────────────────────────────

const summary = (id: string, title: string, graph: CanvasGraph) => ({ id: canvasId(id), title, items: graph.nodes.length });

export function listCanvases() {
    const { projects, projectDeletions } = useCanvasStore.getState();
    return projects.filter((project) => !projectDeletions[project.id]).map((project) => ({ id: canvasId(project.id), kind: "canvas", title: project.title, items: project.nodes.length, updatedAt: project.updatedAt }));
}

export async function createCanvas(title: string, { remember }: Work) {
    const id = await createProject(title);
    // Undone, it goes, unless something is on it by now.
    remember({ projectId: canvasId(id), title, created: true, undo: async () => {
        if (!useCanvasStore.getState().openProject(id) || graphOf(id).nodes.length) return;
        if (openSession(id)) await (await import("../../router")).router.navigate("/canvas");
        await deleteProjects([id]);
    } });
    return { id: canvasId(id), kind: "canvas", title, items: 0 };
}

export async function readCanvas(id: string, { ids, waitSeconds }: AppCommandInput<"read_app_project">, signal: AbortSignal) {
    const busy = () => graphOf(id).nodes.filter((node) => isMaking(node) || queued.has(node.id)).length;
    await whileBusy(() => busy() > 0, waitSeconds, signal);
    const graph = graphOf(id);
    const items = readBoard(graph, { ids, creditsOf: (node) => creditsOf(node, graph), modelId: (model) => decodeGroupModel(model)?.model ?? model })
        .map((item) => (queued.has(item.id) ? { ...item, state: "making" as const, credits: undefined } : item));
    return { ...summary(id, projectOf(id).title, graph), making: busy(), ...waitingPrice(graph), contents: items };
}

export async function viewCanvas(id: string, ids: readonly string[] | undefined, signal: AbortSignal) {
    const graph = graphOf(id), { title } = projectOf(id);
    for (const [index, item] of (ids ?? []).entries()) if (!graph.nodes.some((node) => node.id === item)) throw new CommandProblem("no_such_item", `ids.${index}`);
    const picture = await drawBoard(graph, ids, signal);
    return { result: summary(id, title, graph), ...(picture ? { picture: { data: picture.data, label: `Canvas "${title.slice(0, 200)}"` } } : {}) };
}

export async function editCanvas(id: string, edits: readonly CanvasEdit[], { signal, remember }: Work) {
    const { title } = projectOf(id), files = await filesOf(edits, signal);
    signal.throwIfAborted();
    let ids: Record<string, string> = {};
    const graphs = await change(id, "agent", (graph) => {
        const done = boardEdits(graph, edits, {
            newId: () => crypto.randomUUID(), files, groupTitle: NODE_DEFAULT_SIZE.group.title,
            model: (kind, modelId) => {
                const entry = catalogEntry(modelId);
                return entry && workbenchCapability(entry) === kind ? encodeGroupModel(CLOUD_GROUP_ID, entry.id) : undefined;
            },
            shapeOf: (shape, kind, model) => {
                const ratios = entryFor({ type: kind, metadata: { model } }, kind).entry?.aspectRatios, nearest = ratios?.length ? closestAspectRatio([shape], ratios) : shape;
                const size = nodeSizeFromRatio(nearest, NODE_DEFAULT_SIZE[kind].width, NODE_DEFAULT_SIZE[kind].height);
                return size && { shape: nearest, ...size };
            },
        });
        ids = done.ids;
        return done.graph;
    });
    remember({ projectId: canvasId(id), title, undo: async () => {
        if (useCanvasStore.getState().openProject(id)) await change(id, "ui", (now) => undoneGraph(graphs.before, graphs.after, now));
    } });
    const problems = boardProblems(graphs.before, graphs.after);
    return { ...summary(id, title, graphs.after), ...(Object.keys(ids).length ? { ids } : {}), ...(problems.length ? { problems } : {}), ...waitingPrice(graphs.after) };
}

export async function runCanvas(id: string, input: AppCommandInput<"run_app_project">, { command, signal }: Work) {
    const graph = graphOf(id), { title } = projectOf(id);
    if (input.ids?.some((item) => queued.has(item))) throw new CommandProblem("already_running", "ids");
    const free = { ...graph, nodes: graph.nodes.filter((node) => !queued.has(node.id)) };
    if (!input.ids && !free.nodes.some(isToMake) && queued.size) throw new CommandProblem("already_running");
    const nodes = toRun(input.ids ? graph : free, input.ids);
    const prices = nodes.map((node) => creditsOf(node, graph));
    const unknown = prices.indexOf(null);
    if (unknown >= 0) throw new CommandProblem("no_such_model", nodes[unknown]!.id.slice(0, 100));
    const credits = prices.reduce<number>((sum, price) => sum + price!, 0);
    if (input.maxCredits === undefined || credits > input.maxCredits) return { id: input.id, title, status: "needs_ok", credits, toMake: nodes.length };
    const session = await pageOf(id, title, command.from, signal);
    signal.throwIfAborted();
    start(session, graphOf(id), nodes, command.id);
    return { id: input.id, title, status: "started", credits, making: nodes.length };
}
