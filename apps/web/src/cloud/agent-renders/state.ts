import type { RenderResolution } from "@fantasmai/contracts";
import { useSyncExternalStore } from "react";
import type { AgentFilesProgress } from "./files";
import type { ActiveAgentRender } from "./renderer";

/**
 * "Render agents' videos in this browser": off until the user turns it on, per browser and account, which of their agents'
 * files this browser has (files.ts), and what is being rendered now. Apart from index.ts so screens can show it without loading the renderer.
 */

const SETTING_PREFIX = "fantasmai:agentRenders:";
const FILES_PREFIX = "fantasmai:agentFiles:";
const DEVICE_KEY = "fantasmai:renderDevice";

let user: string | undefined;
let active: ActiveAgentRender | undefined;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

/** Follows the setting of the signed-in account, changed here or in another tab. */
export function watchAgentRenderSetting(userId: string, onChange: (on: boolean) => void) {
    user = userId;
    let last = agentRendersOn();
    subscribe(() => {
        const on = agentRendersOn();
        if (on !== last) onChange(last = on);
    });
    window.addEventListener("storage", (event) => { if (event.key === SETTING_PREFIX + userId || event.key === null) notify(); });
    onChange(last);
}

export function agentRendersOn(): boolean {
    try { return user !== undefined && localStorage.getItem(SETTING_PREFIX + user) === "1"; } catch { return false; }
}

export function setAgentRenders(on: boolean) {
    if (user === undefined) return;
    try {
        // Turned on (again), only files made from then on are copied.
        localStorage.removeItem(FILES_PREFIX + user);
        if (on) localStorage.setItem(SETTING_PREFIX + user, "1");
        else localStorage.removeItem(SETTING_PREFIX + user);
    } catch { /* without localStorage the setting can't be kept */ }
    notify();
}

export function readAgentFilesProgress(userId: string): AgentFilesProgress | undefined {
    try {
        const saved = JSON.parse(localStorage.getItem(FILES_PREFIX + userId) ?? "null") as AgentFilesProgress | null;
        return saved && Number.isFinite(Date.parse(saved.since)) && Array.isArray(saved.done) ? { ...saved, failed: saved.failed ?? {} } : undefined;
    } catch {
        return undefined;
    }
}

export function writeAgentFilesProgress(userId: string, progress: AgentFilesProgress) {
    try { localStorage.setItem(FILES_PREFIX + userId, JSON.stringify(progress)); } catch { /* looked at again on the next check; files are never copied twice */ }
}

/** This browser's name for the server: a random id, the same in every tab. */
export function renderDeviceId(): string {
    const saved = localStorage.getItem(DEVICE_KEY);
    if (saved) return saved;
    const id = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
    return id;
}

export function setActiveAgentRender(next: ActiveAgentRender | undefined) {
    active = next && { ...next };
    notify();
}

export const activeAgentRender = () => active;
export const useAgentRendersOn = () => useSyncExternalStore(subscribe, agentRendersOn);
export const useActiveAgentRender = () => useSyncExternalStore(subscribe, activeAgentRender);

/** The largest video this browser can make, or undefined when it can't make any. */
export async function agentRenderResolution(): Promise<RenderResolution | undefined> {
    const [{ checkBrowserRenderSupport }, { RENDER_RESOLUTIONS, renderSize }] = await Promise.all([import("@fantasmai/story-render"), import("@fantasmai/contracts")]);
    for (const resolution of [...RENDER_RESOLUTIONS].reverse()) if (await checkBrowserRenderSupport(renderSize("16:9", resolution))) return resolution;
    return undefined;
}
