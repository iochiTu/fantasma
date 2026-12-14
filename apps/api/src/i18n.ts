import { resources } from "@fantasmai/i18n/api";
import { SUPPORTED_LOCALES, createI18n, matchLocale, negotiateLocale, parseAcceptLanguage, type I18n, type Locale } from "@fantasmai/i18n";

// One i18next instance per locale, created once: requests only read from them.
const instances = new Map<Locale, I18n>(
    SUPPORTED_LOCALES.map((locale) => [locale, createI18n({ locale, resources })]),
);

export function i18nFor(locale: Locale): I18n {
    return instances.get(locale)!;
}

/**
 * Request language, in order: explicit ?locale= (for links and testing), the signed-in user's saved
 * locale (once accounts exist), then Accept-Language, then English.
 */
export function requestLocale({ query, profileLocale, acceptLanguage }: { query?: string | null; profileLocale?: string | null; acceptLanguage?: string | null }): Locale {
    const explicit = matchLocale(query);
    if (explicit) return explicit;
    return negotiateLocale([profileLocale, ...parseAcceptLanguage(acceptLanguage)]);
}
