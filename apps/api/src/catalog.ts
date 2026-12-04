import { modelCatalogEntrySchema, type ModelCatalogEntry } from "@fantasmai/contracts";

/**
 * Launch catalog. Credit prices are placeholders until pricing is decided (PLAN.md §10); they assume
 * 1 credit ≈ US$0.01 with margin over current third-party prices. A model is enabled only when the
 * server has its provider key, so nothing is offered that can't run.
 */
export function loadCatalog(env: NodeJS.ProcessEnv = process.env): ModelCatalogEntry[] {
    return [
        {
            id: "flux-2-pro",
            displayName: "FLUX.2 Pro",
            provider: "bfl",
            capabilities: ["text_to_image", "image_edit_multi_ref"],
            tier: "quality",
            aspectRatios: ["1:1", "16:9", "9:16"],
            maxReferenceImages: 8,
            pricing: { unit: "image", credits: 8 },
            enabled: Boolean(env.BFL_API_KEY),
        },
        {
            id: "minimax-h3",
            displayName: "MiniMax H3",
            provider: "minimax",
            capabilities: ["text_to_video", "image_to_video_first", "image_to_video_first_last", "reference_to_video"],
            tier: "quality",
            durationsSec: [4, 6, 8, 10, 15],
            resolutions: ["768p", "2k"],
            aspectRatios: ["16:9", "9:16", "1:1"],
            maxReferenceImages: 5,
            pricing: { unit: "second", creditsByResolution: { "768p": 12, "2k": 20 } },
            enabled: Boolean(env.MINIMAX_API_KEY),
        },
    ].map((entry) => modelCatalogEntrySchema.parse(entry));
}
