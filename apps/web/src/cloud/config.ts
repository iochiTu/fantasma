/**
 * Fantasmai Cloud (sign-in and sync) is on when the Supabase project is configured in apps/web/.env.
 * Without it the web app runs as upstream does: everything stays in this browser.
 */
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const cloudEnabled = Boolean(supabaseUrl && publishableKey);

const LOOPBACK = new Set(["localhost", "127.0.0.1"]);

/** In development a localhost URL means "the dev machine"; keep it reachable when the page is opened from another device. */
function onDevMachine(url: string): string {
    const parsed = new URL(url);
    if (!import.meta.env.DEV || !LOOPBACK.has(parsed.hostname)) return url.replace(/\/$/, "");
    parsed.hostname = location.hostname;
    return parsed.toString().replace(/\/$/, "");
}

export function cloudConfig() {
    if (!supabaseUrl || !publishableKey) throw new Error("Fantasmai Cloud isn't configured");
    const apiUrl = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? `${location.protocol}//${location.hostname}:8787` : "");
    if (!apiUrl) throw new Error("Set VITE_API_URL for production builds");
    return { supabaseUrl: onDevMachine(supabaseUrl), publishableKey, apiUrl: onDevMachine(apiUrl) };
}

/** The privacy policy or terms, served by the API in the given language. */
export function legalUrl(document: "privacy" | "terms", locale: string): string {
    return `${cloudConfig().apiUrl}/legal/${document}?locale=${encodeURIComponent(locale)}`;
}
