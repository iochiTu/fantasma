import type { CutawayRange, Framing, SoundKind, SoundMoment, SpeechLanguage, SpeechQuality, TimeRange, TranscriptSentence } from "@fantasmai/transcribe";
import { useEffect, useState } from "react";
import type { ShortPublishDraft } from "../shorts/store";

/** Also in local-data.ts, which removes another account's work. */
export const TRANSCRIPTS_DATABASE = "fantasmai-transcripts";
const STORE = "transcripts";

/** A picture or video from the Library, shown over a spoken line of a clip. `ai`: made by AI. */
export type Cutaway = CutawayRange & { id: string; assetId: string; kind: "image" | "video"; ai: boolean };

/** A short clip of the video, for the Clipping section. Its captions are the transcript's sentences between its times. */
export type Clip = {
    id: string;
    startSec: number;
    endSec: number;
    title: string;
    /** Why the model picked it, and how strong it thinks it is (0-100). */
    reason?: string;
    score?: number;
    /** Found by this sound, not by what is said. */
    heard?: SoundKind;
    /** Picked by the model and not touched since: looking again may replace it. */
    suggested?: boolean;
    /** Its words were heard again with the accurate model. */
    rechecked?: boolean;
    /** What part of a wide picture to keep: 0 its left edge, 1 its right. Left out: the middle. */
    cropX?: number;
    /** Where the speaker is, for a frame that follows them. Found in the picture, and changed by the user. */
    framing?: Framing;
    /** Shown in the place of the speaker, who is still heard. */
    cutaways?: Cutaway[];
    /** The finished video in the Library. Forgotten when the clip changes, since the video no longer shows it. */
    assetId?: string;
    /** What the user (or the text model) wrote to post with it. The rest follows the clip and its video. */
    post?: Partial<ShortPublishDraft>;
};

/** What was said in one file. Only the text is kept: the file stays where the user has it. */
export type Transcript = {
    id: string;
    title: string;
    kind: "video" | "audio";
    /** The file in the Library, when it came from there. */
    assetId?: string;
    durationSec: number;
    language: SpeechLanguage | string;
    quality: SpeechQuality;
    sentences: TranscriptSentence[];
    /** Where nobody speaks. Left out in transcripts made before they were noted. */
    pauses?: TimeRange[];
    /** How people react, and loud action. Listened for when clips are first looked for. */
    sounds?: SoundMoment[];
    /** Where nothing is said or sung, so lines written down there were made up. Noted with `sounds`. */
    silent?: TimeRange[];
    /** The user corrected a line: none is left out any more. */
    corrected?: true;
    /** The user stopped it: the text ends here. */
    stoppedAtSec?: number;
    clips?: Clip[];
    createdAt: string;
    updatedAt: string;
};

let opening: Promise<IDBDatabase> | undefined;
function openDb(): Promise<IDBDatabase> {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(TRANSCRIPTS_DATABASE, 1);
        request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: "id" }); };
        request.onsuccess = () => {
            request.result.onversionchange = () => { request.result.close(); opening = undefined; };
            resolve(request.result);
        };
        request.onerror = () => reject(request.error);
    });
    opening.catch(() => { opening = undefined; });
    return opening;
}

const listeners = new Set<() => void>();
const channel = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel(TRANSCRIPTS_DATABASE);
let all: Transcript[] | undefined;
let writes: Promise<unknown> = Promise.resolve();

function show(next: Transcript[]) {
    all = next.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    for (const listener of listeners) listener();
}

async function load() {
    const store = (await openDb()).transaction(STORE).objectStore(STORE);
    const rows = await new Promise<Transcript[]>((resolve, reject) => {
        const request = store.getAll() as IDBRequest<Transcript[]>;
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    show(rows);
}
const failed = (error: unknown) => console.error("[transcripts] the list couldn't be read", error);
// After this tab's own writes, or their text would be lost.
if (channel) channel.onmessage = () => { if (all) writes = writes.then(load).catch(failed); };

function write(change: (store: IDBObjectStore) => void): Promise<void> {
    const task = async () => {
        const transaction = (await openDb()).transaction(STORE, "readwrite");
        change(transaction.objectStore(STORE));
        await new Promise<void>((resolve, reject) => {
            transaction.oncomplete = () => resolve();
            transaction.onerror = transaction.onabort = () => reject(transaction.error ?? new Error("[transcripts] write aborted"));
        });
        channel?.postMessage("changed");
    };
    const written = writes.then(task, task);
    writes = written.catch(() => undefined);
    return written;
}

/** Shows at once (typing needs it) and is then stored. */
export async function saveTranscript(transcript: Transcript): Promise<void> {
    if (!all) await load();
    const next = { ...transcript, updatedAt: new Date().toISOString() };
    show([next, ...all!.filter(({ id }) => id !== next.id)]);
    await write((store) => store.put(next));
}

/** A transcript as it is now. */
export async function readTranscript(id: string): Promise<Transcript | undefined> {
    if (!all) await load();
    return all!.find((transcript) => transcript.id === id);
}

export async function readTranscripts(): Promise<Transcript[]> {
    if (!all) await load();
    return all!;
}

/** Changes a transcript as it is now, however long ago the caller read it. Nothing happens if it was deleted. */
export async function patchTranscript(id: string, change: (current: Transcript) => Transcript): Promise<void> {
    const current = all ? all.find((transcript) => transcript.id === id) : await readTranscript(id);
    if (current) await saveTranscript(change(current));
}

export const patchClips = (id: string, change: (clips: Clip[]) => Clip[]) => patchTranscript(id, (current) => ({ ...current, clips: change(current.clips ?? []) }));

export async function deleteTranscript(id: string): Promise<void> {
    show((all ?? []).filter((transcript) => transcript.id !== id));
    await write((store) => store.delete(id));
}

/** Tells once when a transcript is deleted, here or in another tab, so that work on it can stop. Answers how to stop waiting for it. */
export function onDeleted(id: string, tell: () => void): () => void {
    const stop = () => { listeners.delete(check); };
    const check = () => { if (all && !all.some((transcript) => transcript.id === id)) { stop(); tell(); } };
    listeners.add(check);
    return stop;
}

/** Every transcript in this browser, newest first; undefined while they load. */
export function useTranscripts(): Transcript[] | undefined {
    const [list, setList] = useState(all);
    useEffect(() => {
        const update = () => setList(all);
        listeners.add(update);
        if (all) update();
        else void load().catch((error: unknown) => { failed(error); show([]); });
        return () => { listeners.delete(update); };
    }, []);
    return list;
}
