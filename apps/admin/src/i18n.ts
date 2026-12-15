import { resources } from "@fantasmai/i18n/admin";
import { createI18n, isLocale, negotiateLocale, type Locale } from "@fantasmai/i18n";
import { initReactI18next } from "react-i18next";

/** The portal follows the browser's language until staff pick one (the language menu); "Browser language" clears it. */
const KEY = "fantasmai-admin:locale";

export function chosenLocale(): Locale | null {
    const stored = localStorage.getItem(KEY);
    return isLocale(stored) ? stored : null;
}

const browserLocale = () => negotiateLocale(navigator.languages ?? [navigator.language]);

export const i18n = createI18n({ locale: chosenLocale() ?? browserLocale(), resources, plugins: [initReactI18next] });

export function setLocale(locale: Locale | null) {
    if (locale) localStorage.setItem(KEY, locale);
    else localStorage.removeItem(KEY);
    void i18n.changeLanguage(locale ?? browserLocale());
}

i18n.on("languageChanged", (language) => {
    document.documentElement.lang = language;
});
document.documentElement.lang = i18n.language;
