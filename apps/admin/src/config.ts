/**
 * Where the portal signs in and which API it calls. With VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY staff
 * sign in with an email code (Supabase Auth); without them, with the API's development sign-in (dev_<id>).
 */
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const supabaseConfig = supabaseUrl && publishableKey ? { url: supabaseUrl.replace(/\/$/, ""), publishableKey } : undefined;

export function apiUrl(): string {
    const configured = import.meta.env.VITE_API_URL as string | undefined;
    if (configured) return configured.replace(/\/$/, "");
    if (import.meta.env.DEV) return `${location.protocol}//${location.hostname}:8787`;
    throw new Error("Set VITE_API_URL for production builds");
}
