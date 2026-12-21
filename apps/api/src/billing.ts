import { logger } from "./log";
import { checkoutRequestSchema, purchaseReturnUrl, type BillingResponse, type CreditPack, type Purchase } from "@fantasmai/contracts";
import { currencyDigits, formatNumber, type I18n, type Locale } from "@fantasmai/i18n";
import Stripe from "stripe";
import { isAllowedOrigin, type ApiConfig } from "./config";
import { ApiError } from "./errors";
import type { PurchaseRow, Store, UserRow } from "./store";

/**
 * Credit packs bought on the web through a payment provider's hosted checkout (Stripe Checkout). A
 * purchase is recorded as pending before checkout opens. It's paid once the provider says so, through
 * its webhook or when the user comes back from the payment page, whichever is first; the credits are
 * added once either way.
 */

/** What we need to know about a checkout (or a refund/dispute on a completed payment). */
export type CheckoutState = {
    id: string;
    /** Our purchase id, as given when the checkout was created. */
    purchaseId?: string;
    /** Stripe PaymentIntent id, stored to match later refund and dispute webhooks. */
    paymentIntentId?: string;
    status: "open" | "complete" | "expired";
    paid: boolean;
    /** A delayed payment method (e.g. a bank debit) reported that the payment failed. */
    failed?: boolean;
    /** Money of a paid purchase went back: the share of the payment (0 to 1) refunded so far, or held by a dispute (0: it was won). */
    returned?: { by: "refund" | "dispute"; share: number };
};

export type CheckoutInput = {
    purchaseId: string;
    userId: string;
    email?: string;
    pack: CreditPack;
    /** The line item's name on the payment page and receipt, in the user's language. */
    productName: string;
    locale: Locale;
    successUrl: string;
    cancelUrl: string;
    /** When the payment page stops accepting payment (ms). */
    expiresAt: number;
};

export interface PaymentProvider {
    readonly name: string;
    /** live takes real money; test is the provider's test mode; mock adds credits without paying (development). */
    readonly mode: "live" | "test" | "mock";
    /** Opens a payment page for one pack and returns its address. */
    createCheckout(input: CheckoutInput): Promise<{ id: string; url: string }>;
    refund?(intent: string, purchaseId: string): Promise<{ id: string; status: string | null }>;
    getCheckout(id: string): Promise<CheckoutState>;
    /** Checks a webhook's signature and returns the checkout it reports on, or null for events that don't concern purchases. */
    readWebhook(payload: string, signature: string | undefined): Promise<CheckoutState | null>;
}

/** A webhook that wasn't signed by the provider with our secret. */
export class WebhookSignatureError extends Error {}

/** Stripe Checkout's name for each of our languages. */
const STRIPE_LOCALES: Record<Locale, Stripe.Checkout.SessionCreateParams.Locale> = { en: "en", es: "es", ja: "ja", "pt-BR": "pt-BR", "zh-CN": "zh" };

/**
 * Credit packs' product tax code: "Artificial Intelligence as a Service - cloud based - personal use". Stripe
 * needs one on every product when Managed Payments (Stripe as merchant of record) is on, which is the default
 * for new accounts; with Stripe Tax it picks the rate. docs.stripe.com/payments/managed-payments/eligibility
 */
const CREDIT_PACK_TAX_CODE = "txcd_10105001";

/** Checkout Session events that change a purchase. */
const CHECKOUT_EVENTS = new Set(["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "checkout.session.expired"]);

/** A dispute that ended with the money back with us. */
const DISPUTE_WON = new Set<Stripe.Dispute.Status>(["won", "warning_closed"]);

/** `part` of `whole` as a share from 0 to 1; all of it when that can't be told. */
const shareOf = (part: number, whole: number) => (whole > 0 && part >= 0 ? Math.min(1, part / whole) : 1);

const paymentIntentIdOf = (value: unknown): string | undefined => typeof value === "string" ? value : (value && typeof value === "object" && typeof (value as { id?: unknown }).id === "string" ? (value as { id: string }).id : undefined);

export function stripePayments({ secretKey, webhookSecret, fetch }: { secretKey: string; webhookSecret?: string; fetch?: typeof globalThis.fetch }): PaymentProvider {
    const stripe = new Stripe(secretKey, {
        maxNetworkRetries: 2,
        appInfo: { name: "Fantasmai" },
        ...(fetch ? { httpClient: Stripe.createFetchHttpClient(fetch) } : {}),
    });
    const state = (session: Stripe.Checkout.Session, failed = false): CheckoutState => ({
        id: session.id,
        purchaseId: session.client_reference_id ?? undefined,
        paymentIntentId: paymentIntentIdOf(session.payment_intent),
        status: session.status === "complete" ? "complete" : session.status === "expired" ? "expired" : "open",
        paid: session.payment_status === "paid" || session.payment_status === "no_payment_required",
        failed,
    });
    return {
        name: "stripe",
        async refund(intent, purchaseId) {
            const result = await stripe.refunds.create({ payment_intent: intent }, { idempotencyKey: "refund-" + purchaseId });
            return { id: result.id, status: result.status };
        },
        mode: secretKey.startsWith("sk_live_") || secretKey.startsWith("rk_live_") ? "live" : "test",
        async createCheckout({ purchaseId, userId, email, pack, productName, locale, successUrl, cancelUrl, expiresAt }) {
            const metadata = { purchase_id: purchaseId, user_id: userId, pack_id: pack.id };
            const session = await stripe.checkout.sessions.create({
                mode: "payment",
                line_items: [{ quantity: 1, price_data: { currency: pack.price.currency, unit_amount: pack.price.amount, product_data: { name: productName, tax_code: CREDIT_PACK_TAX_CODE } } }],
                client_reference_id: purchaseId,
                metadata,
                payment_intent_data: { metadata },
                ...(email ? { customer_email: email } : {}),
                locale: STRIPE_LOCALES[locale],
                success_url: successUrl,
                cancel_url: cancelUrl,
                expires_at: Math.floor(expiresAt / 1000),
            }, { idempotencyKey: `checkout_${purchaseId}` });
            if (!session.url) throw new Error("Stripe returned a Checkout Session without a URL");
            return { id: session.id, url: session.url };
        },
        async getCheckout(id) {
            return state(await stripe.checkout.sessions.retrieve(id));
        },
        async readWebhook(payload, signature) {
            if (!webhookSecret || !signature) throw new WebhookSignatureError("missing signature or secret");
            let event: Stripe.Event;
            try {
                event = await stripe.webhooks.constructEventAsync(payload, signature, webhookSecret);
            } catch (error) {
                throw new WebhookSignatureError(error instanceof Error ? error.message : String(error));
            }
            if (CHECKOUT_EVENTS.has(event.type)) {
                return state(event.data.object as Stripe.Checkout.Session, event.type === "checkout.session.async_payment_failed");
            }
            if (event.type === "charge.refunded") {
                const charge = event.data.object as Stripe.Charge;
                if (!charge.refunded && !(charge.amount_refunded > 0)) return null;
                // Compared with the charge, not the pack's price: tax may be on top, and the buyer may have paid in another currency.
                const share = charge.refunded ? 1 : shareOf(charge.amount_refunded, charge.amount);
                return {
                    id: charge.id,
                    purchaseId: charge.metadata?.purchase_id || undefined,
                    paymentIntentId: paymentIntentIdOf(charge.payment_intent),
                    status: "complete",
                    paid: false,
                    returned: { by: "refund", share },
                };
            }
            if (event.type === "charge.dispute.created" || event.type === "charge.dispute.closed") {
                // Read again rather than taken from the event: events may arrive out of order, and only the charge says what was paid.
                const dispute = await stripe.disputes.retrieve((event.data.object as Stripe.Dispute).id, { expand: ["charge"] });
                const charge = typeof dispute.charge === "string" ? undefined : dispute.charge;
                const share = charge?.currency === dispute.currency ? shareOf(dispute.amount, charge.amount) : 1;
                return {
                    id: dispute.id,
                    purchaseId: charge?.metadata?.purchase_id || dispute.metadata?.purchase_id || undefined,
                    paymentIntentId: paymentIntentIdOf(dispute.payment_intent),
                    status: "complete",
                    paid: false,
                    returned: { by: "dispute", share: DISPUTE_WON.has(dispute.status) ? 0 : share },
                };
            }
            return null;
        },
    };
}

/** Development: "checkout" goes straight back to the app, and the purchase counts as paid when it asks. */
export function mockPayments(): PaymentProvider {
    const PREFIX = "mock_";
    return {
        name: "mock",
        mode: "mock",
        async createCheckout({ purchaseId, successUrl }) {
            return { id: `${PREFIX}${purchaseId}`, url: successUrl };
        },
        async getCheckout(id) {
            return { id, purchaseId: id.slice(PREFIX.length), status: "complete", paid: true };
        },
        async readWebhook() {
            throw new WebhookSignatureError("the mock has no webhooks");
        },
    };
}

/** "500:5,2200:20" → packs of 500 credits for 5 and 2,200 for 20, in `currency`. */
export function parsePacks(value: string, currency: string): CreditPack[] {
    const code = currency.trim().toLowerCase();
    if (!/^[a-z]{3}$/.test(code)) throw new Error(`[api] CREDIT_PACK_CURRENCY must be a three-letter currency code, not "${currency}".`);
    const scale = 10 ** currencyDigits(code);
    const packs = value.split(",").map((item) => item.trim()).filter(Boolean).map((item): CreditPack => {
        const [credits, price] = item.split(":").map(Number);
        if (!Number.isInteger(credits) || credits <= 0 || !(price > 0)) throw new Error(`[api] CREDIT_PACKS entries are "credits:price", e.g. "500:5"; got "${item}".`);
        return { id: `pack_${credits}`, credits, price: { amount: Math.round(price * scale), currency: code } };
    });
    if (new Set(packs.map((pack) => pack.id)).size !== packs.length) throw new Error("[api] CREDIT_PACKS has two packs with the same number of credits.");
    return packs.sort((a, b) => a.credits - b.credits);
}

/** 1 credit ≈ US$0.01 in the smallest pack; bigger packs add 10% and 20%. */
export const DEFAULT_PACKS = "500:5,2200:20,6000:50";

export function packsFromEnv(env: NodeJS.ProcessEnv): CreditPack[] {
    return parsePacks(env.CREDIT_PACKS || DEFAULT_PACKS, env.CREDIT_PACK_CURRENCY || "usd");
}

/**
 * Stripe when STRIPE_SECRET_KEY is set. Without it, development adds credits without paying (the mock;
 * MOCK_PROVIDERS=0 turns it off) and production can't sell credits.
 */
export function paymentsFromEnv(env: NodeJS.ProcessEnv, { log = logger.info }: { log?: (message: string) => void } = {}): PaymentProvider | null {
    const production = env.NODE_ENV === "production";
    if (env.STRIPE_SECRET_KEY) {
        if (production && !env.STRIPE_WEBHOOK_SECRET) throw new Error("[api] Set STRIPE_WEBHOOK_SECRET in production: payments that clear later only arrive by webhook.");
        const payments = stripePayments({ secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET || undefined });
        log(`[api] payments: Stripe (${payments.mode})${env.STRIPE_WEBHOOK_SECRET ? "" : ", no webhook secret: purchases are confirmed when the user returns"}`);
        return payments;
    }
    if (!production && env.MOCK_PROVIDERS !== "0") {
        log("[api] payments: mock (credits are added without paying)");
        return mockPayments();
    }
    log("[api] payments: off (no STRIPE_SECRET_KEY)");
    return null;
}

/** How long the payment page accepts payment (Stripe allows 30 minutes to 24 hours). */
const CHECKOUT_TTL_MS = 60 * 60 * 1000;
/** Checkouts one account may start per hour. */
const MAX_CHECKOUTS_PER_HOUR = 20;

export function purchaseToContract(row: PurchaseRow): Purchase {
    return {
        id: row.id, packId: row.packId, credits: row.credits, price: { amount: row.amount, currency: row.currency },
        status: row.status, createdAt: row.createdAt, ...(row.paidAt ? { paidAt: row.paidAt } : {}), ...(row.refundedAt ? { refundedAt: row.refundedAt } : {}),
        ...(row.refundedCredits ? { refundedCredits: row.refundedCredits } : {}),
    };
}

export class BillingService {
    private readonly store: Store;
    private readonly payments: PaymentProvider | null;
    private readonly packs: CreditPack[];
    private readonly config: Pick<ApiConfig, "corsOrigins">;
    private readonly now: () => number;
    private readonly log: Pick<Console, "info" | "error">;

    constructor(deps: { store: Store; payments: PaymentProvider | null; packs: CreditPack[]; config: Pick<ApiConfig, "corsOrigins">; now: () => number; log: Pick<Console, "info" | "error"> }) {
        ({ store: this.store, payments: this.payments, packs: this.packs, config: this.config, now: this.now, log: this.log } = deps);
    }

    info(): BillingResponse {
        const enabled = Boolean(this.payments) && this.packs.length > 0;
        return { enabled, ...(enabled ? { mode: this.payments!.mode } : {}), packs: enabled ? this.packs : [] };
    }

    /** Records a pending purchase and opens the payment page for it. */
    async checkout(user: UserRow, body: unknown, { locale, i18n }: { locale: Locale; i18n: I18n }): Promise<{ purchase: Purchase; url: string }> {
        const payments = this.payments;
        if (!payments || !this.packs.length) throw new ApiError("PAYMENTS_UNAVAILABLE");
        const request = checkoutRequestSchema.parse(body);
        const pack = this.packs.find((item) => item.id === request.packId);
        if (!pack) throw new ApiError("VALIDATION_FAILED", { packId: ["unknown"] });
        const returnUrl = new URL(request.returnUrl);
        if (!/^https?:$/.test(returnUrl.protocol) || !isAllowedOrigin(this.config, returnUrl.origin)) throw new ApiError("VALIDATION_FAILED", { returnUrl: ["origin_not_allowed"] });
        returnUrl.hash = "";
        if (await this.store.purchasesStartedSince(user.id, this.now() - 60 * 60 * 1000) >= MAX_CHECKOUTS_PER_HOUR) throw new ApiError("RATE_LIMITED");

        const row = await this.store.createPurchase({ userId: user.id, packId: pack.id, credits: pack.credits, amount: pack.price.amount, currency: pack.price.currency, provider: payments.name });
        let session: { id: string; url: string };
        try {
            session = await payments.createCheckout({
                purchaseId: row.id, userId: user.id, email: user.email, pack, locale,
                productName: i18n.t("common:credits.packName", { count: pack.credits, credits: formatNumber(locale, pack.credits) }),
                successUrl: purchaseReturnUrl(returnUrl.toString(), row.id),
                cancelUrl: returnUrl.toString(),
                expiresAt: this.now() + CHECKOUT_TTL_MS,
            });
        } catch (error) {
            this.log.error("[api] checkout failed", { purchaseId: row.id, error });
            await this.store.endPurchase(row.id, "failed");
            throw new ApiError("PAYMENTS_UNAVAILABLE");
        }
        await this.store.setPurchaseCheckout(row.id, session.id);
        return { purchase: purchaseToContract({ ...row, checkoutId: session.id }), url: session.url };
    }

    /** A purchase of the user's. Still pending: asks the provider, so a paid purchase counts even before its webhook arrives. */
    async purchase(user: UserRow, id: string): Promise<Purchase> {
        let row = await this.store.getPurchase(id, user.id);
        if (!row) throw new ApiError("NOT_FOUND");
        if (row.status === "pending" && row.checkoutId && this.payments?.name === row.provider) {
            try {
                row = await this.apply(row, await this.payments.getCheckout(row.checkoutId));
            } catch (error) {
                this.log.error("[api] couldn't check a checkout", { purchaseId: row.id, error });
            }
        }
        return purchaseToContract(row);
    }

    canRefund(provider: string) {
        return provider === this.payments?.name && Boolean(this.payments?.refund);
    }

    async refund(row: PurchaseRow) {
        if (!this.canRefund(row.provider) || !row.paymentIntentId || row.status !== "paid") throw new ApiError("VALIDATION_FAILED");
        const result = await this.payments!.refund!(row.paymentIntentId, row.id);
        if (result.status === "succeeded") await this.store.refundPurchase(row.id);
        else if (result.status !== "pending") throw new ApiError("PAYMENTS_UNAVAILABLE");
        return result;
    }

    /** A payment provider's webhook. Throws WebhookSignatureError if it isn't genuine. */
    async webhook(payload: string, signature: string | undefined): Promise<void> {
        if (!this.payments) throw new WebhookSignatureError("payments are off");
        const checkout = await this.payments.readWebhook(payload, signature);
        if (!checkout) return;
        if (checkout.returned) {
            let row = checkout.paymentIntentId ? await this.store.purchaseByPaymentIntent(checkout.paymentIntentId) : undefined;
            if (!row && checkout.purchaseId) {
                const byId = await this.store.getPurchase(checkout.purchaseId);
                if (byId && byId.provider === this.payments.name) row = byId;
            }
            if (!row) {
                this.log.info("[api] refund/dispute webhook for a purchase we don't have", { eventId: checkout.id, paymentIntentId: checkout.paymentIntentId });
                return;
            }
            const { by, share } = checkout.returned;
            const changed = by === "refund" ? await this.store.refundPurchase(row.id, share) : await this.store.disputePurchase(row.id, share);
            if (changed) this.log.info(`[api] purchase ${by}`, { purchaseId: row.id, credits: row.credits, refundedCredits: changed.refundedCredits });
            return;
        }
        let row = await this.store.purchaseByCheckout(checkout.id);
        // The webhook can only beat setPurchaseCheckout by a moment; fall back to our id if it does.
        if (!row && checkout.purchaseId) {
            const byId = await this.store.getPurchase(checkout.purchaseId);
            if (byId && !byId.checkoutId && byId.provider === this.payments.name) row = byId;
        }
        if (!row) {
            this.log.info("[api] webhook for a checkout we didn't start", { checkoutId: checkout.id });
            return;
        }
        await this.apply(row, checkout);
    }

    private async apply(row: PurchaseRow, checkout: CheckoutState): Promise<PurchaseRow> {
        if (checkout.purchaseId && checkout.purchaseId !== row.id) {
            this.log.error("[api] checkout belongs to another purchase", { purchaseId: row.id, checkoutId: checkout.id });
            return row;
        }
        if (checkout.paid) {
            const paid = await this.store.completePurchase(row.id, checkout.paymentIntentId);
            if (paid && row.status !== "paid" && paid.status === "paid") this.log.info("[api] purchase paid", { purchaseId: row.id, credits: row.credits });
            return paid ?? row;
        }
        if (checkout.status === "expired") return await this.store.endPurchase(row.id, "expired") ?? row;
        if (checkout.failed) return await this.store.endPurchase(row.id, "failed") ?? row;
        return row;
    }
}
