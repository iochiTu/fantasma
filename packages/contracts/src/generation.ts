import { z } from "zod";
import { assetSchema } from "./assets";
import { aspectRatioSchema, speechCredits, speechVoiceSchema, videoClipCredits, type ModelCapability, type ModelCatalogEntry } from "./catalog";
import { apiErrorCodeSchema } from "./errors";

export const GENERATION_STATUSES = ["queued", "running", "succeeded", "failed", "canceled"] as const;
export const generationStatusSchema = z.enum(GENERATION_STATUSES);
export type GenerationStatus = z.infer<typeof generationStatusSchema>;

/** Statuses after which a job never changes again. */
export function isFinishedStatus(status: GenerationStatus): boolean {
    return status === "succeeded" || status === "failed" || status === "canceled";
}

const assetIdSchema = z.string().min(1);

export const imageGenerationRequestSchema = z.object({
    kind: z.literal("image"),
    modelId: z.string().min(1),
    prompt: z.string().trim().min(1).max(4000),
    referenceAssetIds: z.array(assetIdSchema).max(10).default([]),
    aspectRatio: aspectRatioSchema.default("1:1"),
    count: z.number().int().min(1).max(4).default(1),
    seed: z.number().int().optional(),
    /** Send a push notification to the user's phones when the job finishes (the phone sets this for jobs worth waiting for). */
    notify: z.boolean().optional(),
    /**
     * false: the client keeps the result itself (the web app keeps its files in the browser). The file stays out of the
     * Library, the client deletes it once it has it, and the server removes it after a few days (temporaryFileTtlMs) if not.
     */
    keep: z.boolean().optional(),
});
export type ImageGenerationRequest = z.infer<typeof imageGenerationRequestSchema>;

export const videoGenerationRequestSchema = z.object({
    kind: z.literal("video"),
    modelId: z.string().min(1),
    prompt: z.string().trim().min(1).max(4000),
    firstFrameAssetId: assetIdSchema.optional(),
    lastFrameAssetId: assetIdSchema.optional(),
    referenceAssetIds: z.array(assetIdSchema).max(9).default([]),
    aspectRatio: aspectRatioSchema.default("16:9"),
    durationSec: z.number().int().positive().max(30),
    resolution: z.string().min(1),
    generateAudio: z.boolean().default(false),
    /** Send a push notification to the user's phones when the job finishes (the phone sets this for jobs worth waiting for). */
    notify: z.boolean().optional(),
    /**
     * false: the client keeps the result itself (the web app keeps its files in the browser). The file stays out of the
     * Library, the client deletes it once it has it, and the server removes it after a few days (temporaryFileTtlMs) if not.
     */
    keep: z.boolean().optional(),
}).refine((value) => !value.lastFrameAssetId || value.firstFrameAssetId, { message: "LAST_FRAME_NEEDS_FIRST_FRAME", path: ["lastFrameAssetId"] });
export type VideoGenerationRequest = z.infer<typeof videoGenerationRequestSchema>;

/** The most characters one speech request reads (about two minutes of speech). */
export const SPEECH_MAX_CHARS = 2000;

/** Speech: `text` read aloud in `voice`. The result is an audio asset. */
export const speechGenerationRequestSchema = z.object({
    kind: z.literal("audio"),
    modelId: z.string().min(1),
    text: z.string().trim().min(1).max(SPEECH_MAX_CHARS),
    voice: speechVoiceSchema,
    /** BCP-47 language of the text (e.g. "es", "pt-BR"); the provider reads it with that language's sounds. */
    language: z.string().min(2).max(20).optional(),
    notify: z.boolean().optional(),
    /**
     * false: the client keeps the result itself (the web app keeps its files in the browser). The file stays out of the
     * Library, the client deletes it once it has it, and the server removes it after a few days (temporaryFileTtlMs) if not.
     */
    keep: z.boolean().optional(),
});
export type SpeechGenerationRequest = z.infer<typeof speechGenerationRequestSchema>;

export const generationRequestSchema = z.union([imageGenerationRequestSchema, videoGenerationRequestSchema, speechGenerationRequestSchema]);
export type GenerationRequest = z.infer<typeof generationRequestSchema>;
export type GenerationRequestInput = z.input<typeof generationRequestSchema>;

/** Every asset a request reads (references and frames), in a stable order. Becomes the result's lineage. */
export function requestAssetIds(request: GenerationRequest): string[] {
    if (request.kind === "audio") return [];
    const ids = request.kind === "video"
        ? [request.firstFrameAssetId, request.lastFrameAssetId, ...request.referenceAssetIds]
        : request.referenceAssetIds;
    return [...new Set(ids.filter((id): id is string => Boolean(id)))];
}

/** The capability a request needs from its model. */
export function requiredCapability(request: GenerationRequest): ModelCapability {
    if (request.kind === "audio") return "text_to_speech";
    if (request.kind === "image") return request.referenceAssetIds.length ? "image_edit_multi_ref" : "text_to_image";
    if (request.referenceAssetIds.length) return "reference_to_video";
    if (request.lastFrameAssetId) return "image_to_video_first_last";
    if (request.firstFrameAssetId) return "image_to_video_first";
    return "text_to_video";
}

/**
 * Checks a request against what its model supports. Returns field → issue codes ("unsupported",
 * "too_many", "conflict"), empty when the request is fine. The API rejects with these as
 * VALIDATION_FAILED fields; clients can use the same check to disable options.
 */
export function requestIssues(entry: ModelCatalogEntry, request: GenerationRequest): Record<string, string[]> {
    const issues: Record<string, string[]> = {};
    const add = (field: string, code: string) => (issues[field] ??= []).push(code);
    if (request.kind === "audio") {
        if (!entry.capabilities.includes("text_to_speech")) add("modelId", "unsupported");
        return issues;
    }
    if (!entry.capabilities.includes(requiredCapability(request))) add(request.referenceAssetIds.length ? "referenceAssetIds" : "modelId", "unsupported");
    if (entry.aspectRatios && !entry.aspectRatios.includes(request.aspectRatio)) add("aspectRatio", "unsupported");
    if (entry.maxReferenceImages !== undefined && request.referenceAssetIds.length > entry.maxReferenceImages) add("referenceAssetIds", "too_many");
    if (request.kind === "video") {
        if (request.referenceAssetIds.length && request.firstFrameAssetId) add("referenceAssetIds", "conflict");
        if (entry.durationsSec && !entry.durationsSec.includes(request.durationSec)) add("durationSec", "unsupported");
        if (entry.resolutions && !entry.resolutions.includes(request.resolution)) add("resolution", "unsupported");
    }
    return issues;
}

/** Credits a request holds when accepted, or null when the model can't price it. */
export function estimateCredits(entry: ModelCatalogEntry, request: GenerationRequest): number | null {
    if (request.kind === "image") return entry.pricing.unit === "image" ? Math.ceil(entry.pricing.credits) * request.count : null;
    if (request.kind === "audio") return speechCredits(entry, request.text);
    return videoClipCredits(entry, request.durationSec, request.resolution);
}

/** A job makes images, a video clip, speech (kind "audio"), or (kind "render") a video joined from clips and stills (render.ts). */
export const JOB_KINDS = ["image", "video", "audio", "render"] as const;
export type JobKind = (typeof JOB_KINDS)[number];

export const generationJobSchema = z.object({
    id: z.string(),
    kind: z.enum(JOB_KINDS),
    status: generationStatusSchema,
    modelId: z.string(),
    prompt: z.string(),
    /** Credits held when the job was accepted; settled or returned when it ends. */
    heldCredits: z.number().int().nonnegative(),
    /** Credits actually charged, once the job has finished. Only outputs that succeeded are charged. */
    chargedCredits: z.number().int().nonnegative().optional(),
    /** Outputs requested and outputs finished (succeeded or failed) so far. */
    progress: z.object({ done: z.number().int().nonnegative(), total: z.number().int().positive() }),
    results: z.array(assetSchema).default([]),
    /** Lineage: assets this job was made from (references, first/last frames; a render's clips and music). */
    parentAssetIds: z.array(z.string()).default([]),
    /**
     * Renders only: where it runs. On `device` the user's own web app makes it and keeps the video in its Library, so a
     * finished job has no `results`.
     */
    render: z.object({ on: z.enum(["device", "server"]) }).optional(),
    /** The whole video (pv_…) it is a part of. */
    videoId: z.string().optional(),
    errorCode: apiErrorCodeSchema.optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
    finishedAt: z.string().optional(),
});
export type GenerationJob = z.infer<typeof generationJobSchema>;

export const generationJobResponseSchema = z.object({ job: generationJobSchema });
export const generationJobListSchema = z.object({ jobs: z.array(generationJobSchema) });
