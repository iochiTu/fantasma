import { renderAssetIds, type RenderRequest } from "@fantasmai/contracts";
import { ALL_FORMATS, BlobSource, Input } from "mediabunny";
import { readFile } from "../files";
import { libraryAsset } from "../local-store";
import { mixAudio } from "./audio";
import { buildRenderSchedule, type ResolvedClipAsset } from "./schedule";
import { BrowserRenderUnsupportedError, checkBrowserRenderSupport } from "./support";
import type { RenderWorkerOutgoingMessage } from "./worker";

export { BrowserRenderUnsupportedError, checkBrowserRenderSupport } from "./support";

export type BrowserRenderPhase = "preparing" | "audio" | "rendering" | "finalizing";

export type BrowserRenderProgress = {
    phase: BrowserRenderPhase;
    /** 0..1 overall completion estimate. */
    progress: number;
};

export type BrowserRenderResult = {
    blob: Blob;
    width: number;
    height: number;
    durationSec: number;
};

export class BrowserRenderCanceledError extends Error {
    constructor(message = "Render canceled") {
        super(message);
        this.name = "BrowserRenderCanceledError";
    }
}

async function resolveClipAsset(assetId: string, blob: Blob, signal: AbortSignal): Promise<ResolvedClipAsset> {
    signal.throwIfAborted();
    const meta = libraryAsset(assetId);
    if (meta?.kind === "image" || (!meta && blob.type.startsWith("image/"))) {
        if (meta?.kind === "image" && meta.data.width && meta.data.height) {
            return { kind: "image", width: meta.data.width, height: meta.data.height };
        }
        const bitmap = await createImageBitmap(blob);
        try {
            return { kind: "image", width: bitmap.width, height: bitmap.height };
        } finally {
            bitmap.close();
        }
    }

    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    try {
        const track = await input.getPrimaryVideoTrack();
        const durationFromHeader = track ? await track.getDurationFromMetadata().catch(() => null) : null;
        const durationSec = (durationFromHeader && durationFromHeader > 0 ? durationFromHeader : undefined)
            ?? (track ? await track.computeDuration().catch(() => 0) : 0)
            ?? (typeof meta?.metadata?.durationSec === "number" ? meta.metadata.durationSec : undefined);
        const [width, height] = track
            ? await Promise.all([track.getDisplayWidth(), track.getDisplayHeight()])
            : [undefined, undefined];
        return {
            kind: "video",
            durationSec: durationSec && durationSec > 0 ? durationSec : undefined,
            width: width ?? (meta?.kind === "video" ? meta.data.width : undefined),
            height: height ?? (meta?.kind === "video" ? meta.data.height : undefined),
        };
    } finally {
        input.dispose();
    }
}

/** Acquires a screen wake lock while `signal` is active, re-requesting if the tab returns to foreground. */
export async function acquireWakeLock(signal: AbortSignal): Promise<() => void> {
    let sentinel: WakeLockSentinel | null = null;
    const requestLock = async () => {
        if (signal.aborted || typeof navigator === "undefined" || !("wakeLock" in navigator) || document.visibilityState !== "visible") return;
        try {
            sentinel = await navigator.wakeLock.request("screen");
        } catch {
            // Wake lock can be denied by battery saver or permissions; rendering continues anyway.
        }
    };
    const onVisibility = () => {
        if (document.visibilityState === "visible" && !signal.aborted) void requestLock();
    };
    document.addEventListener("visibilitychange", onVisibility);
    await requestLock();
    return () => {
        document.removeEventListener("visibilitychange", onVisibility);
        void sentinel?.release().catch(() => undefined);
        sentinel = null;
    };
}

/**
 * Renders a story animatic or final video completely inside the browser:
 * 1. Loads referenced media from the local Library and resolves clip timings.
 * 2. Mixes clip audio, voice lines, and ducked music via OfflineAudioContext, leveling to -16 LUFS.
 * 3. Decodes, composites (aspect fit, Ken Burns zoom, crossfades, captions) and encodes H.264/AAC MP4 in a Web Worker.
 */
export async function renderInBrowser(
    request: RenderRequest,
    { signal, onProgress }: { signal: AbortSignal; onProgress?: (state: BrowserRenderProgress) => void },
): Promise<BrowserRenderResult> {
    const report = (phase: BrowserRenderPhase, progress: number) => onProgress?.({ phase, progress });
    report("preparing", 0.02);

    const ids = renderAssetIds(request);
    const blobs = new Map<string, Blob>();
    for (const id of ids) {
        signal.throwIfAborted();
        blobs.set(id, await readFile(id, signal));
    }

    const clipAssetIds = [...new Set(request.clips.map((clip) => clip.assetId))];
    const resolved = new Map<string, ResolvedClipAsset>();
    for (const id of clipAssetIds) {
        resolved.set(id, await resolveClipAsset(id, blobs.get(id)!, signal));
    }

    const schedule = buildRenderSchedule(request, resolved);
    if (!(await checkBrowserRenderSupport({ width: schedule.width, height: schedule.height }))) {
        throw new BrowserRenderUnsupportedError();
    }

    report("audio", 0.06);
    const mixed = await mixAudio(schedule, blobs, request, signal);
    signal.throwIfAborted();
    report("rendering", 0.15);

    const leftBuffer = mixed.channels[0].buffer as ArrayBuffer;
    const rightBuffer = mixed.channels[1].buffer as ArrayBuffer;
    const frameCount = mixed.channels[0].length;

    return new Promise<BrowserRenderResult>((resolve, reject) => {
        const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
        let settled = false;

        const finish = (cb: () => void) => {
            if (settled) return;
            settled = true;
            signal.removeEventListener("abort", onAbort);
            worker.terminate();
            cb();
        };

        const onAbort = () => {
            worker.postMessage({ type: "cancel" });
            finish(() => reject(new BrowserRenderCanceledError()));
        };
        signal.addEventListener("abort", onAbort, { once: true });
        if (signal.aborted) {
            onAbort();
            return;
        }

        worker.onmessage = (event: MessageEvent<RenderWorkerOutgoingMessage>) => {
            const msg = event.data;
            if (msg.type === "progress") {
                const ratio = msg.total > 0 ? msg.done / msg.total : 1;
                if (ratio >= 1) report("finalizing", 0.98);
                else report("rendering", 0.15 + ratio * 0.83);
                return;
            }
            if (msg.type === "done") {
                report("finalizing", 1);
                finish(() => resolve({
                    blob: new Blob([msg.buffer], { type: "video/mp4" }),
                    width: msg.width,
                    height: msg.height,
                    durationSec: Math.round(msg.durationSec * 100) / 100,
                }));
                return;
            }
            if (msg.type === "error") {
                const err = msg.name === "AbortError" ? new BrowserRenderCanceledError(msg.message) : new Error(msg.message);
                finish(() => reject(err));
            }
        };

        worker.onerror = (event) => {
            finish(() => reject(new Error(event.message || "Render worker failed")));
        };

        worker.postMessage({
            type: "start",
            schedule,
            request,
            blobs: [...blobs.entries()],
            audio: { sampleRate: mixed.sampleRate, leftBuffer, rightBuffer, frameCount },
        }, [leftBuffer, rightBuffer]);
    });
}
