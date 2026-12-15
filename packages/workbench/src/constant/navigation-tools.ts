import type { PluginNavigationEntry } from "@infinite-canvas/plugin-sdk";
import { createContext } from "react";
import type { LucideIcon } from "lucide-react";
import type { ParseKeys } from "i18next";

export const RECENT_LIMIT = 5;

type NavigationTool = {
    /**
     * 导航对应的一级路由。
     */
    slug: string;
    /**
     * 导航显示名称。
     */
    label: string;
    /**
     * Translation key for the label; when set, it replaces `label` in the active language.
     */
    labelKey?: ParseKeys<"workbench">;
    /**
     * 导航图标。
     */
    icon: LucideIcon;
};

export const NavigationContext = createContext<readonly NavigationTool[]>([]);

export const NavigationCatalogContext = createContext<readonly PluginNavigationEntry[]>([]);
