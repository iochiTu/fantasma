import type { RenderRequest } from "@fantasmai/contracts";
import { ALL_FORMATS, BlobSource, Input } from "mediabunny";
import { mixSound } from "./audio";
import type { FramingPart } from "./framing";
import type { RenderPhase } from "./host-protocol";
import type { RenderOverlay } from "./overlays";
import { buildRenderSchedule, type ResolvedClipAsset } from "./schedule";
import { BrowserRenderUnsupportedError, checkBrowserRenderSupport, pickAvcCodec } from "./support";
import type { HookTitle } from "./title";
import type { RenderWorkerIncomingMessage, RenderWorkerOutgoingMessage, RenderWorkerStartMessage } from "./worker";

export { BrowserRenderUnsupportedError, checkBrowserRenderSupport, pickAvcCodec } from "./support";
export { canDecodeVideo, mediaInfo, probeMedia, smallPicture, videoSheet, videoStill, type MediaProbe } from "./still";
export type { ResolvedClipAsset } from "./schedule";
export type { RenderPhase } from "./host-protocol";
export { encodeFrames, type EncodeFramesOptions } from "./encode";
export type { RenderOverlay } from "./overlays";
export { WHOLE_PICTURE, cropAround, type FramingPart } from "./framing";
export { HOOK_TITLE_SEC, drawHookTitle, type HookTitle } from "./title";

export type RenderProgress = {
    phase: RenderPhase;
    /** 0..1 overall completion estimate. */
    progress: number;
};

/** Where the MP4 goes: kept whole in memory (`"buffer"`), or written piece by piece at its offsets. */
export type RenderOutput =
    | "buffer"
    | {
        kind: "stream";
        /** Bytes per piece; 16 MiB when left out. */
        chunkSize?: number;
        /** Writes `data` at byte `position` of the file. The next piece waits until this resolves. */
        write(position: number, data: Uint8Array<ArrayBuffer>): Promise<void>;
    };

export type RenderMediaOptions = {
    /** Reads one of the request's files. Called again whenever a file is needed, so the host need not keep it. */
    open(assetId: string, signal: AbortSignal): Promise<Blob>;
    /** What the host already knows about a clip's file, so it needn't be probed. */
    describe?(assetId: string): Partial<ResolvedClipAsset> | undefined;
    /** Pictures and videos over the clips and under the captions, in drawing order. Their own sound isn't heard. */
    overlays?: readonly RenderOverlay[];
    /** What part of a picture wider than the frame `frameMode: "fill"` keeps: 0 its left edge, 1 its right. Left out: the middle. */
    cropX?: number;
    /**
     * What the frame shows of the clips' video over its own time (a crop that follows someone, or the whole picture on a
     * blurred copy), instead of `frameMode` and `cropX`. For clips that all come from one file. Not in `RenderRequest`: the
     * server doesn't render it.
     */
    framing?: readonly FramingPart[];
    /**
     * How far from the bottom edge captions at the bottom of a portrait video end, as a share of its height (0.16 if left
     * out). Not in `RenderRequest`: the server can't do it.
     */
    captionBottom?: number;
    /** A title in a box on the first `HOOK_TITLE_SEC` seconds. Not in `RenderRequest`: the server can't draw it. */
    hookTitle?: HookTitle;
    /** Starts the render worker (`worker.ts`), the way the host's bundler loads it. */
    createWorker(): Worker;
    /** Or what to choose once the video's length is known. */
    output: RenderOutput | ((durationSec: number) => Promise<RenderOutput>);
    /** The file's `comment` tag. Left out: AI_GENERATED_TAG. Null: none (a video without any AI-generated media). */
    comment?: string | null;
    signal: AbortSignal;
    onProgress?: (state: RenderProgress) => void;
};

export type RenderMediaResult = {
    /** The MP4, with `output: "buffer"`. */
    blob?: Blob;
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

const DEFAULT_CHUNK_SIZE = 16 * 1024 * 1024;

async function resolveClipAsset(blob: Blob, hint: Partial<ResolvedClipAsset> | undefined, signal: AbortSignal): Promise<ResolvedClipAsset> {
    signal.throwIfAborted();
    if (hint?.kind === "image" || (!hint?.kind && blob.type.startsWith("image/"))) {
        if (hint?.width && hint.height) return { kind: "image", width: hint.width, height: hint.height };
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
            ?? hint?.durationSec;
        const [width, height] = track
            ? await Promise.all([track.getDisplayWidth(), track.getDisplayHeight()])
            : [undefined, undefined];
        return {
            kind: "video",
            durationSec: durationSec && durationSec > 0 ? durationSec : undefined,
            width: width ?? hint?.width,
            height: height ?? hint?.height,
        };
    } finally {
        input.dispose();
    }
}

/**
 * Renders a story animatic or final video inside a browser engine:
 * 1. Reads each clip once to learn its length and size, and lays out the timeline.
 * 2. Mixes clip audio, voice lines, and ducked music chapter by chapter via OfflineAudioContext, all levelled together to -16 LUFS.
 * 3. Decodes, composites (aspect fit, Ken Burns zoom, crossfades, captions) and encodes H.264/AAC MP4 in a Web Worker,
 *    which asks for each file when its shot starts and for each chapter of the sound when it gets there. The picture is one
 *    encode from start to end and the file goes out as it is made, so a long video takes hardly more memory than a short one.
 */
export async function renderMedia(request: RenderRequest, options: RenderMediaOptions): Promise<RenderMediaResult> {
    const { signal, onProgress } = options;
    const report = (phase: RenderPhase, progress: number) => onProgress?.({ phase, progress });
    const open = async (assetId: string) => {
        signal.throwIfAborted();
        return options.open(assetId, signal);
    };
    report("preparing", 0.02);

    const resolved = new Map<string, ResolvedClipAsset>();
    for (const clip of request.clips) {
        if (resolved.has(clip.assetId)) continue;
        const hint = options.describe?.(clip.assetId);
        const known = hint?.kind === "image" && hint.width && hint.height;
        resolved.set(clip.assetId, known
            ? { kind: "image", width: hint.width, height: hint.height }
            : await resolveClipAsset(await open(clip.assetId), hint, signal));
    }

    const overlays: NonNullable<RenderWorkerStartMessage["overlays"]> = [];
    for (const overlay of options.overlays ?? []) {
        const kind = options.describe?.(overlay.assetId)?.kind ?? (await resolveClipAsset(await open(overlay.assetId), undefined, signal)).kind;
        overlays.push({ ...overlay, kind });
    }

    const schedule = buildRenderSchedule(request, resolved);
    const size = { width: schedule.width, height: schedule.height };
    if (!(await checkBrowserRenderSupport(size))) throw new BrowserRenderUnsupportedError();
    const videoCodec = await pickAvcCodec(size.width, size.height) ?? undefined;
    const output = typeof options.output === "function" ? await options.output(schedule.durationSec) : options.output;

    report("audio", 0.06);
    const sound = await mixSound(schedule, open, request, signal, { onProgress: (done) => report("audio", 0.06 + done * 0.08) });
    signal.throwIfAborted();
    report("rendering", 0.15);

    return new Promise<RenderMediaResult>((resolve, reject) => {
        const worker = options.createWorker();
        const send = (message: RenderWorkerIncomingMessage, transfer: Transferable[] = []) => worker.postMessage(message, transfer);
        let settled = false;

        const finish = (cb: () => void) => {
            if (settled) return;
            settled = true;
            signal.removeEventListener("abort", onAbort);
            worker.terminate();
            cb();
        };
        const fail = (error: unknown) => finish(() => reject(error instanceof Error ? error : new Error(String(error))));

        const onAbort = () => {
            send({ type: "cancel" });
            finish(() => reject(new BrowserRenderCanceledError()));
        };
        signal.addEventListener("abort", onAbort, { once: true });
        if (signal.aborted) {
            onAbort();
            return;
        }

        worker.onmessage = (event: MessageEvent<RenderWorkerOutgoingMessage>) => {
            const msg = event.data;
            if (msg.type === "need") {
                open(msg.assetId).then(
                    (blob) => { if (!settled) send({ type: "input", requestId: msg.requestId, blob }); },
                    (error: unknown) => fail(error),
                );
                return;
            }
            if (msg.type === "need-sound") {
                sound.chapter(msg.chapter).then(
                    (channels) => { if (!settled) send({ type: "sound", channels }, channels.map(({ buffer }) => buffer)); },
                    (error: unknown) => fail(error),
                );
                return;
            }
            if (msg.type === "chunk") {
                if (output === "buffer") return;
                output.write(msg.position, msg.data).then(
                    () => { if (!settled) send({ type: "written" }); },
                    (error: unknown) => {
                        send({ type: "cancel" });
                        fail(error);
                    },
                );
                return;
            }
            if (msg.type === "progress") {
                const ratio = msg.total > 0 ? msg.done / msg.total : 1;
                if (ratio >= 1) report("finalizing", 0.98);
                else report("rendering", 0.15 + ratio * 0.83);
                return;
            }
            if (msg.type === "done") {
                report("finalizing", 1);
                finish(() => resolve({
                    ...(msg.buffer ? { blob: new Blob([msg.buffer], { type: "video/mp4" }) } : {}),
                    width: msg.width,
                    height: msg.height,
                    durationSec: Math.round(msg.durationSec * 100) / 100,
                }));
                return;
            }
            if (msg.type === "error") {
                fail(msg.name === "AbortError" ? new BrowserRenderCanceledError(msg.message) : new Error(msg.message));
            }
        };

        worker.onerror = (event) => fail(new Error(event.message || "Render worker failed"));

        const start: RenderWorkerStartMessage = {
            type: "start",
            schedule,
            request,
            overlays,
            videoCodec,
            cropX: options.cropX,
            framing: options.framing,
            captionBottom: options.captionBottom,
            hookTitle: options.hookTitle,
            comment: options.comment,
            output: output === "buffer" ? "buffer" : { kind: "stream", chunkSize: output.chunkSize ?? DEFAULT_CHUNK_SIZE },
            audio: { sampleRate: sound.sampleRate, frameCount: sound.frameCount, chapterFrames: sound.chapterFrames },
        };
        send(start);
    });
}
