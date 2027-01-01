import { creditsResponseSchema, type CreditBalance } from "@fantasmai/contracts";
import { useSyncExternalStore } from "react";
import { cloudJson } from "./api";
import { isOwnKeyMode } from "./mode";

let status: { balance?: CreditBalance; failed: boolean } = { failed: false };
const listeners = new Set<() => void>();
let loading: Promise<CreditBalance | undefined> | null = null;

/** Reloads the balance (after a generation is accepted or finishes, and when the account menu opens). */
export function refreshCredits(): Promise<CreditBalance | undefined> {
    if (isOwnKeyMode()) return Promise.resolve(undefined);
    loading ??= (async () => {
        try {
            status = { balance: (await cloudJson("/v1/credits?limit=1", creditsResponseSchema)).credits, failed: false };
        } catch (error) {
            status = { ...status, failed: true };
            console.warn("[cloud] credits unavailable", error);
        } finally {
            loading = null;
            listeners.forEach((listener) => listener());
        }
        return status.balance;
    })();
    return loading;
}

export function useCreditStatus() {
    return useSyncExternalStore((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    }, () => status);
}

export function useCredits(): CreditBalance | undefined {
    return useCreditStatus().balance;
}
