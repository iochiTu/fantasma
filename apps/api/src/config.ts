import path from "node:path";

export type ApiConfig = {
    production: boolean;
    port: number;
    /** Where the SQLite database and stored files live. null keeps everything in memory (tests). */
    dataDir: string | null;
    /** Base URL for signed file links. Unset: the origin each request came in on. */
    publicBaseUrl?: string;
    /**
     * Publicly reachable base URL that providers can download reference images from (a tunnel or the
     * production domain). Unset: references are sent inline as data: URIs, which works for local dev.
     */
    providerMediaBaseUrl?: string;
    mediaSigningSecret: string;
    /** Credits granted once, when an account is created. */
    signupCredits: number;
    /** Jobs one user may have queued or running at once. */
    maxActiveJobsPerUser: number;
    /** Browser origins allowed to call the API. Empty: any http://localhost or 127.0.0.1 port (development). */
    corsOrigins: string[];
};

const DEV_SIGNING_SECRET = "dev-only-media-signing-secret";

function int(value: string | undefined, fallback: number): number {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

/**
 * Reads the API's settings from the environment. Sign-in is a development stub until an auth vendor
 * is chosen (PLAN.md §12), so the API refuses to start in production for now rather than run open.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
    const production = env.NODE_ENV === "production";
    if (production) throw new Error("[api] Production needs a real sign-in provider; only the development sign-in exists so far (PLAN.md §9, Phase 1).");
    return {
        production,
        port: int(env.PORT, 8787),
        dataDir: env.DATA_DIR === ":memory:" ? null : path.resolve(env.DATA_DIR ?? ".data"),
        publicBaseUrl: env.PUBLIC_BASE_URL?.replace(/\/$/, "") || undefined,
        providerMediaBaseUrl: env.PROVIDER_MEDIA_BASE_URL?.replace(/\/$/, "") || undefined,
        mediaSigningSecret: env.MEDIA_SIGNING_SECRET || DEV_SIGNING_SECRET,
        signupCredits: int(env.SIGNUP_CREDITS, 200),
        maxActiveJobsPerUser: int(env.MAX_ACTIVE_JOBS_PER_USER, 4),
        corsOrigins: env.CORS_ORIGINS?.split(",").map((origin) => origin.trim()).filter(Boolean) ?? [],
    };
}

/** Settings for tests: in-memory storage, generous limits. */
export function testConfig(overrides: Partial<ApiConfig> = {}): ApiConfig {
    return {
        production: false,
        port: 0,
        dataDir: null,
        mediaSigningSecret: "test-secret",
        signupCredits: 100,
        maxActiveJobsPerUser: 4,
        corsOrigins: [],
        ...overrides,
    };
}
