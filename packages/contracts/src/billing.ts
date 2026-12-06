import { z } from "zod";
import { creditBalanceSchema } from "./credits";

/**
 * Buying credits on the web: one-time credit packs paid through Stripe Checkout. Mobile apps sell
 * credits through the app stores instead (PLAN.md §4.5).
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
 */
export const PURCHASE_STATUSES = ["pending", "paid", "expired", "failed"] as const;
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
});
export type Purchase = z.infer<typeof purchaseSchema>;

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
