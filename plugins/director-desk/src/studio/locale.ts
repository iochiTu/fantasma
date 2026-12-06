import { setLocaleSource } from "@infinite-canvas/plugin-sdk/i18n";

// The studio runs in its own document without the host runtime; the plugin sends the app language over the port.
let current = typeof navigator === "undefined" ? "en" : navigator.language;
const listeners = new Set<() => void>();

setLocaleSource({
    get: () => current,
    subscribe(listener) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
    },
});

export function applyLocale(locale: string) {
    document.documentElement.lang = locale;
    if (locale === current) return;
    current = locale;
    for (const listener of listeners) listener();
}
