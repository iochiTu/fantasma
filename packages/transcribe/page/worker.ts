/** One copy of the speech model. The page runs two of these side by side and hands each short pieces of sound. */
import { LogitsProcessor, LogitsProcessorList, Tensor, env, pipeline, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
import { isStuck, repeats, withWords, type SpeechSegment } from "../src/transcript";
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

/** What the tokenizer makes of the model's answer: phrases, or single words. It is the library's own step, called twice here so that one hearing gives both. */
type Decoder = { _decode_asr(answers: object[], options: { time_precision: number; return_timestamps: true | "word"; force_full_sequences: false }): [string, { chunks?: { text: string; timestamp: [number, number | null] }[] }] };
/** Whisper's times are counted in steps of this many seconds. */
const STEP_SEC = 0.02;
/** It finds words this much after they are said: steady across languages, voices and both models. */
const LATE_SEC = 0.16;
/** Which of the model's attention heads follow the sound. Every other one places words as well as all of them, in two thirds of the time. */
const listeningHeads = () => (recognizer.model as unknown as { generation_config: { alignment_heads: [number, number][] } }).generation_config.alignment_heads.filter((_, index) => index % 2 === 0);

async function write(pcm: Float32Array, language: string): Promise<{ segments: SpeechSegment[]; stuck: boolean }> {
    const lengthSec = pcm.length / RATE, end = new EndWhenStuck(), processors = new LogitsProcessorList();
    processors.push(end);
    const { input_features } = await recognizer.processor!(pcm) as { input_features: Tensor };
    const model = recognizer.model as unknown as { generate(options: object): Promise<{ sequences: Tensor; token_timestamps: Tensor }> };
    const { sequences, token_timestamps } = await model.generate({
        // With a token limit the model goes over the sound once; without one it hears the empty end of each piece again.
        inputs: input_features, language, task: "transcribe", return_timestamps: true, max_new_tokens: MOST_TOKENS, logits_processor: processors,
        // Words are only looked for where there is sound, not in the silence that fills the model's 30 s.
        return_token_timestamps: true, alignment_heads: listeningHeads(), num_frames: Math.min(1500, Math.ceil(lengthSec / STEP_SEC)),
    });
    const tokenizer = recognizer.tokenizer as unknown as Decoder;
    // With its first tokens, which name the language: without them Chinese and Japanese come back as phrases instead of words.
    const answer = { tokens: (sequences.tolist() as bigint[][])[0]!, token_timestamps: (token_timestamps.tolist() as number[][])[0]!, stride: [lengthSec, 0, 0] };
    const chunks = (kind: true | "word") => (tokenizer._decode_asr([structuredClone(answer)], { time_precision: STEP_SEC, return_timestamps: kind, force_full_sequences: false })[1].chunks ?? [])
        .map(({ text, timestamp: [from, to] }) => ({ text, startSec: Math.min(from ?? 0, lengthSec), endSec: Math.min(to ?? lengthSec, lengthSec) }));
    const words = chunks("word").map(({ text, startSec, endSec }) => ({ text, startSec: Math.max(0, startSec - LATE_SEC), endSec: Math.max(0, endSec - LATE_SEC) }));
    const segments = withWords(chunks(true), words);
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
