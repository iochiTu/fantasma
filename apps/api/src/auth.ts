import { createHash } from "node:crypto";
import { createRemoteJWKSet, decodeJwt, decodeProtectedHeader, errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";

/**
 * Who a request is from, as the identity provider sees it. `oauth` is set when the token was issued to an
 * OAuth client (an agent's connector) rather than to the user's own session: such a request may only use
 * the agent routes, like an API key.
 */
export type AuthIdentity = { externalId: string; email?: string; oauth?: OAuthGrantInfo };

/**
 * clientId: the OAuth client the token was issued to. authorizedAt (ms): when the user approved it, which
 * stays the same when the client refreshes the token, so the API can refuse tokens from a grant the user
 * has since disconnected.
 */
export type OAuthGrantInfo = { clientId: string; authorizedAt: number };

type Claims = JWTPayload & { email?: unknown; role?: unknown; is_anonymous?: unknown; client_id?: unknown; amr?: unknown };

/**
 * Supabase Auth's OAuth 2.1 server issues ordinary user access tokens plus a `client_id` claim. The
 * authorization-code exchange is recorded in `amr` ("oauth_provider/authorization_code") with the time the
 * grant was made; refreshed tokens keep it. Tokens without an OAuth `amr` entry get 0 so a refreshed token
 * can never bypass a prior revocation (revoked_at > 0).
 */
export function oauthGrant(claims: Claims): OAuthGrantInfo | undefined {
    if (typeof claims.client_id !== "string" || !claims.client_id) return undefined;
    const amr = Array.isArray(claims.amr) ? claims.amr as { method?: unknown; timestamp?: unknown }[] : [];
    const grant = amr.find((entry) => typeof entry?.method === "string" && entry.method.startsWith("oauth_provider/") && typeof entry.timestamp === "number");
    const seconds = grant ? grant.timestamp as number : 0;
    return { clientId: claims.client_id, authorizedAt: seconds * 1000 };
}

export interface Authenticator {
    readonly mode: "supabase" | "dev";
    /** Resolves the Authorization header to an identity, or null if it's missing or invalid. */
    authenticate(authorization: string | undefined): Promise<AuthIdentity | null>;
}

function bearer(authorization: string | undefined): string | undefined {
    return /^Bearer (\S+)$/.exec(authorization ?? "")?.[1];
}

const DEV_TOKEN = /^dev_([A-Za-z0-9_-]{6,64})$/;

/**
 * Development sign-in: `Authorization: Bearer dev_<id>` signs in as user <id>, creating it on first use.
 * There is no secret, so config.ts never allows it in production.
 */
export const devAuthenticator: Authenticator = {
    mode: "dev",
    async authenticate(authorization) {
        const match = DEV_TOKEN.exec(bearer(authorization) ?? "");
        return match ? { externalId: `dev:${match[1]}` } : null;
    },
};

export type SupabaseAuthOptions = {
    /** Project URL, e.g. https://<ref>.supabase.co (or http://127.0.0.1:54321 locally). */
    url: string;
    /**
     * Publishable key. Only needed for projects still signing with the legacy HS256 secret: their tokens
     * can't be checked locally, so they're checked with Supabase Auth's /user endpoint instead.
     */
    publishableKey?: string;
    /** Opt-in for legacy HS256 /user lookups (defaults to true only when publishableKey is passed explicitly). */
    allowLegacyHs256?: boolean;
    /** Signing keys; defaults to the project's JWKS endpoint. Tests pass a local key set. */
    keys?: JWTVerifyGetKey;
    fetch?: (input: string, init?: RequestInit) => Promise<Response>;
    now?: () => number;
};

const ASYMMETRIC_ALGORITHMS = ["ES256", "RS256", "EdDSA"];
/** How long a legacy-token check is trusted before asking Supabase again. */
const LEGACY_CACHE_MS = 60_000;

/**
 * Supabase Auth access tokens (docs: supabase.com/docs/guides/auth/jwts). Tokens signed with the
 * project's asymmetric keys are verified locally against its JWKS (cached ~10 minutes, as Supabase
 * advises). Only real users count: anonymous sign-ins and other roles are rejected.
 */
export function supabaseAuthenticator({ url, publishableKey, allowLegacyHs256 = Boolean(publishableKey), keys, fetch = globalThis.fetch, now = Date.now }: SupabaseAuthOptions): Authenticator {
    const issuer = `${url.replace(/\/$/, "")}/auth/v1`;
    const jwks = keys ?? createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`), { cacheMaxAge: 10 * 60_000, cooldownDuration: 30_000 });
    const legacyChecks = new Map<string, { identity: AuthIdentity | null; until: number }>();
    let legacyWindowResetAt = 0;
    let legacyWindowCalls = 0;
    const MAX_LEGACY_CHECKS_PER_MIN = 20;

    function identity(claims: Claims): AuthIdentity | null {
        if (typeof claims.sub !== "string" || !claims.sub || claims.is_anonymous === true || claims.role !== "authenticated") return null;
        const oauth = oauthGrant(claims);
        return { externalId: `supabase:${claims.sub}`, email: typeof claims.email === "string" && claims.email ? claims.email : undefined, ...(oauth ? { oauth } : {}) };
    }

    async function checkLegacy(token: string): Promise<AuthIdentity | null> {
        if (!allowLegacyHs256 || !publishableKey) return null;
        const ts = now();
        const cacheKey = createHash("sha256").update(token).digest("base64url");
        const cached = legacyChecks.get(cacheKey);
        if (cached && cached.until > ts) return cached.identity;
        // Cap uncached outbound /user lookups so forged HS256 JWTs cannot amplify into an outbound DoS.
        if (ts >= legacyWindowResetAt) {
            legacyWindowResetAt = ts + 60_000;
            legacyWindowCalls = 0;
        }
        if (legacyWindowCalls >= MAX_LEGACY_CHECKS_PER_MIN) return null;
        legacyWindowCalls++;
        const response = await fetch(`${issuer}/user`, { headers: { apikey: publishableKey, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
        // Anything other than a clear yes or no means Supabase is unreachable: fail the request, don't sign the user out.
        if (response.status !== 200 && response.status !== 401 && response.status !== 403) throw new Error(`Supabase Auth /user returned HTTP ${response.status}`);
        const user = response.status === 200 ? await response.json() as { id?: string; email?: string; is_anonymous?: boolean; role?: string } : undefined;
        // Supabase vouched for the token, so its claims can be read: they say whether an OAuth client holds it.
        const oauth = user?.id ? oauthGrant(decodeJwt(token) as Claims) : undefined;
        const result = user?.id && !user.is_anonymous ? { externalId: `supabase:${user.id}`, email: user.email || undefined, ...(oauth ? { oauth } : {}) } : null;
        if (legacyChecks.size > 10_000) legacyChecks.clear();
        legacyChecks.set(cacheKey, { identity: result, until: ts + LEGACY_CACHE_MS });
        return result;
    }

    return {
        mode: "supabase",
        async authenticate(authorization) {
            const token = bearer(authorization);
            if (!token) return null;
            let algorithm: string | undefined;
            try {
                algorithm = decodeProtectedHeader(token).alg;
            } catch {
                return null;
            }
            if (algorithm === "HS256") return checkLegacy(token);
            try {
                const { payload } = await jwtVerify(token, jwks, {
                    issuer,
                    audience: "authenticated",
                    algorithms: ASYMMETRIC_ALGORITHMS,
                    currentDate: new Date(now()),
                });
                return identity(payload);
            } catch (error) {
                // A bad token is a 401; failing to fetch the keys is our problem, not the user's.
                if (error instanceof errors.JOSEError && !(error instanceof errors.JWKSTimeout)) return null;
                throw error;
            }
        },
    };
}

/** Removes a person's sign-in at the identity provider, when their account is deleted. */
export interface IdentityAdmin {
    deleteIdentity(externalId: string): Promise<void>;
}

/**
 * Supabase Auth's admin API (DELETE /auth/v1/admin/users/:id), with the project's secret key. A user that is
 * already gone is fine. Their access tokens stay valid until they expire, but the API refuses a deleted
 * account's identity (users.deleted_at).
 */
export function supabaseIdentityAdmin({ url, secretKey, fetch = globalThis.fetch }: { url: string; secretKey: string; fetch?: (input: string, init?: RequestInit) => Promise<Response> }): IdentityAdmin {
    return {
        async deleteIdentity(externalId) {
            const id = /^supabase:([0-9a-f-]{36})$/i.exec(externalId)?.[1];
            if (!id) return;
            const response = await fetch(`${url.replace(/\/$/, "")}/auth/v1/admin/users/${id}`, {
                method: "DELETE",
                headers: { apikey: secretKey, Authorization: `Bearer ${secretKey}` },
                signal: AbortSignal.timeout(10_000),
            });
            if (!response.ok && response.status !== 404) throw new Error(`Supabase Auth admin delete returned HTTP ${response.status}`);
        },
    };
}
