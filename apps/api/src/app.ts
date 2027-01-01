import { logger } from "./log";
import { randomUUID } from "node:crypto";
import {
    APP_ANSWER_MAX_BYTES, APP_COMMAND_HEADER, BROWSER_RENDER_HOLD_TTL_MS, CLIPPING_LIMITS, IDEMPOTENCY_HEADER, appLinkQuerySchema, appLinkStateSchema, SOCIAL_TICKET_HEADER, agentGuide, MAX_API_KEYS, MAX_WAIT_SEC, MCP_PATH, PROTECTED_RESOURCE_METADATA_PATH, assetImportSchema, assetKindSchema,
    browserRenderFinishRequestSchema, browserRenderStartRequestSchema, connectOAuthAppSchema, contentReportRequestSchema, createApiKeySchema, deleteAccountSchema,
    deviceRenderReleaseSchema, deviceRenderRequestSchema, feedDraftUploadSchema, isLegalDocument, libraryRecipe, renderDeviceQuerySchema,
    pushDeviceRemovalSchema, pushDeviceSchema, webPushRemovalSchema, webPushSchema, idempotencyKeySchema, oauthClientIdSchema, redeemReferralSchema, renderCredits, updateApiKeySchema, updateProfileSchema, videoImportSchema, socialFinishRequestSchema, socialPlatformSchema, socialPostRequestSchema, type ReferralSummary,
    type StoryRecord,
    type ClippingProject,
} from "@fantasmai/contracts";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { LOCALE_NAMES, SUPPORTED_LOCALES, DEFAULT_LOCALE, textDirection, type I18n, type Locale } from "@fantasmai/i18n";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";
import { streamSSE } from "hono/streaming";
import { ZodError } from "zod";
import { registerAdminRoutes } from "./admin";
import { addFeedDrafts, isFeedUploadToken, publishedFeed } from "./feed";
import { LOOK_MS, PING_MS } from "./app-link";
import type { SavedLook } from "./brand";
import { MAX_IMAGE_BYTES, apiKeyMayUse, apiKeyToContract, hashApiKeySecret, isApiKeyToken, newApiKeySecret, waitForJob } from "./agents";
import { purchaseToContract, WebhookSignatureError } from "./billing";
import { StoreWebhookError } from "./iap";
import { BlobTooLargeError, EXTENSION_CONTENT_TYPES, STORAGE_KEY_PATTERN, openBlob, putStream, signFileUrl, verifyFileSignature } from "./blobs";
import { isAllowedOrigin } from "./config";
import { decodeCursor, decodeSeqCursor, encodeCursor } from "./cursor";
import { ApiError, errorBody, validationError } from "./errors";
import { i18nFor, requestLocale } from "./i18n";
import { renderLegalPage } from "./legal";
import { createAgentMcpServer } from "./mcp";
import { openApiDocument } from "./openapi";
import { ConnectionLimiter, RateLimiter } from "./rate-limit";
import { assetToContract, attachStoryAssets, attachStoryCovers, jobToContract, jobsToContract, type Signer } from "./serialize";
import type { Services } from "./services";
import { shortBatchToContract, type UserRow } from "./store";

/**
 * apiKeyId: set when the request comes from an agent rather than the user's own session: signed with an API
 * key, or with an OAuth access token issued to a connected app (whose row is in api_keys too).
 */
type Env = { Variables: { locale: Locale; i18n: I18n; requestId: string; user: UserRow; apiKeyId?: string } };

/** Routes that don't need a signed-in user. Files are protected by their URL signature instead. */
/** Where the feed collector uploads its drafts: it signs with FEED_UPLOAD_TOKEN, which the route checks itself, not as a user. */
const FEED_DRAFTS_PATH = "/v1/feed/drafts";
const PUBLIC_PATHS = new Set(["/v1/locales", "/v1/models", "/v1/billing/webhook", "/v1/billing/store/webhook", "/v1/openapi.json", "/v1/agent-guide", FEED_DRAFTS_PATH]);
/** OAuth discovery documents: public, and readable from any web page (browser-based MCP clients fetch them). */
const WELL_KNOWN = "/.well-known/";

/** Sync paths: up to 8 segments of letters, digits, ".", "_" and "-", never starting with a dot. */
const SYNC_PATH = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}){0,7}$/;
const MAX_SYNC_FILE_BYTES = 200 * 1024 * 1024;
/** An MCP request: a tool call may carry an image as base64. */
const MAX_MCP_BYTES = Math.ceil(MAX_IMAGE_BYTES * 1.4) + 64 * 1024;
/** A text request, images in the messages included (as data: URIs). */
const MAX_CHAT_BYTES = 30 * 1024 * 1024;
/** How long file links in API responses stay valid (at least). */
const FILE_LINK_TTL_SEC = 6 * 3600;
const CONTENT_TYPE = /^[A-Za-z0-9!#$&^_.+-]{1,64}\/[A-Za-z0-9!#$&^_.+-]{1,64}$/;

/** If-Match takes one strong ETag; If-None-Match only "*" (create, never replace). */
function syncCondition(ifMatch: string | undefined, ifNoneMatch: string | undefined): { ifMatch?: string; ifNoneMatch?: boolean } {
    if (ifMatch !== undefined && ifNoneMatch !== undefined) throw new ApiError("VALIDATION_FAILED", { "If-Match": ["conflicts_with_if_none_match"] });
    if (ifNoneMatch !== undefined) {
        if (ifNoneMatch.trim() !== "*") throw new ApiError("VALIDATION_FAILED", { "If-None-Match": ["only_star"] });
        return { ifNoneMatch: true };
    }
    if (ifMatch === undefined) return {};
    const match = /^"([A-Za-z0-9]{1,64})"$/.exec(ifMatch.trim());
    if (!match) throw new ApiError("VALIDATION_FAILED", { "If-Match": ["strong_etag_required"] });
    return { ifMatch: match[1] };
}

function clampLimit(value: string | undefined, fallback: number, max: number): number {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, max) : fallback;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function createApp(services: Services, options: { shutdownSignal?: AbortSignal } = {}) {
    const { config, database, store, catalog, jobs, events, auth, blobs, text, billing, storeBilling, assets, account, social, push, now } = services;
    const shutdownSignal = options.shutdownSignal;
    const app = new Hono<Env>();
    const rateLimiter = new RateLimiter(now);
    const sseLimiter = new ConnectionLimiter();

    // File links go straight to storage where it can presign them (R2/S3). Otherwise the API serves the file, through
    // a link signed for the origin the client used unless a public base URL is configured.
    const signerFor = (c: Context<Env>): Signer => {
        if (blobs.presign) return (key) => blobs.presign!(key, { now: now(), ttlSec: FILE_LINK_TTL_SEC });
        const baseUrl = config.publicBaseUrl ?? new URL(c.req.url).origin;
        return async (key) => signFileUrl({ baseUrl, key, secret: config.mediaSigningSecret, now: now(), ttlSec: FILE_LINK_TTL_SEC });
    };

    /**
     * The API's own address, for OAuth metadata: PUBLIC_BASE_URL, else the address the request came to (behind a
     * proxy that ends TLS, such as Fly's, the scheme it reports).
     */
    const apiOrigin = (c: Context<Env>) => {
        if (config.publicBaseUrl) return config.publicBaseUrl;
        const url = new URL(c.req.url);
        const proto = c.req.header("X-Forwarded-Proto")?.split(",")[0].trim();
        if (proto === "https" || proto === "http") url.protocol = `${proto}:`;
        return url.origin;
    };
    /** Supabase Auth, which signs users and connected apps in (OAuth 2.1 server). None with the dev sign-in. */
    const authorizationServer = config.auth.mode === "supabase" ? `${config.auth.url}/auth/v1` : undefined;
    const resourceMetadataUrl = (c: Context<Env>) => `${apiOrigin(c)}${PROTECTED_RESOURCE_METADATA_PATH}${c.req.path === MCP_PATH ? MCP_PATH : ""}`;

    app.use("*", requestId());
    app.use("*", async (c, next) => {
        const start = performance.now();
        await next();
        if (config.production || process.env.HTTP_LOGS === "1") logger.info("http", {
            requestId: c.get("requestId"), route: c.req.routePath, method: c.req.method,
            status: c.res.status, durationMs: Math.round(performance.now() - start),
        });
    });
    // The API answers with JSON, files and the two legal pages: nothing it serves runs scripts or may be framed,
    // so a file someone managed to store as HTML or SVG can't run on this origin. Files stay loadable from the
    // web app's origin (<img>/<video> without CORS), hence a cross-origin resource policy.
    app.use("*", secureHeaders({
        contentSecurityPolicy: { defaultSrc: ["'none'"], styleSrc: ["'unsafe-inline'"], imgSrc: ["'self'", "data:"], mediaSrc: ["'self'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] },
        crossOriginResourcePolicy: "cross-origin",
        xFrameOptions: "DENY",
        referrerPolicy: "strict-origin-when-cross-origin",
        strictTransportSecurity: "max-age=31536000",
    }));
    const allowOrigin = (origin: string, c: Context<Env>) => c.req.path.startsWith(WELL_KNOWN) ? "*" : isAllowedOrigin(config, origin) ? origin : null;
    app.use("*", cors({ origin: allowOrigin, allowHeaders: ["Content-Type", "Authorization", "X-File-Name", "Accept-Language", "If-Match", "If-None-Match", IDEMPOTENCY_HEADER, SOCIAL_TICKET_HEADER, APP_COMMAND_HEADER, "Mcp-Protocol-Version", "Mcp-Session-Id"], exposeHeaders: ["Content-Language", "X-Request-Id", "ETag", "WWW-Authenticate"], maxAge: 3600 }));
    app.use("*", async (c, next) => {
        const locale = requestLocale({ query: c.req.query("locale"), acceptLanguage: c.req.header("Accept-Language") });
        c.set("locale", locale);
        c.set("i18n", i18nFor(locale));
        await next();
        c.header("Content-Language", locale);
        c.header("Vary", "Accept-Language", { append: true });
    });
    const authenticate = async (c: Context<Env>, next: () => Promise<void>) => {
        if (PUBLIC_PATHS.has(c.req.path) || c.req.path.startsWith("/v1/files/")) return next();
        const token = /^Bearer (\S+)$/.exec(c.req.header("Authorization") ?? "")?.[1];
        // Agents sign with a personal API key; it reaches only the routes agents need (agents.ts).
        if (isApiKeyToken(token)) {
            const found = await store.authenticateApiKey(hashApiKeySecret(token));
            if (!found) throw new ApiError("UNAUTHENTICATED");
            if (found.key.expiresAt && Date.parse(found.key.expiresAt) <= now()) throw new ApiError("API_KEY_EXPIRED");
            if (found.user.suspendedAt) throw new ApiError("ACCOUNT_SUSPENDED");
            if (!apiKeyMayUse(c.req.method, c.req.path)) throw new ApiError("FORBIDDEN");
            c.set("user", found.user);
            c.set("apiKeyId", found.key.id);
            return next();
        }
        const identity = await auth.authenticate(c.req.header("Authorization"));
        if (!identity) throw new ApiError("UNAUTHENTICATED");
        // A token issued to an OAuth client (a connected app) is an agent's, not the user's session: the same
        // routes as an API key, and charged to (and capped by) that app's row.
        if (identity.oauth && !apiKeyMayUse(c.req.method, c.req.path)) throw new ApiError("FORBIDDEN");
        const { oauth, ...person } = identity;
        const user = await store.ensureUser({ ...person, locale: c.get("locale"), signupCredits: config.signupCredits });
        // A deleted account's identity is turned away: its tokens live on until they expire.
        if (user.deletedAt) throw new ApiError("UNAUTHENTICATED");
        // A suspended account keeps everything but can't use the API until staff lift it (admin.ts).
        if (user.suspendedAt) throw new ApiError("ACCOUNT_SUSPENDED");
        if (oauth) {
            const connected = await store.oauthApp({ userId: user.id, clientId: oauth.clientId, authorizedAt: oauth.authorizedAt });
            if (!connected) throw new ApiError("UNAUTHENTICATED");
            c.set("apiKeyId", connected.id);
        }
        c.set("user", user);
        await next();
    };
    /** Counts requests against the caller's limit per minute, and refuses them once it is reached. */
    const countRequests = (c: Context<Env>, kind: "api" | "gen", perMinute: number, count = 1) => {
        const actor = c.get("apiKeyId") ? `key:${c.get("apiKeyId")}`
            : c.get("user") ? `user:${c.get("user").id}`
                : `ip:${c.req.header("Fly-Client-IP") ?? c.req.header("X-Forwarded-For")?.split(",")[0].trim() ?? "anon"}`;
        const { allowed, retryAfterSec } = rateLimiter.check(`${kind}:${actor}`, perMinute, 60_000, count);
        if (allowed) return;
        c.header("Retry-After", String(retryAfterSec));
        throw new ApiError("RATE_LIMITED");
    };
    const rateLimit = async (c: Context<Env>, next: () => Promise<void>) => {
        if (!config.rateLimits.enabled || c.req.path === "/v1/billing/webhook" || c.req.path === "/v1/billing/store/webhook" || c.req.path.startsWith("/v1/files/")) return next();
        countRequests(c, "api", config.rateLimits.apiPerMin);
        if (c.req.method === "POST" && (c.req.path === "/v1/generations" || c.req.path === "/v1/renders" || c.req.path === "/v1/renders/browser" || c.req.path === "/v1/assets/video")) countRequests(c, "gen", config.rateLimits.generationPerMin);
        await next();
    };
    app.use("/v1/*", authenticate, rateLimit);
    app.use(MCP_PATH, authenticate, rateLimit);

    app.get("/health", async (c) => {
        try {
            await database.query("SELECT 1");
            return c.json({ ok: true });
        } catch {
            return c.json({ ok: false }, 503);
        }
    });

    // Privacy policy and terms as public pages, for the store listings and the web (?locale= picks the language).
    app.get("/legal/:document", (c) => {
        const document = c.req.param("document");
        if (!isLegalDocument(document)) throw new ApiError("NOT_FOUND");
        c.header("Cache-Control", "public, max-age=3600");
        return c.html(renderLegalPage(document, c.get("locale"), c.get("i18n")));
    });

    // ── OAuth: protected resource metadata (RFC 9728) ────────────────────────
    // MCP clients that support OAuth (claude.ai, ChatGPT, Gemini and Grok connectors, the MCP Inspector) read this after a 401
    // (WWW-Authenticate points here), then sign the user in with Supabase Auth's OAuth 2.1 server: dynamic client
    // registration, PKCE, and the web app's consent screen (apps/web/src/cloud/consent.tsx).
    const protectedResource = (c: Context<Env>, path: string) => {
        if (!authorizationServer) throw new ApiError("NOT_FOUND");
        c.header("Cache-Control", "public, max-age=3600");
        return c.json({
            resource: `${apiOrigin(c)}${path}`,
            authorization_servers: [authorizationServer],
            bearer_methods_supported: ["header"],
            // Supabase Auth has no custom scopes yet: what an app may do is fixed (apiKeyMayUse), not chosen per scope.
            scopes_supported: ["email"],
            resource_name: "Fantasmai",
        });
    };
    app.get(PROTECTED_RESOURCE_METADATA_PATH, (c) => protectedResource(c, ""));
    app.get(`${PROTECTED_RESOURCE_METADATA_PATH}${MCP_PATH}`, (c) => protectedResource(c, MCP_PATH));

    // Shows OpenAI that this address is ours, before the plugin can stand in ChatGPT's directory.
    app.get("/.well-known/openai-apps-challenge", (c) => {
        if (!config.openAiChallenge) throw new ApiError("NOT_FOUND");
        return c.text(config.openAiChallenge);
    });

    app.get("/v1/locales", (c) => c.json({
        default: DEFAULT_LOCALE,
        current: c.get("locale"),
        locales: SUPPORTED_LOCALES.map((tag) => ({ tag, name: LOCALE_NAMES[tag], dir: textDirection(tag) })),
    }));

    app.get("/v1/models", async (c) => {
        await catalog.refresh();
        return c.json({ models: catalog.publicEntries() });
    });

    /** What staff published for everyone, in the reader's language (session only: apiKeyMayUse doesn't list it). */
    app.get("/v1/feed", async (c) => c.json({ items: await publishedFeed(services.database, services.now(), c.get("locale")) }));

    /** Drafts from the collector (scripts/collect-feed.ts), for an admin to review in the portal. Nothing here is published. */
    app.post(FEED_DRAFTS_PATH, bodyLimit({ maxSize: 512 * 1024 }), async (c) => {
        const given = /^Bearer (\S+)$/.exec(c.req.header("Authorization") ?? "")?.[1];
        if (!given) throw new ApiError("UNAUTHENTICATED");
        if (!config.feedUploadToken) throw new ApiError("NOT_FOUND");
        if (!isFeedUploadToken(config.feedUploadToken, given)) throw new ApiError("UNAUTHENTICATED");
        const { drafts } = feedDraftUploadSchema.parse(await c.req.json().catch(() => null));
        return c.json(await addFeedDrafts(database, drafts, now()), 201);
    });

    /** The agent-facing REST API as OpenAPI 3.1, e.g. for a custom GPT's Actions. */
    app.get("/v1/openapi.json", (c) => c.json(openApiDocument(apiOrigin(c))));
    // What Fantasmai can do, for agents that read the REST API instead of MCP (custom GPTs, scripts).
    app.get("/v1/agent-guide", (c) => c.json({ guide: agentGuide("all") }));

    // ── Agents: API keys and MCP ─────────────────────────────────────────────
    // Keys are managed from the user's own session only (apiKeyMayUse refuses these routes to keys).

    app.get("/v1/api-keys", async (c) => {
        const userId = c.get("user").id, [keys, videos] = await Promise.all([store.listApiKeys(userId), services.productions.db.countsByKey(userId)]);
        return c.json({ keys: keys.map((key) => ({ ...apiKeyToContract(key), videos: videos.get(key.id) ?? 0 })) });
    });

    /** Makes a key. The response is the only time the secret is shown. */
    app.post("/v1/api-keys", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
        const userId = c.get("user").id;
        const input = createApiKeySchema.parse(await c.req.json().catch(() => ({})));
        const { secret, hint } = newApiKeySecret();
        const expiresAt = input.expiresInDays === null ? undefined : now() + input.expiresInDays * DAY_MS;
        const row = await store.createApiKey({ userId, name: input.name, creditLimit: input.creditLimit, expiresAt, secretHash: hashApiKeySecret(secret), hint, max: MAX_API_KEYS });
        if (!row) throw new ApiError("VALIDATION_FAILED", { _: ["too_many_keys"] });
        return c.json({ key: apiKeyToContract({ ...row, creditsUsed: 0 }), secret }, 201);
    });

    app.patch("/v1/api-keys/:id", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
        const { expiresInDays, ...patch } = updateApiKeySchema.parse(await c.req.json().catch(() => ({})));
        const expiresAt = expiresInDays === undefined ? undefined : expiresInDays === null ? null : now() + expiresInDays * DAY_MS;
        const row = await store.updateApiKey(c.req.param("id"), c.get("user").id, { ...patch, expiresAt });
        if (!row) throw new ApiError("NOT_FOUND");
        return c.json({ key: apiKeyToContract(row) });
    });

    /**
     * The consent screen names an app and sets its spending cap just before the user approves it (the client
     * id comes from Supabase Auth's authorization request). Session only: apps and keys can't call it.
     */
    app.put("/v1/oauth/apps/:clientId", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
        const clientId = oauthClientIdSchema.safeParse(c.req.param("clientId"));
        if (!clientId.success) throw new ApiError("VALIDATION_FAILED", { clientId: ["invalid"] });
        const input = connectOAuthAppSchema.parse(await c.req.json().catch(() => ({})));
        const row = await store.connectOAuthApp({ userId: c.get("user").id, clientId: clientId.data, ...input });
        return c.json({ key: apiKeyToContract(row) });
    });

    /**
     * Revokes a key, or disconnects an app, at once: tokens the app holds stop working here even before the web
     * app revokes its grant at Supabase Auth. The videos it is making stop, and what is made of them stays; single jobs already started finish.
     */
    app.delete("/v1/api-keys/:id", async (c) => {
        const user = c.get("user"), id = c.req.param("id"), { productions } = services;
        if (!(await store.revokeApiKey(id, user.id))) throw new ApiError("NOT_FOUND");
        for (const video of await productions.db.openOfKey(user.id, id)) await productions.stop(user, video.id);
        return c.body(null, 204);
    });

    /**
     * MCP (Streamable HTTP, stateless, JSON responses): tools to upload images, start and follow image and
     * video jobs, and read the account (mcp.ts). Every request is signed: with an API key, or with an OAuth access
     * token from Supabase Auth issued to a connected app (a 401 points the client at the protected resource metadata).
     */
    app.post(MCP_PATH, bodyLimit({ maxSize: MAX_MCP_BYTES }), async (c) => {
        const server = createAgentMcpServer({ services, user: c.get("user"), apiKeyId: c.get("apiKeyId"), sign: signerFor(c), i18n: c.get("i18n"), requestId: c.get("requestId"), address: apiOrigin(c) });
        const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        await server.connect(transport);
        try {
            const text = await c.req.text();
            let parsedBody: unknown;
            try {
                parsedBody = JSON.parse(text);
            } catch {
                // Left undefined: the transport reads the text itself and answers with JSON-RPC's own parse error.
            }
            // One request may carry a batch of calls; each counts, as if sent on its own.
            if (config.rateLimits.enabled && Array.isArray(parsedBody) && parsedBody.length > 1) countRequests(c, "api", config.rateLimits.apiPerMin, parsedBody.length - 1);
            return await transport.handleRequest(new Request(c.req.url, { method: "POST", headers: c.req.raw.headers, body: text }), { parsedBody });
        } finally {
            void server.close();
        }
    });
    // Stateless: no server-initiated stream to open and no session to end.
    app.on(["GET", "DELETE"], MCP_PATH, (c) => c.body(null, 405, { Allow: "POST" }));

    // ── Account ──────────────────────────────────────────────────────────────

    const me = async (user: UserRow) => ({
        user: { id: user.id, email: user.email, displayName: user.displayName, locale: user.locale, createdAt: user.createdAt },
        credits: await store.balance(user.id),
    });

    app.get("/v1/me", async (c) => c.json(await me(c.get("user"))));

    app.patch("/v1/me", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
        const patch = updateProfileSchema.parse(await c.req.json().catch(() => ({})));
        return c.json(await me(await store.updateUser(c.get("user").id, patch)));
    });

    /** Deletes the account for good (session only: API keys and connected apps can't). */
    app.delete("/v1/me", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
        deleteAccountSchema.parse(await c.req.json().catch(() => ({})));
        await account.delete(c.get("user"));
        return c.json({ deleted: true as const });
    });

    /** A phone that wants push notifications for the jobs it asks about (`notify`), or stops wanting them. Session only. */
    app.put("/v1/push/devices", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
        await push.saveDevice(c.get("user").id, pushDeviceSchema.parse(await c.req.json().catch(() => ({}))));
        return c.body(null, 204);
    });
    app.delete("/v1/push/devices", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
        const { token } = pushDeviceRemovalSchema.parse(await c.req.json().catch(() => ({})));
        await push.removeDevice(c.get("user").id, token);
        return c.body(null, 204);
    });

    /** A browser that wants to be told when a whole video is finished or needs its user. Session only. */
    app.get("/v1/push/web", (c) => c.json({ publicKey: push.webPublicKey }));
    app.put("/v1/push/web", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
        const browser = webPushSchema.parse(await c.req.json().catch(() => ({})));
        if (!push.webPublicKey) throw new ApiError("NOT_FOUND");
        await push.saveBrowser(c.get("user").id, browser);
        return c.body(null, 204);
    });
    app.delete("/v1/push/web", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
        await store.removeWebPush(c.get("user").id, webPushRemovalSchema.parse(await c.req.json().catch(() => ({}))).endpoint);
        return c.body(null, 204);
    });

    // The user's looks (brand.ts): assistants have save_brand for them.
    const lookView = async (c: Context<Env>, looks: SavedLook[]) => {
        const files = new Map((await store.assetsByIds(c.get("user").id, looks.flatMap(({ brand }) => brand.logoAssetId ?? []))).map((asset) => [asset.id, asset])), sign = signerFor(c);
        return Promise.all(looks.map(async (look) => { const logo = files.get(look.brand.logoAssetId ?? ""); return { ...look, ...(logo ? { logo: { url: (await sign(logo.thumbnailKey ?? logo.storageKey)).url } } : {}) }; }));
    };
    app.get("/v1/looks", async (c) => c.json({ looks: await lookView(c, await services.brands.list(c.get("user").id)) }));
    app.post("/v1/looks", bodyLimit({ maxSize: 16 * 1024 }), async (c) => c.json({ look: (await lookView(c, [await services.brands.write(c.get("user"), undefined, await c.req.json().catch(() => ({})))]))[0] }, 201));
    app.patch("/v1/looks/:id", bodyLimit({ maxSize: 16 * 1024 }), async (c) => c.json({ look: (await lookView(c, [await services.brands.write(c.get("user"), c.req.param("id"), await c.req.json().catch(() => ({})))]))[0] }));
    app.delete("/v1/looks/:id", async (c) => {
        await services.brands.delete(c.get("user"), c.req.param("id"));
        return c.body(null, 204);
    });

    /** Report a generated file (one of the user's own) that shouldn't have been made. */
    app.post("/v1/reports", bodyLimit({ maxSize: 8 * 1024 }), async (c) => {
        const report = await account.report(c.get("user"), contentReportRequestSchema.parse(await c.req.json().catch(() => ({}))));
        if (!report) throw new ApiError("NOT_FOUND");
        return c.json({ report: { id: report.id, assetId: report.assetId, reason: report.reason, createdAt: report.createdAt } }, 201);
    });

    app.get("/v1/credits", async (c) => {
        const user = c.get("user");
        const limit = clampLimit(c.req.query("limit"), 50, 200);
        const cursor = decodeSeqCursor(c.req.query("cursor"));
        const { entries, hasMore } = await store.creditEntriesPage(user.id, { limit, cursor });
        const last = hasMore ? entries[entries.length - 1] : undefined;
        return c.json({
            credits: await store.balance(user.id),
            entries: entries.map(({ seq: _seq, ...entry }) => entry),
            ...(last ? { nextCursor: encodeCursor(last.createdAt, String(last.seq)) } : {}),
        });
    });

    /** What the account keeps on the server, its limit, and what that costs (storage-billing.ts). */
    app.get("/v1/storage", async (c) => c.json(await services.storage.status(c.get("user").id)));

    // ── Posting to the user's own accounts (session only: apiKeyMayUse doesn't list it) ──

    const socialPlatform = (c: Context<Env>) => {
        const platform = socialPlatformSchema.safeParse(c.req.param("platform"));
        if (!platform.success) throw new ApiError("NOT_FOUND");
        return platform.data;
    };
    /** The web app the user is in, which they come back to from the platform. */
    const webOrigin = (c: Context<Env>) => {
        const origin = c.req.header("Origin");
        if (!origin || !isAllowedOrigin(config, origin)) throw new ApiError("FORBIDDEN");
        return origin;
    };
    app.get("/v1/social", async (c) => c.json({ platforms: social.platforms, accounts: await social.accounts(c.get("user").id) }));
    app.post("/v1/social/:platform/connect", bodyLimit({ maxSize: 1024 }), (c) => c.json({ url: social.connectUrl(c.get("user").id, socialPlatform(c), webOrigin(c)) }));
    app.post("/v1/social/:platform/finish", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
        const input = socialFinishRequestSchema.parse(await c.req.json().catch(() => ({})));
        return c.json({ account: await social.finish(c.get("user").id, socialPlatform(c), webOrigin(c), input) });
    });
    app.delete("/v1/social/:platform", async (c) => {
        await social.disconnect(c.get("user").id, socialPlatform(c));
        return c.body(null, 204);
    });
    app.get("/v1/social/:platform/options", async (c) => c.json(await social.options(c.get("user").id, socialPlatform(c))));
    app.post("/v1/social/posts", bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
        const input = socialPostRequestSchema.parse(await c.req.json().catch(() => ({})));
        return c.json({ ticket: await social.start(c.get("user").id, input) }, 201);
    });
    /** The video of a post, passed on as it arrives and never stored, so there is no bodyLimit: it has to be as long as was announced. */
    app.put("/v1/social/video", async (c) => c.json({ id: await social.upload(c.get("user").id, c.req.header(SOCIAL_TICKET_HEADER) ?? "", c.req.raw.body) }));
    app.get("/v1/social/:platform/posts/:id", async (c) => {
        const id = c.req.param("id");
        if (!/^[\w.~-]{1,200}$/.test(id)) throw new ApiError("NOT_FOUND");
        return c.json(await social.postStatus(c.get("user").id, socialPlatform(c), id));
    });

    // ── Referrals ────────────────────────────────────────────────────────────

    /** Accounts created at or before this can no longer redeem a code. */
    const redeemCutoff = () => now() - config.referrals.redeemWindowDays * DAY_MS;

    const referralSummary = async (user: UserRow): Promise<ReferralSummary> => {
        const stats = await store.referralStats(user.id);
        const { inviteeCredits, referrerCredits, maxRewardsPerReferrer, redeemWindowDays } = config.referrals;
        const redeemBy = Date.parse(user.createdAt) + redeemWindowDays * DAY_MS;
        const canRedeem = !stats.redeemedCode && redeemBy > now();
        return {
            code: stats.code, inviteeCredits, referrerCredits, maxRewards: maxRewardsPerReferrer,
            invited: stats.invited, rewarded: stats.rewarded, creditsEarned: stats.creditsEarned,
            redeemedCode: stats.redeemedCode, canRedeem, redeemBy: canRedeem ? new Date(redeemBy).toISOString() : undefined,
        };
    };

    /** The user's invite code, what inviting earns, and whether they can still enter someone else's code. */
    app.get("/v1/referrals", async (c) => c.json({ referral: await referralSummary(c.get("user")) }));

    /** A new account enters an invite code: it gets its bonus now, the inviter after its first generation. */
    app.post("/v1/referrals/redeem", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
        const user = c.get("user");
        const parsed = redeemReferralSchema.safeParse(await c.req.json().catch(() => ({})));
        if (!parsed.success) throw new ApiError("REFERRAL_CODE_INVALID", { code: ["format"] });
        const result = await store.redeemReferral({ inviteeId: user.id, code: parsed.data.code, bonusCredits: config.referrals.inviteeCredits, createdAfter: redeemCutoff() });
        if (!result.ok) {
            const notEligible = result.reason === "already_redeemed" || result.reason === "too_late";
            throw new ApiError(notEligible ? "REFERRAL_NOT_ELIGIBLE" : "REFERRAL_CODE_INVALID", { code: [result.reason] });
        }
        return c.json({ referral: await referralSummary(user), credits: await store.balance(user.id) });
    });

    // ── Buying credits ───────────────────────────────────────────────────────

    /** The credit packs on sale (none where payments aren't set up). */
    app.get("/v1/billing", (c) => c.json(billing.info()));

    /** Starts buying a pack: returns the payment page to send the user to. */
    app.post("/v1/billing/checkout", bodyLimit({ maxSize: 8 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        return c.json(await billing.checkout(c.get("user"), body, { locale: c.get("locale"), i18n: c.get("i18n") }), 201);
    });

    /** Where a purchase stands, for the page the user returns to after paying. */
    app.get("/v1/billing/purchases/:id", async (c) => {
        const user = c.get("user");
        const purchase = await billing.purchase(user, c.req.param("id"));
        return c.json({ purchase, credits: await store.balance(user.id) });
    });

    /** The payment provider reports paid, failed and expired checkouts here (signed, no user session). */
    app.post("/v1/billing/webhook", bodyLimit({ maxSize: 512 * 1024 }), async (c) => {
        try {
            await billing.webhook(await c.req.text(), c.req.header("Stripe-Signature"));
        } catch (error) {
            if (error instanceof WebhookSignatureError) return c.json({ received: false }, 400);
            throw error;
        }
        return c.json({ received: true });
    });

    /** The user's purchases: either since a moment (mobile IAP arrival polling) or cursor-paginated full history. */
    app.get("/v1/billing/purchases", async (c) => {
        const user = c.get("user");
        const rawSince = c.req.query("since");
        if (rawSince !== undefined) {
            const since = Date.parse(rawSince);
            if (Number.isNaN(since)) throw new ApiError("VALIDATION_FAILED", { since: ["invalid"] });
            return c.json({ purchases: (await store.purchasesSince(user.id, since)).map(purchaseToContract) });
        }
        const limit = clampLimit(c.req.query("limit"), 20, 50);
        const cursor = decodeCursor(c.req.query("cursor"));
        const rows = await store.listPurchases(user.id, { cursor, limit: limit + 1 });
        const hasMore = rows.length > limit;
        const page = hasMore ? rows.slice(0, limit) : rows;
        const last = hasMore ? page[page.length - 1] : undefined;
        return c.json({
            purchases: page.map(purchaseToContract),
            ...(last ? { nextCursor: encodeCursor(last.createdAt, last.id) } : {}),
        });
    });

    // ── Buying credits in the phone apps (App Store, Google Play) ───────────

    /** The packs as in-app products (none where in-app purchases aren't set up). */
    app.get("/v1/billing/store", (c) => c.json(storeBilling.info()));

    /** Development: "buys" a pack without the store. */
    app.post("/v1/billing/store/mock", bodyLimit({ maxSize: 8 * 1024 }), async (c) => {
        const user = c.get("user");
        const purchase = await storeBilling.mockPurchase(user, await c.req.json().catch(() => ({})));
        return c.json({ purchase: purchaseToContract(purchase), credits: await store.balance(user.id) }, 201);
    });

    /** RevenueCat reports store purchases and refunds here (HMAC-signed, no user session). */
    app.post("/v1/billing/store/webhook", bodyLimit({ maxSize: 512 * 1024 }), async (c) => {
        try {
            await storeBilling.webhook(await c.req.text(), c.req.header("X-RevenueCat-Webhook-Signature"));
        } catch (error) {
            if (error instanceof StoreWebhookError) return c.json({ received: false }, 401);
            throw error;
        }
        return c.json({ received: true });
    });

    // ── Generation ───────────────────────────────────────────────────────────

    const idempotencyKeyOf = (c: Context<Env>) => {
        const header = c.req.header(IDEMPOTENCY_HEADER);
        const key = header === undefined ? undefined : idempotencyKeySchema.safeParse(header.trim()).data;
        if (header !== undefined && !key) throw new ApiError("VALIDATION_FAILED", { [IDEMPOTENCY_HEADER]: ["invalid"] });
        return key;
    };

    /** Starts a job. With an Idempotency-Key, repeating the request returns the first job (200) instead of a new one. */
    app.post("/v1/generations", bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
        const idempotencyKey = idempotencyKeyOf(c);
        const body = await c.req.json().catch(() => ({}));
        // Generated on the user's canvas for an assistant: its key pays, and never more than it was allowed.
        const command = c.get("apiKeyId") ? undefined : c.req.header(APP_COMMAND_HEADER);
        // Asked again after a lost answer: that job is already paid for.
        const known = command !== undefined && idempotencyKey !== undefined && await store.jobByIdempotencyKey(c.get("user").id, idempotencyKey);
        const charged = command === undefined || known ? undefined : await services.appLink.chargeGeneration(c.get("user").id, command, body);
        try {
            const { job, existing } = await jobs.create(c.get("user"), body, { apiKeyId: charged?.apiKeyId ?? c.get("apiKeyId"), idempotencyKey });
            if (existing) await charged?.release();
            return c.json({ job: await jobToContract(store, job, signerFor(c)) }, existing ? 200 : 202);
        } catch (error) {
            await charged?.release();
            throw error;
        }
    });

    /**
     * Starts a render (kind "render"): the user's clips joined in order, with captions and a music bed. It is a
     * job like a generation, so it is followed and stopped with the /v1/generations/:id routes.
     */
    app.post("/v1/renders", bodyLimit({ maxSize: 1024 * 1024 }), async (c) => {
        const idempotencyKey = idempotencyKeyOf(c);
        const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
        const { job, existing } = await jobs.createRender(c.get("user"), { kind: "render", ...body }, { apiKeyId: c.get("apiKeyId"), idempotencyKey });
        return c.json({ job: await jobToContract(store, job, signerFor(c)) }, existing ? 200 : 202);
    });

    /** Holds credits for a render running in the user's browser; settled on /finish or released on /cancel (or after 2 hours). */
    app.post("/v1/renders/browser", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
        const user = c.get("user");
        const idempotencyKey = idempotencyKeyOf(c);
        const body = browserRenderStartRequestSchema.parse(await c.req.json().catch(() => ({})));
        await services.deviceRenders.checkStart(user.id, body);
        const credits = renderCredits(body.durationSec);
        // Made for an assistant (its Short, story or clip): its key pays, within what its user agreed to.
        const command = c.get("apiKeyId") ? undefined : c.req.header(APP_COMMAND_HEADER);
        const known = command !== undefined && idempotencyKey !== undefined && await store.renderHeldFor(user.id, idempotencyKey);
        const charged = command === undefined || known ? undefined : await services.appLink.charge(user.id, command, credits);
        const held = await store.holdCredits({
            userId: user.id,
            credits,
            maxActive: config.maxActiveTextPerUser,
            ttlMs: BROWSER_RENDER_HOLD_TTL_MS,
            apiKeyId: charged?.apiKeyId ?? c.get("apiKeyId"),
            idempotencyKey,
            idPrefix: "br",
            metadata: { kind: "render", browser: true, ...body },
        });
        if (!held.ok || held.existing) await charged?.release();
        if (!held.ok) {
            throw new ApiError(
                held.reason === "insufficient_credits" ? "INSUFFICIENT_CREDITS"
                    : held.reason === "key_limit" ? "API_KEY_LIMIT_REACHED"
                        : held.reason === "idempotency_conflict" ? "IDEMPOTENCY_KEY_REUSED"
                            : "RATE_LIMITED",
            );
        }
        return c.json({ render: { id: held.holdId, credits: held.credits, expiresAt: new Date(held.expiresAt).toISOString() } }, held.existing ? 200 : 201);
    });

    app.post("/v1/renders/browser/:id/finish", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
        browserRenderFinishRequestSchema.parse(await c.req.json().catch(() => ({})));
        const settled = await store.settleBrowserRenderHold(c.req.param("id"), c.get("user").id, "succeeded");
        if (!settled.ok) throw new ApiError("NOT_FOUND");
        return c.json({ render: { id: settled.id, status: settled.status, chargedCredits: settled.chargedCredits } });
    });

    app.post("/v1/renders/browser/:id/cancel", async (c) => {
        const settled = await store.settleBrowserRenderHold(c.req.param("id"), c.get("user").id, "canceled");
        if (!settled.ok) throw new ApiError("NOT_FOUND");
        return c.json({ render: { id: settled.id, status: settled.status, chargedCredits: settled.chargedCredits } });
    });

    /**
     * Uploads the MP4 of a finished render the phone made itself, when the user asks (session only): streamed to a
     * temporary file rather than held in memory (so no bodyLimit), checked like a server render and saved to the
     * Library once. A second upload answers the first file (200).
     */
    app.put("/v1/renders/browser/:id/file", async (c) => {
        const declared = Number(c.req.header("Content-Length")) || 0;
        const { asset, existing } = await services.deviceRenders.upload(c.get("user").id, c.req.param("id"), c.req.raw.body, declared);
        return c.json({ asset: await assetToContract(asset, signerFor(c)) }, existing ? 200 : 201);
    });

    /**
     * An agent's render made by the user's open web app (device-jobs.ts), which hears of it on GET /v1/events?renderDevice=.
     * The first tab to claim it gets the request and fresh links to its files, reports while it renders, and finishes it
     * once the video is in its Library (charged then), or releases it. Session only: an agent can't claim its own render.
     */
    app.post("/v1/renders/device/:id/claim", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
        const { deviceId } = deviceRenderRequestSchema.parse(await c.req.json().catch(() => ({})));
        const { job, request, assets: files, leaseSec } = await services.deviceJobs.claim(c.get("user").id, c.req.param("id"), deviceId);
        const sign = signerFor(c);
        return c.json({ job: await jobToContract(store, job, sign), request, assets: await Promise.all(files.map((file) => assetToContract(file, sign))), leaseSec });
    });

    app.post("/v1/renders/device/:id/progress", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
        const { deviceId } = deviceRenderRequestSchema.parse(await c.req.json().catch(() => ({})));
        await services.deviceJobs.progress(c.get("user").id, c.req.param("id"), deviceId);
        return c.body(null, 204);
    });

    app.post("/v1/renders/device/:id/finish", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
        const { deviceId } = deviceRenderRequestSchema.parse(await c.req.json().catch(() => ({})));
        return c.json({ job: await jobToContract(store, await services.deviceJobs.finish(c.get("user").id, c.req.param("id"), deviceId), signerFor(c)) });
    });

    app.post("/v1/renders/device/:id/release", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
        const { deviceId, reason } = deviceRenderReleaseSchema.parse(await c.req.json().catch(() => ({})));
        await services.deviceJobs.release(c.get("user").id, c.req.param("id"), deviceId, reason);
        return c.body(null, 204);
    });

    // ── Assistants in the open web app (app-link.ts; session only: apiKeyMayUse lists none of these) ──

    /** While this stream is open, the browser's tab does what its user's assistants ask: each `command` event is one to claim. */
    app.get("/v1/app-link/events", (c) => {
        const user = c.get("user"), { link } = appLinkQuerySchema.parse(c.req.query());
        const release = config.rateLimits.enabled ? sseLimiter.acquire(user.id, config.rateLimits.maxSsePerUser) : () => undefined;
        if (!release) throw new ApiError("RATE_LIMITED");
        const origin = c.req.header("Origin"), streamId = randomUUID(), { appLink } = services;
        return streamSSE(c, async (stream) => {
            let wake = () => {};
            const unsubscribe = appLink.commands.subscribe(user.id, (changed) => { if (changed === link) wake(); });
            const onShutdown = () => { wake(); };
            stream.onAbort(() => wake());
            shutdownSignal?.addEventListener("abort", onShutdown, { once: true });
            const offered = new Set<string>();
            try {
                await appLink.connected(user.id, link, streamId, origin && isAllowedOrigin(config, origin) ? origin : undefined, true);
                for (let pinged = 0; !stream.aborted && !shutdownSignal?.aborted;) {
                    const woken = new Promise<void>((resolve) => { wake = resolve; });
                    if (Date.now() - pinged >= PING_MS) {
                        if (pinged) await appLink.connected(user.id, link, streamId, undefined, false);
                        pinged = Date.now();
                        await stream.writeSSE({ event: "ping", data: "" });
                    }
                    for (const id of await appLink.waiting(user.id, link)) {
                        if (offered.has(id)) continue;
                        offered.add(id);
                        await stream.writeSSE({ event: "command", data: JSON.stringify({ id }) });
                    }
                    await Promise.race([woken, stream.sleep(LOOK_MS)]);
                }
            } catch (error) {
                if (!stream.aborted) logger.error("[api] the app link's stream failed", { requestId: c.get("requestId"), error });
            } finally {
                shutdownSignal?.removeEventListener("abort", onShutdown);
                unsubscribe();
                release();
                await appLink.disconnected(user.id, link, streamId).catch(() => undefined);
            }
        });
    });

    app.put("/v1/app-link", bodyLimit({ maxSize: 1024 }), async (c) => {
        const { link, state } = appLinkStateSchema.parse(await c.req.json().catch(() => ({})));
        await services.appLink.setState(c.get("user").id, link, state);
        return c.body(null, 204);
    });

    app.post("/v1/app-commands/:id/claim", bodyLimit({ maxSize: 1024 }), async (c) => {
        const { link } = appLinkQuerySchema.parse(await c.req.json().catch(() => ({})));
        return c.json({ command: await services.appLink.claim(c.get("user").id, c.req.param("id"), link) });
    });

    app.post("/v1/app-commands/:id/answer", bodyLimit({ maxSize: APP_ANSWER_MAX_BYTES }), async (c) => {
        await services.appLink.answer(c.get("user").id, c.req.param("id"), await c.req.json().catch(() => ({})));
        return c.body(null, 204);
    });

    /** Drafts a short's shots from an idea with a text model (charged by tokens). The client keeps the shot list. */
    app.post("/v1/shorts/draft", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        return c.json(await services.shorts.draft(c.get("user"), body, { locale: c.get("locale"), apiKeyId: c.get("apiKeyId") }));
    });

    /**
     * Starts a short's clips on the server (with an Idempotency-Key, a retried submission returns the same batch, 200).
     * The phone may close: clips start as the account's running-job limit allows, and a push says when all have finished.
     */
    app.post("/v1/shorts/batches", bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const { batch, existing } = await services.shortBatches.start(c.get("user"), body, { idempotencyKey: idempotencyKeyOf(c) });
        return c.json({ batch: shortBatchToContract(batch) }, existing ? 200 : 202);
    });

    /** ?key=<Idempotency-Key>: the batch a submission made, for a phone whose answer was lost. */
    app.get("/v1/shorts/batches", async (c) => {
        const key = idempotencyKeySchema.safeParse(c.req.query("key") ?? "");
        if (!key.success) throw new ApiError("VALIDATION_FAILED", { key: ["invalid"] });
        return c.json({ batch: shortBatchToContract(await services.shortBatches.byKey(c.get("user"), key.data)) });
    });

    app.get("/v1/shorts/batches/:id", async (c) => {
        return c.json({ batch: shortBatchToContract(await services.shortBatches.get(c.get("user"), c.req.param("id"))) });
    });

    /** Stops a short's batch: waiting clips are dropped, and with {"stopStarted": true} the clips still being made are stopped too. */
    app.post("/v1/shorts/batches/:id/cancel", bodyLimit({ maxSize: 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        return c.json({ batch: shortBatchToContract(await services.shortBatches.cancel(c.get("user"), c.req.param("id"), body)) });
    });

    // ── Clipping ─────────────────────────────────────────────────────────────
    /** "Use this recipe" on the web app's Recipes page: a copy in the account, named in the reader's language. Session only: apiKeyMayUse doesn't list it. */
    app.put("/v1/recipes/library/:id", async (c) => {
        const entry = libraryRecipe(c.req.param("id")), { t } = c.get("i18n");
        if (entry?.use !== "save") throw new ApiError("NOT_FOUND");
        const texts = { title: t(`common:recipeLibrary.${entry.id}.title`), description: t(`common:recipeLibrary.${entry.id}.description`) };
        return c.json(await services.recipes.saveFromLibrary(c.get("user").id, entry.id, { ...entry.recipe, ...texts }, t("common:recipeLibrary.saved")));
    });

    // Long videos and their clips, as text (clipping.ts). Session only: assistants reach them with the tools for the web app's projects.
    const { clipping } = services;
    /** `?words=false`: without the times of single words and of silence, which the phone doesn't need. */
    const clippingAnswer = (c: Context<Env>, project: ClippingProject) => c.json({ project: c.req.query("words") === "false" ? { ...project, sentences: project.sentences.map(({ words: _, ...sentence }) => sentence), pauses: undefined, silent: undefined } : project });
    app.get("/v1/clipping", async (c) => c.json({ projects: await clipping.list(c.get("user").id) }));
    app.get("/v1/clipping/:id", async (c) => clippingAnswer(c, await clipping.get(c.get("user").id, c.req.param("id"))));
    app.put("/v1/clipping/:id", bodyLimit({ maxSize: CLIPPING_LIMITS.bodyBytes }), async (c) => clippingAnswer(c, await clipping.save(c.get("user").id, c.req.param("id"), await c.req.json().catch(() => ({})))));
    app.post("/v1/clipping/:id/edits", bodyLimit({ maxSize: 256 * 1024 }), async (c) => clippingAnswer(c, await clipping.edit(c.get("user").id, c.req.param("id"), await c.req.json().catch(() => ({})))));
    app.post("/v1/clipping/:id/undo", async (c) => clippingAnswer(c, await clipping.undo(c.get("user").id, c.req.param("id"))));
    app.delete("/v1/clipping/:id", async (c) => {
        await clipping.delete(c.get("user").id, c.req.param("id"));
        return c.body(null, 204);
    });

    // ── Whole videos ─────────────────────────────────────────────────────────
    // One sentence, one price, one video (videos.ts), for the user's own pages: session only, since assistants have plan_video.

    const { videos } = services;
    const videoAnswer = async (c: Context<Env>, row: Awaited<ReturnType<typeof videos.row>>) => ({ video: await videos.view(c.get("user"), row, signerFor(c)) });

    app.get("/v1/videos", async (c) => c.json(await videos.list(c.get("user"), clampLimit(c.req.query("limit"), 12, 50), signerFor(c))));

    /** Has the script written; the answer comes at once, and the plan is followed with GET. The same Idempotency-Key finds the same video. */
    app.post("/v1/videos", bodyLimit({ maxSize: 256 * 1024 }), async (c) => {
        const row = await videos.create(c.get("user"), await c.req.json().catch(() => ({})), { locale: c.get("locale"), requestKey: idempotencyKeyOf(c) });
        return c.json(await videoAnswer(c, row), 202);
    });

    const { writer } = services;
    const small = bodyLimit({ maxSize: 16 * 1024 });
    /** Three ideas for the box, for a few credits. */
    app.post("/v1/videos/ideas", small, async (c) => c.json(await writer.ideas(c.get("user"), await c.req.json().catch(() => ({})), c.get("locale"))));
    /** "Make one like this": answers without a format while the video is measured. Its words come along, so the body may be long. */
    app.post("/v1/videos/like", bodyLimit({ maxSize: 512 * 1024 }), async (c) => c.json({ format: await writer.like(c.get("user"), await c.req.json().catch(() => ({})), c.get("locale")) }));
    app.post("/v1/videos/finish", small, async (c) => c.json(await videoAnswer(c, await videos.finish(c.get("user"), await c.req.json().catch(() => ({})), c.get("locale"))), 202));

    // What our text model writes for a video there is, each for a few credits that its button names.
    app.post("/v1/videos/:id/rewrite", small, async (c) => c.json(await videoAnswer(c, await videos.rewrite(c.get("user"), c.req.param("id"), await c.req.json().catch(() => ({})), c.get("locale"))), 202));
    app.post("/v1/videos/:id/openings", async (c) => c.json(await videoAnswer(c, await writer.openings(c.get("user"), await videos.row(c.get("user").id, c.req.param("id"))))));
    app.post("/v1/videos/:id/understand", small, async (c) => c.json(await videos.understand(c.get("user"), c.req.param("id"), await c.req.json().catch(() => ({})), c.get("locale"), signerFor(c))));
    app.post("/v1/videos/:id/format", async (c) => c.json(await writer.keepFormat(c.get("user"), await videos.row(c.get("user").id, c.req.param("id")), c.get("locale"))));
    /** Large words over one of its pictures, free. Answers the video with its `cover`. */
    app.post("/v1/videos/:id/cover", small, async (c) => c.json(await videoAnswer(c, await videos.cover(c.get("user"), c.req.param("id"), await c.req.json().catch(() => ({})))), 201));
    /** The same Idempotency-Key finds the same version. */
    app.post("/v1/videos/:id/translate", small, async (c) =>
        c.json(await videoAnswer(c, await writer.translate(c.get("user"), await videos.row(c.get("user").id, c.req.param("id")), await c.req.json().catch(() => ({})), { locale: c.get("locale"), requestKey: idempotencyKeyOf(c) })), 202));

    /** By the video's id or its story's. ?since=<updatedAt>&wait=N holds the answer until something changed. */
    app.get("/v1/videos/:id", async (c) => c.json(await videoAnswer(c, await videos.changed(c.get("user").id, c.req.param("id"), c.req.query("since"), Number(c.req.query("wait")) || 0, c.req.raw.signal))));

    app.patch("/v1/videos/:id", bodyLimit({ maxSize: 256 * 1024 }), async (c) =>
        c.json(await videoAnswer(c, await videos.update(c.get("user"), c.req.param("id"), await c.req.json().catch(() => ({})), c.get("locale")))));

    /** What the user pointed at: a new version of a finished video, planned and priced. The same Idempotency-Key finds the same version. */
    app.post("/v1/videos/:id/change", bodyLimit({ maxSize: 256 * 1024 }), async (c) =>
        c.json(await videoAnswer(c, await videos.change(c.get("user"), c.req.param("id"), await c.req.json().catch(() => ({})), { locale: c.get("locale"), requestKey: idempotencyKeyOf(c) })), 202));

    app.post("/v1/videos/:id/start", bodyLimit({ maxSize: 4 * 1024 }), async (c) =>
        c.json(await videoAnswer(c, await videos.start(c.get("user"), c.req.param("id"), await c.req.json().catch(() => ({})), c.get("locale"))), 202));

    app.post("/v1/videos/:id/stop", async (c) => c.json(await videoAnswer(c, await videos.stop(c.get("user"), c.req.param("id")))));

    app.delete("/v1/videos/:id", async (c) => {
        await videos.delete(c.get("user"), c.req.param("id"));
        return c.body(null, 204);
    });

    // ── Stories ──────────────────────────────────────────────────────────────
    // Long-form stories kept on the server (PLAN.md §5). Changes name the story's version and get STORY_CHANGED
    // when another device changed it first; the drafts are charged by text-model tokens.

    const withAssets = async <T extends { story: StoryRecord }>(c: Context<Env>, response: Promise<T> | T) => {
        const result = await response;
        return { ...result, story: await attachStoryAssets(store, c.get("user").id, result.story, signerFor(c)) };
    };

    app.get("/v1/stories", async (c) => {
        const userId = c.get("user").id;
        const limit = clampLimit(c.req.query("limit"), 50, 200);
        const rows = await services.stories.list(userId, limit + 1, decodeCursor(c.req.query("cursor")), c.req.query("q")?.trim());
        const page = rows.slice(0, limit);
        const last = page.at(-1);
        return c.json({
            stories: await attachStoryCovers(store, userId, page, signerFor(c)),
            nextCursor: rows.length > limit && last ? encodeCursor(last.updatedAt, last.id) : null,
        });
    });

    // Drafts for a story the client keeps itself (the web app keeps its stories in the browser): the story comes in the
    // body and the draft goes back unsaved, charged like the drafts of a stored story.
    app.post("/v1/stories/drafts/script", bodyLimit({ maxSize: 256 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        return c.json(await services.stories.draftOutlineFor(c.get("user"), body, { locale: c.get("locale"), apiKeyId: c.get("apiKeyId") }));
    });

    app.post("/v1/stories/drafts/shots", bodyLimit({ maxSize: 256 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        return c.json(await services.stories.draftShotsFor(c.get("user"), body, { locale: c.get("locale"), apiKeyId: c.get("apiKeyId") }));
    });

    app.post("/v1/stories", bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const story = await services.stories.create(c.get("user"), body, { locale: c.get("locale") });
        return c.json(await withAssets(c, { story }), 201);
    });

    app.get("/v1/stories/:id", async (c) => {
        const story = await services.stories.get(c.get("user").id, c.req.param("id"));
        return c.json(await withAssets(c, { story }));
    });

    app.patch("/v1/stories/:id", bodyLimit({ maxSize: 128 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const story = await services.stories.update(c.get("user"), c.req.param("id"), body);
        return c.json(await withAssets(c, { story }));
    });

    app.delete("/v1/stories/:id", async (c) => {
        await services.stories.delete(c.get("user").id, c.req.param("id"));
        return c.body(null, 204);
    });

    /** The whole edited script: scenes and shots in order; ones left out are deleted. */
    app.put("/v1/stories/:id/script", bodyLimit({ maxSize: 1024 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        return c.json(await withAssets(c, { story: await services.stories.putScript(c.get("user"), c.req.param("id"), body) }));
    });

    /** The text model writes the outline (logline, cast, scenes), replacing the scenes. */
    app.post("/v1/stories/:id/script/draft", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        return c.json(await withAssets(c, services.stories.draftScript(c.get("user"), c.req.param("id"), body, { locale: c.get("locale"), apiKeyId: c.get("apiKeyId") })));
    });

    /** The text model writes one scene's shots, replacing them. */
    app.post("/v1/stories/:id/scenes/:sceneId/shots/draft", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        return c.json(await withAssets(c, services.stories.draftSceneShots(c.get("user"), c.req.param("id"), c.req.param("sceneId"), body, { locale: c.get("locale"), apiKeyId: c.get("apiKeyId") })));
    });

    /** A reference sheet for a character or a location: starts an image job, recorded atomically as one of its takes. */
    app.post("/v1/stories/:id/sheets", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        return c.json(await withAssets(c, services.stories.generateSheet(c.get("user"), c.req.param("id"), body, { locale: c.get("locale"), apiKeyId: c.get("apiKeyId"), idempotencyKey: idempotencyKeyOf(c) })), 202);
    });

    /** A shot's keyframe: starts an image job, recorded atomically as one of the shot's takes. */
    app.post("/v1/stories/:id/shots/:shotId/keyframes", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        return c.json(await withAssets(c, services.stories.generateKeyframe(c.get("user"), c.req.param("id"), c.req.param("shotId"), body, { locale: c.get("locale"), apiKeyId: c.get("apiKeyId"), idempotencyKey: idempotencyKeyOf(c) })), 202);
    });

    /** A shot's voice line: starts a speech job, recorded atomically as one of the shot's voice takes. */
    app.post("/v1/stories/:id/shots/:shotId/voice", async (c) => {
        return c.json(await withAssets(c, services.stories.generateVoiceLine(c.get("user"), c.req.param("id"), c.req.param("shotId"), { locale: c.get("locale"), apiKeyId: c.get("apiKeyId"), idempotencyKey: idempotencyKeyOf(c) })), 202);
    });

    /** A shot's clip: starts a video job from its keyframe, recorded atomically as one of the shot's clip takes. */
    app.post("/v1/stories/:id/shots/:shotId/clip", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        return c.json(await withAssets(c, services.stories.generateClip(c.get("user"), c.req.param("id"), c.req.param("shotId"), body, { locale: c.get("locale"), apiKeyId: c.get("apiKeyId"), idempotencyKey: idempotencyKeyOf(c) })), 202);
    });

    /** Plays one of the user's own videos in a shot: footage, or a clip an agent made with code. No version: it changes only the shot's clip. */
    app.put("/v1/stories/:id/shots/:shotId/clip", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        return c.json(await withAssets(c, { story: await services.stories.useClip(c.get("user"), c.req.param("id"), c.req.param("shotId"), body) }));
    });

    /** Server-orchestrated background batch for missing keyframes, voice lines, or clips (continues after disconnect). */
    app.post("/v1/stories/:id/batches", bodyLimit({ maxSize: 32 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        return c.json(await withAssets(c, services.stories.startBatch(c.get("user"), c.req.param("id"), body, { locale: c.get("locale"), apiKeyId: c.get("apiKeyId") })), 202);
    });

    /** Stops a running server-side story batch so no further shots are queued. */
    app.post("/v1/stories/:id/batches/:batchId/cancel", async (c) => {
        return c.json(await withAssets(c, services.stories.cancelBatch(c.get("user"), c.req.param("id"), c.req.param("batchId"))));
    });

    /** The story's render: its clips (or held keyframes), voice lines and captions joined, recorded as its render take. */
    app.post("/v1/stories/:id/render", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        return c.json(await withAssets(c, services.stories.renderStory(c.get("user"), c.req.param("id"), body, { locale: c.get("locale"), apiKeyId: c.get("apiKeyId"), idempotencyKey: idempotencyKeyOf(c) })), 202);
    });

    /** The story's animatic: starts a render of its keyframes and voice lines, recorded as its animatic take. */
    app.post("/v1/stories/:id/animatic", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        return c.json(await withAssets(c, services.stories.renderAnimatic(c.get("user"), c.req.param("id"), body, { locale: c.get("locale"), apiKeyId: c.get("apiKeyId"), idempotencyKey: idempotencyKeyOf(c) })), 202);
    });

    /** Picks a shot's keyframe or clip. */
    app.patch("/v1/stories/:id/shots/:shotId", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
        const body = await c.req.json().catch(() => ({}));
        return c.json(await withAssets(c, { story: await services.stories.updateShot(c.get("user"), c.req.param("id"), c.req.param("shotId"), body) }));
    });

    app.get("/v1/generations", async (c) => {
        const status = c.req.query("status");
        if (status !== undefined && status !== "active") throw new ApiError("VALIDATION_FAILED", { status: ["invalid"] });
        const rows = await store.listJobs(c.get("user").id, clampLimit(c.req.query("limit"), 20, 100), { activeOnly: status === "active" });
        return c.json({ jobs: await jobsToContract(store, rows, signerFor(c)) });
    });

    /** ?wait=N (seconds, up to MAX_WAIT_SEC) holds the request until the job finishes or the time runs out. */
    app.get("/v1/generations/:id", async (c) => {
        const wait = Math.min(Math.max(Number(c.req.query("wait")) || 0, 0), MAX_WAIT_SEC);
        const job = wait
            ? await waitForJob(services, c.get("user").id, c.req.param("id"), wait * 1000, c.req.raw.signal)
            : await store.getJob(c.req.param("id"), c.get("user").id);
        if (!job) throw new ApiError("NOT_FOUND");
        return c.json({ job: await jobToContract(store, job, signerFor(c)) });
    });

    /** Stop a job: finished outputs are kept and charged; the rest of the hold is returned (up to daily video cancel cap). */
    app.post("/v1/generations/:id/cancel", async (c) => {
        const user = c.get("user");
        const job = await jobs.cancel(c.req.param("id"), user.id);
        if (!job) throw new ApiError("NOT_FOUND");
        return c.json({ job: await jobToContract(store, job, signerFor(c)) });
    });

    /**
     * Server-sent events: `job` events carry the changed job. Browsers' EventSource can't send an
     * Authorization header, so web clients read this with fetch; mobile polls GET /v1/generations/:id.
     *
     * ?renderDevice=<id>&renderMax=: the web app renders for the user's agents while this stream is open. It also hears of
     * every render still waiting, at once and at each ping (one made through another API server sends no event here).
     */
    app.get("/v1/events", (c) => {
        const user = c.get("user");
        const device = c.req.query("renderDevice") === undefined ? undefined : renderDeviceQuerySchema.parse(c.req.query());
        // Agents may read events, but only the user's own web app renders for them.
        if (device && c.get("apiKeyId")) throw new ApiError("FORBIDDEN");
        const release = config.rateLimits.enabled ? sseLimiter.acquire(user.id, config.rateLimits.maxSsePerUser) : () => undefined;
        if (!release) throw new ApiError("RATE_LIMITED");
        const sign = signerFor(c);
        return streamSSE(c, async (stream) => {
            const unsubscribe = events.subscribe(user.id, (jobId) => {
                void (async () => {
                    const job = await store.getJob(jobId, user.id);
                    if (job && !stream.aborted) await stream.writeSSE({ event: "job", data: JSON.stringify({ job: await jobToContract(store, job, sign) }) });
                })().catch(() => undefined);
            });
            const offerRenders = async () => {
                if (!device) return;
                await services.deviceJobs.connected(user.id, device.renderDevice, device.renderMax);
                for (const job of await services.deviceJobs.waiting(user.id)) {
                    await stream.writeSSE({ event: "job", data: JSON.stringify({ job: await jobToContract(store, job, sign) }) });
                }
            };
            const cleanup = () => { unsubscribe(); release(); };
            stream.onAbort(cleanup);
            const onShutdown = () => { void stream.close(); };
            shutdownSignal?.addEventListener("abort", onShutdown, { once: true });
            try {
                while (!stream.aborted && !shutdownSignal?.aborted) {
                    await stream.writeSSE({ event: "ping", data: "" });
                    await offerRenders().catch((error) => logger.error("[api] offering renders failed", { requestId: c.get("requestId"), error }));
                    await stream.sleep(20_000);
                }
            } finally {
                shutdownSignal?.removeEventListener("abort", onShutdown);
                cleanup();
            }
        });
    });

    // ── Text ─────────────────────────────────────────────────────────────────

    /**
     * OpenAI Chat Completions with a Fantasmai text model id ("text-fast"), so OpenAI clients and SDKs
     * work unchanged. Streams as server-sent events when `stream` is true. Charged per token used.
     */
    app.post("/v1/chat/completions", bodyLimit({ maxSize: MAX_CHAT_BYTES }), async (c) => {
        const body = await c.req.json().catch(() => { throw new ApiError("VALIDATION_FAILED", { _: ["invalid_json"] }); });
        const chat = await text.prepare(c.get("user"), body, { apiKeyId: c.get("apiKeyId") });
        const stop = new AbortController();
        c.req.raw.signal?.addEventListener("abort", () => stop.abort(), { once: true });
        if (!chat.request.stream) return c.json(await text.complete(chat, stop.signal));
        const chunks = text.stream(chat, stop.signal);
        // Errors before the first chunk (provider down, request refused) still get a status and a JSON body.
        const first = await chunks.next();
        return streamSSE(c, async (stream) => {
            stream.onAbort(() => stop.abort());
            try {
                if (!first.done) await stream.writeSSE({ data: JSON.stringify(first.value) });
                for await (const chunk of chunks) {
                    if (stream.aborted) break;
                    await stream.writeSSE({ data: JSON.stringify(chunk) });
                }
                if (!stream.aborted) await stream.writeSSE({ data: "[DONE]" });
            } catch (error) {
                if (stream.aborted) return;
                const apiError = error instanceof ApiError ? error : new ApiError("PROVIDER_FAILED");
                if (!(error instanceof ApiError)) logger.error("[api] chat stream failed", { requestId: c.get("requestId"), error });
                await stream.writeSSE({ data: JSON.stringify(errorBody(apiError, c.get("i18n"), c.get("requestId"))) });
            } finally {
                await chunks.return(undefined);
            }
        });
    });

    // ── Assets ───────────────────────────────────────────────────────────────

    app.get("/v1/assets", async (c) => {
        const kind = c.req.query("kind") ? assetKindSchema.parse(c.req.query("kind")) : undefined;
        const limit = clampLimit(c.req.query("limit"), 30, 100);
        const rows = await store.listAssets(c.get("user").id, {
            kind, cursor: decodeCursor(c.req.query("cursor")), limit: limit + 1,
            search: c.req.query("q")?.trim(), hideIntermediates: c.req.query("hideIntermediates") === "true",
            agentMade: c.req.query("agentMade") === "true",
        });
        const page = rows.slice(0, limit);
        const last = page.at(-1);
        const sign = signerFor(c);
        return c.json({ assets: await Promise.all(page.map((row) => assetToContract(row, sign))), nextCursor: rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null });
    });

    /**
     * Upload an image to use as a reference or a first/last frame, or audio (MP3, M4A, AAC, WAV, Ogg) to use as
     * a render's music. The body is the file itself, or JSON
     * `{ "url": "https://…" }` (the API downloads it; public addresses only) or `{ "data": "<base64>" }`.
     */
    app.post("/v1/assets", bodyLimit({ maxSize: MAX_MCP_BYTES }), async (c) => {
        const userId = c.get("user").id, apiKeyId = c.get("apiKeyId");
        const json = /^application\/json\b/i.test(c.req.header("Content-Type") ?? "");
        // ?keep=false: the client keeps the file itself (the web app's references), so it is temporary and out of the Library.
        const keep = c.req.query("keep") !== "false";
        const row = json
            ? await assets.importFile(userId, assetImportSchema.parse(await c.req.json().catch(() => ({}))), { apiKeyId, keep })
            : await assets.save(userId, new Uint8Array(await c.req.arrayBuffer()), { apiKeyId, keep });
        return c.json({ asset: await assetToContract(row, signerFor(c)) }, 201);
    });

    /**
     * Adds an MP4: the file itself, streamed (named by an URI-encoded X-File-Name), or `{url, name?}`. For the user's own
     * footage and clips agents made with code (device-renders.ts measures and moderates it).
     */
    const isJson = (c: Context<Env>) => /^application\/json\b/i.test(c.req.header("Content-Type") ?? "");
    const smallJson = bodyLimit({ maxSize: 16 * 1024 });
    app.post("/v1/assets/video", (c, next) => isJson(c) ? smallJson(c, next) : next(), async (c) => {
        const userId = c.get("user").id, apiKeyId = c.get("apiKeyId");
        let row;
        if (isJson(c)) row = await services.deviceRenders.importVideo(userId, videoImportSchema.parse(await c.req.json().catch(() => ({}))), { apiKeyId });
        else {
            let name: string | undefined;
            try { name = decodeURIComponent(c.req.header("X-File-Name") ?? ""); } catch { /* not encoded: no name */ }
            row = await services.deviceRenders.uploadVideo(userId, c.req.raw.body, Number(c.req.header("Content-Length")) || 0, { apiKeyId, name });
        }
        return c.json({ asset: await assetToContract(row, signerFor(c)) }, 201);
    });

    app.get("/v1/assets/:id", async (c) => {
        const [row] = await store.assetsByIds(c.get("user").id, [c.req.param("id")]);
        if (!row) throw new ApiError("NOT_FOUND");
        return c.json({ asset: await assetToContract(row, signerFor(c)) });
    });

    /**
     * Deletes one file for good: it stops being listed and its links stop working. An API key or connected app
     * may delete only the files it made. Refused with ASSET_IN_USE while an unfinished job uses the file.
     */
    app.delete("/v1/assets/:id", async (c) => {
        await assets.delete(c.get("user").id, c.req.param("id"), c.get("apiKeyId"));
        return c.body(null, 204);
    });

    // ── Web sync ─────────────────────────────────────────────────────────────
    // Each user's private file tree for the web app's sync engine (upstream's app-sync): domain manifests
    // and content files. Manifests are replaced only with If-Match, so two devices can't overwrite each
    // other's changes; the loser gets SYNC_CONFLICT (412), merges and tries again.

    const syncPath = (c: Context<Env>) => {
        const path = c.req.path.slice("/v1/sync/".length);
        if (!SYNC_PATH.test(path) || path.length > 512) throw new ApiError("VALIDATION_FAILED", { path: ["invalid"] });
        return path;
    };

    /** How much of a synced copy the user has here (bytes; 0 without one), so the web app can offer to bring it down or delete it. Registered before /v1/sync/*, which would match it too. */
    app.get("/v1/sync", async (c) => c.json({ bytes: await store.syncUsage(c.get("user").id) }));

    app.get("/v1/sync/*", async (c) => {
        const userId = c.get("user").id, path = syncPath(c);
        // A write can swap the bytes between reading the row and the file; look again once if so.
        for (let attempt = 0; attempt < 2; attempt++) {
            const object = await store.syncObject(userId, path);
            if (!object) break;
            const etag = `"${object.revision}"`;
            const headers = { ETag: etag, "Cache-Control": "private, no-store" };
            const condition = c.req.header("If-None-Match");
            if (condition?.split(",").some((tag) => tag.trim() === "*" || tag.trim().replace(/^W\//, "") === etag)) {
                return c.body(null, 304, headers);
            }
            const metadata = { ...headers, "Content-Type": object.contentType, "Content-Length": String(object.bytes) };
            if (c.req.method === "HEAD") return c.body(null, 200, metadata);
            const body = blobs.stream ? await blobs.stream(object.storageKey) : await openBlob(blobs, object.storageKey);
            if (body) return c.body(body, 200, metadata);
        }
        throw new ApiError("NOT_FOUND");
    });

    /**
     * Streamed to storage as it arrives (in parts on S3/R2, straight to disk locally), so a large file is never held
     * whole in memory; its size is counted as it comes (no bodyLimit: it reads bodies without a Content-Length whole).
     */
    app.put("/v1/sync/*", async (c) => {
        const userId = c.get("user").id, path = syncPath(c);
        const condition = syncCondition(c.req.header("If-Match"), c.req.header("If-None-Match"));
        const type = (c.req.header("Content-Type") ?? "").split(";")[0].trim();
        const contentType = CONTENT_TYPE.test(type) ? type : "application/octet-stream";
        const declared = Number(c.req.header("Content-Length"));
        if (declared > MAX_SYNC_FILE_BYTES) throw new ApiError("VALIDATION_FAILED", { _: ["too_large"] });
        // What the quota leaves, counting the file this one replaces: an upload past it stops as soon as it gets there,
        // instead of being stored whole and refused afterwards. The write below checks the quota again, with the user locked.
        const room = Math.max(0, config.syncQuotaBytes - (await store.syncUsage(userId)) + ((await store.syncObject(userId, path))?.bytes ?? 0));
        if (declared > room) throw new ApiError("STORAGE_QUOTA_EXCEEDED");
        const maxBytes = Math.min(MAX_SYNC_FILE_BYTES, room);
        const storageKey = `sync/${userId}/${randomUUID()}`;
        const body = c.req.raw.body ?? new Blob([]).stream();
        const bytes = await putStream(blobs, storageKey, body, { contentType, maxBytes }).catch(async (error: unknown) => {
            await services.cleanup.removeNow([storageKey]).catch(() => undefined);
            if (!(error instanceof BlobTooLargeError)) throw error;
            throw maxBytes < MAX_SYNC_FILE_BYTES ? new ApiError("STORAGE_QUOTA_EXCEEDED") : new ApiError("VALIDATION_FAILED", { _: ["too_large"] });
        });
        const result = await store.writeSyncObject({ userId, path, storageKey, bytes, condition, quotaBytes: config.syncQuotaBytes, contentType });
        if (!result.ok) {
            // Never named by a row: remove it now, or the cleanup sweep does once its grace period is over.
            await services.cleanup.removeNow([storageKey]).catch(() => undefined);
            throw new ApiError(result.reason === "conflict" ? "SYNC_CONFLICT" : "STORAGE_QUOTA_EXCEEDED");
        }
        // Recorded for removal with the write; a failure here is retried by the cleanup sweep.
        if (result.replacedKey) await services.cleanup.removeNow([result.replacedKey]).catch(() => undefined);
        c.header("ETag", `"${result.revision}"`);
        return c.json({ revision: result.revision }, result.created ? 201 : 200);
    });

    /**
     * Deletes the user's whole synced copy: the web app keeps its work in the browser, so a copy left here from before
     * is deleted when the user asks. The rows go first; the bytes are recorded for removal in the same transaction.
     */
    app.delete("/v1/sync", async (c) => {
        const keys = await store.deleteSyncObjects(c.get("user").id);
        await services.cleanup.removeNow(keys).catch(() => undefined);
        return c.body(null, 204);
    });

    /** Signed file download, with byte ranges (video players need them). */
    app.get("/v1/files/*", async (c) => {
        const key = c.req.path.slice("/v1/files/".length);
        if (!STORAGE_KEY_PATTERN.test(key)) throw new ApiError("NOT_FOUND");
        if (!verifyFileSignature({ key, exp: c.req.query("exp"), sig: c.req.query("sig"), secret: config.mediaSigningSecret, now: now() })) throw new ApiError("FORBIDDEN");
        const file = await openBlob(blobs, key);
        if (!file) throw new ApiError("NOT_FOUND");
        const total = file.size;
        const head = c.req.method === "HEAD";
        const maxAge = Math.max(0, Number(c.req.query("exp")) - Math.floor(now() / 1000));
        const headers: Record<string, string> = {
            "Content-Type": EXTENSION_CONTENT_TYPES[key.split(".").pop()!] ?? "application/octet-stream",
            "Accept-Ranges": "bytes",
            "Cache-Control": `private, max-age=${maxAge}, immutable`,
        };
        const range = c.req.header("Range");
        if (!range) return c.newResponse(head ? null : file.stream(), 200, { ...headers, "Content-Length": String(total) });
        const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
        let start = match?.[1] ? Number(match[1]) : NaN;
        let end = match?.[2] ? Number(match[2]) : total - 1;
        if (match && !match[1] && match[2]) {
            start = Math.max(0, total - Number(match[2])); // suffix range: the last N bytes
            end = total - 1;
        }
        if (!match || Number.isNaN(start) || start > end || start >= total) {
            return c.body(null, 416, { ...headers, "Content-Range": `bytes */${total}` });
        }
        end = Math.min(end, total - 1);
        return c.newResponse(head ? null : file.slice(start, end + 1).stream(), 206, { ...headers, "Content-Range": `bytes ${start}-${end}/${total}`, "Content-Length": String(end - start + 1) });
    });

    // The admin portal (apps/admin): staff only.
    registerAdminRoutes(app, services, signerFor);

    app.notFound(() => { throw new ApiError("NOT_FOUND"); });

    app.onError((error, c) => {
        const apiError = error instanceof ApiError ? error
            : error instanceof ZodError ? validationError(error)
                : error instanceof HTTPException && error.status === 404 ? new ApiError("NOT_FOUND")
                    : error instanceof HTTPException && error.status === 413 ? new ApiError("VALIDATION_FAILED", { _: ["too_large"] })
                        : null;
        if (!apiError) logger.error("[api] unhandled error", { requestId: c.get("requestId"), error });
        const resolved = apiError ?? new ApiError("INTERNAL");
        // resource_metadata tells OAuth-capable clients where to sign in (RFC 9728 §5.1, MCP authorization).
        if (resolved.code === "UNAUTHENTICATED") {
            c.header("WWW-Authenticate", authorizationServer ? `Bearer realm="fantasmai", resource_metadata="${resourceMetadataUrl(c)}"` : 'Bearer realm="fantasmai"');
        }
        const locale = c.get("locale") ?? DEFAULT_LOCALE;
        c.header("Content-Language", locale);
        return c.json(errorBody(resolved, c.get("i18n") ?? i18nFor(locale), c.get("requestId")), resolved.status as 400);
    });

    return app;
}
