import { logger } from "./log";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { storeMockPurchaseRequestSchema, type CreditPack, type StoreBillingResponse, type StoreProduct } from "@fantasmai/contracts";
import { currencyDigits } from "@fantasmai/i18n";
import { z } from "zod";
import { ApiError } from "./errors";
import type { PurchaseRow, Store, UserRow } from "./store";

/**
 * Credit packs sold inside the phone apps. Apple and Google require their own billing for digital goods, so the
 * apps buy through the App Store and Google Play with RevenueCat's SDK. Credits are added only when RevenueCat's
 * webhook reports the purchase (signed with our secret), once per store transaction; a refund takes them back.
 * The app logs in to RevenueCat with our user id, which the webhook reports as app_user_id.
 */

/** The in-app product for a pack: the id to create in App Store Connect, Google Play and RevenueCat (as a consumable). */
export function storeProductId(pack: CreditPack): string {
    return `credits_${pack.credits}`;
}

export type StoreBillingConfig = {
    /**
     * live: purchases arrive by RevenueCat's webhook, signed with webhookSecret. mock (development): the app adds
     * credits through POST /v1/billing/store/mock without paying.
     */
    mode: "live" | "mock";
    webhookSecret?: string;
    /**
     * Whether sandbox purchases (TestFlight, Play test tracks, RevenueCat's Test Store) add credits for any account.
     * In production this defaults to false; use sandboxEmails / sandboxUserIds to allow store review accounts only.
     */
    allowSandbox?: boolean;
    /** Lowercased emails or user ids explicitly permitted to redeem sandbox store purchases (e.g. App Review). */
    sandboxAllowlist?: string[];
};

/** A webhook that wasn't signed by RevenueCat with our secret, or is too old to trust. */
export class StoreWebhookError extends Error {}

/** How far a webhook's signing time may be from ours. RevenueCat signs each retry afresh. */
const SIGNATURE_TOLERANCE_MS = 5 * 60 * 1000;

/** The part of a RevenueCat webhook event we read (docs: Webhooks → Event Types and Fields). */
const webhookSchema = z.object({
    event: z.object({
        id: z.string(),
        type: z.string(),
        app_user_id: z.string().nullish(),
        original_app_user_id: z.string().nullish(),
        aliases: z.array(z.string()).nullish(),
        product_id: z.string().nullish(),
        transaction_id: z.string().nullish(),
        store: z.string().nullish(),
        environment: z.string().nullish(),
        price_in_purchased_currency: z.number().nullish(),
        currency: z.string().nullish(),
        cancel_reason: z.string().nullish(),
    }).passthrough(),
}).passthrough();
type WebhookEvent = z.infer<typeof webhookSchema>["event"];

/**
 * RevenueCat's HMAC signature: X-RevenueCat-Webhook-Signature is "t=<unix time>,v1=<hex HMAC-SHA256 of
 * "<t>.<raw body>">" with the webhook's signing secret.
 */
export function verifyStoreWebhook(payload: string, header: string | undefined, secret: string, now: number): void {
    if (!header) throw new StoreWebhookError("missing signature");
    const parts = new Map(header.split(",").map((part) => {
        const at = part.indexOf("=");
        return [part.slice(0, at).trim(), part.slice(at + 1).trim()] as const;
    }));
    const t = parts.get("t");
    const v1 = parts.get("v1");
    if (!t || !v1 || !/^\d+$/.test(t) || !/^[0-9a-f]+$/i.test(v1)) throw new StoreWebhookError("malformed signature");
    const signedAt = Number(t) > 1e12 ? Number(t) : Number(t) * 1000;
    if (Math.abs(now - signedAt) > SIGNATURE_TOLERANCE_MS) throw new StoreWebhookError("signature too old");
    const expected = createHmac("sha256", secret).update(`${t}.${payload}`).digest();
    const given = Buffer.from(v1, "hex");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new StoreWebhookError("bad signature");
}

/** The header value RevenueCat would send for this body: for tests and local tools. */
export function signStoreWebhook(payload: string, secret: string, now: number): string {
    const t = String(Math.floor(now / 1000));
    return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex")}`;
}

/**
 * RevenueCat's webhook secret turns on store purchases. Without it, development adds credits without paying (the
 * mock; MOCK_PROVIDERS=0 turns it off) and production can't sell in the apps. In production sandbox purchases are
 * refused by default unless STORE_SANDBOX=allow or the account is in STORE_SANDBOX_ALLOWLIST (emails or user ids).
 */
export function storeBillingFromEnv(env: NodeJS.ProcessEnv, { log = logger.info }: { log?: (message: string) => void } = {}): StoreBillingConfig | null {
    const production = env.NODE_ENV === "production";
    const allowSandbox = env.STORE_SANDBOX === "allow" ? true : env.STORE_SANDBOX === "refuse" ? false : !production;
    const sandboxAllowlist = (env.STORE_SANDBOX_ALLOWLIST ?? "")
        .split(",")
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean);
    if (env.REVENUECAT_WEBHOOK_SECRET) {
        const note = allowSandbox ? "" : sandboxAllowlist.length ? ` (sandbox limited to ${sandboxAllowlist.length} allowlisted account(s))` : " (sandbox purchases refused)";
        log(`[api] in-app purchases: RevenueCat${note}`);
        return { mode: "live", webhookSecret: env.REVENUECAT_WEBHOOK_SECRET, allowSandbox, ...(sandboxAllowlist.length ? { sandboxAllowlist } : {}) };
    }
    if (!production && env.MOCK_PROVIDERS !== "0") {
        log("[api] in-app purchases: mock (credits are added without paying)");
        return { mode: "mock" };
    }
    log("[api] in-app purchases: off (no REVENUECAT_WEBHOOK_SECRET)");
    return null;
}

/** RevenueCat's store names ("APP_STORE") as our purchases' provider ("app_store"). */
const providerOf = (store: string) => store.toLowerCase();

/** Store prices are decimals in the purchase's currency; purchases keep the smallest unit. */
function storePrice(event: WebhookEvent, pack: CreditPack): { amount: number; currency: string } {
    const currency = event.currency?.toLowerCase();
    const price = event.price_in_purchased_currency;
    if (!currency || !/^[a-z]{3}$/.test(currency) || typeof price !== "number" || price < 0) return { ...pack.price };
    try {
        return { amount: Math.round(price * 10 ** currencyDigits(currency)), currency };
    } catch {
        return { ...pack.price };
    }
}

export class StoreBillingService {
    private readonly store: Store;
    private readonly config: StoreBillingConfig | null;
    private readonly packs: CreditPack[];
    private readonly now: () => number;
    private readonly log: Pick<Console, "info" | "error">;

    constructor(deps: { store: Store; config: StoreBillingConfig | null; packs: CreditPack[]; now: () => number; log: Pick<Console, "info" | "error"> }) {
        ({ store: this.store, config: this.config, packs: this.packs, now: this.now, log: this.log } = deps);
    }

    private products(): StoreProduct[] {
        return this.packs.map((pack) => ({ productId: storeProductId(pack), packId: pack.id, credits: pack.credits, price: pack.price }));
    }

    info(): StoreBillingResponse {
        const enabled = Boolean(this.config) && this.packs.length > 0;
        return { enabled, ...(enabled ? { mode: this.config!.mode } : {}), products: enabled ? this.products() : [] };
    }

    /** Development: adds a pack's credits as if the store had sold it. */
    async mockPurchase(user: UserRow, body: unknown): Promise<PurchaseRow> {
        if (this.config?.mode !== "mock") throw new ApiError("NOT_FOUND");
        const { productId } = storeMockPurchaseRequestSchema.parse(body);
        const pack = this.packs.find((item) => storeProductId(item) === productId);
        if (!pack) throw new ApiError("VALIDATION_FAILED", { productId: ["unknown"] });
        const { purchase } = await this.store.recordStorePurchase({
            userId: user.id, packId: pack.id, credits: pack.credits, amount: pack.price.amount, currency: pack.price.currency,
            provider: "mock_store", transactionId: `mock_${randomUUID()}`, sandbox: true,
        });
        return purchase;
    }

    /** RevenueCat's webhook. Throws StoreWebhookError if it isn't genuine; anything else it can't use is logged and acknowledged. */
    async webhook(payload: string, signature: string | undefined): Promise<void> {
        if (this.config?.mode !== "live" || !this.config.webhookSecret) throw new StoreWebhookError("in-app purchases are off");
        verifyStoreWebhook(payload, signature, this.config.webhookSecret, this.now());
        let event: WebhookEvent;
        try {
            event = webhookSchema.parse(JSON.parse(payload)).event;
        } catch {
            this.log.error("[api] store webhook: unreadable body");
            return;
        }
        if (event.type === "NON_RENEWING_PURCHASE") return this.purchased(event);
        // A refund of a one-time purchase is a CANCELLATION by customer support (the store or RevenueCat).
        if (event.type === "CANCELLATION" && event.cancel_reason === "CUSTOMER_SUPPORT") return this.refunded(event);
        if (event.type === "REFUND_REVERSED") return this.refundReversed(event);
        else if (event.type === "TEST") this.log.info("[api] store webhook: test event received", { eventId: event.id });
    }

    private pack(productId: string | null | undefined): CreditPack | undefined {
        // RevenueCat may add a plan after a colon ("credits_500:p1"); packs have none.
        const id = productId?.split(":")[0];
        return this.packs.find((pack) => storeProductId(pack) === id);
    }

    /** The account a purchase belongs to: the app logs in with our user id; an anonymous buyer may have it as an alias. */
    private async owner(event: WebhookEvent): Promise<UserRow | undefined> {
        const ids = [event.app_user_id, event.original_app_user_id, ...(event.aliases ?? [])].filter((id): id is string => Boolean(id));
        for (const id of new Set(ids)) {
            if (!id.startsWith("u_")) continue;
            const user = await this.store.getUser(id);
            if (user && !user.deletedAt) return user;
        }
        return undefined;
    }

    private sandboxAllowed(user: UserRow): boolean {
        if (this.config?.allowSandbox !== false) return true;
        const allowlist = this.config?.sandboxAllowlist;
        if (!allowlist?.length) return false;
        return allowlist.includes(user.id.toLowerCase()) || Boolean(user.email && allowlist.includes(user.email.toLowerCase()));
    }

    private async purchased(event: WebhookEvent): Promise<void> {
        const context = { eventId: event.id, productId: event.product_id, transactionId: event.transaction_id, store: event.store };
        const pack = this.pack(event.product_id);
        if (!pack) return void this.log.info("[api] store webhook: not a credit pack", context);
        if (!event.transaction_id || !event.store) return void this.log.error("[api] store webhook: purchase without a store or transaction", context);
        const sandbox = event.environment !== "PRODUCTION";
        const user = await this.owner(event);
        if (!user) return void this.log.error("[api] store webhook: purchase by an unknown or deleted account", { ...context, appUserId: event.app_user_id });
        if (sandbox && !this.sandboxAllowed(user)) return void this.log.info("[api] store webhook: sandbox purchase ignored", { ...context, userId: user.id });
        const { purchase, created } = await this.store.recordStorePurchase({
            userId: user.id, packId: pack.id, credits: pack.credits, ...storePrice(event, pack),
            provider: providerOf(event.store), transactionId: event.transaction_id, sandbox,
        });
        if (created) this.log.info("[api] store purchase paid", { purchaseId: purchase.id, credits: purchase.credits, store: purchase.provider, sandbox });
    }

    private async refunded(event: WebhookEvent): Promise<void> {
        if (!event.transaction_id || !event.store || !this.pack(event.product_id)) return;
        const purchase = await this.store.purchaseByTransaction(providerOf(event.store), event.transaction_id);
        if (!purchase) return void this.log.error("[api] store webhook: refund of a purchase we don't have", { eventId: event.id, transactionId: event.transaction_id });
        const refunded = await this.store.refundPurchase(purchase.id);
        if (refunded) this.log.info("[api] store purchase refunded", { purchaseId: purchase.id, credits: purchase.credits });
    }

    private async refundReversed(event: WebhookEvent): Promise<void> {
        if (!event.transaction_id || !event.store) return;
        const purchase = await this.store.purchaseByTransaction(providerOf(event.store), event.transaction_id);
        if (!purchase) return void this.log.error("[api] store webhook: refund reversal for a purchase we don't have", { eventId: event.id, transactionId: event.transaction_id });
        const restored = await this.store.reverseRefundPurchase(purchase.id);
        if (restored) this.log.info("[api] store purchase refund reversed", { purchaseId: purchase.id, credits: purchase.credits });
    }
}
