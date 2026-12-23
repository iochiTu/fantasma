/** One copy of the speech model. The page runs two of these side by side and hands each short pieces of sound. */
import { LogitsProcessor, LogitsProcessorList, Tensor, env, pipeline, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
import { isStuck, repeats, type SpeechSegment } from "../src/transcript";
import { cachedFile } from "./cache";

export type WorkerRequest =
    | { type: "load"; modelUrl: string; threads: number }
    | { type: "detect"; pcm: Float32Array<ArrayBuffer> }
    | { type: "write"; pcm: Float32Array<ArrayBuffer>; language: string };
export type WorkerReply = { type: "ready" } | { type: "language"; scores: Record<string, number> } | { type: "segments"; segments: SpeechSegment[]; stuck: boolean } | { type: "error"; message: string };

const RATE = 16_000;
let recognizer: AutomaticSpeechRecognitionPipeline;

async function load({ modelUrl, threads }: Extract<WorkerRequest, { type: "load" }>) {
    const base = new URL("./", self.location.href).href;
    env.allowLocalModels = false;
    env.remoteHost = modelUrl;
    env.remotePathTemplate = "";
    env.useBrowserCache = false;
    env.useWasmCache = false;
    // The page has put every file of the model there, checked.
    env.useCustomCache = true;
    // It asks for "<modelUrl>//config.json".
    env.customCache = { match: (request: string) => cachedFile(request.replace(/([^:])\/{2,}/g, "$1/")), put: async () => undefined };
    const wasm = env.backends.onnx.wasm!;
    wasm.wasmPaths = { mjs: `${base}ort-wasm.js`, wasm: `${base}ort-wasm.wasm` };
    wasm.numThreads = threads;
    recognizer = await pipeline("automatic-speech-recognition", "speech", { device: "wasm", dtype: "q8" });
}

/** How likely each language is for what is said here. */
async function detect(pcm: Float32Array): Promise<Record<string, number>> {
    const model = recognizer.model as unknown as { (inputs: object): Promise<{ logits: { data: Float32Array; dims: number[] } }>; generation_config: { decoder_start_token_id: number; lang_to_id: Record<string, number> } };
    const { input_features } = await recognizer.processor!(pcm) as { input_features: unknown };
    const { decoder_start_token_id: start, lang_to_id: languages } = model.generation_config;
    const { logits } = await model({ input_features, decoder_input_ids: new Tensor("int64", [BigInt(start)], [1, 1]) });
    const last = logits.data.length - logits.dims.at(-1)!;
    const entries = Object.entries(languages).map(([token, id]) => [token.slice(2, -2), logits.data[last + id]!] as const);
    const highest = Math.max(...entries.map(([, value]) => value));
    const sum = entries.reduce((total, [, value]) => total + Math.exp(value - highest), 0);
    return Object.fromEntries(entries.map(([code, value]) => [code, Math.exp(value - highest) / sum]));
}

/** Whisper's end-of-text token. The ones after it are languages, tasks and times. */
const END = 50_257;
/** Whisper reads at most 448 tokens, the first few of which say what to do. */
const MOST_TOKENS = 440;

/**
 * Ends the text as soon as the model repeats itself, instead of after hundreds of words. It does so by choosing the next
 * token, because Transformers.js ignores stopping criteria when Whisper writes times.
 */
class EndWhenStuck extends LogitsProcessor {
    stuck = false;
    override _call(inputs: bigint[][], logits: Tensor) {
        this.stuck ||= repeats(inputs[0]!.map(Number).filter((token) => token < END));
        if (this.stuck) (logits.data as Float32Array).fill(-Infinity)[END] = 0;
        return logits;
    }
}

async function write(pcm: Float32Array, language: string): Promise<{ segments: SpeechSegment[]; stuck: boolean }> {
    const lengthSec = pcm.length / RATE, end = new EndWhenStuck(), processors = new LogitsProcessorList();
    processors.push(end);
    // With a token limit the model goes over the sound once; without one it hears the empty end of each piece again.
    const { chunks = [] } = await recognizer(pcm, { language, task: "transcribe", return_timestamps: true, max_new_tokens: MOST_TOKENS, logits_processor: processors } as object) as { chunks?: { text: string; timestamp: [number, number | null] }[] };
    const segments = chunks.map(({ text, timestamp: [from, to] }) => ({ text, startSec: Math.min(from ?? 0, lengthSec), endSec: Math.min(to ?? lengthSec, lengthSec) }));
    return { segments, stuck: end.stuck || await isStuck(segments.map(({ text }) => text).join("")) };
}

const reply = (message: WorkerReply) => self.postMessage(message);
self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
    try {
        if (data.type === "load") { await load(data); reply({ type: "ready" }); }
        else if (data.type === "detect") reply({ type: "language", scores: await detect(data.pcm) });
        else reply({ type: "segments", ...await write(data.pcm, data.language) });
    } catch (error) {
        reply({ type: "error", message: error instanceof Error ? error.message : String(error) });
    }
};
