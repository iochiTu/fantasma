import { createClient, type Session } from "@supabase/supabase-js";
import { cloudConfig } from "./config";
import { AUTH_STORAGE_KEY } from "./mode";

export { AUTH_STORAGE_KEY, readStoredCloudSession } from "./mode";

const { supabaseUrl, publishableKey } = cloudConfig();

export type OAuthProvider = "google" | "apple";
const ALLOWED_OAUTH = new Set<OAuthProvider>(["google", "apple"]);
/** Optional social sign-in providers configured via VITE_OAUTH_PROVIDERS (e.g. "google,apple"). */
export const oauthProviders: OAuthProvider[] = (import.meta.env?.VITE_OAUTH_PROVIDERS ?? "")
    .split(",")
    .map((value: string) => value.trim().toLowerCase())
    .filter((value: string): value is OAuthProvider => ALLOWED_OAUTH.has(value as OAuthProvider));

/** Supabase Auth for the web app. The session lives in localStorage and refreshes itself. */
export const supabase = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: oauthProviders.length > 0, storageKey: AUTH_STORAGE_KEY },
});

export async function signInWithOAuth(provider: OAuthProvider) {
    const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo: location.href } });
    if (error) throw error;
}

export async function currentSession(): Promise<Session | null> {
    return (await supabase.auth.getSession()).data.session;
}

export class SignedOutError extends Error {
    constructor() {
        super("signed out");
        this.name = "SignedOutError";
    }
}

/** The bearer token for API calls, refreshed if it's about to expire. */
export async function accessToken(): Promise<string> {
    const token = (await currentSession())?.access_token;
    if (!token) throw new SignedOutError();
    return token;
}

/** Emails a one-time code. New addresses get an account; `locale` picks the email's language. */
export async function sendCode(email: string, locale: string) {
    const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: true, data: { locale } } });
    if (error) throw error;
}

export async function verifyCode(email: string, token: string): Promise<Session> {
    const { data, error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
    if (error) throw error;
    if (!data.session) throw new Error("no session");
    return data.session;
}

/**
 * The reviewers' account (deploy/fly/README.md, "ChatGPT's directory"; the phone app has the same), set per build. It signs in with a
 * password, because a reviewer can't read the emailed code; every other address gets a code.
 */
export const REVIEW_EMAIL: string | undefined = import.meta.env?.VITE_REVIEW_EMAIL?.trim().toLowerCase() || undefined;

export async function signInWithPassword(email: string, password: string): Promise<Session> {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data.session;
}

export type AuthProblem = "emailInvalid" | "codeInvalid" | "tooManyRequests" | "network" | "unknown";

/** Turns a Supabase Auth error into something to tell the user. */
export function authProblem(error: unknown): AuthProblem {
    const { code, status, name } = (error ?? {}) as { code?: string; status?: number; name?: string };
    if (name === "AuthRetryableFetchError" || status === 0) return "network";
    if (status === 429 || code?.includes("rate_limit")) return "tooManyRequests";
    if (code === "otp_expired" || code === "invalid_credentials" || code === "otp_disabled") return "codeInvalid";
    if (code === "email_address_invalid" || code === "validation_failed") return "emailInvalid";
    return "unknown";
}
