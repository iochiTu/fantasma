import AsyncStorage from "@react-native-async-storage/async-storage";
import { File as LocalFile } from "expo-file-system";
import { useEffect, useSyncExternalStore } from "react";
import { useAuth } from "../auth";
import { deviceRendersFolder } from "./render";
import { changeRender, dropRender, parseRenderList, putRender, type LocalRender } from "./renderList";

/**
 * Videos rendered on this phone, per signed-in account (another account never sees them), kept in AsyncStorage; the
 * files are in the documents folder until the user deletes them.
 */

const KEY_PREFIX = "fantasmai.localRenders.v1.";

let activeUserId: string | undefined;
let current: LocalRender[] = [];
let loading: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

const keyFor = (userId: string) => `${KEY_PREFIX}${userId}`;

function set(userId: string, list: LocalRender[]) {
    if (userId !== activeUserId) return;
    current = list;
    listeners.forEach((listener) => listener());
    void AsyncStorage.setItem(keyFor(userId), JSON.stringify(list)).catch(() => undefined);
}

/** Switches to an account's list; resolves once it is read. */
function loadForUser(userId: string | undefined): Promise<void> {
    if (userId === activeUserId) return loading;
    activeUserId = userId;
    current = [];
    listeners.forEach((listener) => listener());
    if (!userId) return (loading = Promise.resolve());
    loading = AsyncStorage.getItem(keyFor(userId)).then((saved) => {
        if (activeUserId !== userId) return;
        // A file the phone no longer has (cleared by the user or the OS) drops out of the list.
        current = parseRenderList(saved).filter((item) => localRenderFile(item).exists);
        listeners.forEach((listener) => listener());
    }).catch(() => undefined);
    return loading;
}

/** The video file of a render made on this phone. */
export function localRenderFile(render: Pick<LocalRender, "fileName">): LocalFile {
    return new LocalFile(deviceRendersFolder(), render.fileName);
}

/** The signed-in account's renders on this phone, newest first. */
export function useLocalRenders(): LocalRender[] {
    const auth = useAuth();
    const userId = auth.status === "signedIn" ? auth.userId : undefined;
    useEffect(() => { void loadForUser(userId); }, [userId]);
    return useSyncExternalStore(subscribe, () => (userId === activeUserId ? current : NONE));
}

/** One empty list, so React sees the same answer while another account's list (or none) is loaded. */
const NONE: LocalRender[] = [];

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

export async function addLocalRender(userId: string, render: LocalRender): Promise<void> {
    await loadForUser(userId);
    set(userId, putRender(current, render));
}

export async function markLocalRenderUploaded(userId: string, id: string, assetId: string): Promise<void> {
    await loadForUser(userId);
    set(userId, changeRender(current, id, { uploadedAssetId: assetId }));
}

/** Deletes the video from the phone and forgets it. */
export async function deleteLocalRender(userId: string, render: LocalRender): Promise<void> {
    try {
        const file = localRenderFile(render);
        if (file.exists) file.delete();
    } catch { /* already gone */ }
    await loadForUser(userId);
    set(userId, dropRender(current, render.id));
}
