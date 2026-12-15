/**
 * Locales the product ships. English is the source language: every key is written in English first,
 * and every other locale must provide the same keys (enforced by tests/locales.test.ts).
 *
 * To add a locale: add its tag here, add its native name to LOCALE_NAMES, copy locales/en to
 * locales/<tag>, translate, and register the files in the namespace bundles and src/resources.ts. Then add its dayjs locale in
 * packages/workbench/src/lib/i18n.ts, its native strings in apps/mobile (app.json "locales" and
 * expo-localization's supportedLocales), and a branch in supabase/templates/sign-in-code.html.
 */
export const SUPPORTED_LOCALES = ["en", "es", "ja", "pt-BR", "zh-CN"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

/** Each locale's name written in that language, for language pickers. */
export const LOCALE_NAMES: Record<Locale, string> = {
    en: "English",
    es: "Español",
    ja: "日本語",
    "pt-BR": "Português (Brasil)",
    "zh-CN": "简体中文",
};

const RTL_LANGUAGES = new Set(["ar", "fa", "he", "ps", "ur", "yi"]);

export function isLocale(value: unknown): value is Locale {
    return typeof value === "string" && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/**
 * Maps a BCP 47 tag (any case, "-" or "_") to a supported locale, or null when nothing fits.
 * An exact match wins; otherwise the first supported locale with the same language is used,
 * so "en-GB" → "en", "es-MX" → "es", "pt-PT" → "pt-BR", "ja-JP" → "ja" and "zh-Hans-SG" → "zh-CN".
 *
 * When a second locale for the same language ships (for example zh-TW), extend this with
 * script and region rules so "zh-Hant" and "zh-HK" pick it instead of the first match.
 */
export function matchLocale(tag: string | null | undefined): Locale | null {
    if (!tag) return null;
    const normalized = tag.trim().replace(/_/g, "-").toLowerCase();
    if (!normalized || normalized === "*") return null;
    const exact = SUPPORTED_LOCALES.find((locale) => locale.toLowerCase() === normalized);
    if (exact) return exact;
    const language = normalized.split("-")[0];
    return SUPPORTED_LOCALES.find((locale) => locale.toLowerCase().split("-")[0] === language) ?? null;
}

/** Picks the first candidate that maps to a supported locale, in order of preference. */
export function negotiateLocale(candidates: Iterable<string | null | undefined>, fallback: Locale = DEFAULT_LOCALE): Locale {
    for (const candidate of candidates) {
        const match = matchLocale(candidate);
        if (match) return match;
    }
    return fallback;
}

/** Parses an Accept-Language header into tags ordered by preference (highest q first). */
export function parseAcceptLanguage(header: string | null | undefined): string[] {
    if (!header) return [];
    return header
        .split(",")
        .map((part, index) => {
            const [tag, ...params] = part.trim().split(";");
            const q = params.map((param) => param.trim()).find((param) => param.startsWith("q="));
            const quality = q ? Number(q.slice(2)) : 1;
            return { tag: tag.trim(), quality: Number.isFinite(quality) ? quality : 0, index };
        })
        .filter((entry) => entry.tag && entry.quality > 0)
        .sort((a, b) => b.quality - a.quality || a.index - b.index)
        .map((entry) => entry.tag);
}

export function textDirection(locale: string): "ltr" | "rtl" {
    return RTL_LANGUAGES.has(locale.toLowerCase().split(/[-_]/)[0]) ? "rtl" : "ltr";
}
