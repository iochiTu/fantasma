import { localStatusSchema, type LocalModel, type LocalStatus, type ModelCatalogEntry } from "@fantasmai/contracts";
import { useSyncExternalStore } from "react";
import { LocalAppError, acceptLicence as accept, readStatus } from "./client";
import { isLocalModel, localEntry, localModelValue, readyModels } from "./models";

/**
 * Whether this browser uses the user's own graphics card, and what that computer last said it can do. Off until the
 * user presses Connect: before that nothing asks for the address, since the browser may show a question about it.
 */
const KEY = "fantasmai:this-computer";

/** `denied`: the browser was told not to let this site reach the computer. `browser`: this one never does. */
export type ThisComputerProblem = "denied" | "browser" | "unreachable" | "version" | "failed";
export type ThisComputer = { on: boolean; looking: boolean; status?: LocalStatus; problem?: ThisComputerProblem };

function saved(): ThisComputer {
    try {
        const kept = JSON.parse(localStorage.getItem(KEY) ?? "null") as { status?: unknown } | null;
        const status = localStatusSchema.safeParse(kept?.status);
        // Kept, so that its models can be chosen before the local app has answered.
        return kept && status.success ? { on: true, looking: false, status: status.data } : { on: false, looking: false };
    } catch { return { on: false, looking: false }; }
}

let current: ThisComputer | undefined;
const listeners = new Set<() => void>();
export const thisComputer = (): ThisComputer => (current ??= saved());

function change(next: ThisComputer) {
    current = next;
    try {
        if (next.on) localStorage.setItem(KEY, JSON.stringify({ status: next.status }));
        else localStorage.removeItem(KEY);
    } catch { /* It lasts until the page closes. */ }
    listeners.forEach((listener) => listener());
}

export function onThisComputer(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}
export const useThisComputer = () => useSyncExternalStore(onThisComputer, thisComputer);

/** The browser's answer to the question whether this site may reach programs on the computer. Its name has changed. */
async function permission(): Promise<PermissionState | undefined> {
    for (const name of ["loopback-network", "local-network-access"]) {
        try { return (await navigator.permissions.query({ name: name as PermissionName })).state; } catch { /* Not this browser's name for it. */ }
    }
}

/** A page from this computer needs no permission, whatever the browser answers about it. */
const isLocalPage = () => /^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$/.test(location.hostname);

/** Safari never lets an https page reach an http address, this computer's included. */
const isSafari = () => /Safari\//.test(navigator.userAgent) && !/Chrome\/|Chromium\/|Edg|Android/.test(navigator.userAgent);

async function problemOf(error: unknown): Promise<ThisComputerProblem> {
    if (!(error instanceof LocalAppError)) return "failed";
    if (error.code !== "unreachable") return error.code === "version" ? "version" : "failed";
    if (!isLocalPage() && await permission() === "denied") return "denied";
    return location.protocol === "https:" && isSafari() ? "browser" : "unreachable";
}

/** Asks the local app what it can do. The first answer, after Connect, turns it on. */
export async function lookAtThisComputer({ connect = false } = {}): Promise<void> {
    if ((!connect && !thisComputer().on) || thisComputer().looking) return;
    change({ ...thisComputer(), looking: true, problem: undefined });
    try {
        const status = await readStatus();
        // Turned off meanwhile.
        if (connect || thisComputer().on) change({ on: true, looking: false, status });
    } catch (error) {
        if (!(error instanceof LocalAppError)) console.error("[this computer] its answer couldn't be read", error);
        change({ ...thisComputer(), looking: false, problem: await problemOf(error) });
    }
}

export async function acceptLicence(model: string) {
    const status = await accept(model);
    if (thisComputer().on) change({ ...thisComputer(), status, problem: undefined });
}

export const turnOffThisComputer = () => change({ on: false, looking: false });

const ready = () => thisComputer().on ? readyModels(thisComputer().status) : [];
/** The models to offer now, as catalog entries that cost nothing. */
export const localEntries = (): ModelCatalogEntry[] => ready().map(localEntry);
export const localModels = (): LocalModel[] => ready();
export const localModelNamed = (value: string | undefined): LocalModel | undefined => isLocalModel(value) ? ready().find(({ id }) => localModelValue(id) === value) : undefined;
export const localEntryNamed = (value: string | undefined): ModelCatalogEntry | undefined => { const model = localModelNamed(value); return model && localEntry(model); };
