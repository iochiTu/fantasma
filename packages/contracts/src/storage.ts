import { z } from "zod";

/**
 * What keeping files in the account costs. Only files the server keeps count (GET /v1/assets): files on the user's own
 * computer, phone or browser, and temporary ones (`keep: false`), are free.
 */
export const BYTES_PER_GB = 1024 ** 3;
/** Storage is priced per GB for this many days, and charged once in as many. */
export const STORAGE_MONTH_DAYS = 30;

export const storagePricingSchema = z.object({
    /** Kept at no cost. */
    freeBytes: z.number().int().nonnegative(),
    creditsPerGbMonth: z.number().positive(),
    /** When charging starts; nothing stored before it is charged for. Can be in the future: the apps announce it. */
    startsAt: z.string(),
    /** Whether it has started. */
    active: z.boolean(),
    /** What the files kept now cost in 30 days, rounded up (0 within the free amount). */
    monthlyCredits: z.number().int().nonnegative(),
    /** Added up since the last charge, and when it is taken; left out while nothing is being counted. */
    accruedCredits: z.number().int().nonnegative().optional(),
    nextChargeAt: z.string().optional(),
});
export type StoragePricing = z.infer<typeof storagePricingSchema>;

/** GET /v1/storage */
export const storageStatusSchema = z.object({
    /** Files the account keeps, without temporary ones. */
    usedBytes: z.number().int().nonnegative(),
    /** The most it can keep; uploads past it are refused with STORAGE_QUOTA_EXCEEDED. */
    limitBytes: z.number().int().nonnegative(),
    /** Left out while storage is free. */
    pricing: storagePricingSchema.optional(),
});
export type StorageStatus = z.infer<typeof storageStatusSchema>;

/** What keeping `bytes` for 30 days costs, in credits (not rounded). */
export function storageCredits(bytes: number, { freeBytes, creditsPerGbMonth }: Pick<StoragePricing, "freeBytes" | "creditsPerGbMonth">): number {
    return (Math.max(0, bytes - freeBytes) / BYTES_PER_GB) * creditsPerGbMonth;
}

/** A size to show, with the texts `common:storage.size.<unit>`: 2147483648 → 2 GB, 52428800 → 50 MB. */
export function storageSize(bytes: number): { unit: "gb" | "mb"; value: number } {
    const gb = bytes / BYTES_PER_GB;
    if (gb >= 0.1) return { unit: "gb", value: Math.round(gb * 10) / 10 };
    return { unit: "mb", value: bytes > 0 ? Math.max(0.1, Math.round((bytes / 1024 ** 2) * 10) / 10) : 0 };
}
