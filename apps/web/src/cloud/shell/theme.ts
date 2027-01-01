import { useSyncExternalStore } from "react";
import { useThemeStore, type ThemeName } from "@workbench/stores/use-theme-store";

/**
 * Light or dark as the device is, until the user picks one. The script in index.html decides the same way before anything is loaded, so nothing
 * flashes; the theme store only knows light and dark, and keeps what it was given.
 */
export type ThemeChoice = "device" | ThemeName;

const KEY = "fantasmai:theme", STORE_KEY = "infinite-canvas-v1:theme_store";
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (value: "device" | "chosen") => { try { localStorage.setItem(KEY, value); } catch { /* asked again next time */ } };
let following = false, ours = false;
const listeners = new Set<() => void>();
const deviceTheme = (): ThemeName => (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");

function follow() {
    const theme = deviceTheme();
    ours = true;
    useThemeStore.setState((state) => ({ baseTheme: theme, ...(state.selection ? {} : { theme }) }));
    ours = false;
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.style.colorScheme = theme;
}
function setFollowing(on: boolean) {
    following = on;
    write(on ? "device" : "chosen");
    listeners.forEach((listener) => listener());
}

/** Before the first screen. Whoever used the app before keeps the theme they had. */
export function startTheme() {
    following = read(KEY) ? read(KEY) === "device" : !read(STORE_KEY);
    if (following) { write("device"); follow(); }
    matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => { if (following) follow(); });
    // A button elsewhere (the canvas, the page before sign-in) picks light or dark.
    useThemeStore.subscribe((now, before) => { if (!ours && following && now.baseTheme !== before.baseTheme) setFollowing(false); });
}

export function chooseTheme(choice: ThemeChoice) {
    setFollowing(choice === "device");
    if (choice === "device") follow();
    else useThemeStore.getState().setTheme(choice);
}

export function useThemeChoice(): ThemeChoice {
    const theme = useThemeStore((state) => state.baseTheme);
    const device = useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => following);
    return device ? "device" : theme;
}
