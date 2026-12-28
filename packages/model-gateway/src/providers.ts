import { createBflAdapter } from "./bfl";
import { createCompshareImageAdapter } from "./compshare-image";
import { createCompshareSpeechAdapter } from "./compshare-speech";
import { createFalAdapter } from "./fal";
import { createMinimaxAdapter } from "./minimax";
import { createMinimaxSpeechAdapter } from "./minimax-speech";
import { createOpenAIImageAdapter } from "./openai-image";
import { createOpenAISpeechAdapter } from "./openai-speech";
import type { FetchLike, ProviderAdapter } from "./types";

/** What every protocol takes. `options` are the protocol's own `name=value` settings. */
export type ProtocolSettings = {
    provider: string;
    apiKey: string;
    baseUrl?: string;
    options: Record<string, string>;
    fetch?: FetchLike;
};

function concurrency(options: Record<string, string>): number | undefined {
    if (options.concurrency === undefined) return undefined;
    const value = Number(options.concurrency);
    if (!Number.isInteger(value) || value < 1) throw new Error(`concurrency must be a whole number above 0, not "${options.concurrency}"`);
    return value;
}

function oneOf<T extends string>(name: string, value: string | undefined, allowed: readonly T[]): T | undefined {
    if (value === undefined) return undefined;
    if (!(allowed as readonly string[]).includes(value)) throw new Error(`${name} must be one of ${allowed.join(", ")}, not "${value}"`);
    return value as T;
}

/**
 * Wire formats the gateway speaks, by name. A provider is one of these plus a base URL and a key, so any
 * company (or our own server) that speaks a listed format works without new code. PLAN.md §4.3 lists who
 * speaks what.
 */
export const PROTOCOLS = {
    /** BFL's FLUX API. */
    bfl: ({ provider, apiKey, baseUrl, fetch, options }: ProtocolSettings) => createBflAdapter({ provider, apiKey, baseUrl, fetch, maxConcurrent: concurrency(options) }),
    /** MiniMax's v2 video API, as MiniMax, Compshare and PackyAPI serve it. Option: audio=generate_audio|mute_audio. */
    "minimax-v2": ({ provider, apiKey, baseUrl, fetch, options }: ProtocolSettings) => createMinimaxAdapter({
        provider, apiKey, baseUrl, fetch, maxConcurrent: concurrency(options), audioField: oneOf("audio", options.audio, ["generate_audio", "mute_audio"] as const),
    }),
    /** MiniMax's synchronous text-to-speech (T2A v2). */
    "minimax-speech": ({ provider, apiKey, baseUrl, fetch, options }: ProtocolSettings) => createMinimaxSpeechAdapter({ provider, apiKey, baseUrl, fetch, maxConcurrent: concurrency(options) }),
    /**
     * OpenAI's text-to-speech route (POST {base}/audio/speech, base including /v1), as OpenAI and OpenAI-compatible
     * gateways (new-api, one-api) serve it. Option: voices=minimax|openai, which voice names to send (default minimax).
     */
    "openai-speech": ({ provider, apiKey, baseUrl, fetch, options }: ProtocolSettings) => createOpenAISpeechAdapter({
        provider, apiKey, baseUrl, fetch, maxConcurrent: concurrency(options), voices: oneOf("voices", options.voices, ["minimax", "openai"] as const),
    }),
    /**
     * OpenAI's image routes ({base}/images/generations, and /images/edits with references; base including /v1), as
     * OpenAI and OpenAI-compatible gateways serve them. Option: sizes=openai|exact|none (default openai).
     */
    "openai-image": ({ provider, apiKey, baseUrl, fetch, options }: ProtocolSettings) => createOpenAIImageAdapter({
        provider, apiKey, baseUrl, fetch, maxConcurrent: concurrency(options), sizes: oneOf("sizes", options.sizes, ["openai", "exact", "none"] as const),
    }),
    /** fal.ai's queue, for any of its image and video models (the model id is its endpoint id). */
    fal: ({ provider, apiKey, baseUrl, fetch, options }: ProtocolSettings) => createFalAdapter({ provider, apiKey, baseUrl, fetch, maxConcurrent: concurrency(options) }),
    /** Compshare's image tasks (MiniMax-H3-Image, Qwen-Image). Option: resolution=1K|2K|4K. */
    "compshare-image": ({ provider, apiKey, baseUrl, fetch, options }: ProtocolSettings) => createCompshareImageAdapter({
        provider, apiKey, baseUrl, fetch, maxConcurrent: concurrency(options), resolution: oneOf("resolution", options.resolution, ["1K", "2K", "4K"] as const),
    }),
    /** Compshare's speech tasks (IndexTTS 2.5). */
    "compshare-speech": ({ provider, apiKey, baseUrl, fetch, options }: ProtocolSettings) => createCompshareSpeechAdapter({ provider, apiKey, baseUrl, fetch, maxConcurrent: concurrency(options) }),
} satisfies Record<string, (settings: ProtocolSettings) => ProviderAdapter>;

export type ProtocolName = keyof typeof PROTOCOLS;

export function isProtocol(name: string): name is ProtocolName {
    return Object.hasOwn(PROTOCOLS, name);
}

/**
 * Providers that only need a key: the ones we use, mostly infinite-canvas's sponsor channels. `keyEnv` names
 * the setting holding the key; `baseUrlEnv`, if any, may move the base URL (a regional host, say).
 */
export const PROVIDER_PRESETS: Record<string, { protocol: ProtocolName; keyEnv: string; baseUrl?: string; baseUrlEnv?: string; options?: Record<string, string> }> = {
    bfl: { protocol: "bfl", keyEnv: "BFL_API_KEY", baseUrlEnv: "BFL_BASE_URL" },
    minimax: { protocol: "minimax-v2", keyEnv: "MINIMAX_API_KEY", baseUrlEnv: "MINIMAX_BASE_URL" },
    // The same MiniMax key also reads lines aloud (story voice lines).
    "minimax-speech": { protocol: "minimax-speech", keyEnv: "MINIMAX_API_KEY", baseUrlEnv: "MINIMAX_BASE_URL" },
    // Compshare (优云智算) MiniMax H3: one `sk-ml-` key, made in its video studio, for video, images and speech.
    compshare: { protocol: "minimax-v2", keyEnv: "COMPSHARE_H3_API_KEY", baseUrl: "https://cp.compshare.cn/minimax", options: { audio: "mute_audio" } },
    "compshare-image": { protocol: "compshare-image", keyEnv: "COMPSHARE_H3_API_KEY", baseUrl: "https://cp.compshare.cn" },
    "compshare-speech": { protocol: "compshare-speech", keyEnv: "COMPSHARE_H3_API_KEY", baseUrl: "https://cp.compshare.cn" },
    // Serve only the models CATALOG_MODELS routes to them (none of the built-in models do).
    fal: { protocol: "fal", keyEnv: "FAL_KEY" },
    "openai-image": { protocol: "openai-image", keyEnv: "OPENAI_API_KEY", baseUrlEnv: "OPENAI_BASE_URL" },
};

/** A configured provider: what settings said, before an adapter is made from it. */
export type ProviderConfig = { name: string; protocol: ProtocolName; baseUrl?: string; apiKey: string; options: Record<string, string> };

/** A provider settings define, keyed or not: a preset, or a `PROVIDER_<NAME>`. `keyName` is the setting that holds its key. */
export type KnownProvider = { name: string; protocol: ProtocolName; baseUrl?: string; keyName: string };

/**
 * Every provider a key would turn on: each preset (whose key is its `keyEnv`), and each `PROVIDER_<NAME>` (whose key is
 * `PROVIDER_<NAME>_API_KEY`), the latter replacing a preset of the same name. Presets may share a key (MiniMax's video and
 * speech, Compshare's video, images and speech).
 */
export function knownProviders(env: Record<string, string | undefined>): KnownProvider[] {
    const known = new Map<string, KnownProvider>();
    for (const [name, preset] of Object.entries(PROVIDER_PRESETS)) {
        known.set(name, { name, protocol: preset.protocol, baseUrl: (preset.baseUrlEnv && env[preset.baseUrlEnv]) || preset.baseUrl, keyName: preset.keyEnv });
    }
    for (const { name, protocol, baseUrl, keyName } of customProviders(env)) known.set(name, { name, protocol, baseUrl, keyName });
    return [...known.values()];
}

/**
 * The API's own settings that start with PROVIDER_ but define no provider. Reading one as a provider would stop the
 * server (and its error would print the setting's value, a secret for PROVIDER_KEYS_SECRET). Add any new one here.
 */
export const NOT_PROVIDER_SETTINGS: ReadonlySet<string> = new Set(["PROVIDER_FAILOVER", "PROVIDER_KEYS_SECRET", "PROVIDER_MEDIA_BASE_URL"]);

/** `PROVIDER_<NAME>="<protocol> <base URL> [name=value…]"` entries, parsed; mistakes stop the server with what's wrong. */
function customProviders(env: Record<string, string | undefined>): (Omit<ProviderConfig, "apiKey"> & { keyName: string })[] {
    const found: (Omit<ProviderConfig, "apiKey"> & { keyName: string })[] = [];
    for (const [key, value] of Object.entries(env)) {
        const match = /^PROVIDER_([A-Z0-9_]+)$/.exec(key);
        if (!match || match[1].endsWith("_API_KEY") || NOT_PROVIDER_SETTINGS.has(key) || !value?.trim()) continue;
        const name = match[1].toLowerCase().replaceAll("_", "-");
        const [protocol, baseUrl, ...rest] = value.trim().split(/\s+/);
        // Only a short start of the value: a secret set under a PROVIDER_ name by mistake stays out of the log.
        if (!isProtocol(protocol)) throw new Error(`[api] ${key}: unknown protocol "${protocol.length > 24 ? `${protocol.slice(0, 4)}…` : protocol}" (known: ${Object.keys(PROTOCOLS).join(", ")}).`);
        if (!baseUrl || !/^https?:\/\//.test(baseUrl)) throw new Error(`[api] ${key} must look like "${protocol} https://…".`);
        const options = Object.fromEntries(rest.map((item) => {
            const [option, ...parts] = item.split("=");
            if (!option || !parts.length) throw new Error(`[api] ${key}: "${item}" isn't name=value.`);
            return [option, parts.join("=")];
        }));
        found.push({ name, protocol, baseUrl, options, keyName: `${key}_API_KEY` });
    }
    return found;
}

/**
 * Providers from settings: each preset whose key is set, plus `PROVIDER_<NAME>="<protocol> <base URL>
 * [name=value…]"` with its key in `PROVIDER_<NAME>_API_KEY` (e.g. PROVIDER_PACKY="minimax-v2
 * https://cf.api.fan audio=mute_audio"). The name is lowercased, with `_` as `-`. A custom provider may reuse
 * a preset's name to replace it. One without its key stops the server, unless `missingKeys` is "skip" (the API's,
 * where the key may be saved in the admin portal instead).
 */
export function providerConfigsFromEnv(env: Record<string, string | undefined>, { missingKeys = "throw" }: { missingKeys?: "throw" | "skip" } = {}): ProviderConfig[] {
    const configs = new Map<string, ProviderConfig>();
    for (const [name, preset] of Object.entries(PROVIDER_PRESETS)) {
        const apiKey = env[preset.keyEnv];
        if (!apiKey) continue;
        const baseUrl = (preset.baseUrlEnv && env[preset.baseUrlEnv]) || preset.baseUrl;
        configs.set(name, { name, protocol: preset.protocol, baseUrl, apiKey, options: { ...preset.options } });
    }
    for (const { keyName, ...config } of customProviders(env)) {
        const apiKey = env[keyName];
        if (!apiKey) {
            if (missingKeys === "skip") {
                configs.delete(config.name);
                continue;
            }
            throw new Error(`[api] ${keyName.replace(/_API_KEY$/, "")} needs its key in ${keyName}.`);
        }
        configs.set(config.name, { ...config, apiKey });
    }
    return [...configs.values()];
}

export function createProviderAdapter(config: ProviderConfig, fetch?: FetchLike): ProviderAdapter {
    try {
        return PROTOCOLS[config.protocol]({ provider: config.name, apiKey: config.apiKey, baseUrl: config.baseUrl, options: config.options, fetch });
    } catch (error) {
        throw new Error(`[api] provider ${config.name}: ${(error as Error).message}`);
    }
}
