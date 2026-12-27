/** Writes down what is said in a media file: reads its sound a minute at a time, cuts it at quiet points and hands the pieces to the workers. */
import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from "mediabunny";
import { ConverterFactory } from "opencc-js/core";
import simplifiedToTraditional from "opencc-js/dict/STCharacters";
import traditionalToSimplified from "opencc-js/dict/TSCharacters";
import traditionalPhrases from "opencc-js/dict/TSPhrases";
import { SPEECH_MODELS } from "../src/models";
import { joinPauses, placeWords, quietRanges, type TimeRange } from "../src/pauses";
import { SpeechError, type SpeechEvent, type SpeechJob, type SpeechResult } from "../src/protocol";
import { baseLanguage, toSentences, type SpeechSegment } from "../src/transcript";
import { fetchModel } from "./cache";
import type { WorkerReply, WorkerRequest } from "./worker";

export const RATE = 16_000;
const READ_SEC = 60;
/** Whisper hears 30 s at once. */
const PIECE_SEC = 28;
/** Quieter than this (RMS) there is nothing to hear. */
const SILENCE = 0.002;
const WORKERS = 2;

class Recognizer {
    private readonly worker = new Worker(new URL("./worker.js", location.href), { type: "module" });

    private ask<Type extends WorkerReply["type"]>(request: WorkerRequest, expected: Type): Promise<Extract<WorkerReply, { type: Type }>> {
        return new Promise((resolve, reject) => {
            this.worker.onerror = (event) => reject(new Error(event.message || "The speech model couldn't start"));
            this.worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
                if (data.type === expected) resolve(data as Extract<WorkerReply, { type: Type }>);
                else reject(new Error(data.type === "error" ? data.message : `Unexpected ${data.type}`));
            };
            this.worker.postMessage(request);
        });
    }

    load = (modelUrl: string, threads: number) => this.ask({ type: "load", modelUrl, threads }, "ready");
    detect = async (pcm: Float32Array<ArrayBuffer>) => (await this.ask({ type: "detect", pcm }, "language")).scores;
    write = (pcm: Float32Array<ArrayBuffer>, language: string) => this.ask({ type: "write", pcm, language }, "segments");
    stop = () => this.worker.terminate();
}

export async function openSound(file: Blob) {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    const track = await input.getPrimaryAudioTrack().catch((error: unknown) => { throw new SpeechError("unreadable", error instanceof Error ? error.message : String(error)); });
    if (!track) throw new SpeechError("no_sound", "The file has no sound");
    if (!await track.canDecode()) throw new SpeechError("unreadable", `This browser can't play the file's sound (${track.codec ?? "unknown format"})`);
    const sink = new AudioBufferSink(track), rate = track.sampleRate;
    /** Mixed to one channel at 16 kHz. One buffer a minute: a node for every packet would be slow. */
    const read = async (from: number, to: number): Promise<Float32Array<ArrayBuffer>> => {
        const mono = new Float32Array(Math.ceil((to - from) * rate));
        for await (const { buffer, timestamp } of sink.buffers(from, to)) {
            const at = Math.round((timestamp - from) * rate), channels = buffer.numberOfChannels;
            for (let channel = 0; channel < channels; channel++) {
                const data = buffer.getChannelData(channel);
                for (let index = Math.max(0, -at), end = Math.min(data.length, mono.length - at); index < end; index++) mono[at + index]! += data[index]! / channels;
            }
        }
        const context = new OfflineAudioContext(1, Math.ceil((to - from) * RATE), RATE);
        const buffer = new AudioBuffer({ length: mono.length, sampleRate: rate, numberOfChannels: 1 });
        buffer.copyToChannel(mono, 0);
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        source.start();
        return (await context.startRendering()).getChannelData(0);
    };
    return { durationSec: await track.computeDuration(), read, close: () => input.dispose() };
}

function loudness(pcm: Float32Array): number {
    let sum = 0, count = 0;
    for (let index = 0; index < pcm.length; index += 4, count++) sum += pcm[index]! ** 2;
    return Math.sqrt(sum / Math.max(1, count));
}

/** The quietest fifth of a second between two points. */
export function quietPoint(pcm: Float32Array, from: number, to: number): number {
    let best = Infinity, cut = to;
    for (let at = from; at <= to; at += RATE / 20) {
        const level = loudness(pcm.subarray(Math.max(0, at - RATE / 10), at + RATE / 10));
        if (level < best) { best = level; cut = at; }
    }
    return cut;
}

/** Whisper often starts a sentence in the pause before it: moves its start to where the voice begins, at most 1.5 s on. */
export function trimPause(pcm: Float32Array, segment: SpeechSegment): SpeechSegment {
    const from = Math.round(segment.startSec * RATE), end = Math.round(segment.endSec * RATE), step = RATE / 20;
    const voice = loudness(pcm.subarray(from, end)) * 0.25;
    let at = from;
    while (at < Math.min(end - 0.3 * RATE, from + 1.5 * RATE) && loudness(pcm.subarray(at, at + step)) < voice) at += step;
    return { ...segment, startSec: at / RATE };
}

type Piece = { index: number; startSec: number; pcm: Float32Array<ArrayBuffer> };
const later = <T extends { startSec: number; endSec: number }>(times: T, by: number): T => ({ ...times, startSec: times.startSec + by, endSec: times.endSec + by });
const shifted = (segments: SpeechSegment[], by: number) => segments.map((segment) => ({ ...later(segment, by), ...(segment.words ? { words: segment.words.map((word) => later(word, by)) } : {}) }));

/** One piece, again in halves where recognition got stuck (music before someone speaks), and going on where it stopped early. */
async function writePiece(recognizer: Recognizer, pcm: Float32Array<ArrayBuffer>, language: string, depth = 0): Promise<SpeechSegment[]> {
    if (loudness(pcm) < SILENCE) return [];
    const { segments, stuck } = await recognizer.write(pcm.slice(), language);
    if (stuck) {
        if (depth >= 2 || pcm.length < 6 * RATE) return [];
        const cut = quietPoint(pcm, Math.round(pcm.length * 0.35), Math.round(pcm.length * 0.65));
        return [...await writePiece(recognizer, pcm.slice(0, cut), language, depth + 1), ...shifted(await writePiece(recognizer, pcm.slice(cut), language, depth + 1), cut / RATE)];
    }
    for (const [index, segment] of segments.entries()) segments[index] = trimPause(pcm, segment);
    const last = segments.at(-1), end = Math.round((last?.endSec ?? 0) * RATE), left = (pcm.length - end) / RATE;
    if (last && depth < 2 && left > 1 && loudness(pcm.subarray(end)) > loudness(pcm.subarray(0, end)) * 0.4) {
        if (left > 3) segments.push(...shifted(await writePiece(recognizer, pcm.slice(end), language, depth + 1), end / RATE));
        else if (segments.length > 1) {
            // So little sound alone is often misheard: its last sentence is heard again with it.
            const from = Math.round(last.startSec * RATE), again = shifted(await writePiece(recognizer, pcm.slice(from), language, depth + 1), from / RATE);
            if (again.map(({ text }) => text).join("").length > last.text.length) segments.splice(-1, 1, ...again);
        }
    }
    return segments;
}

/** Chinese comes in either script, whatever was asked for. */
function scriptOf(language: string): (text: string) => string {
    if (baseLanguage(language) !== "zh") return (text) => text;
    // To Traditional only letter by letter: the phrases for it are 1 MB, and Whisper writes mostly Traditional already.
    return language === "zh-Hant" ? ConverterFactory([simplifiedToTraditional]) : ConverterFactory([traditionalPhrases, traditionalToSimplified]);
}

export async function transcribe(file: Blob, job: SpeechJob, emit: (event: SpeechEvent) => void): Promise<SpeechResult> {
    const sound = await openSound(file);
    const recognizers: Recognizer[] = [];
    try {
        const from = Math.min(job.startSec ?? 0, sound.durationSec), end = Math.min(job.endSec ?? Infinity, sound.durationSec);
        await fetchModel(SPEECH_MODELS[job.quality], job.modelUrl, (loaded, total) => emit({ type: "download", loaded, total }));
        emit({ type: "prepare" });
        // Several cores in one worker need cross-origin isolation, which Safari and Firefox don't give an embedded page.
        const threads = crossOriginIsolated ? Math.max(1, Math.min(5, Math.floor((navigator.hardwareConcurrency || 4) / 3))) : 1;
        const count = end - from <= PIECE_SEC ? 1 : WORKERS;
        for (let index = 0; index < count; index++) recognizers.push(new Recognizer());
        await Promise.all(recognizers.map((recognizer) => recognizer.load(job.modelUrl, threads)));

        let language: string = job.language ?? "";
        if (!language) {
            // Asked at a few places: videos often start with music.
            const scores: Record<string, number> = {};
            for (const place of end - from > 60 ? [0.15, 0.4, 0.6, 0.85] : [0]) {
                const at = from + (end - from) * place, pcm = await sound.read(at, Math.min(end, at + 25));
                if (loudness(pcm) < SILENCE) continue;
                for (const [code, score] of Object.entries(await recognizers[0]!.detect(pcm))) scores[code] = (scores[code] ?? 0) + score;
            }
            const best = Object.entries(scores).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "en";
            language = best === "zh" ? "zh-Hans" : best;
        }
        const script = scriptOf(language), spoken = baseLanguage(language);

        let position = from, startSec = from, pieces = 0, rest: Float32Array<ArrayBuffer> = new Float32Array(0);
        const cutPiece = async (): Promise<Piece | null> => {
            const most = PIECE_SEC * RATE;
            while (rest.length <= most && position < end) {
                const to = Math.min(end, position + READ_SEC), more = await sound.read(position, to), joined = new Float32Array(rest.length + more.length);
                joined.set(rest);
                joined.set(more, rest.length);
                rest = joined;
                position = to;
            }
            if (!rest.length) return null;
            const cut = rest.length > most ? quietPoint(rest, most - 10 * RATE, most) : rest.length;
            const piece = { index: pieces++, startSec, pcm: rest.slice(0, cut) };
            rest = rest.slice(cut);
            startSec += cut / RATE;
            return piece;
        };
        // One reader at a time: the pieces follow each other in the file.
        let turn: Promise<unknown> = Promise.resolve();
        const nextPiece = () => {
            const piece = turn.then(cutPiece);
            turn = piece.catch(() => undefined);
            return piece;
        };

        const written: ({ segments: SpeechSegment[]; pauses: TimeRange[] } | undefined)[] = [];
        let doneSec = 0;
        /** Everything written so far, up to the first piece that isn't done. */
        const soFar = () => {
            const gap = written.findIndex((piece) => !piece), done = (gap < 0 ? written : written.slice(0, gap)).map((piece) => piece!);
            return {
                sentences: toSentences(done.flatMap(({ segments }) => segments), language),
                pauses: joinPauses(done.flatMap(({ pauses }) => pauses)).map(({ startSec, endSec }) => ({ startSec: Math.round(startSec * 100) / 100, endSec: Math.round(endSec * 100) / 100 })),
            };
        };
        await Promise.all(recognizers.map(async (recognizer) => {
            for (let piece = await nextPiece(); piece; piece = await nextPiece()) {
                written[piece.index] ??= undefined;
                const { segments, pauses } = placeWords(await writePiece(recognizer, piece.pcm, spoken), quietRanges(piece.pcm, RATE));
                written[piece.index] = {
                    segments: shifted(segments, piece.startSec).map((segment) => {
                        const text = script(segment.text);
                        // The other script nearly always has as many letters, so the words stay in their places.
                        return { ...segment, text, ...(text.length === segment.text.length ? {} : { words: undefined }) };
                    }),
                    pauses: pauses.map((pause) => later(pause, piece.startSec)),
                };
                doneSec += piece.pcm.length / RATE;
                emit({ type: "progress", progress: Math.min(1, doneSec / Math.max(0.1, end - from)), language, ...soFar() });
            }
        }));
        return { language, durationSec: Math.round(sound.durationSec * 100) / 100, ...soFar() };
    } finally {
        for (const recognizer of recognizers) recognizer.stop();
        sound.close();
    }
}
