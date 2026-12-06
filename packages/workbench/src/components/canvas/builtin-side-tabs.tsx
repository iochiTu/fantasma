import { canvasSideTabs } from "@infinite-canvas/plugin-sdk/builtin";
import { builtinPlugin } from "@workbench/lib/plugins/registry";
import { t } from "@workbench/lib/i18n";
import { CanvasNodesTab } from "./side-panel/nodes";
import { CanvasAssetsTab } from "./side-panel/assets";
import { CanvasPromptsTab } from "./side-panel/prompts";

const titles = { "builtin:canvas": "canvasSideTabs.canvas", "builtin:assets": "canvasSideTabs.assets", "builtin:prompts": "canvasSideTabs.prompts" } as const;

/** Built-in tabs register once, so their titles are looked up in the current language when shown. */
export function builtinSideTabTitle(id: string): string | undefined {
    return id in titles ? t(`workbench:${titles[id as keyof typeof titles]}`) : undefined;
}

let registered = false;

export function registerBuiltinSideTabs() {
    if (registered) return;
    registered = true;
    builtinPlugin.extensions.contribute(canvasSideTabs, { id: "builtin:canvas", value: { title: "Canvas", Content: CanvasNodesTab } });
    builtinPlugin.extensions.contribute(canvasSideTabs, { id: "builtin:assets", value: { title: "Assets", Content: CanvasAssetsTab } });
    builtinPlugin.extensions.contribute(canvasSideTabs, { id: "builtin:prompts", value: { title: "Prompt library", Content: CanvasPromptsTab } });
}
