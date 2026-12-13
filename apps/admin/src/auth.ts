import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { supabaseConfig } from "./config";

/**
 * Staff sign in as themselves: Supabase Auth's email code (same accounts as the apps), or the API's development
 * sign-in. Whether the account may use the portal is the API's call (/v1/admin/me).
 */
const DEV_KEY = "fantasmai-admin:dev-user";

export const supabase: SupabaseClient | undefined = supabaseConfig
    ? createClient(supabaseConfig.url, supabaseConfig.publishableKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: "fantasmai-admin:auth" },
    })
    : undefined;

export const authMode: "supabase" | "dev" = supabase ? "supabase" : "dev";

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
supabase?.auth.onAuthStateChange(() => changed());

export class SignedOutError extends Error {
    constructor() {
        super("signed out");
        this.name = "SignedOutError";
    }
}

/** The bearer token for API calls, or null when signed out. */
export async function accessToken(): Promise<string | null> {
    if (supabase) return (await supabase.auth.getSession()).data.session?.access_token ?? null;
    const id = localStorage.getItem(DEV_KEY);
    return id ? `dev_${id}` : null;
}

export async function sendCode(email: string, locale: string) {
    // Staff accounts already exist: the portal never creates one.
    const { error } = await supabase!.auth.signInWithOtp({ email, options: { shouldCreateUser: false, data: { locale } } });
    if (error) throw error;
}

export async function verifyCode(email: string, token: string) {
    const { error } = await supabase!.auth.verifyOtp({ email, token, type: "email" });
    if (error) throw error;
}

export const DEV_ID = /^[A-Za-z0-9_-]{6,64}$/;

export function devSignIn(id: string) {
    localStorage.setItem(DEV_KEY, id);
    changed();
}

export async function signOut() {
    if (supabase) await supabase.auth.signOut();
    localStorage.removeItem(DEV_KEY);
    changed();
}

/** Re-renders when the session starts or ends; `null` while the stored session is being read. */
export function useSignedIn(): boolean | null {
    const [signedIn, setSignedIn] = useState<boolean | null>(null);
    useEffect(() => {
        const check = () => void accessToken().then((token) => setSignedIn(Boolean(token)));
        listeners.add(check);
        check();
        return () => void listeners.delete(check);
    }, []);
    return signedIn;
}

export type AuthProblem = "emailInvalid" | "codeInvalid" | "tooManyRequests" | "network" | "unknown";

export function authProblem(error: unknown): AuthProblem {
    const { code, status, name } = (error ?? {}) as { code?: string; status?: number; name?: string };
    if (name === "AuthRetryableFetchError" || status === 0) return "network";
    if (status === 429 || code?.includes("rate_limit")) return "tooManyRequests";
    if (code === "otp_expired" || code === "invalid_credentials" || code === "otp_disabled") return "codeInvalid";
    // shouldCreateUser: false answers an unknown address like a bad one.
    if (code === "email_address_invalid" || code === "validation_failed" || code === "user_not_found" || code === "signup_disabled") return "emailInvalid";
    return "unknown";
}
