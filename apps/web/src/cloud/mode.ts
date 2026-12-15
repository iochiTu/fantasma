/**
 * How the web app runs when Fantasmai Cloud is configured: either in Cloud mode (signed in, credits) or
 * Own-key mode (no sign-in required, user's own API keys and channels, free browser renders).
 * Kept free of workbench and Supabase imports so startup can read the mode and session state with zero network calls.
 */
export type WebMode = "cloud" | "own-key";

export const MODE_STORAGE_KEY = "fantasmai:mode";
export const AUTH_STORAGE_KEY = "fantasmai:auth";

let activeMode: WebMode = "cloud";

export function getStoredMode(): WebMode {
    try {
        return localStorage.getItem(MODE_STORAGE_KEY) === "own-key" ? "own-key" : "cloud";
    } catch {
        return "cloud";
    }
}

export function setStoredMode(mode: WebMode): void {
    try {
        if (mode === "own-key") localStorage.setItem(MODE_STORAGE_KEY, "own-key");
        else localStorage.removeItem(MODE_STORAGE_KEY);
    } catch {
        // Private browsing or blocked storage: in-memory activeMode still governs the open tab.
    }
}

export function setActiveMode(mode: WebMode): void {
    activeMode = mode;
}

export function getActiveMode(): WebMode {
    return activeMode;
}

export function isOwnKeyMode(): boolean {
    return activeMode === "own-key";
}

export function isCloudMode(): boolean {
    return activeMode === "cloud";
}

export function switchWebMode(mode: WebMode): void {
    setStoredMode(mode);
    if (typeof location !== "undefined") location.reload();
}

/** Reads whether a Supabase session exists in localStorage without triggering any network refresh. */
export function readStoredCloudSession(): { hasSession: boolean; email: string | null } {
    try {
        const raw = localStorage.getItem(AUTH_STORAGE_KEY);
        if (!raw) return { hasSession: false, email: null };
        const parsed = JSON.parse(raw) as { access_token?: unknown; user?: { email?: unknown } } | null;
        const hasSession = typeof parsed?.access_token === "string" && parsed.access_token.length > 0;
        const email = hasSession && typeof parsed?.user?.email === "string" && parsed.user.email ? parsed.user.email : null;
        return { hasSession, email };
    } catch {
        return { hasSession: false, email: null };
    }
}
