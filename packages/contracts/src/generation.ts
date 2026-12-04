import { z } from "zod";
import { aspectRatioSchema } from "./catalog";

export const GENERATION_STATUSES = ["queued", "running", "succeeded", "failed", "canceled"] as const;
export const generationStatusSchema = z.enum(GENERATION_STATUSES);
export type GenerationStatus = z.infer<typeof generationStatusSchema>;

const assetIdSchema = z.string().min(1);

export const imageGenerationRequestSchema = z.object({
    kind: z.literal("image"),
    modelId: z.string().min(1),
    prompt: z.string().trim().min(1).max(4000),
    referenceAssetIds: z.array(assetIdSchema).max(10).default([]),
    aspectRatio: aspectRatioSchema.default("1:1"),
    count: z.number().int().min(1).max(4).default(1),
    seed: z.number().int().optional(),
});

export const videoGenerationRequestSchema = z.object({
    kind: z.literal("video"),
    modelId: z.string().min(1),
    prompt: z.string().trim().min(1).max(4000),
    firstFrameAssetId: assetIdSchema.optional(),
    lastFrameAssetId: assetIdSchema.optional(),
    referenceAssetIds: z.array(assetIdSchema).max(5).default([]),
    aspectRatio: aspectRatioSchema.default("16:9"),
    durationSec: z.number().positive().max(30),
    resolution: z.string().min(1),
    generateAudio: z.boolean().default(false),
}).refine((value) => !value.lastFrameAssetId || value.firstFrameAssetId, { message: "LAST_FRAME_NEEDS_FIRST_FRAME", path: ["lastFrameAssetId"] });

export const generationRequestSchema = z.union([imageGenerationRequestSchema, videoGenerationRequestSchema]);
export type GenerationRequest = z.infer<typeof generationRequestSchema>;

export const generationJobSchema = z.object({
    id: z.string(),
    kind: z.enum(["image", "video"]),
    status: generationStatusSchema,
    modelId: z.string(),
    /** Credits held when the job was accepted; settled or refunded when it ends. */
    heldCredits: z.number().int().nonnegative(),
    chargedCredits: z.number().int().nonnegative().optional(),
    resultAssetIds: z.array(z.string()).default([]),
    /** Lineage: assets this job was made from (references, first/last frames). */
    parentAssetIds: z.array(z.string()).default([]),
    errorCode: z.string().optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
});
export type GenerationJob = z.infer<typeof generationJobSchema>;
