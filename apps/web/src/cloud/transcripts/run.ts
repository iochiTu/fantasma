import { SpeechError, clipName, hearAround, heardInside, isSpeechLanguage, modelUrl, reallySaid, replacePauses, replaceSentences, type SpeechJob, type SpeechErrorCode, type SpeechEvent, type SpeechLanguage, type SpeechQuality } from "@fantasmai/transcribe";
import { transcribeFile } from "@fantasmai/transcribe/frame";
import { useSyncExternalStore } from "react";
import { acquireWakeLock } from "../stories/render";
import { patchTranscript, saveTranscript, type Clip, type Transcript } from "./store";

export type Source = { file: Blob; title: string; kind: "video" | "audio"; assetId?: string; /** Keep its words and clips in the account too. */ account?: boolean };
export type Run = { id: string; title: string; event?: Exclude<SpeechEvent, { type: "done" | "error" }>; startedAt: number; /** When clips are heard again: which one. */ clip?: { number: number; total: number } };

/** One at a time, apart from the page, so it goes on while the user is elsewhere in the app. */
let current: (Run & { controller: AbortController }) | null = null;
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const runNow = (): Run | null => current;
export const useRun = (): Run | null => useSyncExternalStore(subscribe, () => current);
export const stopRun = () => current?.controller.abort();
/** Resolves when nothing is being written down. */
export const runIdle = (signal: AbortSignal) => idle(subscribe, () => !current, signal);

/** Waits until `free`, or throws when stopped. */
export function idle(subscribeTo: (listener: () => void) => () => void, free: () => boolean, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        const end = () => { leave(); signal.removeEventListener("abort", check); };
        const check = () => {
            if (signal.aborted) { end(); reject(signal.reason); }
            else if (free()) { end(); resolve(); }
        };
        const leave = subscribeTo(check);
        signal.addEventListener("abort", check);
        check();
    });
}
/** Stops with the caller, too. */
const linked = (signal: AbortSignal | undefined) => {
    const controller = new AbortController();
    if (signal?.aborted) controller.abort();
    signal?.addEventListener("abort", () => controller.abort(), { once: true, signal: controller.signal });
    return controller;
};

/** Files the user chose in this visit, to play next to their text. They aren't stored. */
const chosen = new Map<string, Blob>();
export const chosenFile = (id: string) => chosen.get(id);
export function keepFile(id: string, file: Blob) { chosen.set(id, file); notify(); }
export const useChosenFile = (id: string | undefined): Blob | undefined => useSyncExternalStore(subscribe, () => (id ? chosen.get(id) : undefined));

const warn = (event: BeforeUnloadEvent) => event.preventDefault();

/** What went wrong, for the page to explain; null when it was stopped before anything was written. `stopped`: the text ends where it was stopped. */
export type Outcome = { id: string; empty: boolean; stopped?: boolean } | { error: SpeechErrorCode } | null;

/** Runs the speech page on a file and shows how far it is. */
const listen = (file: Blob, job: Omit<SpeechJob, "modelUrl">, signal: AbortSignal) =>
    transcribeFile(file, { ...job, modelUrl: modelUrl(job.quality, import.meta.env.VITE_SPEECH_MODELS_URL) }, {
        pageUrl: `${import.meta.env.BASE_URL}speech/index.html`,
        signal,
        onEvent: (event) => {
            if (event.type === "done" || event.type === "error" || !current) return;
            current = { ...current, event };
            notify();
        },
    });

/** Hears the given clips again with the accurate model and puts the better words in the transcript. Answers how many were done, or what went wrong. */
export async function recheckClips(transcript: Transcript, clips: readonly Clip[], file: Blob, stop?: AbortSignal): Promise<number | { error: SpeechErrorCode }> {
    if (current) throw new Error("[transcripts] one is already running");
    const controller = linked(stop), { signal } = controller, language = transcript.language;
    let done = 0;
    window.addEventListener("beforeunload", warn);
    // Set before anything is awaited, so a second click can't start another.
    current = { id: transcript.id, title: clipName(clips[0]!, transcript.sentences), startedAt: Date.now(), controller };
    notify();
    const releaseLock = await acquireWakeLock(signal);
    try {
        for (const [index, clip] of clips.entries()) {
            current = { id: transcript.id, title: clipName(clip, transcript.sentences), startedAt: Date.now(), clip: { number: index + 1, total: clips.length }, controller };
            notify();
            const around = hearAround(clip, transcript.durationSec);
            const { sentences, pauses } = await listen(file, { quality: "accurate", ...(isSpeechLanguage(language) ? { language } : {}), ...around }, signal);
            const heard = heardInside(sentences, clip, transcript.sentences, transcript.durationSec);
            await patchTranscript(transcript.id, (now) => ({
                ...now, sentences: heard ? replaceSentences(now.sentences, clip, now.corrected ? heard.sentences : reallySaid(heard.sentences, now.silent)) : now.sentences,
                ...(heard && now.pauses ? { pauses: replacePauses(now.pauses, around, pauses) } : {}),
                clips: now.clips?.map((item) => (item.id === clip.id && item.startSec === clip.startSec && item.endSec === clip.endSec ? { ...item, ...(item.heard ? {} : heard?.range), rechecked: true, suggested: undefined, assetId: undefined } : item)),
            }));
            done++;
        }
        return done;
    } catch (error) {
        if (signal.aborted) return done;
        console.warn("[transcripts]", error);
        return { error: error instanceof SpeechError ? error.code : "failed" };
    } finally {
        releaseLock();
        window.removeEventListener("beforeunload", warn);
        current = null;
        notify();
    }
}

export async function startRun(source: Source, { quality, language }: { quality: SpeechQuality; language?: SpeechLanguage }, stop?: AbortSignal, /** A video in which nobody speaks is still good for clips. */ keepSilent = false): Promise<Outcome> {
    if (current) throw new Error("[transcripts] one is already running");
    const controller = linked(stop), id = crypto.randomUUID(), now = new Date().toISOString();
    current = { id, title: source.title, startedAt: Date.now(), controller };
    notify();
    window.addEventListener("beforeunload", warn);
    const save = (rest: Pick<Transcript, "language" | "durationSec" | "sentences" | "pauses" | "stoppedAtSec">) => {
        chosen.set(id, source.file);
        return saveTranscript({ id, title: source.title, kind: source.kind, ...(source.assetId ? { assetId: source.assetId } : {}), ...(source.account ? { account: { version: 0 } } : {}), quality, createdAt: now, updatedAt: now, ...rest });
    };
    const releaseLock = await acquireWakeLock(controller.signal);
    try {
        const result = await listen(source.file, { quality, ...(language ? { language } : {}) }, controller.signal);
        if (!result.sentences.length && !keepSilent) return { id, empty: true };
        await save(result);
        return { id, empty: false };
    } catch (error) {
        if (controller.signal.aborted) {
            // What was written until then is worth keeping.
            const event = (current as Run | null)?.event;
            if (event?.type !== "progress" || !event.sentences.length) return null;
            const stoppedAtSec = event.sentences.at(-1)!.endSec;
            await save({ language: event.language, durationSec: stoppedAtSec, sentences: event.sentences, pauses: event.pauses, stoppedAtSec });
            return { id, empty: false, stopped: true };
        }
        console.warn("[transcripts]", error);
        return { error: error instanceof SpeechError ? error.code : "failed" };
    } finally {
        releaseLock();
        window.removeEventListener("beforeunload", warn);
        current = null;
        notify();
    }
}
