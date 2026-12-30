import { AI_GENERATED_TAG, RENDER_FPS, brandMark, type RenderRequest } from "@fantasmai/contracts";
import {
    ALL_FORMATS, AudioSample, AudioSampleSource, BlobSource, BufferTarget, CanvasSource, Input, Mp4OutputFormat, Output,
    Quality, StreamTarget, VideoSample, VideoSampleSink, type StreamTargetChunk, type Target,
} from "mediabunny";
import { drawCaptions, drawWatermark } from "./captions";
import { createBackdrop, cropAround, framingAt, isStacked, splitViews, type FramingPart } from "./framing";
import { drawOverlay, overlayHides, overlaySampleTimes, type RenderOverlay } from "./overlays";
import { fitRect, layersAt, segmentReadTime, segmentSampleTimestamps, type RenderSchedule } from "./schedule";
import { RENDER_AUDIO_BITRATE } from "./support";
import { drawHookTitle, type HookTitle } from "./title";

export type RenderWorkerStartMessage = {
    type: "start";
    schedule: RenderSchedule;
    request: RenderRequest;
    /** Drawn over the clips in this order, with what kind of file each is. */
    overlays?: (RenderOverlay & { kind: "video" | "image" })[];
    /** The H.264 codec string to encode with (`pickAvcCodec`); Mediabunny's default when left out. */
    videoCodec?: string;
    /** What part of a picture wider than the frame "fill" keeps: 0 its left edge, 1 its right. Left out: the middle. */
    cropX?: number;
    /** What the frame shows of the clips' video over its own time, instead of `frameMode` and `cropX`. */
    framing?: readonly FramingPart[];
    /** Where captions at the bottom of a portrait video end (`captionMetrics`). */
    captionBottom?: number;
    /** Shown on the first seconds (`drawHookTitle`). */
    hookTitle?: HookTitle;
    /** The file's `comment` tag. Left out: AI_GENERATED_TAG. Null: none (a video without any AI-generated media). */
    comment?: string | null;
    /**
     * `"buffer"`: the whole MP4 comes back in `done`, with its index at the front. `"stream"`: the file goes out as
     * `chunk` messages written at their offsets (index at the end), each waiting for `written`, so neither side
     * holds the whole file.
     */
    output: "buffer" | { kind: "stream"; chunkSize: number };
    /** The sound comes in chapters of `chapterFrames` samples, asked for with `need-sound` as the picture gets to them. */
    audio: { sampleRate: number; frameCount: number; chapterFrames: number };
};

export type RenderWorkerIncomingMessage =
    | RenderWorkerStartMessage
    /** The file asked for with `need`; inputs are asked for when their segment starts and let go when it ends. */
    | { type: "input"; requestId: number; blob: Blob | null; error?: string }
    /** The chapter asked for with `need-sound`, left and right. */
    | { type: "sound"; channels: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] }
    /** The last `chunk` was written. */
    | { type: "written" }
    | { type: "cancel" };

export type RenderWorkerOutgoingMessage =
    | { type: "need"; requestId: number; assetId: string }
    | { type: "need-sound"; chapter: number }
    | { type: "chunk"; position: number; data: Uint8Array<ArrayBuffer> }
    | { type: "progress"; done: number; total: number }
    | { type: "done"; buffer?: ArrayBuffer; width: number; height: number; durationSec: number }
    | { type: "error"; name: string; message: string };

type ActiveSegment =
    | { kind: "image"; bitmap: ImageBitmap }
    | {
        kind: "video";
        input: Input;
        sink: VideoSampleSink;
        iterator: AsyncGenerator<VideoSample | null, void, unknown>;
        lastSample: VideoSample | null;
        exhausted: boolean;
        checkedFallback: boolean;
    };

type WorkerScope = {
    onmessage: ((event: MessageEvent<RenderWorkerIncomingMessage>) => void) | null;
    postMessage(message: RenderWorkerOutgoingMessage, transfer?: Transferable[]): void;
};

const workerSelf = globalThis as unknown as WorkerScope;

let canceled = false;
let nextRequestId = 1;
const pendingInputs = new Map<number, { resolve: (blob: Blob) => void; reject: (error: Error) => void }>();
let pendingWrite: (() => void) | null = null;
let pendingSound: ((channels: [Float32Array, Float32Array]) => void) | null = null;

function requestInput(assetId: string): Promise<Blob> {
    const requestId = nextRequestId++;
    return new Promise<Blob>((resolve, reject) => {
        pendingInputs.set(requestId, { resolve, reject });
        workerSelf.postMessage({ type: "need", requestId, assetId });
    });
}

function requestSound(chapter: number): Promise<[Float32Array, Float32Array]> {
    return new Promise((resolve) => {
        pendingSound = resolve;
        workerSelf.postMessage({ type: "need-sound", chapter });
    });
}

workerSelf.onmessage = (event) => {
    const message = event.data;
    if (message.type === "cancel") {
        canceled = true;
        pendingWrite?.();
        pendingWrite = null;
        return;
    }
    if (message.type === "input") {
        const pending = pendingInputs.get(message.requestId);
        pendingInputs.delete(message.requestId);
        if (message.blob) pending?.resolve(message.blob);
        else pending?.reject(new Error(message.error || "Input file is missing"));
        return;
    }
    if (message.type === "sound") {
        const done = pendingSound;
        pendingSound = null;
        done?.(message.channels);
        return;
    }
    if (message.type === "written") {
        const done = pendingWrite;
        pendingWrite = null;
        done?.();
        return;
    }
    if (message.type === "start") {
        canceled = false;
        void runRender(message).catch((error: unknown) => {
            const err = error instanceof Error ? error : new Error(String(error));
            workerSelf.postMessage({ type: "error", name: err.name, message: err.message });
        });
    }
};

/** The user's logo at the size it is drawn: fitted into its box. One that can't be read is left out, as on the server. */
async function openLogo(assetId: string, frame: { width: number; height: number }) {
    const bitmap = await createImageBitmap(await requestInput(assetId)).catch(() => undefined);
    if (!bitmap) return undefined;
    const box = brandMark(frame, true).logo, scale = Math.min(box.width / bitmap.width, box.height / bitmap.height);
    return { bitmap, box, width: bitmap.width * scale, height: bitmap.height * scale };
}

/** Opens a clip or overlay; a video is then read at `times`, one per frame it is on screen for. */
async function openFile(kind: "video" | "image", blob: Blob, times: () => number[], name: string): Promise<ActiveSegment> {
    if (kind === "image") {
        return { kind: "image", bitmap: await createImageBitmap(blob) };
    }
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    if (!track) {
        input.dispose();
        throw new Error(`${name} has no video track`);
    }
    const sink = new VideoSampleSink(track);
    const iterator = sink.samplesAtTimestamps(times());
    return { kind: "video", input, sink, iterator, lastSample: null, exhausted: false, checkedFallback: false };
}

async function closeSegment(active: ActiveSegment): Promise<void> {
    if (active.kind === "image") {
        active.bitmap.close();
        return;
    }
    active.lastSample?.close();
    active.lastSample = null;
    await active.iterator.return(undefined).catch(() => undefined);
    active.input.dispose();
}

async function nextVideoSample(active: Extract<ActiveSegment, { kind: "video" }>): Promise<VideoSample | null> {
    if (!active.exhausted) {
        const next = await active.iterator.next();
        if (next.done) {
            active.exhausted = true;
        } else if (next.value) {
            active.lastSample?.close();
            active.lastSample = next.value;
        } else if (!active.lastSample && !active.checkedFallback) {
            active.checkedFallback = true;
            for await (const first of active.sink.samples()) {
                active.lastSample = first;
                break;
            }
        }
    }
    return active.lastSample;
}

function makePlanarAudioSample(left: Float32Array, right: Float32Array, start: number, end: number, sampleRate: number, atFrame: number): AudioSample {
    const frameCount = end - start;
    const planar = new Float32Array(frameCount * 2);
    planar.set(left.subarray(start, end), 0);
    planar.set(right.subarray(start, end), frameCount);
    return new AudioSample({
        data: planar,
        format: "f32-planar",
        numberOfChannels: 2,
        sampleRate,
        timestamp: atFrame / sampleRate,
    });
}

/** Sends each piece of the file to the host and waits until it is written before taking the next. */
function streamTarget(chunkSize: number): StreamTarget {
    const writable = new WritableStream<StreamTargetChunk>({
        write(chunk) {
            return new Promise<void>((resolve) => {
                pendingWrite = resolve;
                // A copy, since Mediabunny may reuse the chunk's buffer; the copy's buffer moves to the host.
                const data = chunk.data.slice();
                workerSelf.postMessage({ type: "chunk", position: chunk.position, data }, [data.buffer]);
            });
        },
    });
    return new StreamTarget(writable, { chunked: true, chunkSize });
}

async function runRender({ schedule, request, overlays = [], videoCodec, cropX, framing, captionBottom, hookTitle, comment = AI_GENERATED_TAG, output: outputMode, audio }: RenderWorkerStartMessage): Promise<void> {
    const { width, height, fps, totalFrames, durationSec, segments } = schedule;

    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("2D OffscreenCanvas context is unavailable");

    const buffered = outputMode === "buffer";
    const target: Target = buffered ? new BufferTarget() : streamTarget(outputMode.chunkSize);
    const output = new Output({
        format: new Mp4OutputFormat({ fastStart: buffered ? "in-memory" : false }),
        target,
    });

    output.setMetadataTags({
        ...(request.title ? { title: request.title } : {}),
        ...(comment ? { comment } : {}),
    });

    const videoSource = new CanvasSource(canvas, {
        codec: "avc",
        quality: new Quality("high"),
        ...(videoCodec ? { fullCodecString: videoCodec } : {}),
    });
    const audioSource = new AudioSampleSource({
        codec: "aac",
        quality: new Quality({ bitrate: RENDER_AUDIO_BITRATE }),
    });

    output.addVideoTrack(videoSource, { frameRate: fps });
    output.addAudioTrack(audioSource);

    const logo = request.logoAssetId ? await openLogo(request.logoAssetId, { width, height }) : undefined;
    const backdrop = framing?.some(({ whole }) => whole) ? createBackdrop({ width, height }) : undefined;
    const activeSegments = new Map<number, ActiveSegment>();
    const activeOverlays = new Map<number, ActiveSegment>();
    let audioOffset = 0;
    // The next chapter is mixed while this one is used, so the picture never waits for it.
    let chapter: Awaited<ReturnType<typeof requestSound>> | undefined, nextChapter = requestSound(0);
    const addSecondOfSound = async () => {
        const at = audioOffset % audio.chapterFrames, index = Math.floor(audioOffset / audio.chapterFrames);
        if (at === 0) {
            chapter = await nextChapter;
            if ((index + 1) * audio.chapterFrames < audio.frameCount) nextChapter = requestSound(index + 1);
        }
        const [left, right] = chapter!, end = Math.min(left.length, at + audio.sampleRate);
        const sample = makePlanarAudioSample(left, right, at, end, audio.sampleRate, audioOffset);
        try {
            await audioSource.add(sample);
        } finally {
            sample.close();
        }
        audioOffset += end - at;
    };

    await output.start();
    try {
        const frameDuration = 1 / fps;
        const progressStep = Math.max(1, Math.floor(fps / 2));

        for (let frame = 0; frame < totalFrames; frame++) {
            if (canceled) {
                await output.cancel().catch(() => undefined);
                const cancelError = new Error("Render canceled");
                cancelError.name = "AbortError";
                throw cancelError;
            }

            const timeSec = frame / fps;
            const layers = layersAt(segments, timeSec);
            const needed = new Set(layers.map((layer) => layer.segment.index));

            // Keep at most the currently visible segments open (1 normally, 2 during a crossfade) to bound memory.
            for (const [index, active] of activeSegments) {
                if (!needed.has(index)) {
                    activeSegments.delete(index);
                    await closeSegment(active);
                }
            }
            for (const layer of layers) {
                const idx = layer.segment.index;
                if (!activeSegments.has(idx)) {
                    const blob = await requestInput(layer.segment.assetId);
                    activeSegments.set(idx, await openFile(layer.segment.kind, blob, () => segmentSampleTimestamps(schedule, idx), `Clip ${idx}`));
                }
            }

            ctx.globalAlpha = 1;
            ctx.fillStyle = "#000000";
            ctx.fillRect(0, 0, width, height);

            // Two people one above the other: the words go between them, since both other places cover a face.
            let between = false;
            for (const layer of layers) {
                const active = activeSegments.get(layer.segment.index)!;
                ctx.globalAlpha = layer.alpha;
                if (active.kind === "image") {
                    const rect = fitRect(active.bitmap.width, active.bitmap.height, width, height, layer.zoomScale, request.frameMode ?? "fit", cropX);
                    ctx.drawImage(active.bitmap, rect.x, rect.y, rect.width, rect.height);
                } else {
                    const sample = await nextVideoSample(active);
                    if (sample) {
                        const picture = { width: sample.displayWidth, height: sample.displayHeight };
                        // At the moment its picture was read, so that both change at the same frame.
                        const at = framing && framingAt(framing, segmentReadTime(layer.segment, layer.localTimeSec));
                        between = Boolean(at?.split) && isStacked({ width, height });
                        if (at?.split) {
                            for (const { from, to } of splitViews(at.split, picture, { width, height })) sample.draw(ctx, from.x, from.y, from.width, from.height, to.x, to.y, to.width, to.height);
                            continue;
                        }
                        if (at?.whole) backdrop?.(ctx, picture, (context, x, y, wide, high) => sample.draw(context, x, y, wide, high));
                        const mode = at ? at.whole ? "fit" : "fill" : request.frameMode ?? "fit";
                        const rect = fitRect(picture.width, picture.height, width, height, layer.zoomScale, mode, at ? cropAround(at.x, picture, width / height) : cropX);
                        sample.draw(ctx, rect.x, rect.y, rect.width, rect.height);
                    }
                }
            }

            for (const [index, overlay] of overlays.entries()) {
                const shown = timeSec + 1e-6 >= overlay.startSec && timeSec < overlay.endSec - 1e-6;
                let active = activeOverlays.get(index);
                if (!shown) {
                    if (active) { activeOverlays.delete(index); await closeSegment(active); }
                    continue;
                }
                if (!active) {
                    active = await openFile(overlay.kind, await requestInput(overlay.assetId), () => overlaySampleTimes(overlay, schedule), `Overlay ${index}`);
                    activeOverlays.set(index, active);
                }
                // Read even while it is fully faded out, so its next frame is the right one.
                const sample = active.kind === "video" ? await nextVideoSample(active) : null;
                ctx.globalAlpha = 1;
                if (active.kind === "image") {
                    const { bitmap } = active;
                    drawOverlay(ctx, overlay, bitmap, schedule, timeSec, (x, y, w, h) => ctx.drawImage(bitmap, x, y, w, h));
                } else if (sample) drawOverlay(ctx, overlay, { width: sample.displayWidth, height: sample.displayHeight }, schedule, timeSec, (x, y, w, h) => sample.draw(ctx, x, y, w, h));
                if (overlayHides(overlay, timeSec)) between = false;
            }
            ctx.globalAlpha = 1;

            if (request.captions.length) {
                drawCaptions(ctx, request.captions, timeSec, { width, height, durationSec, style: between ? { ...request.captionStyle, position: "center" } : request.captionStyle, bottom: captionBottom });
            }
            if (hookTitle) drawHookTitle(ctx, between ? { ...hookTitle, place: "between" } : hookTitle, timeSec, { width, height });
            if (logo) ctx.drawImage(logo.bitmap, logo.box.x, logo.box.y, logo.width, logo.height);
            if (request.watermark) {
                drawWatermark(ctx, request.watermark, { width, height }, Boolean(logo));
            }

            await videoSource.add(timeSec, frameDuration);

            // Interleave 1 second of audio every second of video so the muxer doesn't buffer one full stream.
            if (frame % RENDER_FPS === 0 && audioOffset < audio.frameCount) await addSecondOfSound();

            if (frame % progressStep === 0 || frame === totalFrames - 1) {
                workerSelf.postMessage({ type: "progress", done: frame + 1, total: totalFrames });
            }
        }

        while (audioOffset < audio.frameCount) {
            if (canceled) {
                await output.cancel().catch(() => undefined);
                const cancelError = new Error("Render canceled");
                cancelError.name = "AbortError";
                throw cancelError;
            }
            await addSecondOfSound();
        }

        videoSource.close();
        audioSource.close();
        await output.finalize();

        if (target instanceof BufferTarget) {
            const buffer = target.buffer;
            if (!buffer) throw new Error("MP4 output buffer is empty");
            workerSelf.postMessage({ type: "done", buffer, width, height, durationSec }, [buffer]);
        } else {
            workerSelf.postMessage({ type: "done", width, height, durationSec });
        }
    } catch (error) {
        if (output.state === "started" || output.state === "pending") {
            await output.cancel().catch(() => undefined);
        }
        throw error;
    } finally {
        for (const active of [...activeSegments.values(), ...activeOverlays.values()]) {
            await closeSegment(active).catch(() => undefined);
        }
        activeSegments.clear();
        activeOverlays.clear();
        logo?.bitmap.close();
    }
}
