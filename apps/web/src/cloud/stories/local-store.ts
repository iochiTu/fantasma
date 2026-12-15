import { useAssetStore, type Asset as LibraryAsset } from "@workbench/stores/use-asset-store";
import type { LocalStory, StoryFiles } from "./local-model";

/**
 * Where the web app keeps its stories: an IndexedDB database of its own in this browser (the workbench's files hold
 * their images, lines and clips). Like the rest of the workspace it is the only copy, so local-data.ts clears it with
 * the workspace, and Back up and restore carries it.
 *
 * Every change is one read-and-write transaction, so two tabs can't lose each other's edits; the version check on top
 * (STORY_CHANGED) tells a tab that its view was stale. Tabs hear about each other's changes over a BroadcastChannel.
 */
export const STORIES_DATABASE = "fantasmai-stories";
const STORE = "stories";
const CHANNEL = "fantasmai-stories";

let opening: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(STORIES_DATABASE, 1);
        request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: "id" }); };
        request.onsuccess = () => {
            const db = request.result;
            // Another tab clearing local data (another account's, or a deleted account's) needs this connection closed.
            db.onversionchange = () => { db.close(); opening = undefined; };
            resolve(db);
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error("[stories] the stories database is blocked by another tab"));
    });
    opening.catch(() => { opening = undefined; });
    return opening;
}

function done<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

function finished(transaction: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error ?? new Error("[stories] write aborted"));
    });
}

export async function readStories(): Promise<LocalStory[]> {
    const db = await open();
    return done(db.transaction(STORE).objectStore(STORE).getAll() as IDBRequest<LocalStory[]>);
}

export async function readStory(id: string): Promise<LocalStory | undefined> {
    const db = await open();
    return done(db.transaction(STORE).objectStore(STORE).get(id) as IDBRequest<LocalStory | undefined>);
}

/** Saves a new story (or a copy brought in from the phone or a backup), replacing one with its id. */
export async function putStory(story: LocalStory): Promise<void> {
    const db = await open();
    const transaction = db.transaction(STORE, "readwrite");
    transaction.objectStore(STORE).put(story);
    await finished(transaction);
    announce(story.id);
}

export async function deleteStory(id: string): Promise<boolean> {
    const db = await open();
    const transaction = db.transaction(STORE, "readwrite");
    const store = transaction.objectStore(STORE);
    let found = false;
    store.get(id).onsuccess = (event) => {
        found = Boolean((event.target as IDBRequest).result);
        if (found) store.delete(id);
    };
    await finished(transaction);
    if (found) announce(id);
    return found;
}

/**
 * Changes one story in a single transaction: `change` gets the stored story and returns the new one (the same object
 * for no change). It must not wait on anything, or the transaction would close. Answers the stored story, or undefined
 * when there is no such story; what `change` throws is thrown.
 */
export async function changeStory(id: string, change: (story: LocalStory) => LocalStory): Promise<LocalStory | undefined> {
    const db = await open();
    const transaction = db.transaction(STORE, "readwrite");
    const store = transaction.objectStore(STORE);
    let result: LocalStory | undefined;
    let failure: unknown;
    store.get(id).onsuccess = (event) => {
        const current = (event.target as IDBRequest<LocalStory | undefined>).result;
        if (!current) return;
        try {
            result = change(current);
        } catch (error) {
            failure = error;
            transaction.abort();
            return;
        }
        if (result !== current) store.put(result);
    };
    try {
        await finished(transaction);
    } catch (error) {
        if (failure !== undefined) throw failure;
        throw error;
    }
    if (result) announce(id);
    return result;
}

// ── Change events: this tab's listeners, and other tabs through a BroadcastChannel ──

type Listener = (id: string) => void;
const listeners = new Set<Listener>();
let channel: BroadcastChannel | undefined;

function broadcast(): BroadcastChannel | undefined {
    if (channel || typeof BroadcastChannel === "undefined") return channel;
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (event: MessageEvent<{ id?: unknown }>) => {
        if (typeof event.data?.id === "string") for (const listener of listeners) listener(event.data.id);
    };
    return channel;
}

function announce(id: string) {
    for (const listener of listeners) listener(id);
    broadcast()?.postMessage({ id });
}

/** Called with a story's id whenever this tab or another one changes it. */
export function onStoryChange(listener: Listener): () => void {
    broadcast();
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

// ── The files stories name: assets of the workbench's Library ───────────────

/** Waits until the Library has been read, so a story's files aren't taken for deleted ones. */
export function whenFilesLoaded(): Promise<void> {
    const loaded = () => useAssetStore.getState().hydrated || Boolean(useAssetStore.getState().loadError);
    if (loaded()) return Promise.resolve();
    return new Promise((resolve) => {
        const unsubscribe = useAssetStore.subscribe(() => {
            if (!loaded()) return;
            unsubscribe();
            resolve();
        });
        if (loaded()) { unsubscribe(); resolve(); }
    });
}

export const libraryAsset = (id: string): LibraryAsset | undefined => useAssetStore.getState().assets.find((asset) => asset.id === id);

/** A file's length in seconds, as saved with it when a story's line or clip came in. */
export function fileDurationSec(asset: LibraryAsset | undefined): number | undefined {
    const value = asset?.metadata?.durationSec;
    return typeof value === "number" && value > 0 ? value : undefined;
}

/** The Library as a story sees it. */
export function storyFiles(assets: readonly LibraryAsset[] = useAssetStore.getState().assets): StoryFiles {
    const byId = new Map(assets.map((asset) => [asset.id, asset]));
    return {
        has: (id, kind) => {
            const asset = byId.get(id);
            return Boolean(asset && asset.kind !== "text" && (!kind || asset.kind === kind));
        },
        durationSec: (id) => fileDurationSec(byId.get(id)),
    };
}
