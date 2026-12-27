import { SOUND_MODEL } from "../src/models";
import type { SoundsEvent } from "../src/protocol";
import type { SoundLook, SoundsJob, SoundsResult } from "../src/sounds";
import { fetchModel } from "./cache";
import { RATE, openSound } from "./engine";
import type { SoundsReply, SoundsRequest } from "./sounds";

const STEP_SEC = 0.975;
/** Read at once: a whole number of looks. */
const PIECE_SEC = STEP_SEC * 60;

/** Has the worker listen to a file, a minute at a time; the next minute is read meanwhile. */
export async function findSounds(file: Blob, { startSec, endSec, modelUrl }: SoundsJob, emit: (event: SoundsEvent) => void): Promise<SoundsResult> {
    const sound = await openSound(file);
    let worker: Worker | undefined;
    try {
        await fetchModel(SOUND_MODEL, modelUrl, (loaded, total) => emit({ type: "download", loaded, total }));
        emit({ type: "prepare" });
        // Not a module: the library loads its runtime with importScripts.
        const listener = worker = new Worker(new URL("./sounds.js", location.href));
        const ask = (request: SoundsRequest) => new Promise<SoundLook[]>((resolve, reject) => {
            listener.onerror = (event) => reject(new Error(event.message || "The sound model couldn't start"));
            listener.onmessage = ({ data }: MessageEvent<SoundsReply>) => (data.type === "error" ? reject(new Error(data.message)) : resolve(data.type === "heard" ? data.looks : []));
            listener.postMessage(request, request.type === "hear" ? [request.pcm.buffer] : []);
        });
        await ask({ type: "load", modelUrl });
        const from = Math.min(startSec ?? 0, sound.durationSec), end = Math.min(endSec ?? Infinity, sound.durationSec), looks: SoundLook[] = [];
        const read = (at: number) => (at < end - STEP_SEC / 2 ? sound.read(at, Math.min(end, at + PIECE_SEC)) : null);
        for (let at = from, next = read(at); next; at += PIECE_SEC) {
            const pcm = await next;
            next = read(at + PIECE_SEC);
            // It is awaited in the next round; until then a failure isn't unhandled.
            next?.catch(() => undefined);
            looks.push(...await ask({ type: "hear", pcm, rate: RATE, startSec: at }));
            emit({ type: "progress", progress: Math.min(1, (at + PIECE_SEC - from) / (end - from)) });
        }
        return { durationSec: sound.durationSec, stepSec: STEP_SEC, looks };
    } finally {
        worker?.terminate();
        sound.close();
    }
}
