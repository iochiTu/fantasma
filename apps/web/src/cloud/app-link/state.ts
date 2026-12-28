import type { AppCommandTool } from "@fantasmai/contracts";
import type { CanvasGraph } from "@infinite-canvas/shared/canvas/schema/canvas";
import { useSyncExternalStore } from "react";

/**
 * "Let my assistants use this browser": off until the user turns it on, per browser and account; whether they pressed Stop; and what
 * the bar shows of what an assistant does (bar.tsx). Apart from index.ts, so screens can show it without loading the canvas.
 */

const SETTING_PREFIX = "fantasmai:appLink:";
const PAUSED_PREFIX = "fantasmai:appLinkPaused:";
const LINK_KEY = "fantasmai:appLinkId";

let user: string | undefined;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};
const read = (prefix: string) => { try { return user !== undefined && localStorage.getItem(prefix + user) === "1"; } catch { return false; } };
const write = (prefix: string, on: boolean) => {
    if (user === undefined) return;
    try {
        if (on) localStorage.setItem(prefix + user, "1");
        else localStorage.removeItem(prefix + user);
    } catch { /* without localStorage the setting can't be kept */ }
};

export const appLinkOn = () => read(SETTING_PREFIX);
/** Stop was pressed: nothing is taken until Continue, also after a reload. */
export const appLinkPaused = () => read(PAUSED_PREFIX);

export function setAppLink(on: boolean) {
    write(PAUSED_PREFIX, false);
    write(SETTING_PREFIX, on);
    if (!on) activity = { making: 0 };
    notify();
}

export function setAppLinkPaused(paused: boolean) {
    write(PAUSED_PREFIX, paused);
    notify();
}

export type AppLinkSetting = "on" | "paused" | "off";
const setting = (): AppLinkSetting => (!appLinkOn() ? "off" : appLinkPaused() ? "paused" : "on");

/** Follows the setting of the signed-in account. `here`: changed in this tab, not another one. */
export function watchAppLink(userId: string, onChange: (now: AppLinkSetting, before: AppLinkSetting | undefined, here: boolean) => void) {
    user = userId;
    let last = setting(), here = true;
    subscribe(() => {
        const now = setting(), before = last;
        if (now === before) return;
        last = now;
        onChange(now, before, here);
    });
    window.addEventListener("storage", (event) => { if (event.key === null || event.key === SETTING_PREFIX + userId || event.key === PAUSED_PREFIX + userId) { here = false; notify(); here = true; } });
    onChange(last, undefined, true);
}

/** This browser's name for the server: a random id, the same in every tab. */
export function appLinkId(): string {
    const saved = localStorage.getItem(LINK_KEY);
    if (saved) return saved;
    const id = crypto.randomUUID();
    localStorage.setItem(LINK_KEY, id);
    return id;
}

// ── What the bar shows ──────────────────────────────────────────────────────

/** One thing an assistant did, with the canvas before and after it. A new canvas has no `after` yet. */
export type AssistantChange = { id: string; from: string; projectId: string; title: string; graphs?: { before: CanvasGraph; after: CanvasGraph } };
export type Activity = {
    /** Being done right now. */
    doing?: { tool: AppCommandTool; from: string };
    /** Items being generated for assistants. */
    making: number;
    /** The last change that can still be taken back. */
    change?: AssistantChange;
    /** A canvas an assistant needs open, while the user is on another page. */
    wantsOpen?: { projectId: string; title: string; from: string };
};

let activity: Activity = { making: 0 };
export function setActivity(change: Partial<Activity>) {
    activity = { ...activity, ...change };
    notify();
}
export const appActivity = () => activity;

export const useAppLinkOn = () => useSyncExternalStore(subscribe, appLinkOn);
export const useAppLinkPaused = () => useSyncExternalStore(subscribe, appLinkPaused);
export const useAppActivity = () => useSyncExternalStore(subscribe, appActivity);
