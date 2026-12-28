import { SERVER_RENDER_LIMITS, type RenderRequest } from "@fantasmai/contracts";
import { renderMedia, type RenderMediaOptions, type RenderPhase, type RenderProgress, type ResolvedClipAsset } from "@fantasmai/story-render";
import RenderWorker from "@fantasmai/story-render/worker?worker";
import { readFile } from "../files";
import { libraryAsset } from "../local-store";
import { openDiskFile, type DiskFile } from "./disk-file";

export { BrowserRenderCanceledError, BrowserRenderUnsupportedError, checkBrowserRenderSupport } from "@fantasmai/story-render";

export type BrowserRenderPhase = RenderPhase;
export type BrowserRenderProgress = RenderProgress;

export type BrowserRenderResult = {
    blob: Blob;
    width: number;
    height: number;
    durationSec: number;
    /** Call it once the video is saved, or isn't wanted: a long one lies on disk until then. */
    discard(): Promise<void>;
};

/** What the Library already knows about a file, so the renderer needn't probe it. */
function describeLibraryFile(assetId: string): Partial<ResolvedClipAsset> | undefined {
    const meta = libraryAsset(assetId);
    if (!meta) return undefined;
    if (meta.kind === "image") return { kind: "image", width: meta.data.width, height: meta.data.height };
    if (meta.kind === "video") {
        const durationSec = typeof meta.metadata?.durationSec === "number" ? meta.metadata.durationSec : undefined;
        return { kind: "video", width: meta.data.width, height: meta.data.height, durationSec };
    }
    return undefined;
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

/** Where a render's files come from. */
export type RenderFiles = Pick<RenderMediaOptions, "open" | "describe">;

const libraryFiles: RenderFiles = { open: (assetId, signal) => readFile(assetId, signal), describe: describeLibraryFile };

/**
 * Renders a video in this browser (`renderMedia`), from the Library's files unless told otherwise. One of more than 5 minutes is
 * written to disk as it is made; a shorter one stays in memory, which puts the MP4's index at the front.
 */
export async function renderInBrowser(
    request: RenderRequest,
    { signal, onProgress, files = libraryFiles, ...options }: { signal: AbortSignal; onProgress?: (state: BrowserRenderProgress) => void; files?: RenderFiles } & Pick<RenderMediaOptions, "comment" | "cropX" | "framing" | "captionBottom" | "hookTitle" | "overlays">,
): Promise<BrowserRenderResult> {
    let disk: DiskFile | null = null;
    try {
        const result = await renderMedia(request, {
            ...options,
            ...files,
            createWorker: () => new RenderWorker(),
            output: async (durationSec) => {
                disk = durationSec > SERVER_RENDER_LIMITS.maxDurationSec ? await openDiskFile().catch(() => null) : null;
                return disk ? { kind: "stream", write: disk.write } : "buffer";
            },
            signal,
            onProgress,
        });
        const written = disk as DiskFile | null, blob = written ? await written.finish() : result.blob;
        if (!blob) throw new Error("The render produced no file");
        return { ...result, blob, discard: async () => { await written?.remove(); } };
    } catch (error) {
        await (disk as DiskFile | null)?.remove();
        throw error;
    }
}
