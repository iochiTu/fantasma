import { z } from "zod";
import { creditBalanceSchema } from "./credits";

/**
 * Buying credits: one-time credit packs. The web pays through Stripe Checkout; the phone apps sell the same
 * packs through the App Store and Google Play (via RevenueCat), as the stores require (PLAN.md §4.5).
 */

/** An amount of money in the currency's smallest unit (cents for USD), as payment providers count it. */
export const moneySchema = z.object({
    amount: z.number().int().nonnegative(),
    /** ISO 4217, lower case ("usd"). */
    currency: z.string().regex(/^[a-z]{3}$/),
});
export type Money = z.infer<typeof moneySchema>;

export const creditPackSchema = z.object({
    id: z.string(),
    credits: z.number().int().positive(),
    price: moneySchema,
});
export type CreditPack = z.infer<typeof creditPackSchema>;

/**
 * GET /v1/billing: the packs on sale. enabled is false where payments aren't set up. mode: live takes real
 * payments; test uses the payment provider's test mode; mock (development only) adds credits without paying.
 */
export const billingResponseSchema = z.object({
    enabled: z.boolean(),
    mode: z.enum(["live", "test", "mock"]).optional(),
    packs: z.array(creditPackSchema),
});
export type BillingResponse = z.infer<typeof billingResponseSchema>;

/**
 * pending: checkout started, not paid yet (or a slower payment method is still clearing).
 * paid: the credits were added. expired: checkout was abandoned. failed: the payment didn't go through.
 * refunded: the payment went back (refunds, or a dispute) and all its credits were taken back. After a partial refund it stays
 * paid, with refundedCredits.
 */
export const PURCHASE_STATUSES = ["pending", "paid", "expired", "failed", "refunded"] as const;
export const purchaseStatusSchema = z.enum(PURCHASE_STATUSES);
export type PurchaseStatus = z.infer<typeof purchaseStatusSchema>;

export const purchaseSchema = z.object({
    id: z.string(),
    packId: z.string(),
    credits: z.number().int().positive(),
    price: moneySchema,
    status: purchaseStatusSchema,
    createdAt: z.string(),
    paidAt: z.string().optional(),
    refundedAt: z.string().optional(),
    /** Credits taken back so far, in proportion to the money. Left out when there are none. */
    refundedCredits: z.number().int().positive().optional(),
});
export type Purchase = z.infer<typeof purchaseSchema>;

/** GET /v1/billing/purchases (optional ?since=<ISO time> or ?cursor=&limit=): the user's purchases, newest first. */
export const purchasesResponseSchema = z.object({
    purchases: z.array(purchaseSchema),
    nextCursor: z.string().optional(),
});
export type PurchasesResponse = z.infer<typeof purchasesResponseSchema>;

/** A credit pack as an in-app product: productId is its id in App Store Connect, Google Play and RevenueCat. */
export const storeProductSchema = z.object({
    productId: z.string(),
    packId: z.string(),
    credits: z.number().int().positive(),
    /** The web price, for reference; the stores set (and show) their own prices. */
    price: moneySchema,
});
export type StoreProduct = z.infer<typeof storeProductSchema>;

/**
 * GET /v1/billing/store: the packs the phone apps sell. live: real store purchases, whose credits arrive by
 * RevenueCat's webhook; mock (development only): the app "buys" through POST /v1/billing/store/mock.
 */
export const storeBillingResponseSchema = z.object({
    enabled: z.boolean(),
    mode: z.enum(["live", "mock"]).optional(),
    products: z.array(storeProductSchema),
});
export type StoreBillingResponse = z.infer<typeof storeBillingResponseSchema>;

/** POST /v1/billing/store/mock (development): adds a pack's credits without paying. Answers with a PurchaseResponse. */
export const storeMockPurchaseRequestSchema = z.object({ productId: z.string().min(1).max(100) });
export type StoreMockPurchaseRequest = z.infer<typeof storeMockPurchaseRequestSchema>;

/** POST /v1/billing/checkout */
export const checkoutRequestSchema = z.object({
    packId: z.string().min(1).max(64),
    /** Where the payment page sends the user back to: a page of the web app (its origin must be allowed). */
    returnUrl: z.string().url().max(2048),
});
export type CheckoutRequest = z.infer<typeof checkoutRequestSchema>;

/** The payment page to open; the purchase stays pending until it's paid. */
export const checkoutResponseSchema = z.object({
    purchase: purchaseSchema,
    url: z.string().url(),
});
export type CheckoutResponse = z.infer<typeof checkoutResponseSchema>;

/** GET /v1/billing/purchases/:id (checks with the payment provider if it's still pending). */
export const purchaseResponseSchema = z.object({
    purchase: purchaseSchema,
    credits: creditBalanceSchema,
});
export type PurchaseResponse = z.infer<typeof purchaseResponseSchema>;

/** Query parameter the payment page adds to the return URL after paying: …/?purchase=pur_… */
export const PURCHASE_RETURN_PARAM = "purchase";

/** The address the payment page returns to once paid: the return URL with the purchase id added. */
export function purchaseReturnUrl(returnUrl: string, purchaseId: string): string {
    const url = new URL(returnUrl);
    url.searchParams.set(PURCHASE_RETURN_PARAM, purchaseId);
    return url.toString();
}

/** Extra credits a pack gives compared with the first (smallest) pack's rate, in percent, rounded down. */
export function packBonusPercent(pack: CreditPack, base: CreditPack): number {
    if (pack.price.currency !== base.price.currency || !pack.price.amount || !base.price.amount) return 0;
    const rate = pack.credits / pack.price.amount;
    const baseRate = base.credits / base.price.amount;
    return Math.max(0, Math.floor((rate / baseRate - 1) * 100 + 1e-9));
}
