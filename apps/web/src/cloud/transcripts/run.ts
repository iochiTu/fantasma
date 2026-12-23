import { SpeechError, modelUrl, type SpeechErrorCode, type SpeechEvent, type SpeechLanguage, type SpeechQuality } from "@fantasmai/transcribe";
import { transcribeFile } from "@fantasmai/transcribe/frame";
import { useSyncExternalStore } from "react";
import { acquireWakeLock } from "../stories/render";
import { saveTranscript, type Transcript } from "./store";

export type Source = { file: Blob; title: string; kind: "video" | "audio"; assetId?: string };
export type Run = { id: string; title: string; event?: Exclude<SpeechEvent, { type: "done" | "error" }>; startedAt: number };

/** One at a time, apart from the page, so it goes on while the user is elsewhere in the app. */
let current: (Run & { controller: AbortController }) | null = null;
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useRun = (): Run | null => useSyncExternalStore(subscribe, () => current);
export const stopRun = () => current?.controller.abort();

/** Files the user chose in this visit, to play next to their text. They aren't stored. */
const chosen = new Map<string, Blob>();
export const chosenFile = (id: string) => chosen.get(id);
export function keepFile(id: string, file: Blob) { chosen.set(id, file); notify(); }
export const useChosenFile = (id: string | undefined): Blob | undefined => useSyncExternalStore(subscribe, () => (id ? chosen.get(id) : undefined));

const warn = (event: BeforeUnloadEvent) => event.preventDefault();

/** What went wrong, for the page to explain; null when it was stopped before anything was written. */
export type Outcome = { id: string; empty: boolean } | { error: SpeechErrorCode } | null;

export async function startRun(source: Source, { quality, language }: { quality: SpeechQuality; language?: SpeechLanguage }): Promise<Outcome> {
    if (current) throw new Error("[transcripts] one is already running");
    const controller = new AbortController(), id = crypto.randomUUID(), now = new Date().toISOString();
    current = { id, title: source.title, startedAt: Date.now(), controller };
    notify();
    window.addEventListener("beforeunload", warn);
    const save = (rest: Pick<Transcript, "language" | "durationSec" | "sentences" | "stoppedAtSec">) => {
        chosen.set(id, source.file);
        return saveTranscript({ id, title: source.title, kind: source.kind, ...(source.assetId ? { assetId: source.assetId } : {}), quality, createdAt: now, updatedAt: now, ...rest });
    };
    const releaseLock = await acquireWakeLock(controller.signal);
    try {
        const result = await transcribeFile(source.file, { quality, ...(language ? { language } : {}), modelUrl: modelUrl(quality, import.meta.env.VITE_SPEECH_MODELS_URL) }, {
            pageUrl: `${import.meta.env.BASE_URL}speech/index.html`,
            signal: controller.signal,
            onEvent: (event) => {
                if (event.type === "done" || event.type === "error" || !current) return;
                current = { ...current, event };
                notify();
            },
        });
        if (!result.sentences.length) return { id, empty: true };
        await save(result);
        return { id, empty: false };
    } catch (error) {
        if (controller.signal.aborted) {
            // What was written until then is worth keeping.
            const event = (current as Run | null)?.event;
            if (event?.type !== "progress" || !event.sentences.length) return null;
            const stoppedAtSec = event.sentences.at(-1)!.endSec;
            await save({ language: event.language, durationSec: stoppedAtSec, sentences: event.sentences, stoppedAtSec });
            return { id, empty: false };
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
