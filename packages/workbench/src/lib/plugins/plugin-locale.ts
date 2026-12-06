import type { LocaleSource } from "@infinite-canvas/plugin-sdk/i18n";
import { currentLocale, i18n } from "@workbench/lib/i18n";
import { pluginRegistry } from "./registry";

/** Fantasmai: the app language for plugins (read through @infinite-canvas/plugin-sdk/i18n). */
export const pluginLocale: LocaleSource = {
    get: currentLocale,
    subscribe(listener) {
        i18n.on("languageChanged", listener);
        return () => i18n.off("languageChanged", listener);
    },
};

// Plugin titles are frozen when registered; read them again so translated ones follow the new language.
i18n.on("languageChanged", () => pluginRegistry.refresh());
