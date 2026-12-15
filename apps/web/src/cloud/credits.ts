import { creditsResponseSchema, type CreditBalance } from "@fantasmai/contracts";
import { useSyncExternalStore } from "react";
import { cloudJson } from "./api";
import { isOwnKeyMode } from "./mode";

let balance: CreditBalance | undefined;
const listeners = new Set<() => void>();
let loading: Promise<CreditBalance | undefined> | null = null;

/** Reloads the balance (after a generation is accepted or finishes, and when the account menu opens). */
export function refreshCredits(): Promise<CreditBalance | undefined> {
    if (isOwnKeyMode()) return Promise.resolve(undefined);
    loading ??= (async () => {
        try {
            balance = (await cloudJson("/v1/credits?limit=1", creditsResponseSchema)).credits;
            listeners.forEach((listener) => listener());
        } catch (error) {
            console.warn("[cloud] credits unavailable", error);
        } finally {
            loading = null;
        }
        return balance;
    })();
    return loading;
}

export function useCredits(): CreditBalance | undefined {
    return useSyncExternalStore((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    }, () => balance);
}
