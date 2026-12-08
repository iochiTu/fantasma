import { useColorScheme } from "react-native";

const light = {
    background: "#fafaf9",
    surface: "#ffffff",
    surfaceMuted: "#f0efed",
    border: "#e7e5e4",
    text: "#1c1917",
    textMuted: "#78716c",
    primary: "#4f46e5",
    primaryText: "#ffffff",
    accentImage: "#0ea5e9",
    accentShort: "#f97316",
    accentStory: "#8b5cf6",
    danger: "#dc2626",
};

const dark: typeof light = {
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

export function useTheme(): Theme {
    return useColorScheme() === "dark" ? dark : light;
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 16, pill: 999 } as const;
