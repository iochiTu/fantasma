import { z } from "zod";
import { SUPPORTED_LOCALES } from "@fantasmai/i18n/config";
import { creditBalanceSchema } from "./credits";

export const localeSchema = z.enum(SUPPORTED_LOCALES);

export const userProfileSchema = z.object({
    id: z.string(),
    email: z.string().email().optional(),
    displayName: z.string().default(""),
    /** UI language chosen by the user. Used for messages sent outside a request (push, email). */
    locale: localeSchema,
    createdAt: z.string(),
});
export type UserProfile = z.infer<typeof userProfileSchema>;

export const updateProfileSchema = userProfileSchema.pick({ displayName: true, locale: true }).partial();
export type UpdateProfile = z.infer<typeof updateProfileSchema>;

/** GET /v1/me */
export const meResponseSchema = z.object({
    user: userProfileSchema,
    credits: creditBalanceSchema,
});
export type MeResponse = z.infer<typeof meResponseSchema>;
