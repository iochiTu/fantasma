import { modelCatalogEntrySchema, type ModelCatalogEntry } from "@fantasmai/contracts";
import { createBflAdapter, createMinimaxAdapter, createMockAdapter, type FetchLike, type ProviderAdapter } from "@fantasmai/model-gateway";

/** A catalog entry plus what only the server needs: the provider's own model id. */
export type CatalogModel = ModelCatalogEntry & { providerModel: string; kind: "image" | "video" };

/**
 * Launch catalog. Credit prices are placeholders until pricing is decided (PLAN.md §10); they assume
 * 1 credit ≈ US$0.01 with margin over current third-party prices.
 */
const MODELS: Omit<CatalogModel, "enabled">[] = [
    {
        id: "flux-2-pro",
        providerModel: "flux-2-pro",
        kind: "image",
        displayName: "FLUX.2 Pro",
        provider: "bfl",
        capabilities: ["text_to_image", "image_edit_multi_ref"],
        tier: "quality",
        aspectRatios: ["1:1", "16:9", "9:16"],
        maxReferenceImages: 8,
        pricing: { unit: "image", credits: 8 },
    },
    {
        id: "minimax-h3",
        providerModel: "MiniMax-H3",
        kind: "video",
        displayName: "MiniMax H3",
        provider: "minimax",
        capabilities: ["text_to_video", "image_to_video_first", "image_to_video_first_last", "reference_to_video"],
        tier: "quality",
        durationsSec: [4, 6, 8, 10, 15],
        resolutions: ["768p", "2k"],
        aspectRatios: ["16:9", "9:16", "1:1"],
        maxReferenceImages: 9,
        pricing: { unit: "second", creditsByResolution: { "768p": 12, "2k": 20 } },
    },
];

export type Catalog = {
    models: CatalogModel[];
    get(id: string): CatalogModel | undefined;
    adapter(provider: string): ProviderAdapter | undefined;
    /** What clients see: no provider model ids. */
    publicEntries(): ModelCatalogEntry[];
};

/** A model is enabled only when an adapter can run it, so nothing is offered that can't run. */
export function createCatalog(adapters: Partial<Record<string, ProviderAdapter>>): Catalog {
    const models = MODELS.map((model) => {
        const adapter = adapters[model.provider];
        const enabled = Boolean(adapter?.kinds.includes(model.kind));
        modelCatalogEntrySchema.parse({ ...model, enabled });
        return { ...model, enabled };
    });
    return {
        models,
        get: (id) => models.find((model) => model.id === id),
        adapter: (provider) => adapters[provider],
        publicEntries: () => models.map(({ providerModel: _providerModel, kind: _kind, ...entry }) => entry),
    };
}

/**
 * Provider adapters from the environment. A provider runs live when its key is set. Without a key,
 * development falls back to the local mock where one exists (images only); set MOCK_PROVIDERS=0 to
 * turn that off.
 */
export function adaptersFromEnv(env: NodeJS.ProcessEnv, { fetch = globalThis.fetch, log = console.log }: { fetch?: FetchLike; log?: (message: string) => void } = {}) {
    const allowMock = env.NODE_ENV !== "production" && env.MOCK_PROVIDERS !== "0";
    const adapters: Record<string, ProviderAdapter> = {};
    if (env.BFL_API_KEY) adapters.bfl = createBflAdapter({ apiKey: env.BFL_API_KEY, baseUrl: env.BFL_BASE_URL || undefined, fetch });
    else if (allowMock) adapters.bfl = createMockAdapter({ provider: "bfl" });
    if (env.MINIMAX_API_KEY) adapters.minimax = createMinimaxAdapter({ apiKey: env.MINIMAX_API_KEY, baseUrl: env.MINIMAX_BASE_URL || undefined, fetch });
    for (const provider of ["bfl", "minimax"]) {
        const adapter = adapters[provider];
        log(`[api] ${provider}: ${adapter ? adapter.mode : "off (no API key)"}`);
    }
    return adapters;
}
