import AsyncStorage from "@react-native-async-storage/async-storage";
import type { AspectRatio, ShortDraft } from "@fantasmai/contracts";
import { useSyncExternalStore } from "react";
import { useAuth } from "./auth";

/**
 * The short story being made (PLAN.md §6.2), kept on the phone between visits: the clips and the render run
 * on the server, so closing the app loses nothing, and this remembers which jobs belong to which shot.
 * One at a time, per signed-in account.
 */

export type StoryShot = {
    id: string;
    prompt: string;
    caption: string;
    durationSec: number;
    /** The latest clip job for this shot. Older takes stay in the library. */
    jobId?: string;
    /** What that clip was made from: when the shot is edited afterwards, the clip is out of date until retaken. */
    take?: { prompt: string; durationSec: number };
    /** Wants a clip but hasn't started one yet (Generate all starts a few at a time). */
    waiting?: boolean;
};

export type ShortStory = {
    /** The account it belongs to; another account never sees it. */
    owner: string;
    idea: string;
    title: string;
    aspectRatio: AspectRatio;
    modelId: string;
    resolution: string;
    shots: StoryShot[];
    captions: boolean;
    music?: { assetId: string; name: string };
    renderJobId?: string;
};

const KEY = "fantasmai.shortStory.v1";
let current: ShortStory | null = null;
let loaded = false;
const listeners = new Set<() => void>();

void AsyncStorage.getItem(KEY).then((saved) => {
    // Something set while it was loading is newer than what was saved.
    if (!loaded && saved) {
        try { current = JSON.parse(saved) as ShortStory; } catch { /* a broken save starts fresh */ }
    }
    loaded = true;
    listeners.forEach((listener) => listener());
}).catch(() => {
    loaded = true;
    listeners.forEach((listener) => listener());
});

function emit() {
    listeners.forEach((listener) => listener());
    void (current ? AsyncStorage.setItem(KEY, JSON.stringify(current)) : AsyncStorage.removeItem(KEY)).catch(() => undefined);
}

let nextId = Date.now();
export const newShotId = () => `shot_${(nextId++).toString(36)}`;

/** A file was deleted: if it was the short's music, the short goes without (its clips show as deleted by themselves). */
export function forgetDeletedAsset(assetId: string) {
    if (current?.music?.assetId === assetId) updateShortStory(({ music: _music, ...story }) => story);
}

/** Starts a new short from a draft, replacing the one before. */
export function startShortStory(owner: string, idea: string, draft: ShortDraft, settings: Pick<ShortStory, "aspectRatio" | "modelId" | "resolution">) {
    loaded = true;
    current = {
        owner, idea, title: draft.title, ...settings, captions: true,
        shots: draft.shots.map((shot) => ({ id: newShotId(), prompt: shot.prompt, caption: shot.caption, durationSec: shot.durationSec })),
    };
    emit();
}

/**
 * Changes the short. Anything that changes the finished video (shots, captions, music) drops the render, so
 * the next one uses it; the old video stays in the library.
 */
export function updateShortStory(change: (story: ShortStory) => ShortStory, { keepRender = false } = {}) {
    if (!current) return;
    const next = change(current);
    current = keepRender ? next : { ...next, renderJobId: undefined };
    emit();
}

export function updateShot(id: string, change: (shot: StoryShot) => StoryShot) {
    updateShortStory((story) => ({ ...story, shots: story.shots.map((shot) => (shot.id === id ? change(shot) : shot)) }));
}

export function discardShortStory() {
    current = null;
    emit();
}

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

/** The signed-in account's short story; `loaded` is false until the saved one has been read. */
export function useShortStory(): { story: ShortStory | null; loaded: boolean } {
    const auth = useAuth();
    const story = useSyncExternalStore(subscribe, () => current);
    const ready = useSyncExternalStore(subscribe, () => loaded);
    const userId = auth.status === "signedIn" ? auth.userId : undefined;
    return { story: story && story.owner === userId ? story : null, loaded: ready };
}
