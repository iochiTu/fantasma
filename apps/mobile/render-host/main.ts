/**
 * The phone app's render page: runs the shared story renderer (`@fantasmai/story-render`) inside a hidden WebView, so
 * the phone renders with its own browser engine (WebKit on iPhone, Chromium on Android). The app sends commands
 * through `window.__fantasmaiRenderHost` and hears back through `ReactNativeWebView.postMessage`
 * (`RenderHostCommand` / `RenderHostEvent`). Built into one file, `assets/render-host.html`, by `pnpm build:render-host`.
 */
import {
    BrowserRenderCanceledError, BrowserRenderUnsupportedError, checkBrowserRenderSupport, pickAvcCodec, renderMedia,
} from "@fantasmai/story-render";
import {
    RENDER_HOST_CHUNK_SIZE, RENDER_HOST_RECEIVE, RENDER_HOST_UNSAVED_CHUNKS, type RenderHostCommand, type RenderHostErrorCode,
    type RenderHostEvent, type RenderHostFile,
} from "@fantasmai/story-render/host-protocol";
import { TEST_FILE_EXTENSIONS, makeTestStory } from "@fantasmai/story-render/test-media";
import RenderWorker from "@fantasmai/story-render/worker?worker&inline";

type HostWindow = Window & {
    ReactNativeWebView?: { postMessage(message: string): void };
    [RENDER_HOST_RECEIVE]?: (command: RenderHostCommand) => void;
};
const host = window as HostWindow;

function emit(event: RenderHostEvent) {
    host.ReactNativeWebView?.postMessage(JSON.stringify(event));
}

class InputError extends Error {
    constructor(assetId: string) {
        super(`Could not read the file for ${assetId}`);
        this.name = "InputError";
    }
}

let job: AbortController | null = null;
/** Pieces sent and not yet answered with `written`, and the senders waiting for one of them to be saved. */
let unsaved = 0;
let slotWaiters: (() => void)[] = [];

/** Forgets every unsaved piece (a job ended or was canceled) and lets waiting senders go on, to find out. */
function releaseSlots() {
    unsaved = 0;
    const waiters = slotWaiters;
    slotWaiters = [];
    waiters.forEach((wake) => wake());
}

function toBase64(data: Uint8Array): Promise<string> {
    const native = (data as Uint8Array & { toBase64?: () => string }).toBase64;
    if (typeof native === "function") return Promise.resolve(native.call(data));
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const url = reader.result as string;
            resolve(url.slice(url.indexOf(",") + 1));
        };
        reader.onerror = () => reject(reader.error ?? new Error("Could not encode a chunk"));
        reader.readAsDataURL(new Blob([data as Uint8Array<ArrayBuffer>]));
    });
}

/**
 * Sends bytes of `file` to the app. Returns once they are on their way and `data` may be reused; it waits first while
 * `RENDER_HOST_UNSAVED_CHUNKS` pieces are still being saved, which bounds the memory they hold.
 */
async function sendChunk(file: string, position: number, data: Uint8Array, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    while (unsaved >= RENDER_HOST_UNSAVED_CHUNKS) {
        await new Promise<void>((resolve) => slotWaiters.push(resolve));
        signal.throwIfAborted();
    }
    unsaved++;
    let base64: string;
    try {
        base64 = await toBase64(data);
        signal.throwIfAborted();
    } catch (error) {
        unsaved = Math.max(0, unsaved - 1);
        slotWaiters.shift()?.();
        throw error;
    }
    emit({ type: "chunk", file, position, base64 });
}

/** Reads a local file the app named. WKWebView has no fetch for `file://` addresses, so XHR. */
function readLocal(assetId: string, file: RenderHostFile | undefined, signal: AbortSignal): Promise<Blob> {
    if (!file) return Promise.reject(new InputError(assetId));
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        const onAbort = () => xhr.abort();
        xhr.open("GET", file.uri);
        xhr.responseType = "blob";
        xhr.onload = () => {
            signal.removeEventListener("abort", onAbort);
            const blob = xhr.response as Blob | null;
            if ((xhr.status === 0 || xhr.status === 200) && blob && blob.size > 0) {
                resolve(blob.type === file.contentType ? blob : new Blob([blob], { type: file.contentType }));
            } else {
                reject(new InputError(assetId));
            }
        };
        xhr.onerror = () => {
            signal.removeEventListener("abort", onAbort);
            reject(new InputError(assetId));
        };
        xhr.onabort = () => reject(new BrowserRenderCanceledError());
        signal.addEventListener("abort", onAbort, { once: true });
        xhr.send();
    });
}

function errorCode(error: unknown): RenderHostErrorCode {
    if (error instanceof BrowserRenderUnsupportedError) return "unsupported";
    if (error instanceof BrowserRenderCanceledError || (error instanceof DOMException && error.name === "AbortError")) return "canceled";
    if (error instanceof InputError) return "input";
    return "failed";
}

function fail(error: unknown) {
    emit({ type: "error", code: errorCode(error), message: error instanceof Error ? error.message : String(error) });
}

/** Runs one job at a time; a new one while another runs is refused. */
function runJob(work: (signal: AbortSignal) => Promise<void>) {
    if (job) {
        emit({ type: "error", code: "failed", message: "Another render is running" });
        return;
    }
    const controller = new AbortController();
    job = controller;
    void work(controller.signal).catch(fail).finally(() => {
        if (job === controller) job = null;
        releaseSlots();
    });
}

async function render(command: Extract<RenderHostCommand, { type: "start" }>, signal: AbortSignal) {
    const started = performance.now();
    let soundDone = 0;
    const result = await renderMedia(command.request, {
        open: (assetId, abort) => readLocal(assetId, command.files[assetId], abort),
        describe: (assetId) => {
            const type = command.files[assetId]?.contentType ?? "";
            return type.startsWith("image/") ? { kind: "image" } : type.startsWith("video/") ? { kind: "video" } : undefined;
        },
        createWorker: () => new RenderWorker(),
        output: {
            kind: "stream",
            chunkSize: command.chunkSize ?? RENDER_HOST_CHUNK_SIZE,
            write: (position, data) => sendChunk("output", position, data, signal),
        },
        signal,
        onProgress: ({ phase, progress }) => {
            if (phase === "rendering" && !soundDone) soundDone = performance.now();
            emit({ type: "progress", phase, progress });
        },
    });
    const finished = performance.now();
    emit({
        type: "done",
        width: result.width,
        height: result.height,
        durationSec: result.durationSec,
        soundSec: ((soundDone || finished) - started) / 1000,
        videoSec: (finished - (soundDone || finished)) / 1000,
    });
}

async function testStory(command: Extract<RenderHostCommand, { type: "makeTestStory" }>, signal: AbortSignal) {
    const started = performance.now();
    const files: Record<string, { name: string; contentType: string }> = {};
    const request = await makeTestStory(command.seconds, command.resolution, async (assetId, blob) => {
        const name = `${assetId}.${TEST_FILE_EXTENSIONS[blob.type] ?? "bin"}`;
        files[assetId] = { name, contentType: blob.type };
        const bytes = new Uint8Array(await blob.arrayBuffer());
        for (let position = 0; position < bytes.length; position += RENDER_HOST_CHUNK_SIZE) {
            await sendChunk(name, position, bytes.subarray(position, position + RENDER_HOST_CHUNK_SIZE), signal);
        }
    });
    emit({ type: "testStory", request, files, makeSec: (performance.now() - started) / 1000 });
}

host[RENDER_HOST_RECEIVE] = (command) => {
    switch (command.type) {
        case "check":
            void Promise.all([checkBrowserRenderSupport(command), pickAvcCodec(command.width, command.height)]).then(
                ([supported, videoCodec]) => emit({ type: "support", width: command.width, height: command.height, supported, videoCodec }),
                () => emit({ type: "support", width: command.width, height: command.height, supported: false, videoCodec: null }),
            );
            return;
        case "start":
            runJob((signal) => render(command, signal));
            return;
        case "makeTestStory":
            runJob((signal) => testStory(command, signal));
            return;
        case "written":
            unsaved = Math.max(0, unsaved - 1);
            slotWaiters.shift()?.();
            return;
        case "cancel":
            job?.abort();
            releaseSlots();
            return;
    }
};

emit({ type: "ready", userAgent: navigator.userAgent });
