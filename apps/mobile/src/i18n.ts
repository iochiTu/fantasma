import { resources } from "@fantasmai/i18n/mobile";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createI18n, isLocale, negotiateLocale, type Locale } from "@fantasmai/i18n";
import { getLocales } from "expo-localization";
import { useSyncExternalStore } from "react";
import { initReactI18next } from "react-i18next";

const STORAGE_KEY = "fantasmai:locale";

/** The best supported locale for the device's language list (Settings → Language on iOS/Android). */
export function deviceLocale(): Locale {
    return negotiateLocale(getLocales().map((locale) => locale.languageTag));
}

export const i18n = createI18n({
    locale: deviceLocale(),
    resources,
    plugins: [initReactI18next],
});

/** null means "follow the device language". */
let preference: Locale | null = null;
const listeners = new Set<() => void>();

export async function restoreLocalePreference() {
    const saved = await AsyncStorage.getItem(STORAGE_KEY).catch(() => null);
    preference = isLocale(saved) ? saved : null;
    await i18n.changeLanguage(preference ?? deviceLocale());
    listeners.forEach((listener) => listener());
}

export async function setLocalePreference(next: Locale | null) {
    preference = next;
    listeners.forEach((listener) => listener());
    await i18n.changeLanguage(next ?? deviceLocale());
    try {
        if (next) await AsyncStorage.setItem(STORAGE_KEY, next);
        else await AsyncStorage.removeItem(STORAGE_KEY);
    } catch {
        // The choice still applies until the app restarts.
    }
}

/** Re-apply the device language when it changes and the user hasn't picked one. */
export function syncDeviceLocale() {
    if (!preference && i18n.language !== deviceLocale()) void i18n.changeLanguage(deviceLocale());
}

export function useLocalePreference(): Locale | null {
    return useSyncExternalStore((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    }, () => preference);
}
