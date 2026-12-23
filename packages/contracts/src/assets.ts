import { z } from "zod";

export const ASSET_KINDS = ["image", "video", "audio"] as const;
export const assetKindSchema = z.enum(ASSET_KINDS);
export type AssetKind = z.infer<typeof assetKindSchema>;

export const ASSET_SOURCES = ["generated", "upload"] as const;

/**
 * A stored image, video or audio file (audio: uploaded music for renders). Assets are owned by the server (PLAN.md §4.4): canvases and stories reference
 * them by id, and the bytes live in object storage behind a signed URL.
 */
export const assetSchema = z.object({
    id: z.string(),
    kind: assetKindSchema,
    contentType: z.string(),
    /** Signed, time-limited URL. Fetch the asset again for a fresh one after `urlExpiresAt`. */
    url: z.string(),
    urlExpiresAt: z.string(),
    /** Optional compact thumbnail / video poster signed URL (expires with `urlExpiresAt`). */
    thumbnailUrl: z.string().optional(),
    bytes: z.number().int().nonnegative(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    durationSec: z.number().positive().optional(),
    source: z.enum(ASSET_SOURCES),
    prompt: z.string().optional(),
    modelId: z.string().optional(),
    jobId: z.string().optional(),
    /** Lineage: the assets this one was made from. */
    parentAssetIds: z.array(z.string()).default([]),
    /** Set when an agent (an API key or connected app) had it generated, or uploaded it as a video it made; left out for the images and audio it uploads to work from. */
    agentMade: z.literal(true).optional(),
    createdAt: z.string(),
});
export type Asset = z.infer<typeof assetSchema>;

/** GET /v1/assets/:id and POST /v1/assets */
export const assetResponseSchema = z.object({ asset: assetSchema });

export const assetListSchema = z.object({
    assets: z.array(assetSchema),
    /** Pass as `?cursor=` for the next page; null on the last page. */
    nextCursor: z.string().nullable(),
});
export type AssetList = z.infer<typeof assetListSchema>;
