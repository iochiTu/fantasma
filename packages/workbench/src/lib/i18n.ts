import { resources } from "@fantasmai/i18n/web";
import { createI18n, isLocale, matchLocale, negotiateLocale, textDirection, type Locale } from "@fantasmai/i18n";
import dayjs from "dayjs";
import "dayjs/locale/es";
import "dayjs/locale/ja";
import "dayjs/locale/pt-br";
import "dayjs/locale/zh-cn";
import { initReactI18next } from "react-i18next";
import { setDialogCloseLabel } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { setSharedTranslator } from "@infinite-canvas/shared/messages";

const STORAGE_KEY = "fantasmai:locale";
const DAYJS_LOCALES: Record<Locale, string> = { en: "en", es: "es", ja: "ja", "pt-BR": "pt-br", "zh-CN": "zh-cn" };

function savedLocale(): string | null {
    try { return typeof localStorage === "undefined" ? null : localStorage.getItem(STORAGE_KEY); }
    catch { return null; }
}

function browserLocales(): readonly string[] {
    if (typeof navigator === "undefined") return [];
    return navigator.languages?.length ? navigator.languages : [navigator.language];
}

/** The best supported locale for the browser's language list (which usually follows the system's). */
function browserLocale(): Locale {
    return negotiateLocale(browserLocales());
}

/** The language the user picked, or null to follow the browser. */
let preference: Locale | null = matchLocale(savedLocale());
const listeners = new Set<() => void>();

/**
 * The web app's single i18n instance. Order: saved choice, then the browser's languages, then English.
 * Once accounts exist, the signed-in user's profile locale should win over the browser.
 */
export const i18n = createI18n({
    locale: preference ?? browserLocale(),
    resources,
    plugins: [initReactI18next],
});

function applyDocumentLocale(locale: string) {
    dayjs.locale(DAYJS_LOCALES[isLocale(locale) ? locale : "en"]);
    if (typeof document === "undefined") return;
    document.documentElement.lang = locale;
    document.documentElement.dir = textDirection(locale);
    document.title = i18n.t("app.name");
}

applyDocumentLocale(i18n.language);
setDialogCloseLabel(() => i18n.t("common:actions.close"));
// Shared packages carry English text keyed by code; show it in the user's language when we have a translation.
setSharedTranslator((key, fallback) => i18n.exists(`workbench:shared.${key}`) ? i18n.t(`workbench:shared.${key}` as never) : fallback);
i18n.on("languageChanged", applyDocumentLocale);

export function currentLocale(): Locale {
    return isLocale(i18n.language) ? i18n.language : "en";
}

export function localePreference(): Locale | null {
    return preference;
}

export function subscribeLocalePreference(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** Pick a language, or pass null to follow the browser's language again. */
export function setLocale(locale: Locale | null) {
    preference = locale;
    try {
        if (locale) localStorage.setItem(STORAGE_KEY, locale);
        else localStorage.removeItem(STORAGE_KEY);
    } catch { /* the choice only lasts for this visit */ }
    listeners.forEach((listener) => listener());
    void i18n.changeLanguage(locale ?? browserLocale());
}

// Follow the browser's language when it changes, unless the user picked one.
if (typeof window !== "undefined") {
    window.addEventListener("languagechange", () => {
        if (!preference && i18n.language !== browserLocale()) void i18n.changeLanguage(browserLocale());
    });
}

/**
 * For code outside React components (toasts in stores, action builders). Call it when the text is
 * shown, never at module load, or the text won't follow language changes.
 */
export const t = i18n.t.bind(i18n);
