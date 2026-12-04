/** Who a request is from, as the identity provider sees it. */
export type AuthIdentity = { externalId: string; email?: string };

export interface Authenticator {
    /** Resolves the Authorization header to an identity, or null if it's missing or invalid. */
    authenticate(authorization: string | undefined): Promise<AuthIdentity | null>;
}

const DEV_TOKEN = /^Bearer dev_([A-Za-z0-9_-]{6,64})$/;

/**
 * Development sign-in: `Authorization: Bearer dev_<id>` signs in as user <id>, creating it on first use.
 * There is no secret, so the API refuses to start in production (see config.ts). A real provider
 * (Supabase Auth, Clerk or Better Auth; PLAN.md §7) implements the same interface.
 */
export const devAuthenticator: Authenticator = {
    async authenticate(authorization) {
        const match = authorization ? DEV_TOKEN.exec(authorization) : null;
        return match ? { externalId: `dev:${match[1]}` } : null;
    },
};
