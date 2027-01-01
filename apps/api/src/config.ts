import path from "node:path";
import { keysMatch, type WebPushKeys } from "./web-push";

export type AuthConfig =
    | { mode: "dev" }
    /** secretKey (sb_secret_…): lets the API delete a user's sign-in when they delete their account. */
    | { mode: "supabase"; url: string; publishableKey?: string; secretKey?: string; allowLegacyHs256?: boolean };

export type ApiConfig = {
    production: boolean;
    /** How users sign in: Supabase Auth, or the development stub (never in production). */
    auth: AuthConfig;
    port: number;
    /** Postgres connection string. Unset: an embedded Postgres (PGlite) under dataDir, never in production. */
    databaseUrl?: string;
    /** PEM of the CA that signs the database server's certificate, when it isn't a public one (Supabase). */
    databaseCaCert?: string;
    /** Where the embedded database and stored files live. null keeps everything in memory (tests). */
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
    referrals: ReferralConfig;
    /** Jobs one user may have queued or running at once. */
    maxActiveJobsPerUser: number;
    /** Text requests one user may have running at once. */
    maxActiveTextPerUser: number;
    /** Browser origins allowed to call the API. Empty: any http://localhost or 127.0.0.1 port (development). */
    corsOrigins: string[];
    /**
     * VIDEO_PHOTOS=1 offers "Add photos" in the web's box; on in development. Off in production until it was tried with real products:
     * AI redraws what is on the photos, and a seller's product has to look right (REDESIGN_PLAN.md, "Risks").
     */
    videoPhotos: boolean;
    /** The web app's address, for links assistants give their user. */
    webUrl: string;
    /** OPENAI_APPS_CHALLENGE: the token OpenAI asks this address to show before it lists the plugin in ChatGPT (deploy/fly/README.md). */
    openAiChallenge?: string;
    /** Space each user's synced web workspace may use. */
    syncQuotaBytes: number;
    /** Space each user's uploaded/generated assets may use (free accounts, and accounts with a paid purchase). */
    assetQuotaBytes: number;
    paidAssetQuotaBytes: number;
    /**
     * Credits for files an account keeps past a free amount (storage-billing.ts). STORAGE_BILLING_STARTS (an ISO date, e.g.
     * 2027-03-01) turns it on: until then the apps announce it and nothing is counted; without it (startsAt null) storage is
     * free. STORAGE_CREDITS_PER_GB_MONTH (default 5) and STORAGE_FREE_MB (default 2048).
     */
    storageBilling: { startsAt: number | null; creditsPerGbMonth: number; freeBytes: number };
    /** Max already-submitted video jobs one user may cancel for a refund per 24 hours. */
    maxVideoCancelsPerDay: number;
    /** Per-instance HTTP and SSE rate limits (disabled in tests unless enabled explicitly). */
    rateLimits: {
        enabled: boolean;
        apiPerMin: number;
        generationPerMin: number;
        maxSsePerUser: number;
    };
    /** EXPO_ACCESS_TOKEN: needed to send push notifications only if the EAS project turns on enhanced push security. */
    expoAccessToken?: string;
    /** WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY and WEB_PUSH_SUBJECT: tells browsers when a video is finished (web-push.ts). Unset: the web app doesn't offer it. */
    webPush?: WebPushKeys;
    /**
     * ADMINS: accounts that are always admins of the admin portal, by email (lowercased) or by sign-in id
     * (`dev:<id>` with the development sign-in). Others become staff when an admin gives them a role.
     */
    admins: string[];
    /**
     * Spend-anomaly alerts (spend.ts): SPEND_ALERT_RATIO (default 3; 0 turns them off) times the usual daily
     * provider spend, and at least SPEND_ALERT_MIN_USD (default 25) in the last 24 hours.
     */
    spendAlerts: { ratio: number; minimumMicrousd: number };
    /** Stored-file cleanup (cleanup.ts). */
    fileCleanup: FileCleanupConfig;
    /**
     * TEMPORARY_FILE_TTL_HOURS (default 168): how long a file made or uploaded with `keep: false` (the web app's, which
     * keeps its files in the browser) waits for its client to fetch and delete it before the cleanup sweep removes it.
     */
    temporaryFileTtlMs: number;
    /** SHORT_CLIP_START_ATTEMPTS (default 5): unexpected failures a Short Story clip waits through before it gives up. */
    shortClipStartAttempts: number;
    /**
     * PROVIDER_FAILOVER (default on; 0 turns it off): a task its provider can't serve moves to the model's next route whose
     * provider is set up (JobRunner.failOver), so one provider's outage or empty balance doesn't fail every job on its models.
     */
    providerFailover: boolean;
    /**
     * PROVIDER_KEYS_SECRET (at least 32 characters): encrypts provider keys saved in the admin portal (provider-settings.ts).
     * Unset in production: keys can't be saved there, and settings' keys are used. Development has a fixed one.
     */
    providerKeysSecret?: string;
    /**
     * FEED_UPLOAD_TOKEN (at least 32 characters): what the feed collector on a staff member's computer signs its drafts with
     * (POST /v1/feed/drafts). It can only add drafts, which an admin then publishes or discards. Unset: the route is off.
     */
    feedUploadToken?: string;
    /**
     * Posting finished videos to the user's own accounts (social.ts), off unless a platform's app keys are set: TIKTOK_CLIENT_KEY and
     * TIKTOK_CLIENT_SECRET, YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET. TIKTOK_AUDITED=1 once TikTok has approved the app: until then
     * it only takes private posts. SOCIAL_MOCK=1 (development) stands in for both and posts nothing. deploy/fly/README.md says what to register.
     */
    social: { tiktok?: { clientKey: string; clientSecret: string; audited: boolean }; youtube?: { clientId: string; clientSecret: string }; mock: boolean };
};

export type FileCleanupConfig = {
    /** CLEANUP_WRITE_GRACE_MIN (default 360): how long a new file may go without a row naming it before it is removed. */
    writeGraceMs: number;
    /** CLEANUP_DELETE_DELAY_SEC (default 60): how long a deleted row's files wait, so the attempt right after the commit normally removes them. */
    deleteDelayMs: number;
    /** CLEANUP_SWEEP_SEC (default 60): how often the sweep looks for due files; 0 turns it off on this instance. */
    sweepEveryMs: number;
    /** CLEANUP_BATCH (default 200): due files one sweep takes. */
    batch: number;
    /** CLEANUP_CONCURRENCY (default 16): files removed at the same time. */
    concurrency: number;
};

export type ReferralConfig = {
    /** Credits a new account gets for redeeming an invite code. */
    inviteeCredits: number;
    /** Credits the inviter gets when the invited account finishes its first paid generation. */
    referrerCredits: number;
    /** Invited accounts that can earn one inviter a reward; later ones still get their own bonus. */
    maxRewardsPerReferrer: number;
    /** How long after signing up an account can still redeem a code. */
    redeemWindowDays: number;
};

const DEV_SIGNING_SECRET = "dev-only-media-signing-secret";
const DEV_PROVIDER_KEYS_SECRET = "dev-only-provider-keys-secret-not-for-production";

/** Loopback only: localhost, *.localhost (browsers always resolve it to this machine), 127.0.0.1, [::1]. */
const LOCAL_ORIGIN = /^http:\/\/((?:[a-z0-9-]+\.)*localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/** Browser origins that may call the API, and that a payment page may send the user back to. */
export function isAllowedOrigin(config: Pick<ApiConfig, "corsOrigins">, origin: string): boolean {
    return config.corsOrigins.length ? config.corsOrigins.includes(origin) : LOCAL_ORIGIN.test(origin);
}

function int(value: string | undefined, fallback: number): number {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function decimal(value: string | undefined, fallback: number): number {
    const parsed = Number(value);
    return value?.trim() && Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function storageBilling(env: NodeJS.ProcessEnv): ApiConfig["storageBilling"] {
    const starts = env.STORAGE_BILLING_STARTS?.trim();
    // Only a full date: "1" or "March" would parse to some past day and start charging at once.
    const startsAt = starts ? (/^\d{4}-\d{2}-\d{2}(T.+)?$/.test(starts) ? Date.parse(starts) : NaN) : null;
    if (Number.isNaN(startsAt)) throw new Error(`[api] STORAGE_BILLING_STARTS must be a date such as 2027-03-01; got "${starts}".`);
    const creditsPerGbMonth = decimal(env.STORAGE_CREDITS_PER_GB_MONTH, 5);
    // A price of 0 is free storage: nothing to announce or count.
    return { startsAt: creditsPerGbMonth > 0 ? startsAt : null, creditsPerGbMonth, freeBytes: int(env.STORAGE_FREE_MB, 2048) * 1024 * 1024 };
}

function webPush(env: NodeJS.ProcessEnv): { webPush?: WebPushKeys } {
    const publicKey = env.WEB_PUSH_PUBLIC_KEY?.trim(), privateKey = env.WEB_PUSH_PRIVATE_KEY?.trim(), subject = env.WEB_PUSH_SUBJECT?.trim();
    if (!publicKey && !privateKey) return {};
    if (!publicKey || !privateKey || !keysMatch({ publicKey, privateKey })) throw new Error("[api] WEB_PUSH_PUBLIC_KEY and WEB_PUSH_PRIVATE_KEY don't belong together: make a pair with pnpm --filter @fantasmai/api web-push-keys.");
    if (!subject || !/^(mailto:|https:\/\/)/.test(subject)) throw new Error("[api] Set WEB_PUSH_SUBJECT to an address push services can write to: mailto:… or https://…");
    return { webPush: { publicKey, privateKey, subject } };
}

function social(env: NodeJS.ProcessEnv, production: boolean): ApiConfig["social"] {
    const pair = (id: string, secret: string) => {
        if (Boolean(env[id]) !== Boolean(env[secret])) throw new Error(`[api] Set both ${id} and ${secret}, or neither.`);
        return env[id] ? { id: env[id]!, secret: env[secret]! } : null;
    };
    const tiktok = pair("TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"), youtube = pair("YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET"), mock = env.SOCIAL_MOCK === "1";
    if (production && mock) throw new Error("[api] SOCIAL_MOCK is for development: it says videos were posted when they weren't.");
    if (production && (tiktok || youtube) && !env.PROVIDER_KEYS_SECRET) throw new Error("[api] Set PROVIDER_KEYS_SECRET: it encrypts the TikTok and YouTube permissions users give.");
    return {
        mock, ...(tiktok ? { tiktok: { clientKey: tiktok.id, clientSecret: tiktok.secret, audited: env.TIKTOK_AUDITED === "1" } } : {}),
        ...(youtube ? { youtube: { clientId: youtube.id, clientSecret: youtube.secret } } : {}),
    };
}

/** Reads the API's settings from the environment, refusing combinations that would be unsafe. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
    const production = env.NODE_ENV === "production";
    const supabaseUrl = env.SUPABASE_URL?.replace(/\/$/, "") || undefined;
    const mode = env.AUTH_MODE || (supabaseUrl ? "supabase" : "dev");
    if (mode !== "dev" && mode !== "supabase") throw new Error(`[api] AUTH_MODE must be "supabase" or "dev", not "${mode}".`);
    if (mode === "supabase" && !supabaseUrl) throw new Error("[api] AUTH_MODE=supabase needs SUPABASE_URL.");
    if (production && mode === "dev") throw new Error("[api] The development sign-in has no secret, so it can't run in production. Set SUPABASE_URL.");
    if (production && !env.MEDIA_SIGNING_SECRET) throw new Error("[api] Set MEDIA_SIGNING_SECRET in production: it signs file links.");
    // Anyone who reads the database and guesses it has every provider key saved in the admin portal.
    if (env.PROVIDER_KEYS_SECRET && env.PROVIDER_KEYS_SECRET.length < 32) throw new Error("[api] PROVIDER_KEYS_SECRET is too short: use at least 32 random characters (openssl rand -hex 32).");
    if (env.FEED_UPLOAD_TOKEN && env.FEED_UPLOAD_TOKEN.length < 32) throw new Error("[api] FEED_UPLOAD_TOKEN is too short: use at least 32 random characters (openssl rand -hex 32).");
    // Anyone who guesses it can sign links to every user's files.
    if (production && env.MEDIA_SIGNING_SECRET!.length < 32) throw new Error("[api] MEDIA_SIGNING_SECRET is too short: use at least 32 random characters (openssl rand -hex 32).");
    // Without it, file links and OAuth metadata name whatever Host the request claimed.
    if (production && !/^https:\/\/[^/]+/.test(env.PUBLIC_BASE_URL ?? "")) throw new Error("[api] Set PUBLIC_BASE_URL in production to the API's https address: file links and OAuth metadata use it.");
    if (production && !env.DATABASE_URL) throw new Error("[api] Set DATABASE_URL in production: the embedded database is for development only.");
    const corsOrigins = env.CORS_ORIGINS?.split(",").map((origin) => origin.trim()).filter(Boolean) ?? [];
    if (production && !corsOrigins.length) throw new Error("[api] Set CORS_ORIGINS in production: an empty list allows localhost origins only.");
    const auth: AuthConfig = mode === "supabase"
        ? {
            mode,
            url: supabaseUrl!,
            publishableKey: env.SUPABASE_PUBLISHABLE_KEY || undefined,
            ...(env.SUPABASE_SECRET_KEY ? { secretKey: env.SUPABASE_SECRET_KEY } : {}),
            ...(env.SUPABASE_ALLOW_LEGACY_HS256 === "1" ? { allowLegacyHs256: true } : {}),
        }
        : { mode };
    return {
        production,
        auth,
        port: int(env.PORT, 8787),
        databaseUrl: env.DATABASE_URL || undefined,
        databaseCaCert: env.DATABASE_CA_CERT?.replaceAll("\\n", "\n").trim() || undefined,
        dataDir: env.DATA_DIR === ":memory:" ? null : path.resolve(env.DATA_DIR ?? ".data"),
        publicBaseUrl: env.PUBLIC_BASE_URL?.replace(/\/$/, "") || undefined,
        providerMediaBaseUrl: env.PROVIDER_MEDIA_BASE_URL?.replace(/\/$/, "") || undefined,
        mediaSigningSecret: env.MEDIA_SIGNING_SECRET || DEV_SIGNING_SECRET,
        signupCredits: int(env.SIGNUP_CREDITS, 200),
        referrals: {
            inviteeCredits: int(env.REFERRAL_INVITEE_CREDITS, 100),
            referrerCredits: int(env.REFERRAL_REFERRER_CREDITS, 200),
            maxRewardsPerReferrer: int(env.REFERRAL_MAX_REWARDS, 50),
            redeemWindowDays: int(env.REFERRAL_REDEEM_DAYS, 14),
        },
        maxActiveJobsPerUser: int(env.MAX_ACTIVE_JOBS_PER_USER, 4),
        maxActiveTextPerUser: int(env.MAX_ACTIVE_TEXT_PER_USER, 6),
        corsOrigins,
        videoPhotos: env.VIDEO_PHOTOS ? env.VIDEO_PHOTOS !== "0" : !production,
        webUrl: (env.WEB_URL || corsOrigins[0] || "http://localhost:3100").replace(/\/+$/, ""),
        ...(env.OPENAI_APPS_CHALLENGE?.trim() ? { openAiChallenge: env.OPENAI_APPS_CHALLENGE.trim() } : {}),
        syncQuotaBytes: int(env.SYNC_QUOTA_MB, 2048) * 1024 * 1024,
        assetQuotaBytes: int(env.ASSET_QUOTA_MB, 2048) * 1024 * 1024,
        paidAssetQuotaBytes: int(env.ASSET_QUOTA_PAID_MB, 20_480) * 1024 * 1024,
        storageBilling: storageBilling(env),
        maxVideoCancelsPerDay: int(env.MAX_VIDEO_CANCELS_PER_DAY, 5),
        rateLimits: {
            enabled: env.RATE_LIMITS !== "0",
            apiPerMin: int(env.RATE_LIMIT_API_PER_MIN, 120),
            generationPerMin: int(env.RATE_LIMIT_GENERATION_PER_MIN, 20),
            maxSsePerUser: int(env.MAX_SSE_PER_USER, 5),
        },
        ...(env.EXPO_ACCESS_TOKEN ? { expoAccessToken: env.EXPO_ACCESS_TOKEN } : {}),
        ...webPush(env),
        admins: parseAdmins(env.ADMINS),
        spendAlerts: { ratio: decimal(env.SPEND_ALERT_RATIO, 3), minimumMicrousd: Math.round(decimal(env.SPEND_ALERT_MIN_USD, 25) * 1_000_000) },
        fileCleanup: {
            writeGraceMs: int(env.CLEANUP_WRITE_GRACE_MIN, 360) * 60_000,
            deleteDelayMs: int(env.CLEANUP_DELETE_DELAY_SEC, 60) * 1000,
            sweepEveryMs: int(env.CLEANUP_SWEEP_SEC, 60) * 1000,
            batch: Math.max(1, int(env.CLEANUP_BATCH, 200)),
            concurrency: Math.max(1, int(env.CLEANUP_CONCURRENCY, 16)),
        },
        temporaryFileTtlMs: Math.max(1, int(env.TEMPORARY_FILE_TTL_HOURS, 168)) * 60 * 60_000,
        shortClipStartAttempts: Math.max(1, int(env.SHORT_CLIP_START_ATTEMPTS, 5)),
        providerFailover: env.PROVIDER_FAILOVER !== "0",
        providerKeysSecret: env.PROVIDER_KEYS_SECRET || (production ? undefined : DEV_PROVIDER_KEYS_SECRET),
        ...(env.FEED_UPLOAD_TOKEN ? { feedUploadToken: env.FEED_UPLOAD_TOKEN } : {}),
        social: social(env, production),
    };
}

/** ADMINS: comma-separated emails or sign-in ids; emails match in any case. */
export function parseAdmins(value: string | undefined): string[] {
    return (value ?? "").split(",").map((entry) => entry.trim()).filter(Boolean).map((entry) => entry.includes("@") ? entry.toLowerCase() : entry);
}

/** Settings for tests: in-memory storage, generous limits. */
export function testConfig(overrides: Partial<ApiConfig> = {}): ApiConfig {
    return {
        production: false,
        auth: { mode: "dev" },
        port: 0,
        dataDir: null,
        mediaSigningSecret: "test-secret",
        signupCredits: 100,
        referrals: { inviteeCredits: 50, referrerCredits: 80, maxRewardsPerReferrer: 3, redeemWindowDays: 7 },
        maxActiveJobsPerUser: 4,
        maxActiveTextPerUser: 4,
        corsOrigins: [],
        videoPhotos: true,
        webUrl: "http://localhost:3100",
        syncQuotaBytes: 10 * 1024 * 1024,
        assetQuotaBytes: 50 * 1024 * 1024,
        paidAssetQuotaBytes: 500 * 1024 * 1024,
        storageBilling: { startsAt: null, creditsPerGbMonth: 5, freeBytes: 2 * 1024 * 1024 * 1024 },
        maxVideoCancelsPerDay: 5,
        rateLimits: { enabled: false, apiPerMin: 120, generationPerMin: 20, maxSsePerUser: 5 },
        admins: [],
        spendAlerts: { ratio: 3, minimumMicrousd: 25_000_000 },
        fileCleanup: { writeGraceMs: 6 * 60 * 60_000, deleteDelayMs: 60_000, sweepEveryMs: 60_000, batch: 200, concurrency: 16 },
        temporaryFileTtlMs: 7 * 24 * 60 * 60_000,
        shortClipStartAttempts: 5,
        providerFailover: true,
        providerKeysSecret: "test-provider-keys-secret-0123456789abcdef",
        social: { mock: false },
        ...overrides,
    };
}
