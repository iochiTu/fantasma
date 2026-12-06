import type { PluginSettings } from "@infinite-canvas/plugin-sdk";
import { ColorEditor } from "../pages/color-editor";
import { WorkspaceEditor } from "../pages/workspace-editor";
import { t } from "../i18n";

export const colors: PluginSettings = { id: "themes:colors", get title() { return t("colors.title"); }, Content: ColorEditor };
export const navigationSettings: PluginSettings = { id: "themes:navigation-settings", get title() { return t("navigation.title"); }, Content: WorkspaceEditor };
