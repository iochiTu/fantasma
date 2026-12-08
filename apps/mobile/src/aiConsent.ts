import AsyncStorage from "@react-native-async-storage/async-storage";
import { AI_CONSENT_VERSION } from "@fantasmai/contracts";
import { useEffect, useSyncExternalStore } from "react";

/**
 * Permission to send prompts and references to third-party AI services, asked once per device before the
 * first creation (App Store Review Guideline 5.1.2(i)). A new AI_CONSENT_VERSION asks again.
 */
const STORAGE_KEY = "fantasmai:aiConsent";

export type AiConsent = "loading" | "granted" | "needed";

let state: AiConsent = "loading";
let loading: Promise<void> | undefined;
const listeners = new Set<() => void>();
const set = (next: AiConsent) => {
    state = next;
    listeners.forEach((listener) => listener());
};

function load() {
    loading ??= AsyncStorage.getItem(STORAGE_KEY)
        .then((saved) => set(Number(saved) >= AI_CONSENT_VERSION ? "granted" : "needed"))
        .catch(() => set("needed"));
    return loading;
}

export async function grantAiConsent() {
    set("granted");
    try {
        await AsyncStorage.setItem(STORAGE_KEY, String(AI_CONSENT_VERSION));
    } catch {
        // Granted for this session; the app asks again after a restart.
    }
}

export function useAiConsent(): AiConsent {
    useEffect(() => { void load(); }, []);
    return useSyncExternalStore((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    }, () => state);
}
