import { logger } from "./log";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
    aspectRatioSchema, modelCapabilitySchema, modelCatalogEntrySchema, modelTierSchema, pricingSchema, type ModelCapability, type ModelCatalogEntry,
} from "@fantasmai/contracts";
import { z } from "zod";
import {
    CHAT_PRESETS, createMockAdapter, createMockChatProvider, createOpenAICompatibleProvider, createProviderAdapter, knownProviders, providerConfigsFromEnv,
    type ChatProvider, type FetchLike, type KnownProvider, type ProviderAdapter,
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
/** A media model before its provider is chosen: what it is, its price, and the routes that may serve it. */
export type MediaModel = Omit<CatalogModel, "enabled" | "provider" | "providerModel" | "maxOutputTokens"> & { kind: "image" | "video" | "audio"; routes: Route[] };

const MODELS: MediaModel[] = [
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
    {
        // Reads Chinese, English, Japanese, Spanish and Arabic, but no Portuguese. MiniMax reads the lines when both are set up.
        id: "indextts-2.5",
        routes: [{ provider: "compshare-speech", providerModel: "indextts2.5" }],
        kind: "audio",
        displayName: "IndexTTS 2.5",
        capabilities: ["text_to_speech"],
        tier: "fast",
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

/**
 * One provider that can serve a catalog model, the provider's own id for it, and any extra request fields that model
 * needs there (`params`, laid over the protocol's own by protocols that send JSON: openai-image, fal).
 */
export type Route = { provider: string; providerModel: string; params?: Record<string, unknown> };

/** How long a read of what staff set in the admin portal (models turned off, provider keys and order) stays current. */
const DISABLED_MODELS_TTL_MS = 5_000;

export type Catalog = {
    models: CatalogModel[];
    /** Whether the settings make this model available: only those can be turned off and on again by staff. */
    configured(id: string): boolean;
    /**
     * Applies what staff set in the admin portal: the models they turned off (disabled_models) to `enabled`, and the provider
     * keys and order they saved (provider-settings.ts) to the providers and routes. Reads the database at most every few
     * seconds, so other API machines catch up quickly; `force` reads it now (after a change here).
     */
    refresh(options?: { force?: boolean }): Promise<void>;
    get(id: string): CatalogModel | undefined;
    /** The provider's model id for a catalog model on a given provider (a task keeps the provider it was given). */
    providerModel(modelId: string, provider: string): string | undefined;
    /** The route that serves a catalog model on a given provider, with its params (now, or else as settings give it). */
    route(modelId: string, provider: string): Route | undefined;
    /** A media model's providers now, in order: the admin portal's when staff set them (routesFromPortal), else settings'. */
    routes(modelId: string): Route[];
    /** A media model's providers as settings give them (MODEL_<ID>, CATALOG_MODELS or built in), whatever the portal says. */
    settingsRoutes(modelId: string): Route[];
    /** Whether staff set this media model's providers in the admin portal. */
    routesFromPortal(modelId: string): boolean;
    /**
     * The routes that can serve a media model now, in order of preference: those whose provider is set up for its kind.
     * The first is the one new jobs go to; a task its provider can't serve moves down the list (JobRunner.failOver).
     */
    servingRoutes(modelId: string): Route[];
    adapter(provider: string): ProviderAdapter | undefined;
    /** Every media provider set up now, with settings' keys and the admin portal's. */
    adapters(): Partial<Record<string, ProviderAdapter>>;
    chat(provider: string): ChatProvider | undefined;
    /** What clients see: no provider model ids. */
    publicEntries(): ModelCatalogEntry[];
};

/** What the admin portal saved (provider-settings.ts): keys by setting name, and models' providers in order. */
export type PortalProviders = { keys: Record<string, string>; routes: Partial<Record<string, { provider: string; providerModel: string }[]>> };

const fingerprint = (keys: Record<string, string>) => createHash("sha256").update(JSON.stringify(Object.entries(keys).sort(([a], [b]) => a.localeCompare(b)))).digest("hex");

/**
 * A model is enabled only when an adapter can run it, so nothing is offered that can't run. Each media model
 * is served by the first of its routes (settings may replace them: routesFromEnv; the admin portal may replace those)
 * whose provider is set up.
 */
export function createCatalog(
    initialAdapters: Partial<Record<string, ProviderAdapter>>,
    { disabled, chat = {}, textModels = DEFAULT_TEXT_MODELS, routes = {}, models: defined = [], portal, adaptersFor, log = logger }: {
        disabled?: () => Promise<Set<string>>;
        chat?: Partial<Record<string, ChatProvider>>;
        textModels?: Record<TextModelId, TextModelSetting>;
        routes?: Partial<Record<string, Route[]>>;
        /** Media models from settings (modelDefinitionsFromEnv): new ones, or built-in ones redefined (same id). */
        models?: MediaModel[];
        /** What staff saved in the admin portal, read with `disabled`. */
        portal?: () => Promise<PortalProviders>;
        /** The media providers settings define, with these keys (setting name → key) laid over settings' own. */
        adaptersFor?: (keys: Record<string, string>) => Partial<Record<string, ProviderAdapter>>;
        log?: Pick<Console, "error">;
    } = {},
): Catalog {
    const mediaModels = mediaCatalog(defined);
    // A route named in settings or the portal keeps the params a definition gave the same provider and model.
    const withParams = (model: MediaModel, list: { provider: string; providerModel: string; params?: Record<string, unknown> }[]): Route[] => list.map((route) => ({
        ...model.routes.find((own) => own.provider === route.provider && own.providerModel === route.providerModel), ...route,
    }));
    const fromSettings = new Map(mediaModels.map((model) => [model.id, routes[model.id] ? withParams(model, routes[model.id]!) : model.routes]));
    let adapters = initialAdapters;
    let keysSeen = fingerprint({});
    let chosen: PortalProviders["routes"] = {};
    let routesOf = new Map<string, Route[]>();
    let servingOf = new Map<string, Route[]>();
    let available = new Set<string>();
    let off = new Set<string>();

    const media = mediaModels.map(({ routes: own, ...model }): CatalogModel => ({ ...model, provider: own[0].provider, providerModel: own[0].providerModel, enabled: false }));
    const text = TEXT_MODELS.map(({ id, displayName, tier, maxOutputTokens }): CatalogModel => {
        const { provider, providerModel, inputPer1M, outputPer1M } = textModels[id];
        return {
            id, displayName, tier, maxOutputTokens, provider, providerModel, kind: "text", capabilities: ["llm"],
            pricing: { unit: "token", inputPer1M, outputPer1M }, enabled: Boolean(chat[provider]),
        };
    });
    const models = [...media, ...text];

    /** Works out each media model's routes, those that can serve it now and the provider new jobs go to, then `enabled`. */
    const arrange = () => {
        routesOf = new Map(mediaModels.map((model) => {
            const picked = chosen[model.id];
            return [model.id, picked?.length ? withParams(model, picked) : fromSettings.get(model.id)!];
        }));
        servingOf = new Map(mediaModels.map((model) => [model.id, routesOf.get(model.id)!.filter(({ provider }) => Boolean(adapters[provider]?.kinds.includes(model.kind)))]));
        available = new Set(text.filter((model) => chat[model.provider]).map((model) => model.id));
        for (const model of media) {
            const [route] = servingOf.get(model.id)!;
            const { provider, providerModel } = route ?? routesOf.get(model.id)![0];
            Object.assign(model, { provider, providerModel });
            if (route) available.add(model.id);
        }
        for (const model of models) model.enabled = available.has(model.id) && !off.has(model.id);
    };
    arrange();
    for (const { providerModel: _providerModel, kind: _kind, maxOutputTokens: _max, ...entry } of models) modelCatalogEntrySchema.parse(entry);

    let readAt = -Infinity;
    let reading: Promise<void> | undefined;
    const read = async () => {
        const [turnedOff, saved] = await Promise.all([disabled?.() ?? new Set<string>(), portal?.()]);
        off = turnedOff;
        if (saved) {
            const seen = fingerprint(saved.keys);
            if (adaptersFor && seen !== keysSeen) {
                keysSeen = seen;
                try {
                    adapters = adaptersFor(saved.keys);
                } catch (error) {
                    log.error("[api] the providers with the admin portal's keys could not be set up; the ones before stay", error);
                }
            }
            chosen = saved.routes;
        }
        arrange();
        readAt = Date.now();
    };
    const routeOn = (modelId: string, provider: string) => routesOf.get(modelId)?.find((route) => route.provider === provider)
        ?? fromSettings.get(modelId)?.find((route) => route.provider === provider);
    return {
        models,
        configured: (id) => available.has(id),
        async refresh({ force = false } = {}) {
            if (!disabled && !portal) return;
            if (force) return read();
            if (Date.now() - readAt < DISABLED_MODELS_TTL_MS) return;
            reading ??= read().finally(() => { reading = undefined; });
            return reading;
        },
        get: (id) => models.find((model) => model.id === id),
        providerModel: (modelId, provider) => routeOn(modelId, provider)?.providerModel
            ?? models.find((model) => model.id === modelId && model.provider === provider)?.providerModel,
        route: routeOn,
        routes: (modelId) => routesOf.get(modelId) ?? [],
        settingsRoutes: (modelId) => fromSettings.get(modelId) ?? [],
        routesFromPortal: (modelId) => Boolean(chosen[modelId]?.length && fromSettings.has(modelId)),
        servingRoutes: (modelId) => servingOf.get(modelId) ?? [],
        adapter: (provider) => adapters[provider],
        adapters: () => adapters,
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
    { fetch = globalThis.fetch, log = logger.info }: { fetch?: FetchLike; log?: (message: string) => void } = {},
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
export function adaptersFromEnv(env: NodeJS.ProcessEnv, { fetch = globalThis.fetch, log = logger.info }: { fetch?: FetchLike; log?: (message: string) => void } = {}) {
    const allowMock = env.NODE_ENV !== "production" && env.MOCK_PROVIDERS !== "0";
    const adapters: Record<string, ProviderAdapter> = {};
    // A PROVIDER_<NAME> without its key is off until one is set here or saved in the admin portal.
    for (const config of providerConfigsFromEnv(env, { missingKeys: "skip" })) adapters[config.name] = createProviderAdapter(config, fetch);
    for (const { name, keyName } of knownProviders(env)) {
        if (keyName.startsWith("PROVIDER_") && !adapters[name]) log(`[api] provider ${name}: no key (set ${keyName}, or save one in the admin portal)`);
    }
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

/** A media provider settings define, and whether they hold its key. */
export type ProviderSlot = Omit<KnownProvider, "protocol"> & { protocol: string; keyInSettings: boolean };

/**
 * The media providers settings define (presets and PROVIDER_<NAME>), and how to set them up again with keys from the admin
 * portal laid over settings' (provider-settings.ts): what the catalog calls when staff save or remove a key.
 */
export type ProviderSetup = {
    known: ProviderSlot[];
    adaptersFor(keys: Record<string, string>): Partial<Record<string, ProviderAdapter>>;
};

export function providerSetupFromEnv(env: NodeJS.ProcessEnv, { fetch = globalThis.fetch, log = logger.info }: { fetch?: FetchLike; log?: (message: string) => void } = {}): ProviderSetup {
    const known = knownProviders(env).map((provider) => ({ ...provider, keyInSettings: Boolean(env[provider.keyName]) }));
    const keyNames = new Set(known.map((provider) => provider.keyName));
    return {
        known,
        adaptersFor(keys) {
            // Only keys: a saved name can never define a provider or change another setting.
            const allowed = Object.fromEntries(Object.entries(keys).filter(([name, key]) => keyNames.has(name) && key));
            const lines: string[] = [];
            const adapters = adaptersFromEnv({ ...env, ...allowed }, { fetch, log: (line) => lines.push(line) });
            log(`[api] providers set up again with the admin portal's keys: ${Object.entries(adapters).map(([name, adapter]) => `${name}${adapter?.mode === "mock" ? " (mock)" : ""}`).join(", ") || "none"}`);
            return adapters;
        },
    };
}

/**
 * Which providers serve each media model, from `MODEL_<ID>` settings (the id uppercased, `-` and `.` as `_`):
 * "provider:model,provider:model", in order of preference, e.g.
 * MODEL_MINIMAX_H3="compshare:MiniMax-H3,minimax:MiniMax-H3". Models without a setting keep their built-in routes.
 */
export function routesFromEnv(env: NodeJS.ProcessEnv, defined: MediaModel[] = []): Record<string, Route[]> {
    const routes: Record<string, Route[]> = {};
    for (const model of mediaCatalog(defined)) {
        const name = `MODEL_${model.id.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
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

/** The built-in media models with settings' definitions laid over them: a definition with a built-in id replaces it. */
function mediaCatalog(defined: MediaModel[]): MediaModel[] {
    const byId = new Map(defined.map((model) => [model.id, model]));
    return [...MODELS.map((model) => byId.get(model.id) ?? model), ...defined.filter((model) => !MODELS.some(({ id }) => id === model.id))];
}

const KIND_CAPABILITIES: Record<MediaModel["kind"], readonly ModelCapability[]> = {
    image: ["text_to_image", "image_edit_multi_ref"],
    video: ["text_to_video", "image_to_video_first", "image_to_video_first_last", "reference_to_video"],
    audio: ["text_to_speech"],
};
const KIND_PRICING = { image: "image", video: "second", audio: "character" } as const;

const routeSettingSchema = z.union([
    z.string().regex(/^[a-z0-9-]+:.+$/, 'a route looks like "provider:model"'),
    z.object({ provider: z.string().regex(/^[a-z0-9-]+$/), model: z.string().min(1), params: z.record(z.unknown()).optional() }).strict(),
]);

/** One model in CATALOG_MODELS. Text models aren't defined here: they are TEXT_FAST_* / TEXT_QUALITY_*. */
export const modelDefinitionSchema = z.object({
    id: modelCatalogEntrySchema.shape.id,
    kind: z.enum(["image", "video", "audio"]),
    displayName: z.string().min(1),
    capabilities: z.array(modelCapabilitySchema).min(1),
    tier: modelTierSchema,
    durationsSec: z.array(z.number().positive()).min(1).optional(),
    resolutions: z.array(z.string().min(1)).min(1).optional(),
    aspectRatios: z.array(aspectRatioSchema).min(1).optional(),
    maxReferenceImages: z.number().int().nonnegative().optional(),
    pricing: pricingSchema,
    /** In order of preference: "provider:model", or {provider, model, params} for a model that needs extra fields. */
    routes: z.array(routeSettingSchema).min(1),
}).strict().superRefine((model, context) => {
    const issue = (path: string, message: string) => context.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
    const wrong = model.capabilities.filter((capability) => !KIND_CAPABILITIES[model.kind].includes(capability));
    if (wrong.length) issue("capabilities", `${wrong.join(", ")} can't be a${model.kind === "image" ? "n" : ""} ${model.kind} model's (use ${KIND_CAPABILITIES[model.kind].join(", ")})`);
    if (model.pricing.unit !== KIND_PRICING[model.kind]) issue("pricing", `a${model.kind === "image" ? "n" : "" } ${model.kind} model is priced per ${KIND_PRICING[model.kind]}`);
    if (model.kind === "video") {
        if (!model.durationsSec) issue("durationsSec", "a video model lists the lengths it makes");
        if (!model.resolutions) issue("resolutions", "a video model lists its resolutions");
        const prices = model.pricing.unit === "second" ? model.pricing.creditsByResolution : {};
        const unpriced = (model.resolutions ?? []).filter((resolution) => prices[resolution] === undefined);
        if (unpriced.length) issue("pricing", `no price for ${unpriced.join(", ")}`);
    } else {
        if (model.durationsSec || model.resolutions) issue("durationsSec", "only video models have lengths and resolutions");
    }
    if (model.kind === "audio" && (model.aspectRatios || model.maxReferenceImages !== undefined)) issue("aspectRatios", "a speech model has no aspect ratios or references");
});

/**
 * Media models from settings: CATALOG_MODELS (a JSON array) or CATALOG_MODELS_FILE (the path of one), each
 * `modelDefinitionSchema`. A model with a new id joins the catalog; one with a built-in id replaces that model (its
 * price, say). Like the built-in ones, a model is offered only once one of its routes' providers is set up.
 */
export function modelDefinitionsFromEnv(env: NodeJS.ProcessEnv): MediaModel[] {
    const source = env.CATALOG_MODELS?.trim() ? "CATALOG_MODELS" : env.CATALOG_MODELS_FILE?.trim() ? "CATALOG_MODELS_FILE" : undefined;
    if (!source) return [];
    let raw: unknown;
    try {
        raw = JSON.parse(source === "CATALOG_MODELS" ? env.CATALOG_MODELS! : readFileSync(env.CATALOG_MODELS_FILE!.trim(), "utf8"));
    } catch (error) {
        throw new Error(`[api] ${source}: ${(error as Error).message}`);
    }
    const parsed = z.array(modelDefinitionSchema).safeParse(raw);
    if (!parsed.success) {
        const issues = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(top)"}: ${issue.message}`);
        throw new Error(`[api] ${source} isn't a list of models:\n  ${issues.join("\n  ")}`);
    }
    const ids = new Set<string>();
    return parsed.data.map(({ routes, ...model }) => {
        if (ids.has(model.id)) throw new Error(`[api] ${source}: "${model.id}" is defined twice.`);
        if (TEXT_MODELS.some(({ id }) => id === model.id)) throw new Error(`[api] ${source}: "${model.id}" is a text model (set TEXT_FAST_MODEL / TEXT_QUALITY_MODEL).`);
        ids.add(model.id);
        return {
            ...model,
            routes: routes.map((route): Route => {
                if (typeof route !== "string") return { provider: route.provider, providerModel: route.model, ...(route.params ? { params: route.params } : {}) };
                return parseModelRef(route)!;
            }),
        };
    });
}
