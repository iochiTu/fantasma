import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { FACE_MODEL, SOUND_MODEL, SPEECH_MODELS, faceModelUrl, modelUrl, soundModelUrl, type CutsEvent, type CutsJob, type CutsResult, type FacesEvent, type FacesResult, type SoundsEvent, type SoundsResult, type SpeechErrorCode, type SpeechEvent, type SpeechJob, type SpeechModel, type SpeechResult } from "@fantasmai/transcribe";
import { runInBrowser } from "./browser";
import { UserError, type LocalMedia } from "./library";

/** The speech page (packages/transcribe), packed into this file by build.mjs. Its largest parts are downloaded when first needed. */
export type SpeechPage = {
    headers: Record<string, string>;
    files: Record<string, { type: string; body: string }>;
    /** `ort-wasm.wasm` writes down speech, `vision.wasm` finds faces, `audio.wasm` listens for reactions. */
    downloads: Record<"ort-wasm.wasm" | "vision.wasm" | "audio.wasm", { url: string; bytes: number; sha256: string }>;
};

type Wanted = { url: string; path: string; bytes: number; sha256: string };

/** Downloads what isn't here yet, checking each file against its known hash. */
export async function fetchSpeechFiles(wanted: Wanted[], signal: AbortSignal, onProgress: (progress: number) => void) {
    const missing: Wanted[] = [];
    for (const file of wanted) if ((await stat(file.path).catch(() => null))?.size !== file.bytes) missing.push(file);
    const total = missing.reduce((sum, { bytes }) => sum + bytes, 0);
    let loaded = 0;
    for (const { url, path, bytes, sha256 } of missing) {
        const temporary = `${path}.${process.pid}.part`, hash = createHash("sha256");
        await mkdir(dirname(path), { recursive: true });
        try {
            const response = await fetch(url, { signal });
            if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
            let size = 0;
            await pipeline(Readable.fromWeb(response.body as never), async function* (chunks: AsyncIterable<Buffer>) {
                for await (const chunk of chunks) {
                    if ((size += chunk.length) > bytes) throw new Error("it is larger than expected");
                    hash.update(chunk);
                    onProgress((loaded += chunk.length) / total);
                    yield chunk;
                }
            }, createWriteStream(temporary), { signal });
            if (hash.digest("hex") !== sha256) throw new Error("it isn't the expected file");
            await rename(temporary, path);
        } catch (error) {
            signal.throwIfAborted();
            throw new UserError(`The model couldn't be downloaded from ${new URL(url).host} (${error instanceof Error ? error.message : String(error)}). Check the internet connection and free disk space, then try again.`);
        } finally {
            await rm(temporary, { force: true });
        }
    }
}

const PROBLEMS: Record<SpeechErrorCode, (name: string, message: string) => string> = {
    no_sound: (name) => `"${name}" has no sound.`,
    unreadable: (name) => `This computer's browser can't read the sound in "${name}". Convert it to MP4 (AAC) or MP3 and add that.`,
    download: (_, message) => `The speech model couldn't be loaded: ${message}`,
    failed: (name, message) => `"${name}" couldn't be transcribed (${message}). Close other programs to free memory, or use quality "fast".`,
};
const FACE_PROBLEMS: typeof PROBLEMS = {
    ...PROBLEMS,
    unreadable: (name) => `This computer's browser can't read the pictures in "${name}". Convert it to MP4 (H.264) and add that.`,
    download: (_, message) => `The face model couldn't be loaded: ${message}`,
    failed: (name, message) => `The speaker couldn't be looked for in "${name}" (${message}). Close other programs to free memory, or say where they are with speakerX.`,
};
const SOUND_PROBLEMS: typeof PROBLEMS = {
    ...PROBLEMS,
    download: (_, message) => `The sound model couldn't be loaded: ${message}`,
    failed: (name, message) => `"${name}" couldn't be listened to (${message}). Close other programs to free memory, then try again.`,
};
const CUT_PROBLEMS: typeof PROBLEMS = { ...FACE_PROBLEMS, failed: (name, message) => `The pictures of "${name}" couldn't be read to the end (${message}). Close other programs to free memory, then try again.` };
/** What each runtime is called on the disk, before its hash. */
const RUNTIME_FILES: Record<keyof SpeechPage["downloads"], string> = { "ort-wasm.wasm": "runtime", "vision.wasm": "vision", "audio.wasm": "audio" };
/** Of the progress bar, while a model is downloaded for the first time. */
const DOWNLOAD_SHARE = 0.2;

type Work<Job> = { speech: SpeechPage; folder: string; item: LocalMedia; job: Job; signal: AbortSignal; onProgress(progress: number): void; /** Everything it needs is downloaded; the work starts. */ onReady?(): void };

/** Writes down what is said in a file, in the computer's own browser. Nothing is uploaded. */
export function transcribeMedia({ job, ...work }: Work<Omit<SpeechJob, "modelUrl">>): Promise<SpeechResult> {
    return runPage<SpeechEvent, SpeechResult>({ ...work, job, model: SPEECH_MODELS[job.quality], modelUrl: modelUrl(job.quality, process.env.FANTASMAI_SPEECH_MODELS_URL), runtime: "ort-wasm.wasm", problems: PROBLEMS });
}

/** Finds the faces in a part of a video, in the computer's own browser. Nothing is uploaded. */
export function findFaces({ job, ...work }: Work<{ startSec: number; endSec: number }>): Promise<FacesResult> {
    return runPage<FacesEvent, FacesResult>({ ...work, job: { ...job, find: "faces" }, model: FACE_MODEL, modelUrl: faceModelUrl(process.env.FANTASMAI_SPEECH_MODELS_URL), runtime: "vision.wasm", problems: FACE_PROBLEMS });
}

/** Listens for how people react, and loud action, in the computer's own browser. Nothing is uploaded. */
export function findSounds({ job, ...work }: Work<{ startSec?: number; endSec?: number }>): Promise<SoundsResult> {
    return runPage<SoundsEvent, SoundsResult>({ ...work, job: { ...job, find: "sounds" }, model: SOUND_MODEL, modelUrl: soundModelUrl(process.env.FANTASMAI_SPEECH_MODELS_URL), runtime: "audio.wasm", problems: SOUND_PROBLEMS });
}

/** Finds where a video's shots change, in the computer's own browser. It needs no model, so nothing is downloaded either. */
export function findCuts({ job, ...work }: Work<Omit<CutsJob, "find">>): Promise<CutsResult> {
    return runPage<CutsEvent, CutsResult>({ ...work, job: { ...job, find: "cuts" }, problems: CUT_PROBLEMS });
}

async function runPage<Event extends SpeechEvent | FacesEvent | SoundsEvent | CutsEvent, Result>({ speech, folder, item, job, model, modelUrl: base = "", runtime, problems, signal, onProgress, onReady }: Work<object> & {
    /** Left out for a job that needs neither. */
    model?: SpeechModel; modelUrl?: string; runtime?: keyof SpeechPage["downloads"]; problems: typeof PROBLEMS;
}): Promise<Result> {
    const download = runtime && speech.downloads[runtime], wasm = download ? join(folder, `${RUNTIME_FILES[runtime]}-${download.sha256.slice(0, 12)}.wasm`) : "", modelPath = (path: string) => join(folder, model!.id, ...path.split("/"));
    const downloads = model ? DOWNLOAD_SHARE : 0;
    if (model && download) await fetchSpeechFiles([{ ...download, path: wasm }, ...model.files.map((file) => ({ ...file, url: base + file.path, path: modelPath(file.path) }))], signal, (progress) => onProgress(progress * downloads));

    onReady?.();
    const known = new Set(model?.files.map(({ path }) => path));
    let result: Result | undefined;
    await runInBrowser<Event>({
        page: speech.files["index.html"]!.body, headers: { ...speech.headers, "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" },
        job: { ...job, file: item.id, ...(model ? { modelUrl: "model/" } : {}) }, paths: new Map([[item.id, item.path]]), signal,
        extra: (path) => {
            if (runtime && path === runtime) return { type: "application/wasm", path: wasm };
            if (path.startsWith("model/")) return known.has(path.slice(6)) ? { type: "application/octet-stream", path: modelPath(path.slice(6)) } : undefined;
            return speech.files[path];
        },
        explain: ({ code, message }) => problems[code as SpeechErrorCode]?.(item.name, message),
        onEvent: (event) => {
            if (event.type === "progress") onProgress(downloads + event.progress * (1 - downloads));
            if (event.type === "done") result = event.result as Result;
        },
    });
    return result!;
}
