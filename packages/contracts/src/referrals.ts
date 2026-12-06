import { z } from "zod";
import { creditBalanceSchema } from "./credits";

/**
 * Referral program: every user has an invite code. A new account can redeem one code within a few days
 * of signing up and gets bonus credits at once; the inviter is rewarded when that account finishes its
 * first paid generation (so throwaway accounts earn nothing), up to a cap.
 */

/** Codes use letters and digits that can't be confused with each other (no 0/O, 1/I/L). */
export const REFERRAL_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const REFERRAL_CODE_LENGTH = 8;

/** What users type or paste: case, spaces and dashes don't matter. */
export function normalizeReferralCode(input: string): string {
    return input.toUpperCase().replace(/[\s-]/g, "");
}

export const referralCodeSchema = z.string().max(64).transform(normalizeReferralCode)
    .pipe(z.string().regex(new RegExp(`^[${REFERRAL_CODE_ALPHABET}]{${REFERRAL_CODE_LENGTH}}$`)));

/** Query parameter of invite links, e.g. https://app.fantasmai.com/?invite=ABCD2345. */
export const REFERRAL_LINK_PARAM = "invite";

/** The web app's address with an invite code: opening it pre-fills the code for sign-up. */
export function referralLink(webAppUrl: string, code: string): string {
    const url = new URL(webAppUrl);
    url.searchParams.set(REFERRAL_LINK_PARAM, code);
    return url.toString();
}

export const referralSummarySchema = z.object({
    /** This user's own code, to share. */
    code: z.string(),
    /** Credits a new account gets for redeeming a code. */
    inviteeCredits: z.number().int().nonnegative(),
    /** Credits the inviter gets once an invited account finishes its first generation. */
    referrerCredits: z.number().int().nonnegative(),
    /** How many invited accounts can earn the inviter a reward. */
    maxRewards: z.number().int().nonnegative(),
    /** Accounts that redeemed this user's code. */
    invited: z.number().int().nonnegative(),
    /** Of those, how many earned this user a reward. */
    rewarded: z.number().int().nonnegative(),
    /** Credits earned from invites so far. */
    creditsEarned: z.number().int().nonnegative(),
    /** The code this user redeemed, if any. */
    redeemedCode: z.string().optional(),
    /** Whether this user can still redeem a code, and until when. */
    canRedeem: z.boolean(),
    redeemBy: z.string().optional(),
});
export type ReferralSummary = z.infer<typeof referralSummarySchema>;

/** GET /v1/referrals */
export const referralResponseSchema = z.object({ referral: referralSummarySchema });
export type ReferralResponse = z.infer<typeof referralResponseSchema>;

/** POST /v1/referrals/redeem */
export const redeemReferralSchema = z.object({ code: referralCodeSchema });
export type RedeemReferral = z.input<typeof redeemReferralSchema>;

export const redeemReferralResponseSchema = z.object({
    referral: referralSummarySchema,
    credits: creditBalanceSchema,
});
export type RedeemReferralResponse = z.infer<typeof redeemReferralResponseSchema>;
