import { randomUUID } from "node:crypto";
import { createWriteStream, openAsBlob } from "node:fs";
import { basename } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { UserError } from "./library";
import { modelFiles, type Graph, type Graphics, type ModelFiles } from "./video-models";

/**
 * ComfyUI, a free program the user installs and opens, which runs AI models on their graphics card. It answers on this
 * computer only (the ports of the desktop app and of the other editions), or where FANTASMAI_COMFYUI_URL says.
 */
const PORTS = [8188, 8000, 8189, 8001];
const POLL_MS = 1_000;
/** While it loads a model of 20 GB it may not answer for a while. */
const SILENT_MS = 3 * 60_000;

export type ComfyFile = { filename: string; subfolder: string; type: string };
type Stats = { system?: { comfyui_version?: string; ram_total?: number }; devices?: { name?: string; type?: string; vram_total?: number }[] };
type History = { status?: { status_str?: string; messages?: [string, Record<string, unknown>][] }; outputs?: Record<string, Record<string, unknown>> };
type Queue = Record<"queue_running" | "queue_pending", unknown[][] | undefined>;

export function comfyAddresses(given = process.env.FANTASMAI_COMFYUI_URL): string[] {
    if (!given?.trim()) return PORTS.map((port) => `http://127.0.0.1:${port}`);
    const url = URL.canParse(given.trim()) ? new URL(given.trim()) : undefined;
    if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) throw new UserError("FANTASMAI_COMFYUI_URL isn't an address like http://127.0.0.1:8188.");
    return [`${url.origin}${url.pathname.replace(/\/+$/, "")}`];
}

/** Why ComfyUI won't start on a graph, in one line. */
export function refusal(answer: { error?: { message?: string }; node_errors?: Record<string, { class_type?: string; errors?: { message?: string; details?: string }[] }> }): string {
    const problems = Object.values(answer.node_errors ?? {}).flatMap(({ class_type, errors = [] }) => errors.map(({ message, details }) => `${class_type}: ${message ?? ""}${details ? ` (${details})` : ""}`));
    return [answer.error?.message, ...problems.slice(0, 3)].filter(Boolean).join("; ").slice(0, 600) || "no reason was given";
}

/** What went wrong while it worked. */
export function failure({ status }: History): string {
    const messages = status?.messages ?? [], error = messages.find(([name]) => name === "execution_error")?.[1];
    if (messages.some(([name]) => name === "execution_interrupted")) return "It was stopped in ComfyUI.";
    const text = `${error?.exception_type ?? ""} ${error?.exception_message ?? ""}`.trim();
    if (/out ?of ?memory|allocat/i.test(text)) return "The graphics card ran out of memory. Close other programs that use it (games, other AI programs), or ask for less: a clip with size \"draft\" or shorter, a picture with fewer pictures to follow.";
    return `ComfyUI stopped with an error${error?.node_type ? ` in ${error.node_type}` : ""}: ${text.slice(0, 400) || "no reason was given"}`;
}

const MADE = { video: /\.(mp4|webm|mov|mkv)$/i, picture: /\.(png|jpe?g|webp)$/i };
export type MadeKind = keyof typeof MADE;

/** The video or picture among what a graph saved. ComfyUI lists it under different names from version to version. */
export function savedFile(history: History, kind: MadeKind = "video"): ComfyFile | undefined {
    return Object.values(history.outputs ?? {}).flatMap((output) => Object.values(output)).flatMap((value) => Array.isArray(value) ? value as Partial<ComfyFile>[] : [])
        .filter((item): item is ComfyFile => typeof item?.filename === "string" && MADE[kind].test(item.filename)).map(({ filename, subfolder = "", type = "output" }) => ({ filename, subfolder, type }))[0];
}

export class Comfy {
    private constructor(readonly url: string, private readonly stats: Stats) {}

    /** The one that is open now. */
    static async find(addresses = comfyAddresses()): Promise<Comfy | undefined> {
        const found = await Promise.all(addresses.map(async (url) => {
            const stats = await fetch(`${url}/system_stats`, { signal: AbortSignal.timeout(3_000), redirect: "error" }).then((answer) => answer.ok ? answer.json() as Promise<Stats> : undefined).catch(() => undefined);
            // Other programs use these ports too.
            return stats?.system && Array.isArray(stats.devices) ? new Comfy(url, stats) : undefined;
        }));
        return found.find(Boolean);
    }

    get version() { return this.stats.system?.comfyui_version; }

    /** The card ComfyUI works on, which may not be the one the system names, or not be used at all. */
    get graphics(): Graphics | "processor" | undefined {
        const device = this.stats.devices?.[0];
        if (!device?.type) return undefined;
        if (device.type === "cpu") return "processor";
        if (device.type === "mps") return { name: "Apple", memoryGb: Math.round((device.vram_total ?? 0) / 1024 ** 3), maker: "apple", shared: true };
        // "cuda:0 NVIDIA GeForce RTX 4090 : cudaMallocAsync"
        const name = (device.name ?? "").replace(/^\w+:\d+\s*/, "").replace(/\s*:\s*\w+$/, "").trim() || "graphics card";
        return { name, memoryGb: Math.round((device.vram_total ?? 0) / 1024 ** 3), maker: /amd|radeon/i.test(name) ? "amd" : device.type === "cuda" ? "nvidia" : "other" };
    }

    private async json<Answer>(path: string, init: RequestInit = {}): Promise<Answer> {
        const answer = await fetch(`${this.url}${path}`, { signal: AbortSignal.timeout(30_000), ...init });
        if (!answer.ok) throw new Error(`ComfyUI answered ${path} with ${answer.status}`);
        return answer.json() as Promise<Answer>;
    }
    private post = (path: string, body: unknown) => fetch(`${this.url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });

    async models(files: ModelFiles) {
        const folders = ["diffusion_models", "text_encoders", "vae", "loras"] as const;
        const listed = await Promise.all(folders.map(async (folder) => [folder, await this.json<string[]>(`/models/${folder}`).catch(() => [])] as const));
        return modelFiles(files, Object.fromEntries(listed));
    }

    /** Puts a picture in ComfyUI's input folder; answers what a graph calls it. */
    async upload(path: string, contentType: string): Promise<string> {
        const form = new FormData();
        form.set("image", await openAsBlob(path, { type: contentType }), basename(path));
        form.set("subfolder", "fantasmai");
        const answer = await fetch(`${this.url}/upload/image`, { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
        if (!answer.ok) throw new UserError(`ComfyUI didn't take the picture (error ${answer.status}).`);
        const { name, subfolder } = await answer.json() as { name: string; subfolder?: string };
        return subfolder ? `${subfolder}/${name}` : name;
    }

    /** Has a graph made and waits for it, however long it takes. */
    async run(graph: Graph, { signal, onProgress, kind = "video", pollMs = POLL_MS }: { signal: AbortSignal; onProgress(progress: number): void; kind?: MadeKind; pollMs?: number }): Promise<ComfyFile> {
        signal.throwIfAborted();
        const client = randomUUID(), stopWatching = this.watch(client, onProgress);
        try {
            const queued = await this.post("/prompt", { prompt: graph, client_id: client });
            const answer = await queued.json().catch(() => ({})) as { prompt_id?: string } & Parameters<typeof refusal>[0];
            if (!queued.ok || !answer.prompt_id) throw new UserError(`ComfyUI didn't accept this: ${refusal(answer)}. Updating ComfyUI often helps.`);
            const id = answer.prompt_id;
            let heard = Date.now(), gone = 0;
            for (;;) {
                await new Promise((resolve) => setTimeout(resolve, pollMs));
                if (signal.aborted) { await this.cancel(id).catch(() => undefined); throw signal.reason; }
                try {
                    const history = (await this.json<Record<string, History>>(`/history/${id}`))[id];
                    if (history) {
                        if (history.status?.status_str === "error") throw new UserError(failure(history));
                        const file = savedFile(history, kind);
                        if (!file) throw new UserError(`ComfyUI finished without a ${kind}.`);
                        return file;
                    }
                    gone = await this.place(id) ? 0 : gone + 1;
                    heard = Date.now();
                } catch (error) {
                    if (error instanceof UserError) throw error;
                    if (Date.now() - heard > SILENT_MS) throw new UserError("ComfyUI doesn't answer any more. Is it still open? Open it again, then try again.");
                }
                // Between two questions a job may move from the queue to the history, so once isn't enough.
                if (gone > 3) throw new UserError("ComfyUI no longer knows this job: it was removed there, or ComfyUI was started again. Try again.");
            }
        } finally {
            stopWatching();
        }
    }

    private async place(id: string): Promise<"running" | "waiting" | undefined> {
        const queue = await this.json<Queue>("/queue"), has = (jobs: unknown[][] = []) => jobs.some((job) => job[1] === id);
        return has(queue.queue_running) ? "running" : has(queue.queue_pending) ? "waiting" : undefined;
    }

    /** Only this one: older versions stop whatever is running, which may be the user's own work. */
    private async cancel(id: string): Promise<void> {
        await this.post("/queue", { delete: [id] });
        if (await this.place(id) === "running") await this.post("/interrupt", { prompt_id: id });
    }

    /** How far the picture is; nothing depends on hearing it. */
    private watch(client: string, onProgress: (progress: number) => void): () => void {
        try {
            const socket = new WebSocket(`${this.url.replace(/^http/, "ws")}/ws?clientId=${client}`);
            socket.onerror = () => undefined;
            socket.onmessage = ({ data }) => {
                if (typeof data !== "string") return;
                try {
                    const { type, data: said } = JSON.parse(data) as { type: string; data: { node?: string; value?: number; max?: number; nodes?: Record<string, { value?: number; max?: number }> } };
                    const at = type === "progress" && said.node === "made" ? said : type === "progress_state" ? said.nodes?.made : undefined;
                    if (at?.max && at.value !== undefined) onProgress(0.05 + (0.85 * at.value) / at.max);
                } catch { /* not for us */ }
            };
            return () => { try { socket.close(); } catch { /* already gone */ } };
        } catch {
            return () => undefined;
        }
    }

    async save({ filename, subfolder, type }: ComfyFile, path: string, signal?: AbortSignal): Promise<void> {
        const answer = await fetch(`${this.url}/view?${new URLSearchParams({ filename, subfolder, type })}`, { signal });
        if (!answer.ok || !answer.body) throw new UserError(`The file couldn't be read from ComfyUI (error ${answer.status}).`);
        await pipeline(Readable.fromWeb(answer.body as ReadableStream), createWriteStream(path), { signal });
    }
}
