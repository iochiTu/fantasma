import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { SPEECH_MODELS, modelUrl, type SpeechErrorCode, type SpeechEvent, type SpeechJob, type SpeechResult } from "@fantasmai/transcribe";
import { runInBrowser } from "./browser";
import { UserError, type LocalMedia } from "./library";

/** The speech page (packages/transcribe), packed into this file by build.mjs. Its largest part is downloaded when first needed. */
export type SpeechPage = {
    headers: Record<string, string>;
    files: Record<string, { type: string; body: string }>;
    runtimeWasm: { url: string; bytes: number; sha256: string };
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
            throw new UserError(`The speech model couldn't be downloaded from ${new URL(url).host} (${error instanceof Error ? error.message : String(error)}). Check the internet connection and free disk space, then try again.`);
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
/** Of the progress bar, while the model is downloaded for the first time. */
const DOWNLOAD_SHARE = 0.2;

/** Writes down what is said in a file, in the computer's own browser. Nothing is uploaded. */
export async function transcribeMedia({ speech, folder, item, job, signal, onProgress }: {
    speech: SpeechPage; folder: string; item: LocalMedia; job: Omit<SpeechJob, "modelUrl">; signal: AbortSignal; onProgress(progress: number): void;
}): Promise<SpeechResult> {
    const model = SPEECH_MODELS[job.quality], base = modelUrl(job.quality, process.env.FANTASMAI_SPEECH_MODELS_URL);
    const wasm = join(folder, `runtime-${speech.runtimeWasm.sha256.slice(0, 12)}.wasm`), modelPath = (path: string) => join(folder, model.id, ...path.split("/"));
    await fetchSpeechFiles([{ ...speech.runtimeWasm, path: wasm }, ...model.files.map((file) => ({ ...file, url: base + file.path, path: modelPath(file.path) }))], signal, (progress) => onProgress(progress * DOWNLOAD_SHARE));

    const known = new Set(model.files.map(({ path }) => path));
    let result: SpeechResult | undefined;
    await runInBrowser<SpeechEvent>({
        page: speech.files["index.html"]!.body, headers: { ...speech.headers, "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" },
        job: { ...job, file: item.id, modelUrl: "model/" }, paths: new Map([[item.id, item.path]]), signal,
        extra: (path) => {
            if (path === "ort-wasm.wasm") return { type: "application/wasm", path: wasm };
            if (path.startsWith("model/")) return known.has(path.slice(6)) ? { type: "application/octet-stream", path: modelPath(path.slice(6)) } : undefined;
            return speech.files[path];
        },
        explain: ({ code, message }) => PROBLEMS[code as SpeechErrorCode]?.(item.name, message),
        onEvent: (event) => {
            if (event.type === "progress") onProgress(DOWNLOAD_SHARE + event.progress * (1 - DOWNLOAD_SHARE));
            if (event.type === "done") result = event.result;
        },
    });
    return result!;
}
