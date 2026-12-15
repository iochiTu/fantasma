import type { GatewayError } from "./errors";

/** An input image the provider downloads: an https URL it can reach, or a `data:` URI. */
export type MediaInput = { url: string };

export type ImageTask = {
    kind: "image";
    /** The provider's model id, e.g. "flux-2-pro". */
    model: string;
    prompt: string;
    /** Catalog aspect ratio, e.g. "16:9"; width and height are the same shape in pixels (about 1 megapixel). */
    aspectRatio: string;
    width: number;
    height: number;
    seed?: number;
    references: MediaInput[];
    /** Opaque id of the end user, for the provider's abuse tooling. Never an email. */
    endUserId?: string;
    /** Same key, same provider task: lets a retried submit find the task it already made. */
    idempotencyKey?: string;
    /**
     * Extra request fields for this model on this provider (a route's `params` in CATALOG_MODELS), for models that need
     * a field of their own. Protocols that send a JSON body (openai-image, fal) lay them over their own fields.
     */
    params?: Record<string, unknown>;
};

export type VideoTask = {
    kind: "video";
    model: string;
    prompt: string;
    durationSec: number;
    /** Catalog resolution, e.g. "768p" or "2k". */
    resolution: string;
    aspectRatio: string;
    firstFrame?: MediaInput;
    lastFrame?: MediaInput;
    references: MediaInput[];
    generateAudio: boolean;
    idempotencyKey?: string;
    /**
     * Extra request fields for this model on this provider (a route's `params` in CATALOG_MODELS), for models that need
     * a field of their own. Protocols that send a JSON body (openai-image, fal) lay them over their own fields.
     */
    params?: Record<string, unknown>;
};

/** Speech: `text` read aloud in one voice. */
export type SpeechTask = {
    kind: "audio";
    model: string;
    text: string;
    /** One of the catalog's voice ids (contracts SPEECH_VOICES); each protocol maps it to a voice of its own. */
    voice: string;
    /** BCP-47 language of the text, e.g. "es" or "pt-BR", so the provider reads it with the right accent. */
    language?: string;
    idempotencyKey?: string;
    /**
     * Extra request fields for this model on this provider (a route's `params` in CATALOG_MODELS), for models that need
     * a field of their own. Protocols that send a JSON body (openai-image, fal) lay them over their own fields.
     */
    params?: Record<string, unknown>;
};

export type GenerationTask = ImageTask | VideoTask | SpeechTask;

/** What an adapter needs to find a submitted task again. Stored as JSON, so strings only. */
export type ProviderHandle = Record<string, string>;

export type ProviderOutput = {
    providerCostMicrousd?: number;
    /** Short-lived provider URL or a `data:` URI. Copy it to storage right away: provider URLs expire. */
    url: string;
    contentType?: string;
    width?: number;
    height?: number;
    durationSec?: number;
};

export type PollResult =
    | { state: "pending" }
    | { state: "succeeded"; output: ProviderOutput }
    | { state: "failed"; error: GatewayError };

export interface ProviderAdapter {
    /** The provider's name in settings and in stored tasks, e.g. "compshare". */
    readonly provider: string;
    /** "mock" adapters make placeholder output locally and never call a provider. */
    readonly mode: "live" | "mock";
    readonly kinds: readonly GenerationTask["kind"][];
    /** Tasks this adapter may have in flight at once (provider concurrency limit, with headroom). */
    readonly maxConcurrent: number;
    /** How long to wait between polls of one task. */
    readonly pollIntervalMs: number;
    submit(task: GenerationTask): Promise<ProviderHandle>;
    poll(handle: ProviderHandle): Promise<PollResult>;
    /** Synchronous adapters return their output right away, avoiding storing large inline bytes in task handles. */
    run?(task: GenerationTask): Promise<ProviderOutput>;
    /** Best-effort remote cancellation when a user stops a running job. */
    cancel?(handle: ProviderHandle): Promise<void>;
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;
