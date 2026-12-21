import AsyncStorage from "@react-native-async-storage/async-storage";
import type { ApiErrorCode, AspectRatio, CaptionStyle, ShortDraft } from "@fantasmai/contracts";
import { useEffect, useSyncExternalStore } from "react";
import { useAuth } from "./auth";
import { MOBILE_CAPTION_PRESETS } from "./components/safeZone";

/**
 * The short story being made (PLAN.md §6.2), kept on the phone between visits: the clips (a server batch) and the
 * render run on the server, so closing the app loses nothing, and this remembers which jobs belong to which shot.
 * Scoped per signed-in account in AsyncStorage with debounced writes for smooth typing.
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
    /** A unique request for this take, retained across disconnects until its job id is known. */
    pendingKey?: string;
    /** The server batch the pending take was handed to, until its job id is known. */
    batchId?: string;
    /** Why the last take couldn't start (it never became a job), until the shot is retried. */
    startError?: ApiErrorCode;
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
    captionStyle?: CaptionStyle;
    watermark?: string;
    music?: { assetId: string; name: string };
    renderJobId?: string;
    /** The video this phone rendered of it (a render in `localRenders`); let go of with any change, like renderJobId. */
    localRenderId?: string;
    /**
     * The clip batch being handed to the server: its Idempotency-Key and the shots' keys, saved before it is sent so a
     * retry after a lost answer gets the same batch instead of a second one.
     */
    submission?: { key: string; shotKeys: string[] };
};

const KEY_PREFIX = "fantasmai.shortStory.v1.";
const LEGACY_KEY = "fantasmai.shortStory.v1";
const WRITE_DEBOUNCE_MS = 300;

let activeUserId: string | undefined;
let current: ShortStory | null = null;
let loaded = false;
let writeTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

const keyFor = (userId: string) => `${KEY_PREFIX}${userId}`;

function notify() {
    listeners.forEach((listener) => listener());
}

function flushPersist(owner: string, value: ShortStory | null) {
    if (writeTimer) {
        clearTimeout(writeTimer);
        writeTimer = undefined;
    }
    const key = keyFor(owner);
    void (value ? AsyncStorage.setItem(key, JSON.stringify(value)) : AsyncStorage.removeItem(key)).catch(() => undefined);
}

function schedulePersist(owner: string, value: ShortStory | null, immediate = false) {
    if (immediate) return flushPersist(owner, value);
    if (writeTimer) clearTimeout(writeTimer);
    writeTimer = setTimeout(() => {
        writeTimer = undefined;
        flushPersist(owner, current && current.owner === owner ? current : null);
    }, WRITE_DEBOUNCE_MS);
}

function loadForUser(userId: string | undefined) {
    if (userId === activeUserId && loaded) return;
    if (writeTimer && activeUserId) {
        flushPersist(activeUserId, current && current.owner === activeUserId ? current : null);
    }
    activeUserId = userId;
    if (!userId) {
        current = null;
        loaded = true;
        notify();
        return;
    }
    loaded = false;
    current = null;
    notify();
    const target = userId;
    void AsyncStorage.getItem(keyFor(target)).then(async (saved) => {
        if (activeUserId !== target) return;
        let parsed: ShortStory | null = null;
        if (saved) {
            try { parsed = JSON.parse(saved) as ShortStory; } catch { /* broken save starts fresh */ }
        } else {
            // One-time read of legacy unscoped key if it belonged to this account.
            const legacy = await AsyncStorage.getItem(LEGACY_KEY).catch(() => null);
            if (legacy && activeUserId === target) {
                try {
                    const candidate = JSON.parse(legacy) as ShortStory;
                    if (candidate?.owner === target) {
                        parsed = candidate;
                        void AsyncStorage.setItem(keyFor(target), legacy).catch(() => undefined);
                        void AsyncStorage.removeItem(LEGACY_KEY).catch(() => undefined);
                    }
                } catch { /* ignore */ }
            }
        }
        if (activeUserId !== target) return;
        if (!loaded) current = parsed && parsed.owner === target ? parsed : null;
        loaded = true;
        notify();
    }).catch(() => {
        if (activeUserId !== target) return;
        loaded = true;
        notify();
    });
}

let nextId = Date.now();
export const newShotId = () => `shot_${(nextId++).toString(36)}`;

/** A file was deleted: if it was the short's music, the short goes without (its clips show as deleted by themselves). */
export function forgetDeletedAsset(assetId: string) {
    if (current?.music?.assetId === assetId) updateShortStory(({ music: _music, ...story }) => story);
}

/** Starts a new short from a draft, replacing the one before. */
export function startShortStory(owner: string, idea: string, draft: ShortDraft, settings: Pick<ShortStory, "aspectRatio" | "modelId" | "resolution">) {
    activeUserId = owner;
    loaded = true;
    current = {
        owner, idea, title: draft.title, ...settings, captions: true, captionStyle: MOBILE_CAPTION_PRESETS.viral,
        shots: draft.shots.map((shot) => ({ id: newShotId(), prompt: shot.prompt, caption: shot.caption, durationSec: shot.durationSec })),
    };
    notify();
    schedulePersist(owner, current, true);
}

/**
 * Changes the short. Anything that changes the finished video (shots, captions, music) drops the render, so
 * the next one uses it; the old video stays in the library.
 */
export function updateShortStory(change: (story: ShortStory) => ShortStory, { keepRender = false } = {}) {
    if (!current) return;
    const next = change(current);
    const jobChanged = next.renderJobId !== current.renderJobId || next.localRenderId !== current.localRenderId || next.submission !== current.submission || next.shots.some((shot, index) =>
        shot.pendingKey !== current?.shots[index]?.pendingKey || shot.jobId !== current?.shots[index]?.jobId || shot.batchId !== current?.shots[index]?.batchId);
    current = keepRender ? next : { ...next, renderJobId: undefined, localRenderId: undefined };
    notify();
    schedulePersist(current.owner, current, jobChanged);
}

export function updateShot(id: string, change: (shot: StoryShot) => StoryShot) {
    if (!current?.shots.some((shot) => shot.id === id)) return;
    updateShortStory((story) => ({ ...story, shots: story.shots.map((shot) => (shot.id === id ? change(shot) : shot)) }));
}

export function discardShortStory() {
    const owner = current?.owner ?? activeUserId;
    current = null;
    notify();
    if (owner) schedulePersist(owner, null, true);
}

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

/** The signed-in account's short story; `loaded` is false until the saved one has been read. */
export function useShortStory(): { story: ShortStory | null; loaded: boolean } {
    const auth = useAuth();
    const userId = auth.status === "signedIn" ? auth.userId : undefined;
    useEffect(() => { loadForUser(userId); }, [userId]);
    const story = useSyncExternalStore(subscribe, () => current);
    const ready = useSyncExternalStore(subscribe, () => loaded);
    return { story: story && story.owner === userId ? story : null, loaded: ready };
}
