import { createI18n, isLocale, negotiateLocale, textDirection, type Locale } from "@fantasmai/i18n";
import dayjs from "dayjs";
import "dayjs/locale/zh-cn";
import { initReactI18next } from "react-i18next";

const STORAGE_KEY = "fantasmai:locale";
const DAYJS_LOCALES: Record<Locale, string> = { en: "en", "zh-CN": "zh-cn" };

function savedLocale(): string | null {
    try { return typeof localStorage === "undefined" ? null : localStorage.getItem(STORAGE_KEY); }
    catch { return null; }
}

function browserLocales(): readonly string[] {
    if (typeof navigator === "undefined") return [];
    return navigator.languages?.length ? navigator.languages : [navigator.language];
}

/**
 * The web app's single i18n instance. Order: saved choice, then the browser's languages, then English.
 * Once accounts exist, the signed-in user's profile locale should win over the browser.
 */
export const i18n = createI18n({
    locale: negotiateLocale([savedLocale(), ...browserLocales()]),
    namespaces: ["common", "errors", "story", "workbench"],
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
i18n.on("languageChanged", applyDocumentLocale);

export function currentLocale(): Locale {
    return isLocale(i18n.language) ? i18n.language : "en";
}

export function setLocale(locale: Locale) {
    try { localStorage.setItem(STORAGE_KEY, locale); } catch { /* the choice only lasts for this visit */ }
    void i18n.changeLanguage(locale);
}

/**
 * For code outside React components (toasts in stores, action builders). Call it when the text is
 * shown, never at module load, or the text won't follow language changes.
 */
export const t = i18n.t.bind(i18n);
