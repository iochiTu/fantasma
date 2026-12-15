import { useEffect, useState } from "react";

/**
 * The web app's work lives only in this browser's storage, which a browser may clear when the disk runs low unless
 * the site's storage is persistent. Persistence is asked for once at startup; browsers that decide on their own
 * (Chrome, by how the site is used) or never grant it leave it best-effort, and the account menu says so.
 */
export type BrowserStorage = { usedBytes?: number; quotaBytes?: number; persisted?: boolean };

export async function requestPersistentStorage(): Promise<boolean> {
    try {
        if (!navigator.storage?.persist) return false;
        if (await navigator.storage.persisted()) return true;
        return await navigator.storage.persist();
    } catch {
        return false;
    }
}

export async function readBrowserStorage(): Promise<BrowserStorage> {
    try {
        const [estimate, persisted] = await Promise.all([navigator.storage?.estimate?.(), navigator.storage?.persisted?.()]);
        return { usedBytes: estimate?.usage, quotaBytes: estimate?.quota, persisted };
    } catch {
        return {};
    }
}

/** Read again whenever `refresh` changes (opening the account menu, say). */
export function useBrowserStorage(refresh: unknown): BrowserStorage {
    const [storage, setStorage] = useState<BrowserStorage>({});
    useEffect(() => {
        let live = true;
        void readBrowserStorage().then((value) => { if (live) setStorage(value); });
        return () => { live = false; };
    }, [refresh]);
    return storage;
}
