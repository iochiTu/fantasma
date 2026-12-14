import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";
import { useColorScheme } from "react-native";

const light = {
    isDark: false,
    background: "#fafaf9",
    surface: "#ffffff",
    surfaceMuted: "#f0efed",
    border: "#e7e5e4",
    text: "#1c1917",
    textMuted: "#68615c",
    primary: "#4f46e5",
    primaryText: "#ffffff",
    accentImage: "#036994",
    accentShort: "#b4480a",
    accentStory: "#7240c8",
    danger: "#bf2222",
};

const dark: typeof light = {
    isDark: true,
    background: "#0c0a09",
    surface: "#1c1917",
    surfaceMuted: "#292524",
    border: "#292524",
    text: "#f5f5f4",
    textMuted: "#a8a29e",
    primary: "#818cf8",
    primaryText: "#0c0a09",
    accentImage: "#38bdf8",
    accentShort: "#fb923c",
    accentStory: "#a78bfa",
    danger: "#f87171",
};

export type Theme = typeof light;

type Preference = "light" | "dark" | "system";
const themeKey = "fantasmai:theme";
let preference: Preference = "system";
const listeners = new Set<() => void>();

export async function restoreTheme() {
    const saved = await AsyncStorage.getItem(themeKey).catch(() => null);
    if (saved === "light" || saved === "dark") preference = saved;
}

export function setThemePreference(value: Preference) {
    preference = value;
    listeners.forEach((notify) => notify());
    void AsyncStorage.setItem(themeKey, value).catch(() => undefined);
}

function subscribe(notify: () => void) {
    listeners.add(notify);
    return () => listeners.delete(notify);
}

export function useThemePreference() {
    return useSyncExternalStore(subscribe, () => preference);
}

export function useTheme(): Theme {
    const system = useColorScheme();
    const choice = useThemePreference();
    return (choice === "system" ? system : choice) === "dark" ? dark : light;
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 16, pill: 999 } as const;
