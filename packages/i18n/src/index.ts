import i18next, { type i18n, type Module, type Newable, type ThirdPartyModule } from "i18next";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from "./config";
import { NAMESPACES, resources, type Namespace } from "./resources";
import "./types";

export * from "./config";
export * from "./format";
export { NAMESPACES, resources, type Namespace, type SourceResources } from "./resources";
export type { i18n as I18n } from "i18next";

export type CreateI18nOptions = {
    locale: Locale;
    /** Load only what this client needs, e.g. mobile skips "workbench". */
    namespaces?: readonly Namespace[];
    /** i18next plugins such as react-i18next's initReactI18next. */
    plugins?: readonly (Module | ThirdPartyModule | Newable<Module>)[];
    debug?: boolean;
};

/**
 * Creates an isolated, synchronously initialized i18next instance with the bundled resources.
 * Every client (web, mobile, API) uses this so fallback, interpolation and plural rules match.
 */
export function createI18n({ locale, namespaces = NAMESPACES, plugins = [], debug = false }: CreateI18nOptions): i18n {
    const instance = i18next.createInstance();
    for (const plugin of plugins) instance.use(plugin);
    const picked = Object.fromEntries(SUPPORTED_LOCALES.map((tag) => [tag, Object.fromEntries(namespaces.map((ns) => [ns, resources[tag][ns]]))]));
    void instance.init({
        resources: picked,
        lng: locale,
        fallbackLng: DEFAULT_LOCALE,
        supportedLngs: [...SUPPORTED_LOCALES],
        load: "currentOnly",
        ns: [...namespaces],
        defaultNS: "common",
        fallbackNS: "common",
        // React and React Native escape output already; the API only returns plain text.
        interpolation: { escapeValue: false },
        returnNull: false,
        initAsync: false,
        debug,
    });
    return instance;
}
