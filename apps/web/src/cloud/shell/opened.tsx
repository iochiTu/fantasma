import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { withOpened } from "./state";

/** Which projects were opened last, for "Lately" on Create. Only addresses, only in this browser. */
const KEY = "fantasmai:opened";

export function openedPaths(): string[] {
    try {
        const found: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
        return Array.isArray(found) ? found.filter((path): path is string => typeof path === "string") : [];
    } catch { return []; }
}

/** Notes the project's address when one is opened; beside the pages, since a canvas has no menu around it. */
export function OpenedTracker() {
    const { pathname } = useLocation();
    useEffect(() => {
        const before = openedPaths(), after = withOpened(before, pathname);
        if (after.join() !== before.join()) try { localStorage.setItem(KEY, JSON.stringify(after)); } catch { /* only for this visit */ }
    }, [pathname]);
    return null;
}
