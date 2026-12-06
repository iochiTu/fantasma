// Fantasmai: lets plugins show their own text in the host app's language.
//
// The host puts a locale source at globalThis.InfiniteCanvasRuntime.locale (each plugin bundles its own copy of
// this module, so the source has to live on a global). A plugin ships one message catalog per locale, English
// first, and looks text up with `t` when it renders:
//
//   const { t, useT } = createTranslator({ en, es, "pt-BR": ptBR, "zh-CN": zhCN });
//   function Panel() { const t = useT(); return <p>{t("panel.empty")}</p>; }      // re-renders on a language change
//   const node = { get title() { return t("node.title"); }, ... };              // contributions: use getters
//
// Contributions are validated and frozen when they are registered; the host re-reads them (calling the getters
// again) when its language changes. Without a host source (an old host, a separate document, tests) the browser
// language is used, and setLocaleSource() can supply one.
import { useSyncExternalStore } from "react";

export type LocaleSource = { get(): string; subscribe(listener: () => void): () => void };
export type MessageCatalog = { [key: string]: string | MessageCatalog };
export type MessageValues = Record<string, string | number>;

type Paths<T> = { [K in keyof T & string]: T[K] extends string ? K : T[K] extends MessageCatalog ? `${K}.${Paths<T[K]>}` : never }[keyof T & string];
/** Keys without plural suffixes, so `t("items", { count })` can find `items_one` / `items_other`. */
type Keys<T> = Paths<T> extends infer P extends string ? P | (P extends `${infer B}_${"zero" | "one" | "two" | "few" | "many" | "other"}` ? B : never) : never;
type DeepPartial<T> = { [K in keyof T]?: T[K] extends string ? string : DeepPartial<T[K]> };

let fallbackSource: LocaleSource | undefined;

function browserLocale() {
    return typeof navigator === "undefined" ? "en" : navigator.languages?.[0] ?? navigator.language ?? "en";
}

function source(): LocaleSource | undefined {
    const runtime = (globalThis as { InfiniteCanvasRuntime?: { locale?: LocaleSource } }).InfiniteCanvasRuntime;
    return runtime?.locale ?? fallbackSource;
}

/** For code that runs outside the host (an iframe document, tests): where to read the locale from. */
export function setLocaleSource(next: LocaleSource | undefined) {
    fallbackSource = next;
}

/** The host app's current language as a BCP 47 tag, such as "en" or "pt-BR". */
export function getLocale(): string {
    return source()?.get() ?? browserLocale();
}

export function subscribeLocale(listener: () => void): () => void {
    return source()?.subscribe(listener) ?? (() => {});
}

/** The current language; the component re-renders when it changes. */
export function useLocale(): string {
    return useSyncExternalStore(subscribeLocale, getLocale, getLocale);
}

function lookup(catalog: MessageCatalog | undefined, key: string): string | undefined {
    let node: string | MessageCatalog | undefined = catalog;
    for (const part of key.split(".")) {
        if (!node || typeof node === "string") return undefined;
        node = node[part];
    }
    return typeof node === "string" ? node : undefined;
}

/** "pt-BR" → itself, then any catalog for "pt", then English. */
function candidates<C extends Record<string, unknown>>(catalogs: C, locale: string): string[] {
    const language = locale.split("-")[0].toLowerCase();
    const sameLanguage = Object.keys(catalogs).filter((name) => name !== locale && name.split("-")[0].toLowerCase() === language);
    return [...new Set([locale, ...sameLanguage, "en"])];
}

export function createTranslator<const M extends MessageCatalog>(catalogs: { en: M } & Record<string, DeepPartial<M>>) {
    const plurals = new Map<string, Intl.PluralRules>();
    const pluralCategory = (locale: string, count: number) => {
        let rules = plurals.get(locale);
        if (!rules) {
            try { rules = new Intl.PluralRules(locale); } catch { rules = new Intl.PluralRules("en"); }
            plurals.set(locale, rules);
        }
        return rules.select(count);
    };

    /** Text for `key` in the current language (falling back to English, then the key), with {{name}} filled in. */
    function t(key: Keys<M>, values?: MessageValues): string {
        const locale = getLocale();
        let text: string | undefined;
        for (const name of candidates(catalogs, locale)) {
            const catalog = catalogs[name] as MessageCatalog | undefined;
            if (typeof values?.count === "number") text = lookup(catalog, `${key}_${pluralCategory(name, values.count)}`) ?? lookup(catalog, `${key}_other`);
            text ??= lookup(catalog, key);
            if (text !== undefined) break;
        }
        if (text === undefined) return key;
        if (!values) return text;
        return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) => {
            const value = values[name];
            if (value === undefined) return match;
            return typeof value === "number" ? new Intl.NumberFormat(locale).format(value) : value;
        });
    }

    /** `t` for components: subscribes to language changes so the component re-renders. */
    function useT(): typeof t {
        useLocale();
        return t;
    }

    return { t, useT, getLocale };
}

export type Translate = ReturnType<typeof createTranslator>["t"];
