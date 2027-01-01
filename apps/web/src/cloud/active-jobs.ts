import { generationJobListSchema, type GenerationJob } from "@fantasmai/contracts";
import { useEffect, useSyncExternalStore } from "react";
import { cloudFetch, cloudJson } from "./api";
import { refreshCredits } from "./credits";

let activeJobs: GenerationJob[] = [];
const listeners = new Set<() => void>();
let pollingTimer: ReturnType<typeof setTimeout> | undefined;
let mountedCount = 0;

function notify() {
    listeners.forEach((listener) => listener());
}

export async function refreshActiveJobs(): Promise<void> {
    try {
        const { jobs } = await cloudJson("/v1/generations?status=active&limit=20", generationJobListSchema);
        activeJobs = jobs;
        notify();
    } catch {
        // Ignore transient offline errors; next poll retries.
    } finally {
        scheduleNext();
    }
}

function scheduleNext() {
    clearTimeout(pollingTimer);
    if (mountedCount <= 0) return;
    const delay = activeJobs.length > 0 ? 4_000 : 25_000;
    pollingTimer = setTimeout(() => {
        if (document.visibilityState === "visible") void refreshActiveJobs();
        else scheduleNext();
    }, delay);
}

/** The account's jobs that aren't finished, whoever started them; shell/making.tsx shows them. */
export function useActiveJobs(): GenerationJob[] {
    useEffect(() => {
        mountedCount++;
        if (mountedCount === 1) void refreshActiveJobs();
        const onVisible = () => { if (document.visibilityState === "visible") void refreshActiveJobs(); };
        document.addEventListener("visibilitychange", onVisible);
        return () => {
            mountedCount--;
            document.removeEventListener("visibilitychange", onVisible);
            if (mountedCount <= 0) clearTimeout(pollingTimer);
        };
    }, []);
    return useSyncExternalStore(
        (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        () => activeJobs,
    );
}

/** Stops one, and gives back the credits it held. */
export async function stopJob(id: string) {
    await cloudFetch(`/v1/generations/${encodeURIComponent(id)}/cancel`, { method: "POST" });
    await Promise.all([refreshActiveJobs(), refreshCredits()]);
}
