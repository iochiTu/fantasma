import { useSyncExternalStore } from "react";
import type { SyncTransport } from "@infinite-canvas/plugin-sdk";
import { syncWorkspaceData } from "@workbench/services/app-sync";
import { SignedOutError } from "./auth";
import { CloudSyncError } from "./transport";

/** What the account menu tells the user when the last sync didn't finish. */
export type SyncProblem = "offline" | "auth" | "quota" | "failed";
export type CloudSyncState = { running: boolean; lastSyncedAt?: number; problem?: SyncProblem };

/** How often a visible tab syncs. Hiding the tab and coming back online also sync. */
const INTERVAL_MS = 2 * 60_000;
/** Back from another tab or app after this long: pull what other devices changed. */
const STALE_MS = 30_000;
const QUICK_RETRIES = 3;

let state: CloudSyncState = { running: false };
const listeners = new Set<() => void>();
let transport: SyncTransport | null = null;
let controller = new AbortController();
let current: Promise<boolean> | null = null;
let again = false;
let timer: ReturnType<typeof setInterval> | undefined;

function update(patch: Partial<CloudSyncState>) {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
}

export function useCloudSync(): CloudSyncState {
    return useSyncExternalStore((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    }, () => state);
}

const codeOf = (error: unknown) => error && typeof error === "object" && "code" in error ? (error as { code: unknown }).code : undefined;

/**
 * Some failures only mean "try again": another device published first (REMOTE_CONFLICT), or the user
 * changed something while this sync ran (PLUGIN_CONFLICT). Errors are read by code, not instanceof,
 * as upstream does, because plugins may bundle their own copy of the SDK.
 */
function classify(error: unknown): SyncProblem | "retry" {
    if (error instanceof SignedOutError) return "auth";
    if (error instanceof CloudSyncError) return error.code === "STORAGE_QUOTA_EXCEEDED" ? "quota" : "auth";
    const code = codeOf(error);
    if (code === "REMOTE_CONFLICT" || code === "PLUGIN_CONFLICT") return "retry";
    return navigator.onLine ? "failed" : "offline";
}

const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    const id = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(id); reject(signal.reason); }, { once: true });
});

async function runOnce(): Promise<boolean> {
    const signal = controller.signal;
    for (let attempt = 0; ; attempt++) {
        try {
            await syncWorkspaceData(transport!, signal);
            update({ lastSyncedAt: Date.now(), problem: undefined });
            return true;
        } catch (error) {
            if (signal.aborted) return false;
            const problem = classify(error);
            if (problem === "retry" && attempt < QUICK_RETRIES) {
                await pause(2_000 * (attempt + 1), signal).catch(() => undefined);
                if (signal.aborted) return false;
                continue;
            }
            console.warn("[cloud] sync failed", error);
            update({ problem: problem === "retry" ? "failed" : problem });
            return false;
        }
    }
}

/** Syncs now, or right after the sync that's already running. Resolves true once everything is synced. */
export function syncNow(): Promise<boolean> {
    if (!transport) return Promise.resolve(false);
    if (current) {
        again = true;
        return current;
    }
    update({ running: true });
    current = (async () => {
        let ok: boolean;
        do {
            again = false;
            ok = await runOnce();
        } while (again && !controller.signal.aborted);
        return ok;
    })().finally(() => {
        current = null;
        update({ running: false });
    });
    return current;
}

function autoSyncAllowed() {
    return state.problem !== "auth" && state.problem !== "quota";
}

function onVisibility() {
    if (!autoSyncAllowed()) return;
    if (document.visibilityState === "hidden") void syncNow();
    else if (Date.now() - (state.lastSyncedAt ?? 0) > STALE_MS) void syncNow();
}

function onOnline() {
    if (autoSyncAllowed()) void syncNow();
}

/** Syncs at startup (pulling other devices' work), then every couple of minutes and on tab changes. */
export function startCloudSync(next: SyncTransport) {
    transport = next;
    controller = new AbortController();
    void syncNow();
    timer = setInterval(() => { if (document.visibilityState === "visible" && autoSyncAllowed()) void syncNow(); }, INTERVAL_MS);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
}

export function stopCloudSync() {
    controller.abort();
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("online", onOnline);
    transport = null;
}
