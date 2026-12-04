import { z } from "zod";
import { SUPPORTED_LOCALES } from "@fantasmai/i18n/config";

export const localeSchema = z.enum(SUPPORTED_LOCALES);

export const userProfileSchema = z.object({
    id: z.string(),
    email: z.string().email().optional(),
    displayName: z.string().default(""),
    /** UI language chosen by the user. Once signed in, it wins over the device or browser language. */
    locale: localeSchema,
    credits: z.number().int().nonnegative(),
});
export type UserProfile = z.infer<typeof userProfileSchema>;

export const updateProfileSchema = userProfileSchema.pick({ displayName: true, locale: true }).partial();
