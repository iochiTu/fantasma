import { z } from "zod";

/** What a model can do. Video capabilities follow how the pipeline uses them, not provider naming. */
export const MODEL_CAPABILITIES = [
    "text_to_image",
    "image_edit_multi_ref",
    "text_to_video",
    "image_to_video_first",
    "image_to_video_first_last",
    "reference_to_video",
    "text_to_speech",
    "llm",
] as const;
export const modelCapabilitySchema = z.enum(MODEL_CAPABILITIES);
export type ModelCapability = z.infer<typeof modelCapabilitySchema>;

/** Users pick a tier; the catalog decides which model serves it. */
export const modelTierSchema = z.enum(["fast", "quality"]);
export type ModelTier = z.infer<typeof modelTierSchema>;

export const aspectRatioSchema = z.enum(["16:9", "9:16", "1:1"]);
export type AspectRatio = z.infer<typeof aspectRatioSchema>;

/** Translation key under story:aspect for each ratio (":" can't appear in i18next keys). */
export const ASPECT_RATIO_KEYS = { "16:9": "landscape", "9:16": "portrait", "1:1": "square" } as const satisfies Record<AspectRatio, string>;

export const pricingSchema = z.discriminatedUnion("unit", [
    z.object({ unit: z.literal("image"), credits: z.number().positive() }),
    z.object({ unit: z.literal("megapixel"), credits: z.number().positive() }),
    /** Video: credits per second, keyed by resolution (e.g. "768p", "2k"). */
    z.object({ unit: z.literal("second"), creditsByResolution: z.record(z.number().positive()) }),
    z.object({ unit: z.literal("character"), creditsPer1k: z.number().positive() }),
    /** Text: credits per million input (prompt) and output (completion) tokens. */
    z.object({ unit: z.literal("token"), inputPer1M: z.number().positive(), outputPer1M: z.number().positive() }),
]);
export type Pricing = z.infer<typeof pricingSchema>;

export const modelCatalogEntrySchema = z.object({
    /** Stable id clients send, e.g. "flux-2-pro". Never a provider URL or key. */
    id: z.string().regex(/^[a-z0-9][a-z0-9.-]*$/),
    displayName: z.string(),
    provider: z.string(),
    capabilities: z.array(modelCapabilitySchema).min(1),
    tier: modelTierSchema,
    durationsSec: z.array(z.number().positive()).optional(),
    resolutions: z.array(z.string()).optional(),
    aspectRatios: z.array(aspectRatioSchema).optional(),
    maxReferenceImages: z.number().int().nonnegative().optional(),
    pricing: pricingSchema,
    enabled: z.boolean(),
});
export type ModelCatalogEntry = z.infer<typeof modelCatalogEntrySchema>;

/** GET /v1/models */
export const modelListSchema = z.object({ models: z.array(modelCatalogEntrySchema) });

/** Credits for one video clip, or null if the model doesn't price that resolution. */
export function videoClipCredits(entry: ModelCatalogEntry, seconds: number, resolution: string): number | null {
    if (entry.pricing.unit !== "second") return null;
    const rate = entry.pricing.creditsByResolution[resolution];
    return rate === undefined ? null : Math.ceil(rate * seconds);
}

/**
 * Voices for text-to-speech. Each speech protocol maps these ids to voices of its own (gateway MINIMAX_VOICES), so
 * a story keeps its voice whichever provider reads it. Every voice reads every language the provider supports.
 */
export const SPEECH_VOICES = ["calm-woman", "wise-woman", "friendly-man", "deep-man", "patient-man"] as const;
export const speechVoiceSchema = z.enum(SPEECH_VOICES);
export type SpeechVoice = z.infer<typeof speechVoiceSchema>;
/** The voice a story reads its lines in until the user picks one. */
export const DEFAULT_SPEECH_VOICE: SpeechVoice = "calm-woman";

/** Credits for reading `text` aloud: per started character, rounded up, at least 1. Null if the model isn't priced per character. */
export function speechCredits(entry: Pick<ModelCatalogEntry, "pricing">, text: string): number | null {
    if (entry.pricing.unit !== "character") return null;
    return Math.max(1, Math.ceil((text.length * entry.pricing.creditsPer1k) / 1000));
}

/**
 * Credits for one text request, from the provider's token counts. Rounded up, and at least 1, because the
 * ledger counts whole credits. Null if the model isn't priced per token.
 */
export function textCredits(entry: Pick<ModelCatalogEntry, "pricing">, usage: { promptTokens: number; completionTokens: number }): number | null {
    if (entry.pricing.unit !== "token") return null;
    const { inputPer1M, outputPer1M } = entry.pricing;
    return Math.max(1, Math.ceil((usage.promptTokens * inputPer1M + usage.completionTokens * outputPer1M) / 1_000_000));
}
