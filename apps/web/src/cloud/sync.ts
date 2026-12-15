import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { z } from "zod";
import type { SyncTransport } from "@infinite-canvas/plugin-sdk";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { t } from "@workbench/lib/i18n";
import { syncWorkspaceData } from "@workbench/services/app-sync";
import { cloudFetch, cloudJson } from "./api";

/**
 * The web app used to copy each account's workspace to the API (`/v1/sync/*`). Work now stays in this browser, so all
 * that is left is a copy made before: brought down once (one last sync merges anything only there into this browser),
 * and deleted from the server when the user asks.
 */
export type CloudCopyState = { bytes?: number; pulling: boolean };

const PULLED_PREFIX = "fantasmai:cloudCopyPulled:";
const usageSchema = z.object({ bytes: z.number().int().nonnegative() });

let state: CloudCopyState = { pulling: false };
const listeners = new Set<() => void>();

function update(patch: Partial<CloudCopyState>) {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
}

export function useCloudCopy(): CloudCopyState {
    return useSyncExternalStore((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    }, () => state);
}

/** How big the copy on the server is (0 without one). */
export async function refreshCloudCopy(): Promise<number> {
    const { bytes } = await cloudJson("/v1/sync", usageSchema);
    update({ bytes });
    return bytes;
}

function pulled(userId: string) {
    try { return localStorage.getItem(PULLED_PREFIX + userId) === "1"; } catch { return false; }
}

function markPulled(userId: string) {
    try { localStorage.setItem(PULLED_PREFIX + userId, "1"); } catch { /* tried again next start */ }
}

/**
 * Brings down a copy left on the server, once per account and browser, so nothing that was only there is lost. Not
 * finished (offline, say): tried again at the next start.
 */
export async function pullCloudCopyOnce(userId: string, transport: SyncTransport): Promise<void> {
    if (pulled(userId)) {
        await refreshCloudCopy().catch(() => undefined);
        return;
    }
    const bytes = await refreshCloudCopy().catch(() => undefined);
    if (bytes === undefined) return;
    if (!bytes) {
        markPulled(userId);
        return;
    }
    update({ pulling: true });
    const id = toast.loading(t("workbench:cloud.sync.initialSyncing"), { ...workbenchMessageOptions.info, duration: Infinity });
    try {
        await syncWorkspaceData(transport, new AbortController().signal);
        markPulled(userId);
        toast.success(t("workbench:cloud.sync.pulled"), { ...workbenchMessageOptions.success, id, duration: 8000 });
    } catch (error) {
        console.warn("[cloud] couldn't bring down the cloud copy", error);
        toast.error(t("workbench:cloud.sync.pullFailed"), { ...workbenchMessageOptions.error, id, duration: 8000 });
    } finally {
        update({ pulling: false });
    }
}

/** Deletes the copy from the server for good (this browser keeps its own work). */
export async function deleteCloudCopy(): Promise<void> {
    await cloudFetch("/v1/sync", { method: "DELETE" });
    update({ bytes: 0 });
}
