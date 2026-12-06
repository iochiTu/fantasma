import type { PluginAppearance } from "@infinite-canvas/plugin-sdk";
import { t } from "../i18n";

type PresetKey = "default-light" | "default-dark" | "catppuccin-latte" | "catppuccin-mocha" | "tokyo-night" | "nord" | "gruvbox-dark" | "dracula" | "rose-pine" | "rose-pine-dawn" | "solarized-light" | "github-light";

/** Theme names that aren't brand names, and every description, are read in the app's current language. */
function preset(key: PresetKey, brand: string | null, colors: Omit<PluginAppearance, "id" | "name" | "description">): PluginAppearance {
    return Object.defineProperties({ id: `themes:${key}`, ...colors }, {
        name: { enumerable: true, get: () => brand ?? t(`presets.${key}.name` as Parameters<typeof t>[0]) },
        description: { enumerable: true, get: () => t(`presets.${key}.description` as Parameters<typeof t>[0]) },
    }) as PluginAppearance;
}

/** A saved palette keeps its colors but takes its name and description from the preset, so they stay translated. */
export function withPresetText(palette: PluginAppearance, base: PluginAppearance): PluginAppearance {
    const { name: _name, description: _description, ...colors } = palette;
    return Object.defineProperties({ ...colors }, {
        name: { enumerable: true, get: () => base.name },
        description: { enumerable: true, get: () => base.description },
    }) as PluginAppearance;
}

export const presets: PluginAppearance[] = [
    preset("default-light", null, { useDefaultColors: true, mode: "light", background: "#f4f2ed", panel: "#fbfaf7", surface: "#e7e5df", text: "#292524", muted: "#78716c", border: "#d6d3ca", accent: "#171717", accentText: "#ffffff" }),
    preset("default-dark", null, { useDefaultColors: true, mode: "dark", background: "#181715", panel: "#1f1d1a", surface: "#292524", text: "#f5f5f4", muted: "#a8a29e", border: "#44403c", accent: "#fafafa", accentText: "#171717" }),
    // 配色种子参考 Jiqize 的 PR #294，按当前插件语义色结构整理。
    preset("catppuccin-latte", "Catppuccin Latte", { mode: "light", background: "#eff1f5", panel: "#e9ebef", surface: "#dfe1e7", text: "#4c4f69", muted: "#8d90a1", border: "#ced1d9", accent: "#1e66f5", accentText: "#ffffff" }),
    preset("catppuccin-mocha", "Catppuccin Mocha", { mode: "dark", background: "#1e1e2e", panel: "#252535", surface: "#303044", text: "#cdd6f4", muted: "#878da6", border: "#414359", accent: "#89b4fa", accentText: "#1e1e2e" }),
    preset("tokyo-night", "Tokyo Night", { mode: "dark", background: "#1a1b26", panel: "#21222e", surface: "#2b2d3b", text: "#c0caf5", muted: "#7e849f", border: "#3b3e4f", accent: "#7aa2f7", accentText: "#1a1b26" }),
    preset("nord", "Nord", { mode: "dark", background: "#2e3440", panel: "#353b47", surface: "#3f4551", text: "#d8dee9", muted: "#949aa5", border: "#505662", accent: "#88c0d0", accentText: "#2e3440" }),
    preset("gruvbox-dark", "Gruvbox Dark", { mode: "dark", background: "#282828", panel: "#302f2e", surface: "#3c3a36", text: "#ebdbb2", muted: "#9d9380", border: "#4f4c44", accent: "#fabd2f", accentText: "#282828" }),
    preset("dracula", "Dracula", { mode: "dark", background: "#282a36", panel: "#30323e", surface: "#3d3f49", text: "#f8f8f2", muted: "#a5a6a7", border: "#52535c", accent: "#bd93f9", accentText: "#282a36" }),
    preset("rose-pine", "Rosé Pine", { mode: "dark", background: "#191724", panel: "#211f2c", surface: "#2d2b39", text: "#e0def4", muted: "#908ea1", border: "#414050", accent: "#c4a7e7", accentText: "#191724" }),
    preset("rose-pine-dawn", "Rosé Pine Dawn", { mode: "light", background: "#faf4ed", panel: "#f3eee8", surface: "#eae4e1", text: "#575279", muted: "#9893a7", border: "#d9d4d6", accent: "#907aa9", accentText: "#ffffff" }),
    preset("solarized-light", "Solarized Light", { mode: "light", background: "#fdf6e3", panel: "#f6f0df", surface: "#ece8d8", text: "#586e75", muted: "#9aa49f", border: "#dce2cd", accent: "#268bd2", accentText: "#ffffff" }),
    preset("github-light", "GitHub Light", { mode: "light", background: "#ffffff", panel: "#f6f8fa", surface: "#e9ecef", text: "#1f2328", muted: "#797b7e", border: "#d1d3d4", accent: "#0969da", accentText: "#ffffff" }),
];
