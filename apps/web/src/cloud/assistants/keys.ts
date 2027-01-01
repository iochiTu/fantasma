import { apiKeyListSchema, type ApiKey } from "@fantasmai/contracts";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { cloudJson } from "../api";
import { isOwnKeyMode } from "../mode";
import { usableAssistants } from "./state";

/** The account's assistants and keys (`/v1/api-keys`), one list for the pages that show them. */

type Known = { keys?: ApiKey[]; problem?: Error };
let known: Known = {};
let loading: Promise<void> | undefined;
const listeners = new Set<() => void>();
const say = (next: Known) => { known = next; listeners.forEach((listener) => listener()); };

export function loadAssistants(): Promise<void> {
    if (isOwnKeyMode()) return Promise.resolve();
    return loading ??= cloudJson("/v1/api-keys", apiKeyListSchema)
        .then(({ keys }) => say({ keys }), (error: unknown) => say({ ...known, problem: error instanceof Error ? error : new Error(String(error)) }))
        .finally(() => { loading = undefined; });
}

/** Read when a page opens and whenever the user comes back to it; also every `everyMs` while it is looked at. */
export function useAssistants(everyMs?: number): Known & { load: () => Promise<void> } {
    const now = useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => known);
    useEffect(() => {
        const look = () => { if (!document.hidden) void loadAssistants(); };
        look();
        document.addEventListener("visibilitychange", look);
        window.addEventListener("focus", look);
        const timer = everyMs ? setInterval(look, everyMs) : undefined;
        return () => { document.removeEventListener("visibilitychange", look); window.removeEventListener("focus", look); clearInterval(timer); };
    }, [everyMs]);
    return { ...now, load: useCallback(async () => { await loading; await loadAssistants(); }, []) };
}

/** The assistants that can be asked now, the one used last first. */
export function useUsableAssistants(): ApiKey[] {
    const { keys } = useAssistants();
    return useMemo(() => usableAssistants(keys ?? [], Date.now()), [keys]);
}
