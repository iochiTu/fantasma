/**
 * The local agent's render page. The agent starts the computer's own Chrome or Edge without a window on this page, which
 * asks for its one job, does it with the web app's renderer (`@fantasmai/story-render`), and sends back what it made.
 * Everything goes over 127.0.0.1; the page is served under a random path only this browser is told.
 */
import { BrowserRenderUnsupportedError, encodeFrames, probeMedia, renderMedia, smallPicture, videoSheet, videoStill } from "@fantasmai/story-render";
import { localFiles } from "@fantasmai/transcribe/local-files";
import RenderWorker from "@fantasmai/story-render/worker?worker&inline";
import type { HostEvent, HostFile, HostJob } from "../src/host-protocol";

async function emit(event: HostEvent) {
    const response = await fetch("event", { method: "POST", body: JSON.stringify(event) });
    if (!response.ok) throw new Error("The agent has stopped");
}

const open = localFiles();
async function read(file: HostFile): Promise<Blob> {
    const blob = await open(file.id);
    return blob.type === file.contentType ? blob : blob.slice(0, blob.size, file.contentType);
}

async function toBase64(blob: Blob): Promise<string> {
    const url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
    return url.slice(url.indexOf(",") + 1);
}

async function frames(job: Extract<HostJob, { type: "frames" }>) {
    const blob = await read(job.file);
    const { width, height } = job, format = job.jpeg ? { type: "image/jpeg", quality: 0.93 } : {};
    if (job.kind === "image") {
        const bitmap = await createImageBitmap(blob);
        const canvas = new OffscreenCanvas(width, height);
        canvas.getContext("2d")!.drawImage(bitmap, 0, 0, width, height);
        await emit({ type: "frame", atSec: 0, base64: await toBase64(await canvas.convertToBlob({ type: "image/webp", quality: 0.86 })) });
        return;
    }
    for (const atSec of job.times) {
        // The very last moment of a video may have no frame of its own.
        const still = await videoStill(blob, { atSec, width, height, ...format }).catch(() => videoStill(blob, { atSec: Math.max(0, atSec - 0.5), width, height, ...format }));
        await emit({ type: "frame", atSec, base64: await toBase64(still) });
    }
}

async function sheets(job: Extract<HostJob, { type: "sheets" }>) {
    const blob = await read(job.file);
    for (const { times, columns, width } of job.sheets) await emit({ type: "frame", atSec: times[0]!, base64: await toBase64(await videoSheet(blob, times, { width, columns })) });
}

/** Writes a piece of the finished file to its place on disk. */
async function write(position: number, data: Uint8Array<ArrayBuffer>) {
    const response = await fetch(`output?position=${position}`, { method: "PUT", body: data });
    if (!response.ok) throw new Error("The video could not be saved to disk");
}

function reporter() {
    let reported = 0;
    return (progress: number) => {
        if (progress - reported < 0.01 && progress < 1) return;
        reported = progress;
        void emit({ type: "progress", progress }).catch(() => undefined);
    };
}

async function encode(job: Extract<HostJob, { type: "encode" }>) {
    const report = reporter();
    const result = await encodeFrames({
        ...job, count: job.frames, write, onProgress: report,
        frame: async (index) => {
            const response = await fetch(`picture/${index}`);
            if (!response.ok) throw new Error(`Picture ${index + 1} could not be read`);
            return response.blob();
        },
    });
    await emit({ type: "done", ...result });
}

/** Makes a few seconds of a wide 1080p video into a captioned vertical one, as a real job would, and times that. */
async function measure({ requests, mostMs }: Extract<HostJob, { type: "measure" }>) {
    const seconds = 4, fps = 30, canvas = new OffscreenCanvas(1920, 1080), context = canvas.getContext("2d")!, pictures: Blob[] = [];
    for (let index = 0; index < 12; index++) {
        for (let y = 0; y < 27; y++) for (let x = 0; x < 48; x++) {
            context.fillStyle = `hsl(${(x * 37 + y * 91 + index * 23) % 360} 60% ${30 + ((x * y + index * 7) % 40)}%)`;
            context.fillRect(x * 40, y * 40, 40, 40);
        }
        pictures.push(await canvas.convertToBlob({ type: "image/jpeg", quality: 0.8 }));
    }
    let bytes = new Uint8Array(0);
    await encodeFrames({
        count: seconds * fps, fps, transparent: false, frame: async (index) => pictures[index % pictures.length]!,
        write: async (position, data) => {
            if (position + data.length > bytes.length) { const longer = new Uint8Array(position + data.length); longer.set(bytes); bytes = longer; }
            bytes.set(data, position);
        },
    });
    const clip = new Blob([bytes], { type: "video/mp4" });
    for (const request of requests) {
        const start = performance.now(), signal = AbortSignal.timeout(mostMs);
        let done = 0;
        await renderMedia(request, {
            open: async () => clip, describe: () => ({ kind: "video" }), createWorker: () => new RenderWorker(), comment: null, output: "buffer", signal, onProgress: ({ progress }) => { done = progress; },
        }).then(() => { done = 1; }, (error: unknown) => { if (!signal.aborted) throw error; });
        const speed = (request.clips.length * seconds * done) / ((performance.now() - start) / 1000);
        await emit({ type: "measured", resolution: request.resolution, speed: Math.round(speed * 100) / 100 });
        if (speed >= 1) break;
    }
}

async function render(job: Extract<HostJob, { type: "render" }>) {
    const files = new Map(job.files.map((file) => [file.id, file]));
    const report = reporter();
    const result = await renderMedia(job.request, {
        open: (id) => read(files.get(id)!),
        describe: (id) => {
            const kind = files.get(id)?.kind;
            return kind === "image" || kind === "video" ? { kind } : undefined;
        },
        createWorker: () => new RenderWorker(),
        comment: job.comment,
        overlays: job.overlays,
        cropX: job.cropX,
        framing: job.framing,
        captionBottom: job.captionBottom,
        hookTitle: job.hookTitle,
        output: { kind: "stream", write },
        signal: new AbortController().signal,
        onProgress: ({ progress }) => report(progress),
    });
    await emit({ type: "done", width: result.width, height: result.height, durationSec: result.durationSec });
}

async function main() {
    // Tells the agent the page is alive while a long step (decoding a file's sound) reports nothing.
    const alive = setInterval(() => void emit({ type: "alive" }).catch(() => undefined), 5_000);
    try {
        const job = await (await fetch("job")).json() as HostJob;
        if (job.type === "render") return await render(job);
        if (job.type === "encode") return await encode(job);
        if (job.type === "measure") await measure(job);
        else if (job.type === "frames") await frames(job);
        else if (job.type === "sheets") await sheets(job);
        else if (job.type === "small") for (const file of job.files) await emit({ type: "small", id: file.id, pixels: await read(file).then(smallPicture).then((data) => [...data]).catch(() => null) });
        else for (const file of job.files) await emit({ type: "probe", id: file.id, probe: await read(file).then(probeMedia).catch(() => null) });
        await emit({ type: "done" });
    } catch (error) {
        await emit({ type: "error", code: error instanceof BrowserRenderUnsupportedError ? "unsupported" : "failed", message: error instanceof Error ? error.message : String(error) });
    } finally {
        clearInterval(alive);
    }
}

void main();
