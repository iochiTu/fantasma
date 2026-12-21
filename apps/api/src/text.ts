import { textCredits } from "@fantasmai/contracts";
import { GatewayError, chatUsage, type ChatProvider, type ChatRequest, type ChatUsage } from "@fantasmai/model-gateway";
import { z } from "zod";
import type { Catalog, CatalogModel } from "./catalog";
import type { ApiConfig } from "./config";
import { ApiError } from "./errors";
import { apiCodeFor } from "./jobs";
import type { Store, UserRow } from "./store";

type Json = Record<string, unknown>;

/** Allowed function tool definition: rejects provider-hosted billable tools such as web_search_preview. */
const chatToolSchema = z.object({
    type: z.literal("function"),
    function: z.object({
        name: z.string().min(1).max(128),
        description: z.string().optional(),
        parameters: z.record(z.string(), z.unknown()).optional(),
        strict: z.boolean().optional(),
    }),
});

/**
 * POST /v1/chat/completions takes the OpenAI Chat Completions format, so any OpenAI client or SDK can
 * use it with a Fantasmai model id. Only safe, allowlisted fields are forwarded to the provider (preventing
 * OpenRouter/OpenAI side-channel plugins, modalities, model overrides, or usage suppression).
 */
export const chatCompletionRequestSchema = z.object({
    model: z.string().min(1),
    messages: z.array(z.object({
        role: z.enum(["system", "developer", "user", "assistant", "tool"]),
        content: z.unknown().optional(),
        name: z.string().optional(),
        tool_call_id: z.string().optional(),
        tool_calls: z.array(z.unknown()).optional(),
    })).min(1).max(1_000),
    stream: z.boolean().optional(),
    max_tokens: z.number().int().positive().optional(),
    max_completion_tokens: z.number().int().positive().optional(),
    n: z.literal(1).optional(),
    temperature: z.number().min(0).max(2).optional(),
    top_p: z.number().min(0).max(1).optional(),
    stop: z.union([z.string(), z.array(z.string()).max(4)]).optional(),
    presence_penalty: z.number().min(-2).max(2).optional(),
    frequency_penalty: z.number().min(-2).max(2).optional(),
    seed: z.number().int().optional(),
    response_format: z.record(z.string(), z.unknown()).optional(),
    tools: z.array(chatToolSchema).max(128).optional(),
    tool_choice: z.union([z.enum(["none", "auto", "required"]), z.object({ type: z.literal("function"), function: z.object({ name: z.string() }) })]).optional(),
    parallel_tool_calls: z.boolean().optional(),
    reasoning_effort: z.enum(["low", "medium", "high"]).optional(),
});

/** Tokens an image in a message counts as, for the hold. Providers charge roughly this for a large image. */
const IMAGE_TOKENS = 1_600;
/** Content parts that carry a file other than an image. */
const FILE_PARTS = new Set(["file", "input_audio", "video_url"]);
/** A request that outlives this stops holding credits, even if its charge never gets written. */
const HOLD_TTL_MS = 15 * 60_000;

/**
 * Upper estimate of prompt tokens: ASCII at 3 chars/token, non-ASCII (CJK/emoji) at 1 char/token, a message's images
 * flat. Its other files (documents, sound) count by their size in `hold`, so the credits held cover a long one, and like
 * an image in `charge`, which stands in for the provider's count when there is none: a file's size says little about it.
 */
export function estimatePromptTokens(body: Json): { hold: number; charge: number } {
    let ascii = 0, nonAscii = 0, images = 0, files = 0, fileCharacters = 0;
    const countString = (text: string) => {
        for (let i = 0; i < text.length; i++) {
            if (text.charCodeAt(i) > 0x7f) nonAscii++;
            else ascii++;
        }
    };
    const visit = (value: unknown): void => {
        if (typeof value === "string") countString(value);
        else if (Array.isArray(value)) value.forEach(visit);
        else if (value && typeof value === "object") {
            for (const [key, item] of Object.entries(value)) {
                countString(key);
                visit(item);
            }
        }
    };
    for (const message of Array.isArray(body.messages) ? body.messages as Json[] : []) {
        const { content, ...rest } = message;
        visit(rest);
        for (const part of Array.isArray(content) ? content : [content]) {
            const type = part && typeof part === "object" ? (part as Json).type : undefined;
            // Some clients send a picture as a file.
            const picture = type === "file" && String(((part as Json).file as Json | undefined)?.file_data).startsWith("data:image/");
            if (type === "image_url" || picture) images++;
            else if (FILE_PARTS.has(String(type))) {
                files++;
                fileCharacters += JSON.stringify(part).length;
            } else visit(part);
        }
    }
    visit(body.tools);
    visit(body.response_format);
    const text = Math.ceil(ascii / 3) + nonAscii + images * IMAGE_TOKENS;
    return { hold: text + Math.max(files * IMAGE_TOKENS, Math.ceil(fileCharacters / 3)), charge: text + files * IMAGE_TOKENS };
}

/** Output written so far, for charging when the provider didn't report usage (or the request stopped early). */
function outputCharacters(chunk: Json): number {
    let total = 0;
    for (const choice of Array.isArray(chunk.choices) ? chunk.choices as Json[] : []) {
        const part = (choice.delta ?? choice.message ?? {}) as Json;
        if (typeof part.content === "string") total += part.content.length;
        for (const call of Array.isArray(part.tool_calls) ? part.tool_calls as Json[] : []) {
            const fn = (call.function ?? {}) as Json;
            total += String(fn.arguments ?? "").length + String(fn.name ?? "").length;
        }
    }
    return total;
}

export type PreparedChat = {
    userId: string;
    model: CatalogModel;
    provider: ChatProvider;
    request: ChatRequest;
    holdId: string;
    /** Prompt tokens to charge when the provider reports none. */
    promptEstimate: number;
    /** When the request started (ms), for the usage log. */
    startedAt: number;
    apiKeyId?: string;
};

type TextDeps = { store: Store; catalog: Catalog; config: ApiConfig; log: Pick<Console, "error">; now?: () => number };

/** Runs text requests on the catalog's chat providers, charging credits for the tokens used. */
export class TextService {
    constructor(private readonly deps: TextDeps) {}

    private now() {
        return (this.deps.now ?? Date.now)();
    }

    /** Validates the request and holds credits for the longest reply it could get. */
    async prepare(user: UserRow, input: unknown, { apiKeyId }: { apiKeyId?: string } = {}): Promise<PreparedChat> {
        const { store, catalog, config } = this.deps;
        const body = chatCompletionRequestSchema.parse(input);
        await catalog.refresh();
        const model = catalog.get(body.model);
        if (!model?.enabled || model.kind !== "text") throw new ApiError("MODEL_UNAVAILABLE");
        const provider = catalog.chat(model.provider);
        if (!provider) throw new ApiError("MODEL_UNAVAILABLE");

        const cap = model.maxOutputTokens ?? 4_096;
        const maxTokens = Math.min(body.max_completion_tokens ?? body.max_tokens ?? cap, cap);
        const promptTokens = estimatePromptTokens(body);
        const hold = textCredits(model, { promptTokens: promptTokens.hold, completionTokens: maxTokens });
        if (hold === null) throw new ApiError("MODEL_UNAVAILABLE");
        const held = await store.holdCredits({ userId: user.id, credits: hold, maxActive: config.maxActiveTextPerUser, ttlMs: HOLD_TTL_MS, apiKeyId });
        if (!held.ok) throw new ApiError(held.reason === "insufficient_credits" ? "INSUFFICIENT_CREDITS" : held.reason === "key_limit" ? "API_KEY_LIMIT_REACHED" : "RATE_LIMITED");

        const { model: _id, max_tokens: _max, max_completion_tokens: _maxCompletion, n: _n, ...rest } = body;
        // OpenAI's reasoning models only take max_completion_tokens; everyone else knows max_tokens.
        const limitField = model.provider === "openai" || body.max_completion_tokens !== undefined ? "max_completion_tokens" : "max_tokens";
        const request: ChatRequest = { ...rest, model: model.providerModel, [limitField]: maxTokens, user: user.id };
        return { userId: user.id, model, provider, request, holdId: held.holdId, promptEstimate: promptTokens.charge, startedAt: this.now(), apiKeyId };
    }

    /** Releases an unused credit hold (e.g. when prompt moderation rejects the request before calling the model). */
    async cancelHold(chat: PreparedChat): Promise<void> {
        await this.deps.store.settleHold(chat.holdId, chat.userId, 0);
    }

    /** A whole completion, with the model id the client asked for. */
    async complete(chat: PreparedChat, signal?: AbortSignal): Promise<Json> {
        let usage: ChatUsage | undefined;
        let characters = 0;
        let failure: unknown;
        try {
            const completion = await chat.provider.complete({ ...chat.request, stream: false }, { signal });
            usage = chatUsage(completion);
            characters = outputCharacters(completion);
            return { ...completion, model: chat.model.id };
        } catch (error) {
            throw failure = this.apiError(error);
        } finally {
            await this.settle(chat, usage, characters, failure, signal);
        }
    }

    /** Chunks as the provider sends them, with the model id the client asked for. Charges when it ends, however it ends. */
    async *stream(chat: PreparedChat, signal?: AbortSignal): AsyncGenerator<Json> {
        let usage: ChatUsage | undefined;
        let characters = 0;
        let failure: unknown;
        let finished = false;
        try {
            for await (const chunk of chat.provider.stream({ ...chat.request, stream: true }, { signal })) {
                usage = chatUsage(chunk) ?? usage;
                characters += outputCharacters(chunk);
                yield { ...chunk, model: chat.model.id };
            }
            finished = true;
        } catch (error) {
            throw failure = this.apiError(error);
        } finally {
            // A stream the client stopped reading ends here without an error: it was canceled.
            await this.settle(chat, usage, characters, failure, signal, !finished && !failure);
        }
    }

    /**
     * Charges for what was used: the provider's count, or an estimate if it sent none. Nothing if nothing came back.
     * Every request goes in the usage log with its tokens and how it ended.
     */
    private async settle(chat: PreparedChat, usage: ChatUsage | undefined, characters: number, failure: unknown, signal?: AbortSignal, stopped = false) {
        const used = usage ?? (characters ? { promptTokens: chat.promptEstimate, completionTokens: Math.ceil(characters / 4) } : undefined);
        const charge = used ? textCredits(chat.model, used) ?? 0 : 0;
        const canceled = stopped || Boolean(signal?.aborted);
        const errorCode = failure instanceof ApiError ? failure.code : failure ? "INTERNAL" : undefined;
        await this.deps.store.settleHold(chat.holdId, chat.userId, charge, {
            apiKeyId: chat.apiKeyId,
            modelId: chat.model.id,
            provider: chat.model.provider,
            providerCostMicrousd: chat.model.provider === "openrouter" && usage?.cost !== undefined && usage.cost >= 0 && Number.isSafeInteger(Math.round(usage.cost * 1e6))
                ? Math.round(usage.cost * 1e6) : undefined,
            promptTokens: used?.promptTokens ?? 0,
            completionTokens: used?.completionTokens ?? 0,
            estimated: !usage && Boolean(used),
            status: canceled ? "canceled" : failure ? "failed" : "succeeded",
            errorCode: canceled ? undefined : errorCode,
            durationMs: this.now() - chat.startedAt,
        });
    }

    private apiError(error: unknown): unknown {
        if (!(error instanceof GatewayError)) return error;
        if (error.code !== "MODERATION_BLOCKED" && error.code !== "RATE_LIMITED") this.deps.log.error("[text] provider error", { code: error.code, detail: error.detail });
        // The provider refusing the request itself (bad tool schema, unsupported field) is the client's to fix.
        if (error.code === "INVALID_INPUT") return new ApiError("VALIDATION_FAILED", { _: ["provider_rejected"] });
        return new ApiError(apiCodeFor(error));
    }
}
