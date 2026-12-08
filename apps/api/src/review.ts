import { randomBytes } from "node:crypto";
import type { Locale } from "@fantasmai/i18n";
import type { Store } from "./store";

/**
 * The account store reviewers (App Review, Google Play) sign in with. Sign-in normally emails a code, which a
 * reviewer can't read, so this one account signs in with a password instead: the app shows a password field
 * when its address is typed (EXPO_PUBLIC_REVIEW_EMAIL). The API treats it like any other account; what keeps a
 * review cheap is its credit balance, which `pnpm --filter @fantasmai/api review-account` tops up.
 */

type SupabaseUser = { id: string; email?: string };

/** The parts of Supabase Auth's admin API (/auth/v1/admin/users) the review account needs, with the secret key. */
export interface UserAdmin {
    findByEmail(email: string): Promise<SupabaseUser | undefined>;
    create(email: string, password: string): Promise<SupabaseUser>;
    setPassword(id: string, password: string): Promise<void>;
    remove(id: string): Promise<void>;
}

export function supabaseUserAdmin({ url, secretKey, fetch = globalThis.fetch }: { url: string; secretKey: string; fetch?: (input: string, init?: RequestInit) => Promise<Response> }): UserAdmin {
    const base = `${url.replace(/\/$/, "")}/auth/v1/admin/users`;
    const call = async (path: string, init: RequestInit = {}) => {
        const response = await fetch(`${base}${path}`, {
            ...init,
            headers: { apikey: secretKey, Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
            signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) throw new Error(`Supabase Auth admin ${init.method ?? "GET"} ${path || "/"} returned HTTP ${response.status}: ${await response.text()}`);
        return response;
    };
    return {
        async findByEmail(email) {
            const wanted = email.toLowerCase();
            const perPage = 1000;
            for (let page = 1; ; page++) {
                const { users } = await (await call(`?page=${page}&per_page=${perPage}`)).json() as { users: SupabaseUser[] };
                const match = users.find((user) => user.email?.toLowerCase() === wanted);
                if (match || users.length < perPage) return match;
            }
        },
        async create(email, password) {
            return await (await call("", { method: "POST", body: JSON.stringify({ email, password, email_confirm: true }) })).json() as SupabaseUser;
        },
        async setPassword(id, password) {
            await call(`/${id}`, { method: "PUT", body: JSON.stringify({ password, email_confirm: true }) });
        },
        async remove(id) {
            await call(`/${id}`, { method: "DELETE" });
        },
    };
}

/** A password Supabase accepts under any of its strength settings (letters, upper and lower case, digits). */
export function reviewPassword(): string {
    for (;;) {
        const password = randomBytes(15).toString("base64url").replace(/[-_]/g, "").slice(0, 16);
        if (password.length === 16 && /[a-z]/.test(password) && /[A-Z]/.test(password) && /\d/.test(password)) return password;
    }
}

export type ReviewAccount = { userId: string; externalId: string; createdSignIn: boolean; replacedDeleted: boolean; available: number; added: number };

/**
 * Creates the review account's sign-in, or sets a new password on it, and tops its credits up to `credits`
 * (an "adjustment" entry; it never takes credits away). If a reviewer deleted the account, the old sign-in is
 * removed and a new account made in its place: a deleted account's identity is refused for good.
 */
export async function setUpReviewAccount({ admin, store, email, password, credits, signupCredits, locale = "en" }: {
    admin: UserAdmin; store: Store; email: string; password: string; credits: number; signupCredits: number; locale?: Locale;
}): Promise<ReviewAccount> {
    const address = email.trim().toLowerCase();
    let existing = await admin.findByEmail(address);
    let replacedDeleted = false;
    if (existing) {
        const user = await store.ensureUser({ externalId: `supabase:${existing.id}`, email: address, locale, signupCredits });
        if (user.deletedAt) {
            await admin.remove(existing.id);
            existing = undefined;
            replacedDeleted = true;
        }
    }
    const signIn = existing ?? await admin.create(address, password);
    if (existing) await admin.setPassword(existing.id, password);
    const externalId = `supabase:${signIn.id}`;
    const user = await store.ensureUser({ externalId, email: address, locale, signupCredits });
    const { available } = await store.balance(user.id);
    const added = Math.max(0, credits - available);
    if (added) await store.grantCredits(user.id, added, "adjustment");
    return { userId: user.id, externalId, createdSignIn: !existing, replacedDeleted, available: available + added, added };
}
