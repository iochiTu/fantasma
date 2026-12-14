import { GatewayError, errorFromStatus } from "./errors";
import { asObject, asString, type Json } from "./http";
import type { FetchLike } from "./types";

/**
 * Text models speak OpenAI Chat Completions (`POST /chat/completions`), the format most providers
 * accept: OpenAI, OpenRouter (which reaches Anthropic, Google, DeepSeek and others), DeepSeek, Together,
 * vLLM, Ollama. Requests and responses pass through as that format; only `model` is the provider's id.
 */

/** A Chat Completions request body. Fields other than these pass through to the provider unchanged. */
export type ChatRequest = {
    model: string;
    messages: Json[];
    stream?: boolean;
    max_tokens?: number;
    max_completion_tokens?: number;
    [field: string]: unknown;
};

export type ChatUsage = { cost?: number; promptTokens: number; completionTokens: number };

export interface ChatProvider {
    readonly provider: string;
    /** "mock" providers answer locally and never call a provider. */
    readonly mode: "live" | "mock";
    /** A whole `chat.completion` object. */
    complete(request: ChatRequest, options?: { signal?: AbortSignal }): Promise<Json>;
    /** `chat.completion.chunk` objects as they arrive. The last one carries `usage` when the provider reports it. */
    stream(request: ChatRequest, options?: { signal?: AbortSignal }): AsyncGenerator<Json>;
}

/** Token counts from a completion or a final chunk, when the provider sent them. */
export function chatUsage(body: Json): ChatUsage | undefined {
    const usage = asObject(body.usage);
    const prompt = Number(usage.prompt_tokens), completion = Number(usage.completion_tokens);
    return Number.isFinite(prompt) && Number.isFinite(completion) ? { promptTokens: prompt, completionTokens: completion, ...(typeof usage.cost === "number" ? { cost: usage.cost } : {}) } : undefined;
}

/** The reply text of a whole completion, or the new text in a chunk. */
export function chatText(body: Json): string {
    const choice = asObject(Array.isArray(body.choices) ? body.choices[0] : undefined);
    return asString(asObject(choice.message).content) || asString(asObject(choice.delta).content);
}

export type OpenAICompatibleOptions = {
    /** Name used in logs and the catalog, e.g. "openrouter". */
    provider: string;
    /** Up to and including the version, e.g. "https://openrouter.ai/api/v1". */
    baseUrl: string;
    apiKey: string;
    headers?: Record<string, string>;
    /** Added to every request body: provider-specific fields that OpenAI itself would reject (see CHAT_PRESETS). */
    extraBody?: Json;
    fetch?: FetchLike;
    /** Longest a request may take, streaming included. */
    timeoutMs?: number;
};

/** Settings for providers we know. Anything else that speaks Chat Completions works with just a base URL. */
export const CHAT_PRESETS = {
    openrouter: { baseUrl: "https://openrouter.ai/api/v1", extraBody: { usage: { include: true } } },
    openai: { baseUrl: "https://api.openai.com/v1", extraBody: {} },
} satisfies Record<string, Pick<OpenAICompatibleOptions, "baseUrl" | "extraBody">>;

/** Reads `data:` lines of a server-sent event stream, one JSON object per event, until `[DONE]`. */
async function* sseObjects(body: ReadableStream<Uint8Array>): AsyncGenerator<Json> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
        for (;;) {
            const { done, value } = await reader.read();
            buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
            const events = buffer.split(/\r?\n\r?\n/);
            buffer = done ? "" : events.pop()!;
            for (const event of events) {
                const data = event.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
                if (!data) continue; // comments and keep-alives (OpenRouter sends ": OPENROUTER PROCESSING")
                if (data === "[DONE]") return;
                let parsed: unknown;
                try { parsed = JSON.parse(data); } catch { throw new GatewayError("PROVIDER_FAILED", "invalid JSON in stream", { retryable: true }); }
                yield asObject(parsed);
            }
            if (done) return;
        }
    } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
    }
}

/** An error the provider reports inside a 200 response or stream (OpenRouter does this mid-stream). */
function streamError(body: Json): GatewayError | undefined {
    if (!body.error) return undefined;
    const error = asObject(body.error);
    const status = Number(error.code);
    const detail = asString(error.message) || "provider error";
    return Number.isInteger(status) && status >= 400 ? errorFromStatus(status, detail) : new GatewayError("PROVIDER_FAILED", detail);
}

/** A refusal or content filter on the provider's side. */
function blocked(body: Json): boolean {
    const choice = asObject(Array.isArray(body.choices) ? body.choices[0] : undefined);
    return choice.finish_reason === "content_filter";
}

export function createOpenAICompatibleProvider(options: OpenAICompatibleOptions): ChatProvider {
    const { provider, apiKey, headers = {}, extraBody = {}, timeoutMs = 10 * 60_000 } = options;
    const fetchImpl = options.fetch ?? globalThis.fetch;
    const url = `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`;

    async function send(request: ChatRequest, signal: AbortSignal | undefined): Promise<Response> {
        const timeout = AbortSignal.timeout(timeoutMs);
        let response: Response;
        try {
            response = await fetchImpl(url, {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}`, ...headers },
                body: JSON.stringify({ ...request, ...extraBody }),
                signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
            });
        } catch (error) {
            if (signal?.aborted) throw error;
            throw new GatewayError("PROVIDER_FAILED", `network: ${(error as Error).message}`, { retryable: true });
        }
        if (!response.ok) {
            const text = await response.text().catch(() => "");
            let body: Json = {};
            try { body = asObject(JSON.parse(text)); } catch { /* not JSON */ }
            throw errorFromStatus(response.status, asString(asObject(body.error).message) || text.slice(0, 200));
        }
        return response;
    }

    return {
        provider,
        mode: "live",
        async complete(request, { signal } = {}) {
            const response = await send({ ...request, stream: false }, signal);
            let body: Json;
            try { body = asObject(await response.json()); } catch { throw new GatewayError("PROVIDER_FAILED", "invalid JSON from provider", { retryable: true }); }
            const error = streamError(body);
            if (error) throw error;
            if (blocked(body)) throw new GatewayError("MODERATION_BLOCKED", "content filter");
            return body;
        },
        async *stream(request, { signal } = {}) {
            const response = await send({ ...request, stream: true, stream_options: { include_usage: true } }, signal);
            if (!response.body) throw new GatewayError("PROVIDER_FAILED", "empty stream", { retryable: true });
            for await (const chunk of sseObjects(response.body)) {
                const error = streamError(chunk);
                if (error) throw error;
                if (blocked(chunk)) throw new GatewayError("MODERATION_BLOCKED", "content filter");
                yield chunk;
            }
        },
    };
}

export type MockChatOptions = { provider?: string; delayMs?: number; now?: () => number };

/**
 * Answers locally, for development without a provider key: it repeats the last user message back,
 * a few words per chunk, with token counts estimated at four characters per token.
 */
export function createMockChatProvider({ provider = "mock", delayMs = 40, now = Date.now }: MockChatOptions = {}): ChatProvider {
    const reply = (request: ChatRequest) => {
        const last = [...request.messages].reverse().find((message) => message.role === "user");
        const content = last?.content;
        const text = typeof content === "string" ? content
            : Array.isArray(content) ? content.map((part) => asString(asObject(part).text)).filter(Boolean).join(" ") : "";
        return `Mock reply: ${text.trim().slice(0, 400) || "(no text)"}`;
    };
    const usage = (request: ChatRequest, text: string) => ({
        prompt_tokens: Math.ceil(JSON.stringify(request.messages).length / 4),
        completion_tokens: Math.ceil(text.length / 4),
        total_tokens: 0,
    });
    const wait = (signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, delayMs);
        signal?.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
    });
    return {
        provider,
        mode: "mock",
        async complete(request) {
            const text = reply(request);
            return {
                id: `chatcmpl-mock-${now()}`, object: "chat.completion", created: Math.floor(now() / 1000), model: request.model,
                choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
                usage: usage(request, text),
            };
        },
        async *stream(request, { signal } = {}) {
            const text = reply(request);
            const base = { id: `chatcmpl-mock-${now()}`, object: "chat.completion.chunk", created: Math.floor(now() / 1000), model: request.model };
            const words = text.match(/\S+\s*/g) ?? [];
            for (const [index, word] of words.entries()) {
                await wait(signal);
                yield { ...base, choices: [{ index: 0, delta: index === 0 ? { role: "assistant", content: word } : { content: word }, finish_reason: null }] };
            }
            yield { ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] };
            yield { ...base, choices: [], usage: usage(request, text) };
        },
    };
}
