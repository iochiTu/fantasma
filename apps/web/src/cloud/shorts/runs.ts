import { useSyncExternalStore } from "react";
import type { PipelineProgress } from "./pipeline";

/** Which Shorts are being made in this tab, and by whom: the page's own run and an assistant's never work on the same one at once. */
export type ShortRun = { by: "page" | "assistant"; progress?: PipelineProgress };

const runs = new Map<string, ShortRun>();
const listeners = new Set<() => void>();
const set = (id: string, run: ShortRun | undefined) => {
    if (run) runs.set(id, run);
    else runs.delete(id);
    for (const listener of listeners) listener();
};

/** Takes the Short; call the answer when done. Null when something is being made in it already. */
export function claimShort(id: string, by: ShortRun["by"]): (() => void) | null {
    if (runs.has(id)) return null;
    set(id, { by });
    return () => set(id, undefined);
}
/** How far an assistant's run is, for the page to show. */
export const noteProgress = (id: string, progress: PipelineProgress) => { const run = runs.get(id); if (run) set(id, { ...run, progress }); };

export const shortRun = (id: string) => runs.get(id);
export const useShortRun = (id: string | undefined): ShortRun | undefined => useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}, () => (id ? runs.get(id) : undefined));
