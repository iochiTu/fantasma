import type { AspectRatio, AudioCue, CaptionStyle, ClipTrim, FrameMode, RenderResolution, SpeechVoice, StillMotion } from "@fantasmai/contracts";
import { useEffect, useSyncExternalStore } from "react";

export const SHORTS_DATABASE = "fantasmai-shorts";
const STORE = "projects";
const CHANNEL = "fantasmai-shorts";

export type VisualSourceMode = "ai-video" | "ai-image" | "library";
export type StylePresetId = "cinematic" | "energetic" | "documentary" | "minimal" | "anime" | "custom";
export type ShotStepStatus = "idle" | "running" | "done" | "failed";
/** Who writes the script: a text model from the topic, or the user. */
export type ScriptMode = "ai" | "manual";

export const REFERENCE_KINDS = ["character", "outfit", "location", "product", "style"] as const;
export type VoiceProfile = { name: string; voice: SpeechVoice; language: string };

export type ShortCharacter = {
    id: string;
    kind?: typeof REFERENCE_KINDS[number];
    name: string;
    description: string;
    refAssetIds: string[];
    allShots: boolean;
    voiceProfile?: VoiceProfile;
};

export type ShortProjectShot = {
    id: string;
    prompt: string;
    caption: string;
    /** Undefined follows narration. An empty override hides this subtitle. */
    subtitle?: string;
    captionAtSec?: number;
    captionSec?: number;
    voiceAtSec?: number;
    voiceMuted?: boolean;
    crossfade?: boolean;
    clipTrim?: ClipTrim;
    durationSec: number;
    visualKind: "video" | "image";
    motion: StillMotion;
    localAssetId?: string;
    serverAssetId?: string;
    approvedFrame?: { assetId: string; serverAssetId?: string; durationSec: number };
    camera?: string;
    castOverrides?: Record<string, boolean>;
    takes?: ShotTake[];
    visualStatus: ShotStepStatus;
    visualError?: string;
    visualJobId?: string;
    /** When true on a video shot, the character speaks its dialogue directly on camera with native audio. */
    speaking?: boolean;
    /** The user's own video in this shot, and whether its sound is kept. It counts while that file is the shot's clip (footage.ts). */
    footage?: { assetId: string; sound: boolean };
    /** When true on a video shot (index > 0), starts from the last frame of the previous shot's video. */
    continueFromPrev?: boolean;
    voiceLocalAssetId?: string;
    voiceServerAssetId?: string;
    voiceDurationSec?: number;
    /** The narration the voice line reads; a different caption needs a new one (shotVoiceId). */
    voiceText?: string;
    speakerId?: string;
    voiceProfile?: VoiceProfile;
    voiceUsed?: VoiceProfile;
    voiceStatus: ShotStepStatus;
    voiceError?: string;
    voiceJobId?: string;
};

export type ShotTake = {
    assetId: string;
    serverAssetId?: string;
    createdAt: string;
    text: string;
} & (
    | { kind: "audio"; durationSec?: number; voiceUsed?: VoiceProfile }
    | { kind: "image" | "video"; durationSec: number; motion: StillMotion; clipTrim?: ClipTrim; approvedFrame?: ShortProjectShot["approvedFrame"] }
);

export type ShortRenderRecord = {
    id: string;
    assetId: string;
    durationSec: number;
    width: number;
    height: number;
    resolution: RenderResolution;
    aspectRatio: AspectRatio;
    frameMode?: FrameMode;
    locale?: string;
    createdAt: string;
    via: "browser" | "mcp-server";
};

export const PUBLISH_PLATFORMS = ["tiktok", "youtube", "instagram", "x"] as const;
export type PublishPlatform = (typeof PUBLISH_PLATFORMS)[number];
/** Where a video of this shape is most at home. */
export const defaultPlatform = (aspectRatio: AspectRatio): PublishPlatform => (aspectRatio === "16:9" ? "youtube" : aspectRatio === "1:1" ? "instagram" : "tiktok");

export type ShortPublishDraft = {
    platform: PublishPlatform;
    title: string;
    description: string;
    hashtags: string;
    discloseAi: boolean;
    updatedAt?: string;
    exportedAt?: string;
};

export type ShortBranding = {
    watermark?: string;
    outroEnabled?: boolean;
    outroTitle?: string;
    outroSubtitle?: string;
};

export type ShortProject = {
    id: string;
    title: string;
    topic: string;
    /** The topic as a suggestion filled it in, until the user types their own. */
    filledTopic?: string;
    /** Left out: "ai". */
    scriptMode?: ScriptMode;
    /** The script as the user typed or pasted it, before it was split into shots. */
    scriptText?: string;
    stylePreset: StylePresetId;
    customStyle: string;
    contentLocale: string;
    targetSec: number;
    aspectRatio: AspectRatio;
    resolution: RenderResolution;
    visualSource: VisualSourceMode;
    cast?: ShortCharacter[];
    videoModelId?: string;
    animationModelId?: string;
    imageModelId?: string;
    speechModelId?: string;
    textModelId?: string;
    voiceoverEnabled: boolean;
    voice: SpeechVoice;
    voiceProfile?: VoiceProfile;
    crossfadeEnabled: boolean;
    captionsEnabled: boolean;
    captionStyle: CaptionStyle;
    bgm?: { assetId: string; title: string; volume: number; duck: boolean; startSec?: number; atSec?: number };
    effects?: (AudioCue & { id: string; title: string; durationSec?: number })[];
    shots: ShortProjectShot[];
    renders: ShortRenderRecord[];
    publish?: ShortPublishDraft;
    /** Linked server story id when synced with Cloud (Mobile / AI Agents). */
    cloudStoryId?: string;
    cloudSyncedAt?: string;
    /** Series continuity metadata for multi-episode short dramas. */
    seriesId?: string;
    seriesTitle?: string;
    episodeNumber?: number;
    previousEpisodeId?: string;
    branding?: ShortBranding;
    createdAt: string;
    updatedAt: string;
};

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
    position: "bottom",
    size: "medium",
    color: "#FFFFFF",
    outlineColor: "#101010",
};

export function newShortShot(visualKind: "video" | "image" = "video", durationSec = 5, partial?: Partial<ShortProjectShot>): ShortProjectShot {
    return {
        id: `sh_${crypto.randomUUID()}`,
        prompt: "",
        caption: "",
        durationSec,
        visualKind,
        motion: "zoom_in",
        visualStatus: "idle",
        voiceStatus: "idle",
        ...partial,
    };
}

export function makeShortProject(locale: string): ShortProject {
    const now = new Date().toISOString();
    return {
        id: `short_${crypto.randomUUID()}`,
        title: "",
        topic: "",
        stylePreset: "cinematic",
        customStyle: "",
        contentLocale: locale || "en",
        targetSec: 30,
        aspectRatio: "9:16",
        resolution: "720p",
        visualSource: "ai-video",
        voiceoverEnabled: true,
        voice: "calm-woman",
        crossfadeEnabled: true,
        captionsEnabled: true,
        captionStyle: { ...DEFAULT_CAPTION_STYLE },
        shots: [],
        renders: [],
        createdAt: now,
        updatedAt: now,
    };
}

let opening: Promise<IDBDatabase> | undefined;

function openDb(): Promise<IDBDatabase> {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(SHORTS_DATABASE, 1);
        request.onupgradeneeded = () => {
            request.result.createObjectStore(STORE, { keyPath: "id" });
        };
        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => {
                db.close();
                opening = undefined;
            };
            resolve(db);
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error("[shorts] the shorts database is blocked by another tab"));
    });
    opening.catch(() => {
        opening = undefined;
    });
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
        transaction.onabort = () => reject(transaction.error ?? new Error("[shorts] write aborted"));
    });
}

const listeners = new Set<() => void>();
let channel: BroadcastChannel | undefined;
let hydrated = false;
let hydrating: Promise<void> | undefined;
let cachedList: ShortProject[] = [];
const cache = new Map<string, ShortProject>();
let writeChain: Promise<void> = Promise.resolve();

function rebuildList() {
    cachedList = [...cache.values()].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

function notify() {
    rebuildList();
    listeners.forEach((listener) => listener());
}

/** Changes of this tab that aren't stored yet, counted by project: what is stored is older, so it doesn't replace them. */
const unsaved = new Map<string, number>();

async function reloadFromDb() {
    const db = await openDb();
    const rows = await done(db.transaction(STORE).objectStore(STORE).getAll() as IDBRequest<ShortProject[]>);
    const kept = [...unsaved.keys()].map((id) => [id, cache.get(id)] as const);
    cache.clear();
    for (const row of rows) cache.set(row.id, row);
    for (const [id, project] of kept) {
        if (project) cache.set(id, project);
        else cache.delete(id);
    }
    hydrated = true;
    notify();
}

/** Projects other tabs changed, until they are read again ("all" from a tab that didn't say which). */
const changedElsewhere = new Set<string>();

/** Reads what other tabs changed, once this tab's own writes are through; changes heard meanwhile share one read. */
function catchUp(id: string | undefined) {
    const waiting = changedElsewhere.size > 0;
    changedElsewhere.add(id ?? "all");
    if (waiting) return;
    const read = async () => {
        const ids = [...changedElsewhere];
        changedElsewhere.clear();
        if (!hydrated || ids.includes("all")) return reloadFromDb();
        const store = (await openDb()).transaction(STORE).objectStore(STORE);
        const rows = await Promise.all(ids.map((one) => done(store.get(one) as IDBRequest<ShortProject | undefined>)));
        ids.forEach((one, index) => {
            const row = rows[index];
            if (unsaved.has(one)) return;
            if (row) cache.set(one, row);
            else cache.delete(one);
        });
        notify();
    };
    writeChain = writeChain.then(read, read).catch((error: unknown) => console.error("[shorts] another tab's change couldn't be read", error));
}

function ensureHydrated(): Promise<void> {
    if (hydrated) return Promise.resolve();
    hydrating ??= reloadFromDb().finally(() => {
        hydrating = undefined;
    });
    return hydrating;
}

function ensureChannel() {
    if (!channel && typeof BroadcastChannel !== "undefined") {
        channel = new BroadcastChannel(CHANNEL);
        channel.onmessage = (event: MessageEvent<{ id?: string } | undefined>) => catchUp(event.data?.id);
    }
    return channel;
}

function persistWrite(id: string, task: () => Promise<void>) {
    unsaved.set(id, (unsaved.get(id) ?? 0) + 1);
    const written = writeChain.then(task, task).finally(() => {
        const left = unsaved.get(id)! - 1;
        if (left) unsaved.set(id, left);
        else unsaved.delete(id);
    });
    writeChain = written.then(() => {
        ensureChannel()?.postMessage({ id });
    });
    return writeChain;
}

export async function readShortProjects(): Promise<ShortProject[]> {
    await ensureHydrated();
    return cachedList;
}

export async function readShortProject(id: string): Promise<ShortProject | undefined> {
    await ensureHydrated();
    return cache.get(id);
}

export async function saveShortProject(project: ShortProject): Promise<ShortProject> {
    await ensureHydrated();
    const next: ShortProject = { ...project, updatedAt: new Date().toISOString() };
    cache.set(next.id, next);
    notify();
    await persistWrite(next.id, async () => {
        const db = await openDb();
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put(next);
        await finished(tx);
    });
    return next;
}

export async function createShortProject(locale: string): Promise<ShortProject> {
    return saveShortProject(makeShortProject(locale));
}

/**
 * Once the projects are loaded the change shows before this returns: React puts a controlled field back to its old
 * value when an input event ends without a new one, so a change applied later would lose what was typed.
 */
export async function patchShortProject(id: string, updater: (current: ShortProject) => ShortProject): Promise<ShortProject | undefined> {
    if (!hydrated) await ensureHydrated();
    const current = cache.get(id);
    if (!current) return undefined;
    const candidate = updater(current);
    if (candidate === current) return current;
    const next: ShortProject = { ...candidate, updatedAt: new Date().toISOString() };
    cache.set(id, next);
    notify();
    await persistWrite(id, async () => {
        const db = await openDb();
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put(next);
        await finished(tx);
    });
    return next;
}

export async function deleteShortProject(id: string): Promise<boolean> {
    await ensureHydrated();
    if (!cache.has(id)) return false;
    cache.delete(id);
    notify();
    await persistWrite(id, async () => {
        const db = await openDb();
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).delete(id);
        await finished(tx);
    });
    return true;
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function useHydratedStore() {
    useEffect(() => {
        ensureChannel();
        void ensureHydrated();
    }, []);
    const isHydrated = useSyncExternalStore(subscribe, () => hydrated, () => false);
    const list = useSyncExternalStore(subscribe, () => cachedList, () => [] as ShortProject[]);
    return { isHydrated, list };
}

export function useShortProjects(): { projects: ShortProject[] | undefined; loading: boolean } {
    const { isHydrated, list } = useHydratedStore();
    return { projects: isHydrated ? list : undefined, loading: !isHydrated };
}

export function useShortProject(id: string | undefined): { project: ShortProject | undefined; loading: boolean } {
    const { isHydrated, list } = useHydratedStore();
    const project = id ? list.find((item) => item.id === id) : undefined;
    return { project, loading: Boolean(id) && !isHydrated };
}
