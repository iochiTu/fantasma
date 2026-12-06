import type { PluginSettings } from "@infinite-canvas/plugin-sdk";
import { t, useT } from "../i18n";

function Overview() {
    const t = useT();
    return <p>{t("overview.body")}</p>;
}

export const overview: PluginSettings = { id: "template:overview", get title() { return t("overview.title"); }, Content: Overview };
