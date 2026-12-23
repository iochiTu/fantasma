import type { ModelCatalogEntry } from "./catalog";
import { z } from "zod";
import type { CreditBalance, CreditEntry } from "./credits";
import type { ApiErrorCode } from "./errors";
import type { GenerationStatus, JobKind } from "./generation";
import type { ReportReason } from "./safety";

/**
 * The admin portal (apps/admin) and its routes (/v1/admin/*, apps/api/src/admin.ts). Staff sign in like
 * everyone else; an account's role decides what it may do there. Operators run support (read everything,
 * suspend accounts, cancel jobs, close reports, and keep the image and video providers running: their keys and order);
 * admins also adjust credits, name staff and publish to everyone.
 */
export const STAFF_ROLES = ["admin", "operator"] as const;
export const staffRoleSchema = z.enum(STAFF_ROLES);
export type StaffRole = z.infer<typeof staffRoleSchema>;

export const ADMIN_PERMISSIONS = ["read", "suspend", "cancel_jobs", "reports", "providers", "credits", "roles", "revoke", "refund", "models", "feed"] as const;
export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<StaffRole, readonly AdminPermission[]> = {
    operator: ["read", "suspend", "cancel_jobs", "reports", "providers"],
    admin: ADMIN_PERMISSIONS,
};

/** The longest range the dashboard and usage tables cover at once. */
export const MAX_ADMIN_RANGE_DAYS = 366;

export type AdminMe = {
    user: { id: string; email?: string; displayName: string };
    role: StaffRole;
    /** Named in ADMINS: an admin whatever the database says, and no one can take it away in the portal. */
    builtIn: boolean;
    permissions: AdminPermission[];
};

/** One bucket of the dashboard's charts, in the given time zone: a day ("2026-12-14"), or an hour ("2026-12-14T09"). */
export type AdminDay = {
    date: string;
    signups: number;
    activeUsers: number;
    jobs: number;
    failedJobs: number;
    textRequests: number;
    failedTextRequests: number;
    promptTokens: number;
    completionTokens: number;
    creditsSpent: number;
    providerCostMicrousd: number;
};

export type AdminOverview = {
    from: string;
    to: string;
    timeZone: string;
    /** Hours for a one-day range, days otherwise. */
    bucket: "day" | "hour";
    users: { total: number; new: number; active: number; suspended: number; staff: number };
    jobs: { total: number; succeeded: number; failed: number; canceled: number; open: number; credits: number };
    text: { requests: number; failed: number; promptTokens: number; completionTokens: number; credits: number };
    purchases: { paid: number; refunded: number; credits: number; revenue: { currency: string; amount: number }[] };
    /** Credits granted for free in the range: signup grants, referral bonuses, staff adjustments. */
    /** What providers reported charging (millionths of a US dollar), and how many finished requests they priced. */
    providerCost: { microusd: number; priced: number; unpriced: number };
    creditsGranted: number;
    openReports: number;
    /** The same totals for the period before, as far into it as now is into this one. */
    previous: {
        from: string;
        to: string;
        newUsers: number;
        activeUsers: number;
        jobs: number;
        failedJobs: number;
        textRequests: number;
        tokens: number;
        creditsSpent: number;
        providerCostMicrousd: number;
    };
    /** Every bucket of the range, empty ones included. */
    days: AdminDay[];
};

export const ADMIN_USAGE_GROUPS = ["model", "provider", "user", "kind"] as const;
export type AdminUsageGroup = (typeof ADMIN_USAGE_GROUPS)[number];

/** One line of the usage table: media jobs and text requests counted together. */
export type AdminUsageRow = {
    key: string;
    /** For group=user: who it is. */
    label?: string;
    kinds: string[];
    requests: number;
    succeeded: number;
    failed: number;
    /** Images, clips, sounds and renders made. */
    outputs: number;
    promptTokens: number;
    completionTokens: number;
    credits: number;
    /** What the providers reported charging, in millionths of a US dollar (requests they priced only). */
    costMicrousd: number;
};

export type AdminUsage = { from: string; to: string; groupBy: AdminUsageGroup; rows: AdminUsageRow[] };

export type AdminUserStatus = "active" | "suspended" | "deleted";

export type AdminUserSummary = {
    id: string;
    externalId: string;
    email?: string;
    displayName: string;
    locale: string;
    role?: StaffRole;
    status: AdminUserStatus;
    createdAt: string;
    lastActiveAt?: string;
    balance: number;
    creditsSpent: number;
};

export type AdminApiKey = {
    id: string;
    name: string;
    hint: string;
    oauthClientId?: string;
    creditLimit: number | null;
    createdAt: string;
    lastUsedAt?: string;
    revokedAt?: string;
    expiresAt?: string;
};

export type AdminPurchase = {
    id: string;
    userId: string;
    userEmail?: string;
    packId: string;
    credits: number;
    amount: number;
    currency: string;
    provider: string;
    status: string;
    sandbox: boolean;
    createdAt: string;
    paidAt?: string;
    refundedAt?: string;
    /** Credits taken back so far (a partial refund leaves the purchase paid). */
    refundedCredits?: number;
    transactionId?: string;
    refundable?: boolean;
};

export type AdminUserDetail = {
    user: AdminUserSummary & { suspendedAt?: string; suspendedReason?: string; deletedAt?: string; builtInAdmin: boolean };
    credits: CreditBalance;
    entries: CreditEntry[];
    usage: { jobs: number; textRequests: number; promptTokens: number; completionTokens: number; creditsSpent: number; assets: number; stories: number };
    apiKeys: AdminApiKey[];
    purchases: AdminPurchase[];
};

export type AdminLedgerEntry = CreditEntry & { note?: string };
export type AdminItem = { id: string; label: string; createdAt: string; jobId?: string };

/** A provider a task left for the model's next route (provider failover), why (a gateway error code) and when. */
export type AdminTaskFailover = { provider: string; code: string; detail?: string; at: string };
export type AdminJobTask = {
    idx: number; provider: string; status: string; attempts: number; errorCode?: string; errorDetail?: string;
    /** Providers it left before the one it is on, oldest first. */
    failovers?: AdminTaskFailover[];
};

export type AdminJob = {
    id: string;
    userId: string;
    userEmail?: string;
    kind: JobKind;
    modelId: string;
    provider: string;
    status: GenerationStatus;
    prompt: string;
    heldCredits: number;
    chargedCredits?: number;
    errorCode?: ApiErrorCode;
    apiKeyId?: string;
    createdAt: string;
    finishedAt?: string;
    durationMs?: number;
    /** What the provider reported charging, once every task has a price (millionths of a US dollar). */
    providerCostMicrousd?: number;
    tasks: AdminJobTask[];
};

/** Why a text request ran: a chat completion, or moderation of a prompt, an image or a video. */
export const TEXT_PURPOSES = ["chat", "prompt", "image", "video"] as const;
export type TextPurpose = (typeof TEXT_PURPOSES)[number];

export type AdminTextRequest = {
    id: string;
    userId: string;
    userEmail?: string;
    apiKeyId?: string;
    modelId: string;
    provider: string;
    promptTokens: number;
    completionTokens: number;
    estimated: boolean;
    credits: number;
    status: "succeeded" | "failed" | "canceled";
    errorCode?: string;
    durationMs: number;
    createdAt: string;
    purpose: TextPurpose;
    providerCostMicrousd?: number;
};

export const ADMIN_REPORT_STATUSES = ["open", "resolved", "dismissed"] as const;
export type AdminReportStatus = (typeof ADMIN_REPORT_STATUSES)[number];

export type AdminReport = {
    id: string;
    userId: string;
    userEmail?: string;
    assetId: string;
    /** A short-lived link to the reported file while it still exists. */
    asset?: { kind: string; url: string; ownerId: string; ownerEmail?: string };
    jobId?: string;
    modelId?: string;
    prompt?: string;
    reason: ReportReason;
    details: string;
    status: AdminReportStatus;
    createdAt: string;
    resolvedAt?: string;
    resolvedBy?: string;
    resolutionNote?: string;
    refundableCredits?: number;
};

export const ADMIN_ACTIONS = ["credits.adjust", "user.suspend", "user.unsuspend", "user.role", "job.cancel", "report.resolve", "report.dismiss", "asset.remove", "key.revoke", "purchase.refund", "report.refund", "model.toggle", "feed.create", "feed.update", "feed.remove", "feed.discard", "provider.key", "provider.keyRemove", "model.routes", "model.routesReset"] as const;
export type AdminAction = (typeof ADMIN_ACTIONS)[number];

export type AdminAuditEntry = {
    id: string;
    actorId: string;
    actorEmail?: string;
    action: AdminAction;
    targetUserId?: string;
    targetId?: string;
    details: Record<string, unknown>;
    createdAt: string;
};

export type AdminSystem = {
    auth: "supabase" | "dev";
    production: boolean;
    storage: "bucket" | "disk" | "memory";
    renders: boolean;
    payments: { web: boolean; store: boolean };
    models: (ModelCatalogEntry & { kind: string; providerModel: string; configured: boolean })[];
    workerAt?: string;
    databaseMs: number;
    waitingClients: number;
    bucketReachable?: boolean;
    renderFailures: number;
    queueLagMs: number;
    /** Stored files waiting to be removed (deleted rows' files, and writes left without a row), those failing repeatedly, and the oldest. */
    fileCleanup: { pending: number; failing: number; oldestAt?: string };
    mediaModeration: boolean;
    /**
     * Requests per provider and window; `failed` includes `failedOver`, tasks it failed that moved to another provider.
     * `p95Ms` is unset when none of them finished there (a provider whose every task moved on has no latency to show).
     */
    providers: { provider: string; hours: number; requests: number; failed: number; failedOver: number; p95Ms?: number }[];
    /** Provider spend in the last 24 hours against the usual day, and the alert's settings (SPEND_ALERT_*). */
    spend: { last24hMicrousd: number; dailyAverageMicrousd: number; anomalous: boolean; ratio: number; minimumMicrousd: number };
    queue: { queuedJobs: number; runningJobs: number; dueTasks: number; submittedTasks: number; oldestOpenAt?: string };
    limits: { signupCredits: number; maxActiveJobsPerUser: number; maxActiveTextPerUser: number };
};

/** A page of a log, newest first. Pass nextCursor back as ?cursor= for the next page. */
export type AdminPage<T> = { items: T[]; nextCursor: string | null };

/** Positive grants, negative takes away. The note is kept in the ledger's audit trail. */
export const adminCreditAdjustmentSchema = z.object({
    delta: z.number().int().refine((value) => value !== 0, "ZERO").refine((value) => Math.abs(value) <= 1_000_000, "TOO_LARGE"),
    note: z.string().trim().min(1).max(500),
});
export type AdminCreditAdjustment = z.infer<typeof adminCreditAdjustmentSchema>;

export const adminSuspendSchema = z.object({ reason: z.string().trim().min(1).max(500), cancelJobs: z.boolean().default(true) });
export type AdminSuspend = z.infer<typeof adminSuspendSchema>;

export const adminRoleSchema = z.object({ role: staffRoleSchema.nullable() });

export const adminReportDecisionSchema = z.object({
    status: z.enum(["resolved", "dismissed"]),
    /** Delete the reported file (the owner loses it; files made from it keep working). */
    removeAsset: z.boolean().default(false),
    note: z.string().trim().max(500).optional(),
});
export type AdminReportDecision = z.infer<typeof adminReportDecisionSchema>;

/** An image, video or speech provider settings define (a preset, or PROVIDER_<NAME>), and whether it's running here. */
export type AdminProvider = {
    name: string;
    /** The gateway protocol it speaks; "custom" or "mock" when the API wasn't told (tests, development stand-ins). */
    protocol: string;
    baseUrl?: string;
    /** The setting its key is saved under (MINIMAX_API_KEY, PROVIDER_PACKY_API_KEY…); several presets may share one. */
    keyName?: string;
    /** live: set up with a key; mock: a development stand-in; off: no key. */
    mode: "live" | "mock" | "off";
    kinds: string[];
};

/** A provider key: where it comes from (never the key itself). */
export type AdminProviderKey = {
    /** The setting it stands for, e.g. MINIMAX_API_KEY. */
    name: string;
    /** The providers it turns on. */
    providers: string[];
    /** portal: saved in this portal (it wins over settings); settings: the server's environment; none: no key yet. */
    source: "portal" | "settings" | "none";
    /** Whether settings hold one too (removing the portal's falls back to it). */
    inSettings: boolean;
    /** The last 4 characters of the portal's key. */
    hint?: string;
    updatedAt?: string;
    updatedBy?: string;
    updatedByEmail?: string;
};

export type AdminRoute = { provider: string; providerModel: string };

/** A media model's providers in order: the first that's set up serves new jobs, the rest take over a task it can't do. */
export type AdminModelRoutes = {
    modelId: string;
    displayName: string;
    kind: string;
    /** Whether new jobs can run now (a provider is set up and staff didn't turn it off). */
    enabled: boolean;
    /** The order in force, each with whether its provider can serve this model now and whether settings give it extra request fields. */
    routes: (AdminRoute & { serving: boolean; params: boolean })[];
    /** The order settings give (MODEL_<ID>, CATALOG_MODELS or built in): what "Reset" goes back to. */
    settingsRoutes: AdminRoute[];
    /** portal: staff set the order here; settings: settings' order is in force. */
    source: "portal" | "settings";
    updatedAt?: string;
    updatedBy?: string;
    updatedByEmail?: string;
};

export type AdminProviders = {
    /** Whether keys can be saved here: the API has PROVIDER_KEYS_SECRET (development has its own). */
    keysEditable: boolean;
    /** Whether a task moves to the next provider at all (PROVIDER_FAILOVER). */
    failover: boolean;
    providers: AdminProvider[];
    keys: AdminProviderKey[];
    models: AdminModelRoutes[];
};

/** Most providers per model: the main one and its failovers. */
export const MAX_MODEL_ROUTES = 8;

export const adminProviderKeyInputSchema = z.object({
    key: z.string().trim().min(8).max(4096).refine((key) => !/\s/.test(key), "no spaces or line breaks"),
});
export type AdminProviderKeyInput = z.infer<typeof adminProviderKeyInputSchema>;

export const adminModelRoutesInputSchema = z.object({
    routes: z.array(z.object({
        provider: z.string().trim().min(1).max(64),
        providerModel: z.string().trim().min(1).max(200),
    })).min(1).max(MAX_MODEL_ROUTES)
        .refine((routes) => new Set(routes.map((route) => route.provider)).size === routes.length, "each provider once"),
});
export type AdminModelRoutesInput = z.infer<typeof adminModelRoutesInputSchema>;
