import type { SpeechLanguage, SpeechQuality, TranscriptSentence } from "@fantasmai/transcribe";
import { useEffect, useState } from "react";

/** Also in local-data.ts, which removes another account's work. */
export const TRANSCRIPTS_DATABASE = "fantasmai-transcripts";
const STORE = "transcripts";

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
    /** The user stopped it: the text ends here. */
    stoppedAtSec?: number;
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

export async function deleteTranscript(id: string): Promise<void> {
    show((all ?? []).filter((transcript) => transcript.id !== id));
    await write((store) => store.delete(id));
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
