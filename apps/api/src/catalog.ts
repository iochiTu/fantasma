import { modelCatalogEntrySchema, type ModelCatalogEntry } from "@fantasmai/contracts";
import {
    CHAT_PRESETS, createMockAdapter, createMockChatProvider, createOpenAICompatibleProvider, createProviderAdapter, providerConfigsFromEnv,
    type ChatProvider, type FetchLike, type ProviderAdapter,
} from "@fantasmai/model-gateway";

/** A catalog entry plus what only the server needs: the provider's own model id. */
export type CatalogModel = ModelCatalogEntry & {
    providerModel: string;
    kind: "image" | "video" | "audio" | "text";
    /** Text: the most tokens one reply may have (also what a request holds credits for). */
    maxOutputTokens?: number;
};

/**
 * Launch catalog. Credit prices are placeholders until pricing is decided (PLAN.md §10); they assume
 * 1 credit ≈ US$0.01 with margin over current third-party prices.
 */
const MODELS: (Omit<CatalogModel, "enabled" | "provider" | "providerModel"> & { kind: "image" | "video" | "audio"; routes: Route[] })[] = [
    {
        id: "flux-2-pro",
        routes: [{ provider: "bfl", providerModel: "flux-2-pro" }],
        kind: "image",
        displayName: "FLUX.2 Pro",
        capabilities: ["text_to_image", "image_edit_multi_ref"],
        tier: "quality",
        aspectRatios: ["1:1", "16:9", "9:16"],
        maxReferenceImages: 8,
        pricing: { unit: "image", credits: 8 },
    },
    {
        id: "minimax-h3-image",
        routes: [{ provider: "compshare-image", providerModel: "MiniMax-H3-Image" }],
        kind: "image",
        displayName: "MiniMax H3 Image",
        capabilities: ["text_to_image", "image_edit_multi_ref"],
        tier: "fast",
        aspectRatios: ["1:1", "16:9", "9:16"],
        maxReferenceImages: 10,
        pricing: { unit: "image", credits: 5 },
    },
    {
        id: "minimax-h3",
        routes: [{ provider: "minimax", providerModel: "MiniMax-H3" }, { provider: "compshare", providerModel: "MiniMax-H3" }],
        kind: "video",
        displayName: "MiniMax H3",
        capabilities: ["text_to_video", "image_to_video_first", "image_to_video_first_last", "reference_to_video"],
        tier: "quality",
        durationsSec: [4, 6, 8, 10, 15],
        resolutions: ["768p", "2k"],
        aspectRatios: ["16:9", "9:16", "1:1"],
        maxReferenceImages: 9,
        pricing: { unit: "second", creditsByResolution: { "768p": 12, "2k": 20 } },
    },
    {
        // Story voice lines. MiniMax charges about US$0.10 per 1,000 characters.
        id: "minimax-speech",
        routes: [{ provider: "minimax-speech", providerModel: "speech-2.8-hd" }],
        kind: "audio",
        displayName: "MiniMax Speech",
        capabilities: ["text_to_speech"],
        tier: "quality",
        pricing: { unit: "character", creditsPer1k: 15 },
    },
];

/** Which provider and model serve a text model, and its price. Set from the environment (textModelsFromEnv). */
export type TextModelSetting = { provider: string; providerModel: string; inputPer1M: number; outputPer1M: number };

/**
 * Text models, served through any OpenAI-compatible provider (OpenRouter by default). Clients see these
 * ids, never the provider's model, so the model behind a tier can change without a client update.
 */
const TEXT_MODELS = [
    { id: "text-fast", displayName: "Fast text", tier: "fast", maxOutputTokens: 8_192, setting: "TEXT_FAST", fallback: { provider: "openrouter", providerModel: "anthropic/claude-haiku-5.5", inputPer1M: 15, outputPer1M: 75 } },
    { id: "text-quality", displayName: "Quality text", tier: "quality", maxOutputTokens: 16_000, setting: "TEXT_QUALITY", fallback: { provider: "openrouter", providerModel: "anthropic/claude-sonnet-5.5", inputPer1M: 300, outputPer1M: 1_500 } },
] as const;

export type TextModelId = (typeof TEXT_MODELS)[number]["id"];
export const DEFAULT_TEXT_MODELS: Record<TextModelId, TextModelSetting> = Object.fromEntries(TEXT_MODELS.map((model) => [model.id, model.fallback])) as Record<TextModelId, TextModelSetting>;

/** One provider that can serve a catalog model, and the provider's own id for it. */
export type Route = { provider: string; providerModel: string };

export type Catalog = {
    models: CatalogModel[];
    get(id: string): CatalogModel | undefined;
    /** The provider's model id for a catalog model on a given provider (a task keeps the provider it was given). */
    providerModel(modelId: string, provider: string): string | undefined;
    adapter(provider: string): ProviderAdapter | undefined;
    chat(provider: string): ChatProvider | undefined;
    /** What clients see: no provider model ids. */
    publicEntries(): ModelCatalogEntry[];
};

/**
 * A model is enabled only when an adapter can run it, so nothing is offered that can't run. Each media model
 * is served by the first of its routes (settings may replace them: routesFromEnv) whose provider is set up.
 */
export function createCatalog(
    adapters: Partial<Record<string, ProviderAdapter>>,
    { chat = {}, textModels = DEFAULT_TEXT_MODELS, routes = {} }: {
        chat?: Partial<Record<string, ChatProvider>>;
        textModels?: Record<TextModelId, TextModelSetting>;
        routes?: Partial<Record<string, Route[]>>;
    } = {},
): Catalog {
    const routesOf = new Map(MODELS.map((model) => [model.id, routes[model.id] ?? model.routes]));
    const media = MODELS.map(({ routes: _routes, ...model }): CatalogModel => {
        const route = routesOf.get(model.id)!.find(({ provider }) => adapters[provider]?.kinds.includes(model.kind));
        const fallback = routesOf.get(model.id)![0];
        return { ...model, ...(route ?? fallback), enabled: Boolean(route) };
    });
    const text = TEXT_MODELS.map(({ id, displayName, tier, maxOutputTokens }): CatalogModel => {
        const { provider, providerModel, inputPer1M, outputPer1M } = textModels[id];
        return {
            id, displayName, tier, maxOutputTokens, provider, providerModel, kind: "text", capabilities: ["llm"],
            pricing: { unit: "token", inputPer1M, outputPer1M }, enabled: Boolean(chat[provider]),
        };
    });
    const models = [...media, ...text];
    for (const { providerModel: _providerModel, kind: _kind, maxOutputTokens: _max, ...entry } of models) modelCatalogEntrySchema.parse(entry);
    return {
        models,
        get: (id) => models.find((model) => model.id === id),
        providerModel: (modelId, provider) => routesOf.get(modelId)?.find((route) => route.provider === provider)?.providerModel
            ?? models.find((model) => model.id === modelId && model.provider === provider)?.providerModel,
        adapter: (provider) => adapters[provider],
        chat: (provider) => chat[provider],
        publicEntries: () => models.map(({ providerModel: _providerModel, kind: _kind, maxOutputTokens: _max, ...entry }) => entry),
    };
}

/** "openrouter:anthropic/claude-haiku-5.5" → provider and model. */
function parseModelRef(value: string | undefined): { provider: string; providerModel: string } | undefined {
    const match = /^([a-z0-9-]+):(.+)$/.exec(value?.trim() ?? "");
    return match ? { provider: match[1], providerModel: match[2] } : undefined;
}

/** "15,75" → credits per million input and output tokens. */
function parsePrice(value: string | undefined): { inputPer1M: number; outputPer1M: number } | undefined {
    const [input, output] = (value ?? "").split(",").map(Number);
    return input > 0 && output > 0 ? { inputPer1M: input, outputPer1M: output } : undefined;
}

/**
 * Which provider and model serve each text tier: TEXT_FAST_MODEL / TEXT_QUALITY_MODEL as
 * "provider:model" (e.g. "openrouter:openai/gpt-5.6-luna"), priced by TEXT_FAST_CREDITS /
 * TEXT_QUALITY_CREDITS as "input,output" credits per million tokens.
 */
export function textModelsFromEnv(env: NodeJS.ProcessEnv): Record<TextModelId, TextModelSetting> {
    return Object.fromEntries(TEXT_MODELS.map(({ id, setting, fallback }) => {
        const model = env[`${setting}_MODEL`];
        const ref = parseModelRef(model);
        if (model && !ref) throw new Error(`[api] ${setting}_MODEL must look like "openrouter:anthropic/claude-haiku-5.5".`);
        // A different model needs its own price: the default one only fits the default model.
        const isDefault = !ref || (ref.provider === fallback.provider && ref.providerModel === fallback.providerModel);
        const price = parsePrice(env[`${setting}_CREDITS`]) ?? (isDefault ? fallback : undefined);
        if (!price) throw new Error(`[api] Set ${setting}_CREDITS ("input,output" credits per million tokens) for ${model}.`);
        return [id, { ...(ref ?? fallback), ...price }];
    })) as Record<TextModelId, TextModelSetting>;
}

/**
 * OpenAI-compatible text providers from the environment: OPENROUTER_API_KEY, OPENAI_API_KEY, and any
 * other service that speaks Chat Completions through OPENAI_COMPATIBLE_BASE_URL (+ _API_KEY), named
 * "compatible". In development, a provider without a key that a text model needs answers from the
 * local mock; set MOCK_PROVIDERS=0 to turn that off.
 */
export function chatProvidersFromEnv(
    env: NodeJS.ProcessEnv,
    textModels: Record<TextModelId, TextModelSetting>,
    { fetch = globalThis.fetch, log = console.log }: { fetch?: FetchLike; log?: (message: string) => void } = {},
): Record<string, ChatProvider> {
    const providers: Record<string, ChatProvider> = {};
    if (env.OPENROUTER_API_KEY) {
        providers.openrouter = createOpenAICompatibleProvider({ provider: "openrouter", ...CHAT_PRESETS.openrouter, baseUrl: env.OPENROUTER_BASE_URL || CHAT_PRESETS.openrouter.baseUrl, apiKey: env.OPENROUTER_API_KEY, fetch });
    }
    if (env.OPENAI_API_KEY) {
        providers.openai = createOpenAICompatibleProvider({ provider: "openai", ...CHAT_PRESETS.openai, baseUrl: env.OPENAI_BASE_URL || CHAT_PRESETS.openai.baseUrl, apiKey: env.OPENAI_API_KEY, fetch });
    }
    if (env.OPENAI_COMPATIBLE_BASE_URL) {
        providers.compatible = createOpenAICompatibleProvider({ provider: "compatible", baseUrl: env.OPENAI_COMPATIBLE_BASE_URL, apiKey: env.OPENAI_COMPATIBLE_API_KEY ?? "", fetch });
    }
    const allowMock = env.NODE_ENV !== "production" && env.MOCK_PROVIDERS !== "0";
    for (const { provider } of Object.values(textModels)) {
        if (!providers[provider] && allowMock) providers[provider] = createMockChatProvider({ provider });
    }
    for (const [id, { provider, providerModel }] of Object.entries(textModels)) {
        log(`[api] ${id}: ${providers[provider] ? `${provider} ${providers[provider].mode === "mock" ? "(mock)" : providerModel}` : `off (no ${provider} key)`}`);
    }
    return providers;
}

/**
 * Media providers from the environment (gateway `providerConfigsFromEnv`): presets that only need a key
 * (BFL_API_KEY, MINIMAX_API_KEY, COMPSHARE_H3_API_KEY…) and any `PROVIDER_<NAME>="<protocol> <base URL>"`.
 * Without a BFL key, development falls back to the local image mock, and without any video or speech provider to
 * the local video or speech mock; set MOCK_PROVIDERS=0 to turn that off.
 */
export function adaptersFromEnv(env: NodeJS.ProcessEnv, { fetch = globalThis.fetch, log = console.log }: { fetch?: FetchLike; log?: (message: string) => void } = {}) {
    const allowMock = env.NODE_ENV !== "production" && env.MOCK_PROVIDERS !== "0";
    const adapters: Record<string, ProviderAdapter> = {};
    for (const config of providerConfigsFromEnv(env)) adapters[config.name] = createProviderAdapter(config, fetch);
    if (!adapters.bfl && allowMock) adapters.bfl = createMockAdapter({ provider: "bfl" });
    // Video: without any provider that serves video, minimax-h3's first route answers from a placeholder clip.
    if (allowMock && !Object.values(adapters).some((adapter) => adapter.mode !== "mock" && adapter.kinds.includes("video"))) {
        adapters.minimax = createMockAdapter({ provider: "minimax", kinds: ["video"] });
    }
    // Speech: likewise, minimax-speech answers with a beep per word.
    if (allowMock && !Object.values(adapters).some((adapter) => adapter.mode !== "mock" && adapter.kinds.includes("audio"))) {
        adapters["minimax-speech"] = createMockAdapter({ provider: "minimax-speech", kinds: ["audio"] });
    }
    for (const [name, adapter] of Object.entries(adapters)) log(`[api] provider ${name}: ${adapter.mode === "mock" ? "mock" : adapter.kinds.join(", ")}`);
    if (!Object.keys(adapters).length) log("[api] no image or video providers (set a provider key: deploy/fly/README.md)");
    return adapters;
}

/**
 * Which providers serve each media model, from `MODEL_<ID>` settings (the id uppercased, `-` as `_`):
 * "provider:model,provider:model", in order of preference, e.g.
 * MODEL_MINIMAX_H3="compshare:MiniMax-H3,minimax:MiniMax-H3". Models without a setting keep their built-in routes.
 */
export function routesFromEnv(env: NodeJS.ProcessEnv): Record<string, Route[]> {
    const routes: Record<string, Route[]> = {};
    for (const model of MODELS) {
        const name = `MODEL_${model.id.toUpperCase().replaceAll("-", "_")}`;
        const value = env[name]?.trim();
        if (!value) continue;
        routes[model.id] = value.split(",").map((item) => {
            const ref = parseModelRef(item);
            if (!ref) throw new Error(`[api] ${name} must look like "compshare:MiniMax-H3,minimax:MiniMax-H3".`);
            return ref;
        });
    }
    return routes;
}
