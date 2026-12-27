/** Tells what kinds of sound are in a piece of a file. A worker, so the page can read the next piece meanwhile. */
import { AudioClassifier } from "@mediapipe/tasks-audio";
import { SOUND_MODEL } from "../src/models";
import { MUSIC, SOUND_KINDS, SOUND_NAMES, VOICE_NAMES, type SoundKind, type SoundLook } from "../src/sounds";
import { cachedFile } from "./cache";

export type SoundsRequest = { type: "load"; modelUrl: string } | { type: "hear"; pcm: Float32Array<ArrayBuffer>; rate: number; startSec: number };
export type SoundsReply = { type: "ready" } | { type: "heard"; looks: SoundLook[] } | { type: "error"; message: string };

/** What the model hears at once: 15,600 samples at 16 kHz. */
const LOOK_SEC = 0.975;
const kindOf = new Map<string, SoundKind>(SOUND_KINDS.flatMap((kind) => SOUND_NAMES[kind].map((name) => [name, kind] as const)));
const voices = new Set<string>(VOICE_NAMES);
let classifier: AudioClassifier | undefined;

async function load(modelUrl: string) {
    const model = await cachedFile(modelUrl + SOUND_MODEL.files[0]!.path);
    if (!model) throw new Error("The sound model isn't here");
    const base = new URL("./", self.location.href).href;
    classifier = await AudioClassifier.createFromOptions({ wasmLoaderPath: `${base}audio.js`, wasmBinaryPath: `${base}audio.wasm` }, {
        baseOptions: { modelAssetBuffer: new Uint8Array(await model.arrayBuffer()), delegate: "CPU" },
        categoryAllowlist: [...kindOf.keys(), ...VOICE_NAMES, MUSIC],
    });
}

function hear({ pcm, rate, startSec }: Extract<SoundsRequest, { type: "hear" }>): SoundLook[] {
    const size = Math.round(LOOK_SEC * rate);
    return classifier!.classify(pcm, rate).flatMap(({ classifications }, index) => {
        const part = pcm.subarray(index * size, (index + 1) * size);
        if (part.length < size / 2) return [];
        const scores: SoundLook["scores"] = {};
        const heard = classifications[0]?.categories ?? [], music = heard.find(({ categoryName }) => categoryName === MUSIC)?.score ?? 0, without = 1 - music;
        let voice = 0;
        for (const { categoryName, score: sure } of heard) {
            if (voices.has(categoryName)) voice += sure;
            const kind = kindOf.get(categoryName), score = sure * without;
            if (kind && score > Math.max(0.02, scores[kind] ?? 0)) scores[kind] = Math.round(score * 1000) / 1000;
        }
        const power = part.reduce((sum, value) => sum + value ** 2, 0) / part.length;
        return [{ atSec: Math.round((startSec + index * LOOK_SEC) * 100) / 100, level: Math.round(100 * Math.log10(power + 1e-9)) / 10, scores, voice: Math.round(voice * 100) / 100, music: Math.round(music * 100) / 100 }];
    });
}

self.onmessage = async ({ data }: MessageEvent<SoundsRequest>) => {
    try {
        if (data.type === "load") { await load(data.modelUrl); self.postMessage({ type: "ready" } satisfies SoundsReply); }
        else self.postMessage({ type: "heard", looks: hear(data) } satisfies SoundsReply);
    } catch (error) {
        self.postMessage({ type: "error", message: error instanceof Error ? error.message : String(error) } satisfies SoundsReply);
    }
};
