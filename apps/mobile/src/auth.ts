import "react-native-url-polyfill/auto";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient, type Session } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";
import { AppState, Platform } from "react-native";
import { onDevMachine } from "./devMachine";
import { chunkedSecureStorage } from "./sessionStorage";

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ? onDevMachine(process.env.EXPO_PUBLIC_SUPABASE_URL) : undefined;
const SUPABASE_KEY = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

/**
 * The session's home: the Keychain / Android Keystore on phones, readable only on this device once it has been
 * unlocked, and kept out of backups (sessionStorage.ts). The web build has no secure store, so it uses
 * AsyncStorage (the browser's localStorage) there.
 */
const SECURE_OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const sessionStorage = Platform.OS === "web" ? AsyncStorage : chunkedSecureStorage({
    getItem: (key) => SecureStore.getItemAsync(key, SECURE_OPTIONS),
    setItem: (key, value) => SecureStore.setItemAsync(key, value, SECURE_OPTIONS),
    removeItem: (key) => SecureStore.deleteItemAsync(key, SECURE_OPTIONS),
}, AsyncStorage);

/**
 * Supabase Auth, when the project is configured (apps/mobile/.env). Without it, development builds sign
 * in with a random developer id the API accepts in dev mode; release builds stay signed out.
 */
export const supabase = SUPABASE_URL && SUPABASE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { storage: sessionStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
    })
    : null;

// Refresh tokens only while the app is in the foreground (Supabase's React Native guidance).
if (supabase && Platform.OS !== "web") {
    AppState.addEventListener("change", (state) => {
        if (state === "active") void supabase.auth.startAutoRefresh();
        else void supabase.auth.stopAutoRefresh();
    });
}

export type AuthState =
    | { status: "loading" }
    | { status: "signedOut" }
    | { status: "signedIn"; userId: string; email?: string; dev: boolean };

const fromSession = (session: Session | null): AuthState =>
    session ? { status: "signedIn", userId: session.user.id, email: session.user.email, dev: false } : { status: "signedOut" };

let state: AuthState = supabase ? { status: "loading" } : __DEV__ ? { status: "signedIn", userId: "dev", dev: true } : { status: "signedOut" };
const listeners = new Set<() => void>();
const accountListeners = new Set<() => void>();
const accountOf = (value: AuthState) => value.status === "signedIn" ? value.userId : value.status;

/**
 * Runs when the account changes (sign-in, sign-out, switching users), before any screen re-renders, so
 * cached data can be dropped without racing the queries the new account's screens start.
 */
export function onAccountChange(listener: () => void) {
    accountListeners.add(listener);
}

// Fires once with the saved session at startup, then on every sign-in, refresh and sign-out.
supabase?.auth.onAuthStateChange((_event, session) => {
    const next = fromSession(session);
    if (next.status === state.status && (next.status !== "signedIn" || (state.status === "signedIn" && next.userId === state.userId && next.email === state.email))) return;
    const accountChanged = accountOf(next) !== accountOf(state);
    state = next;
    if (accountChanged) accountListeners.forEach((listener) => listener());
    listeners.forEach((listener) => listener());
});

export function useAuth(): AuthState {
    return useSyncExternalStore(
        (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        () => state,
        () => state,
    );
}

const DEV_TOKEN_KEY = "fantasmai:devToken";
let devToken: Promise<string> | null = null;

function developerToken(): Promise<string> {
    devToken ??= (async () => {
        const saved = await AsyncStorage.getItem(DEV_TOKEN_KEY).catch(() => null);
        if (saved) return saved;
        const id = Array.from({ length: 24 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)]).join("");
        const created = `dev_${id}`;
        await AsyncStorage.setItem(DEV_TOKEN_KEY, created).catch(() => undefined);
        return created;
    })();
    return devToken;
}

/** The bearer token for API calls, refreshed if it's about to expire; null when signed out. */
export async function accessToken(): Promise<string | null> {
    if (supabase) return (await supabase.auth.getSession()).data.session?.access_token ?? null;
    return __DEV__ ? developerToken() : null;
}

/** Emails a one-time code. New addresses get an account; `locale` lets the email template pick a language. */
export async function sendCode(email: string, locale: string) {
    const { error } = await supabase!.auth.signInWithOtp({ email, options: { shouldCreateUser: true, data: { locale } } });
    if (error) throw error;
}

/**
 * The store reviewers' account (apps/mobile/RELEASE.md), set per build. It signs in with a password because a
 * reviewer can't read the emailed code; every other address still gets a code.
 */
export const REVIEW_EMAIL = process.env.EXPO_PUBLIC_REVIEW_EMAIL?.trim().toLowerCase() || undefined;

export async function signInWithPassword(email: string, password: string) {
    const { error } = await supabase!.auth.signInWithPassword({ email, password });
    if (error) throw error;
}

export async function verifyCode(email: string, token: string) {
    const { error } = await supabase!.auth.verifyOtp({ email, token, type: "email" });
    if (error) throw error;
}

export async function signOut() {
    await supabase?.auth.signOut();
}

/**
 * After the account was deleted: drops its session from this device (the server already ended it). A
 * development id is replaced with a fresh one, which the API treats as a new account.
 */
export async function forgetDeletedAccount() {
    if (supabase) {
        await supabase.auth.signOut({ scope: "local" });
        return;
    }
    devToken = null;
    await AsyncStorage.removeItem(DEV_TOKEN_KEY).catch(() => undefined);
    accountListeners.forEach((listener) => listener());
    listeners.forEach((listener) => listener());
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
