import { renderAssetIds, type Asset, type RenderRequest } from "@fantasmai/contracts";
import type {
    RenderHostErrorCode, RenderHostEvent, RenderHostFile, RenderPhase,
} from "@fantasmai/story-render/host-protocol";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { Directory, File as LocalFile, Paths } from "expo-file-system";
import { AppState } from "react-native";
import { localCopy } from "../media";
import { base64ByteLength, base64ToBytes } from "./base64";
import { onRenderHostEvent, requestRenderHost, sendToRenderHost } from "./host";

/** Why a render on the phone failed: the engine's codes, plus `download` (a file couldn't be fetched) and `background`. */
export type DeviceRenderErrorCode = RenderHostErrorCode | "download" | "background";

export class DeviceRenderError extends Error {
    constructor(readonly code: DeviceRenderErrorCode, message?: string) {
        super(message ?? code);
        this.name = "DeviceRenderError";
    }
}

export type DeviceRenderProgress = { phase: RenderPhase | "downloading"; progress: number };

export type DeviceRenderResult = {
    file: LocalFile;
    width: number;
    height: number;
    durationSec: number;
    bytes: number;
    /** Seconds spent mixing sound, and rendering the picture (as the page measured them). */
    soundSec: number;
    videoSec: number;
    /** Seconds the app spent decoding and saving the video's pieces. */
    saveSec: number;
};

/** Where the phone keeps the videos it renders. */
export function deviceRendersFolder(): Directory {
    const folder = new Directory(Paths.document, "renders");
    if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
    return folder;
}

/** Saves `chunk` events for named files; `output` is the render itself. */
type ChunkSink = (file: string) => LocalFile;

/**
 * Runs one job on the render page (`start`, or the check screen's `makeTestStory`) until `until` says it's done, saving
 * every `chunk` at its position in the file `sink` names, in the order they came, and answering each with `written`.
 */
export function runRenderHostJob<T>(
    start: () => void,
    { sink, until, signal, onProgress }: {
        sink: ChunkSink;
        until: (event: RenderHostEvent) => T | undefined;
        signal?: AbortSignal;
        onProgress?: (state: DeviceRenderProgress) => void;
    },
): Promise<{ value: T; saveSec: number }> {
    return new Promise((resolve, reject) => {
        // Each named file, and where its written bytes end; handles only for writes before that end.
        const targets = new Map<string, { file: LocalFile; end: number }>();
        const handles = new Map<string, ReturnType<LocalFile["open"]>>();
        let saveMs = 0;
        let settled = false;
        let queue = Promise.resolve();

        const closeAll = () => {
            for (const handle of handles.values()) {
                try { handle.close(); } catch { /* already closed */ }
            }
            handles.clear();
        };
        const finish = (fn: () => void) => {
            if (settled) return;
            settled = true;
            unsubscribe();
            signal?.removeEventListener("abort", onAbort);
            closeAll();
            fn();
        };
        const onAbort = () => {
            try { sendToRenderHost({ type: "cancel" }); } catch { /* engine gone */ }
            const reason = signal?.reason;
            finish(() => reject(reason instanceof DeviceRenderError ? reason : new DeviceRenderError("canceled")));
        };

        const save = async (file: string, position: number, base64: string) => {
            const started = Date.now();
            let target = targets.get(file);
            if (!target) {
                target = { file: sink(file), end: 0 };
                target.file.create({ intermediates: true, overwrite: true });
                targets.set(file, target);
            }
            if (position === target.end) {
                // Nearly every piece continues the file: the file system decodes it natively, in a few milliseconds
                // (decoding 2 MiB in JavaScript took 0.3–0.5 s, most of the time a render spent saving).
                await target.file.write(base64, { encoding: "base64", append: true });
                target.end += base64ByteLength(base64);
            } else {
                // The muxer goes back to fill in a header (a few bytes) once it knows its size: write it in place.
                let handle = handles.get(file);
                if (!handle) {
                    handle = target.file.open();
                    handles.set(file, handle);
                }
                const bytes = base64ToBytes(base64);
                handle.offset = position;
                await handle.writeBytes(bytes);
                target.end = Math.max(target.end, position + bytes.length);
            }
            saveMs += Date.now() - started;
        };

        const unsubscribe = onRenderHostEvent((event) => {
            if (settled) return;
            if (event.type === "chunk") {
                queue = queue.then(() => save(event.file, event.position, event.base64)).then(
                    () => { if (!settled) sendToRenderHost({ type: "written" }); },
                    (error: unknown) => {
                        try { sendToRenderHost({ type: "cancel" }); } catch { /* engine gone */ }
                        finish(() => reject(new DeviceRenderError("failed", error instanceof Error ? error.message : String(error))));
                    },
                );
                return;
            }
            if (event.type === "progress") {
                onProgress?.({ phase: event.phase, progress: event.progress });
                return;
            }
            if (event.type === "error") {
                finish(() => reject(new DeviceRenderError(event.code, event.message)));
                return;
            }
            const value = until(event);
            if (value !== undefined) {
                // The last piece is saved before the job counts as done.
                void queue.then(() => finish(() => resolve({ value, saveSec: saveMs / 1000 })));
            }
        });

        if (signal?.aborted) {
            onAbort();
            return;
        }
        signal?.addEventListener("abort", onAbort, { once: true });
        try {
            start();
        } catch (error) {
            finish(() => reject(error));
        }
    });
}

/**
 * Renders on the phone from local files: `files` maps each of the request's asset ids to a file in the cache folder.
 * Writes the video to `output`, keeps the screen on, and stops if the app leaves the foreground (iOS suspends the
 * engine there).
 */
export async function renderFilesOnDevice(
    request: RenderRequest,
    files: Record<string, RenderHostFile>,
    output: LocalFile,
    { signal, onProgress }: { signal?: AbortSignal; onProgress?: (state: DeviceRenderProgress) => void } = {},
): Promise<DeviceRenderResult> {
    await requestRenderHost();
    const controller = new AbortController();
    const forward = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", forward, { once: true });
    if (signal?.aborted) forward();
    const appState = AppState.addEventListener("change", (state) => {
        if (state === "background") controller.abort(new DeviceRenderError("background"));
    });
    const keepAwakeTag = `device-render-${output.name}`;
    await activateKeepAwakeAsync(keepAwakeTag).catch(() => undefined);
    try {
        const { value, saveSec } = await runRenderHostJob(
            () => sendToRenderHost({ type: "start", request, files }),
            {
                sink: (name) => {
                    if (name !== "output") throw new Error(`Unexpected file ${name}`);
                    return output;
                },
                until: (event) => (event.type === "done" ? event : undefined),
                signal: controller.signal,
                onProgress,
            },
        );
        return {
            file: output,
            width: value.width,
            height: value.height,
            durationSec: value.durationSec,
            bytes: output.size ?? 0,
            soundSec: value.soundSec,
            videoSec: value.videoSec,
            saveSec,
        };
    } catch (error) {
        try { if (output.exists) output.delete(); } catch { /* best effort */ }
        throw error;
    } finally {
        signal?.removeEventListener("abort", forward);
        appState.remove();
        deactivateKeepAwake(keepAwakeTag);
    }
}

/**
 * Renders a request of the user's server files on the phone: downloads each file (reusing copies already in the
 * cache), then renders into `renders/<id>.mp4` in the app's documents folder.
 */
export async function renderOnDevice(
    id: string,
    request: RenderRequest,
    assets: ReadonlyMap<string, Asset>,
    { signal, onProgress }: { signal?: AbortSignal; onProgress?: (state: DeviceRenderProgress) => void } = {},
): Promise<DeviceRenderResult> {
    const ids = renderAssetIds(request);
    const files: Record<string, RenderHostFile> = {};
    let done = 0;
    for (const assetId of ids) {
        signal?.throwIfAborted();
        const asset = assets.get(assetId);
        if (!asset) throw new DeviceRenderError("download", `Missing file ${assetId}`);
        const local = await localCopy(asset).catch(() => {
            throw new DeviceRenderError("download", `Could not download ${assetId}`);
        });
        files[assetId] = { uri: local.uri, contentType: asset.contentType };
        onProgress?.({ phase: "downloading", progress: ++done / ids.length });
    }
    const output = new LocalFile(deviceRendersFolder(), `${id}.mp4`);
    return renderFilesOnDevice(request, files, output, { signal, onProgress });
}
