import { randomUUID } from "node:crypto";
import { assetKindSchema, redeemReferralSchema, updateProfileSchema, type ReferralSummary } from "@fantasmai/contracts";
import { LOCALE_NAMES, SUPPORTED_LOCALES, DEFAULT_LOCALE, textDirection, type I18n, type Locale } from "@fantasmai/i18n";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { requestId } from "hono/request-id";
import { streamSSE } from "hono/streaming";
import { ZodError } from "zod";
import { WebhookSignatureError } from "./billing";
import { EXTENSION_CONTENT_TYPES, STORAGE_KEY_PATTERN, signFileUrl, verifyFileSignature } from "./blobs";
import { isAllowedOrigin } from "./config";
import { ApiError, errorBody, validationError } from "./errors";
import { i18nFor, requestLocale } from "./i18n";
import { imageDimensions, sniffImage } from "./media";
import { assetToContract, jobToContract, jobsToContract, type Signer } from "./serialize";
import type { Services } from "./services";
import type { UserRow } from "./store";

type Env = { Variables: { locale: Locale; i18n: I18n; requestId: string; user: UserRow } };

/** Routes that don't need a signed-in user. Files are protected by their URL signature instead. */
const PUBLIC_PATHS = new Set(["/v1/locales", "/v1/models", "/v1/billing/webhook"]);

/** Sync paths: up to 8 segments of letters, digits, ".", "_" and "-", never starting with a dot. */
const SYNC_PATH = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}){0,7}$/;
const MAX_SYNC_FILE_BYTES = 200 * 1024 * 1024;
/** Uploaded reference images (PNG, JPEG or WebP). */
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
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

const encodeCursor = (createdAt: string, id: string) => Buffer.from(`${createdAt}|${id}`).toString("base64url");
function decodeCursor(cursor: string | undefined) {
    if (!cursor) return undefined;
    const [createdAt, id] = Buffer.from(cursor, "base64url").toString().split("|");
    if (!createdAt || !id) throw new ApiError("VALIDATION_FAILED", { cursor: ["invalid"] });
    return { createdAt, id };
}

export function createApp(services: Services) {
    const { config, store, catalog, jobs, events, auth, blobs, text, billing, now } = services;
    const app = new Hono<Env>();

    // File links go straight to storage where it can presign them (R2/S3). Otherwise the API serves the file, through
    // a link signed for the origin the client used unless a public base URL is configured.
    const signerFor = (c: Context<Env>): Signer => {
        if (blobs.presign) return (key) => blobs.presign!(key, { now: now(), ttlSec: FILE_LINK_TTL_SEC });
        const baseUrl = config.publicBaseUrl ?? new URL(c.req.url).origin;
        return async (key) => signFileUrl({ baseUrl, key, secret: config.mediaSigningSecret, now: now(), ttlSec: FILE_LINK_TTL_SEC });
    };

    app.use("*", requestId());
    const allowOrigin = (origin: string) => isAllowedOrigin(config, origin) ? origin : null;
    app.use("*", cors({ origin: allowOrigin, allowHeaders: ["Content-Type", "Authorization", "Accept-Language", "If-Match", "If-None-Match"], exposeHeaders: ["Content-Language", "X-Request-Id", "ETag"], maxAge: 3600 }));
    app.use("*", async (c, next) => {
        const locale = requestLocale({ query: c.req.query("locale"), acceptLanguage: c.req.header("Accept-Language") });
        c.set("locale", locale);
        c.set("i18n", i18nFor(locale));
        await next();
        c.header("Content-Language", locale);
        c.header("Vary", "Accept-Language", { append: true });
    });
    app.use("/v1/*", async (c, next) => {
        if (PUBLIC_PATHS.has(c.req.path) || c.req.path.startsWith("/v1/files/")) return next();
        const identity = await auth.authenticate(c.req.header("Authorization"));
        if (!identity) throw new ApiError("UNAUTHENTICATED");
        c.set("user", await store.ensureUser({ ...identity, locale: c.get("locale"), signupCredits: config.signupCredits }));
        await next();
    });

    app.get("/health", (c) => c.json({ ok: true }));

    app.get("/v1/locales", (c) => c.json({
        default: DEFAULT_LOCALE,
        current: c.get("locale"),
        locales: SUPPORTED_LOCALES.map((tag) => ({ tag, name: LOCALE_NAMES[tag], dir: textDirection(tag) })),
    }));

    app.get("/v1/models", (c) => c.json({ models: catalog.publicEntries() }));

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

    app.get("/v1/credits", async (c) => {
        const user = c.get("user");
        return c.json({ credits: await store.balance(user.id), entries: await store.creditEntries(user.id, clampLimit(c.req.query("limit"), 50, 200)) });
    });

    // ── Referrals ────────────────────────────────────────────────────────────

    const DAY_MS = 24 * 60 * 60 * 1000;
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

    // ── Generation ───────────────────────────────────────────────────────────

    app.post("/v1/generations", bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
        const job = await jobs.create(c.get("user"), await c.req.json().catch(() => ({})));
        return c.json({ job: await jobToContract(store, job, signerFor(c)) }, 202);
    });

    app.get("/v1/generations", async (c) => {
        const rows = await store.listJobs(c.get("user").id, clampLimit(c.req.query("limit"), 20, 100));
        return c.json({ jobs: await jobsToContract(store, rows, signerFor(c)) });
    });

    app.get("/v1/generations/:id", async (c) => {
        const job = await store.getJob(c.req.param("id"), c.get("user").id);
        if (!job) throw new ApiError("NOT_FOUND");
        return c.json({ job: await jobToContract(store, job, signerFor(c)) });
    });

    /** Stop a job: finished outputs are kept and charged; the rest of the hold is returned. */
    app.post("/v1/generations/:id/cancel", async (c) => {
        const user = c.get("user");
        const job = await store.cancelJob(c.req.param("id"), user.id);
        if (!job) throw new ApiError("NOT_FOUND");
        events.publish(user.id, job.id);
        return c.json({ job: await jobToContract(store, job, signerFor(c)) });
    });

    /**
     * Server-sent events: `job` events carry the changed job. Browsers' EventSource can't send an
     * Authorization header, so web clients read this with fetch; mobile polls GET /v1/generations/:id.
     */
    app.get("/v1/events", (c) => {
        const user = c.get("user");
        const sign = signerFor(c);
        return streamSSE(c, async (stream) => {
            const unsubscribe = events.subscribe(user.id, (jobId) => {
                void (async () => {
                    const job = await store.getJob(jobId, user.id);
                    if (job && !stream.aborted) await stream.writeSSE({ event: "job", data: JSON.stringify({ job: await jobToContract(store, job, sign) }) });
                })().catch(() => undefined);
            });
            stream.onAbort(unsubscribe);
            while (!stream.aborted) {
                await stream.writeSSE({ event: "ping", data: "" });
                await stream.sleep(20_000);
            }
            unsubscribe();
        });
    });

    // ── Text ─────────────────────────────────────────────────────────────────

    /**
     * OpenAI Chat Completions with a Fantasmai text model id ("text-fast"), so OpenAI clients and SDKs
     * work unchanged. Streams as server-sent events when `stream` is true. Charged per token used.
     */
    app.post("/v1/chat/completions", bodyLimit({ maxSize: MAX_CHAT_BYTES }), async (c) => {
        const body = await c.req.json().catch(() => { throw new ApiError("VALIDATION_FAILED", { _: ["invalid_json"] }); });
        const chat = await text.prepare(c.get("user"), body);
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
                if (!(error instanceof ApiError)) console.error("[api] chat stream failed", { requestId: c.get("requestId"), error });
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
        const rows = await store.listAssets(c.get("user").id, { kind, cursor: decodeCursor(c.req.query("cursor")), limit: limit + 1 });
        const page = rows.slice(0, limit);
        const last = page.at(-1);
        const sign = signerFor(c);
        return c.json({ assets: await Promise.all(page.map((row) => assetToContract(row, sign))), nextCursor: rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null });
    });

    /** Upload an image to use as a reference or a first/last frame. The body is the file itself. */
    app.post("/v1/assets", bodyLimit({ maxSize: MAX_UPLOAD_BYTES }), async (c) => {
        const userId = c.get("user").id;
        const bytes = new Uint8Array(await c.req.arrayBuffer());
        const type = sniffImage(bytes);
        if (!type) throw new ApiError("VALIDATION_FAILED", { file: ["unsupported_type"] });
        const id = `a_${randomUUID()}`;
        const storageKey = `${userId}/${id}.${type.extension}`;
        await blobs.put(storageKey, bytes, type.contentType);
        const size = imageDimensions(bytes);
        const row = await store.createAsset({
            id, userId, kind: "image", contentType: type.contentType, storageKey, bytes: bytes.length,
            width: size?.width, height: size?.height, source: "upload", parentAssetIds: [],
        });
        return c.json({ asset: await assetToContract(row, signerFor(c)) }, 201);
    });

    app.get("/v1/assets/:id", async (c) => {
        const [row] = await store.assetsByIds(c.get("user").id, [c.req.param("id")]);
        if (!row) throw new ApiError("NOT_FOUND");
        return c.json({ asset: await assetToContract(row, signerFor(c)) });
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

    app.get("/v1/sync/*", async (c) => {
        const userId = c.get("user").id, path = syncPath(c);
        // A write can swap the bytes between reading the row and the file; look again once if so.
        for (let attempt = 0; attempt < 2; attempt++) {
            const object = await store.syncObject(userId, path);
            if (!object) break;
            const bytes = await blobs.read(object.storageKey);
            if (bytes) return c.body(bytes.slice().buffer, 200, {
                "Content-Type": object.contentType,
                "Content-Length": String(bytes.length),
                ETag: `"${object.revision}"`,
                "Cache-Control": "private, no-store",
            });
        }
        throw new ApiError("NOT_FOUND");
    });

    app.put("/v1/sync/*", bodyLimit({ maxSize: MAX_SYNC_FILE_BYTES }), async (c) => {
        const userId = c.get("user").id, path = syncPath(c);
        const condition = syncCondition(c.req.header("If-Match"), c.req.header("If-None-Match"));
        const type = (c.req.header("Content-Type") ?? "").split(";")[0].trim();
        const bytes = new Uint8Array(await c.req.arrayBuffer());
        const storageKey = `sync/${userId}/${randomUUID()}`;
        await blobs.put(storageKey, bytes, CONTENT_TYPE.test(type) ? type : "application/octet-stream");
        const result = await store.writeSyncObject({
            userId, path, storageKey, bytes: bytes.length, condition, quotaBytes: config.syncQuotaBytes,
            contentType: CONTENT_TYPE.test(type) ? type : "application/octet-stream",
        });
        if (!result.ok) {
            await blobs.delete(storageKey);
            throw new ApiError(result.reason === "conflict" ? "SYNC_CONFLICT" : "STORAGE_QUOTA_EXCEEDED");
        }
        if (result.replacedKey) await blobs.delete(result.replacedKey);
        c.header("ETag", `"${result.revision}"`);
        return c.json({ revision: result.revision }, result.created ? 201 : 200);
    });

    /** Signed file download, with byte ranges (video players need them). */
    app.get("/v1/files/*", async (c) => {
        const key = c.req.path.slice("/v1/files/".length);
        if (!STORAGE_KEY_PATTERN.test(key)) throw new ApiError("NOT_FOUND");
        if (!verifyFileSignature({ key, exp: c.req.query("exp"), sig: c.req.query("sig"), secret: config.mediaSigningSecret, now: now() })) throw new ApiError("FORBIDDEN");
        const bytes = await blobs.read(key);
        if (!bytes) throw new ApiError("NOT_FOUND");
        const total = bytes.length;
        const maxAge = Math.max(0, Number(c.req.query("exp")) - Math.floor(now() / 1000));
        const headers: Record<string, string> = {
            "Content-Type": EXTENSION_CONTENT_TYPES[key.split(".").pop()!] ?? "application/octet-stream",
            "Accept-Ranges": "bytes",
            "Cache-Control": `private, max-age=${maxAge}, immutable`,
        };
        const range = c.req.header("Range");
        if (!range) return c.body(bytes.slice().buffer, 200, { ...headers, "Content-Length": String(total) });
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
        return c.body(bytes.slice(start, end + 1).buffer, 206, { ...headers, "Content-Range": `bytes ${start}-${end}/${total}`, "Content-Length": String(end - start + 1) });
    });

    app.notFound(() => { throw new ApiError("NOT_FOUND"); });

    app.onError((error, c) => {
        const apiError = error instanceof ApiError ? error
            : error instanceof ZodError ? validationError(error)
                : error instanceof HTTPException && error.status === 404 ? new ApiError("NOT_FOUND")
                    : error instanceof HTTPException && error.status === 413 ? new ApiError("VALIDATION_FAILED", { _: ["too_large"] })
                        : null;
        if (!apiError) console.error("[api] unhandled error", { requestId: c.get("requestId"), error });
        const resolved = apiError ?? new ApiError("INTERNAL");
        const locale = c.get("locale") ?? DEFAULT_LOCALE;
        c.header("Content-Language", locale);
        return c.json(errorBody(resolved, c.get("i18n") ?? i18nFor(locale), c.get("requestId")), resolved.status as 400);
    });

    return app;
}
