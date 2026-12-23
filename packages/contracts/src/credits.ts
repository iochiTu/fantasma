import { z } from "zod";

/**
 * Why the balance changed. The ledger is append-only: corrections are new entries, never edits.
 * referral_bonus: for redeeming an invite code; referral_reward: for an invited account's first generation.
 * storage: keeping files past the free amount (storage.ts), taken every 30 days.
 * purchase_refund: takes back a purchase's credits, in proportion, when its payment is refunded or disputed.
 */
export const CREDIT_REASONS = ["signup_grant", "generation", "refund", "purchase", "purchase_refund", "adjustment", "referral_bonus", "referral_reward", "storage"] as const;
export const creditReasonSchema = z.enum(CREDIT_REASONS);
export type CreditReason = z.infer<typeof creditReasonSchema>;

export const creditBalanceSchema = z.object({
    /** Sum of the ledger. */
    balance: z.number().int(),
    /** Reserved by jobs that haven't finished yet. */
    held: z.number().int().nonnegative(),
    /** What new jobs can spend: balance minus held. */
    available: z.number().int(),
});
export type CreditBalance = z.infer<typeof creditBalanceSchema>;

export const creditEntrySchema = z.object({
    id: z.string(),
    delta: z.number().int(),
    reason: creditReasonSchema,
    jobId: z.string().optional(),
    /** For a purchase: the purchase it came from. */
    purchaseId: z.string().optional(),
    createdAt: z.string(),
});
export type CreditEntry = z.infer<typeof creditEntrySchema>;

export const creditsResponseSchema = z.object({
    credits: creditBalanceSchema,
    entries: z.array(creditEntrySchema),
    nextCursor: z.string().optional(),
});
export type CreditsResponse = z.infer<typeof creditsResponseSchema>;
