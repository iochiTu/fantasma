import { GatewayError, errorFromStatus } from "./errors";
import { asObject, asString, endpoint, type Json } from "./http";
import { imageInfo } from "./image-info";
import type { FetchLike, ImageTask, MediaInput, ProviderAdapter } from "./types";

export type OpenAIImageOptions = {
    apiKey: string;
    /** Where the API lives, including `/v1`: https://api.openai.com/v1 (the default) or a gateway serving the same routes. */
    baseUrl?: string;
    provider?: string;
    fetch?: FetchLike;
    maxConcurrent?: number;
    /**
     * What `size` says: "openai" (1024x1024, 1536x1024 or 1024x1536, the sizes OpenAI's image models take; the
     * default), "exact" (the task's own width and height, about a megapixel) or "none" (no size: the model's default,
     * or what the route's params say).
     */
    sizes?: "openai" | "exact" | "none";
};

const OPENAI_SIZES: Record<string, string> = { "1:1": "1024x1024", "16:9": "1536x1024", "9:16": "1024x1536" };
/** OpenAI answers a refused prompt with a 400 whose message names its safety system. */
const MODERATED = /safety system|moderation|content[ _-]?policy|safety_violations/i;

/**
 * The `openai-image` protocol: OpenAI's image routes, which OpenAI and OpenAI-compatible gateways (new-api, one-api
 * and the resellers built on them) serve for their image models. Without references POST {base}/images/generations
 * (JSON); with references POST {base}/images/edits (multipart, each reference as an `image` file). Either answers with
 * the image once it is made, as `b64_json` or a `url`, so `submit` does the work and `poll` hands it over.
 */
export function createOpenAIImageAdapter({
    apiKey, baseUrl = "https://api.openai.com/v1", provider = "openai-image", fetch = globalThis.fetch, maxConcurrent = 5, sizes = "openai",
}: OpenAIImageOptions): ProviderAdapter {
    const size = (task: ImageTask) => sizes === "none" ? undefined : sizes === "exact" ? `${task.width}x${task.height}` : OPENAI_SIZES[task.aspectRatio] ?? "1024x1024";

    async function call(path: string, body: BodyInit, headers: Record<string, string>): Promise<Json> {
        let response: Response;
        try {
            response = await fetch(endpoint(baseUrl, path), {
                method: "POST",
                headers: { authorization: `Bearer ${apiKey}`, accept: "application/json", ...headers },
                body,
                // A high-quality image can take a minute or two; it is still one request.
                signal: AbortSignal.timeout(240_000),
            });
        } catch (error) {
            throw new GatewayError("PROVIDER_FAILED", `network: ${(error as Error).message}`, { retryable: true });
        }
        const text = await response.text();
        let json: Json | undefined;
        try { json = asObject(JSON.parse(text)); } catch { json = undefined; }
        if (!response.ok) {
            const error = asObject(json?.error);
            const detail = asString(error.message) || text.slice(0, 200);
            if ((response.status === 400 || response.status === 422) && (MODERATED.test(detail) || MODERATED.test(asString(error.code)))) {
                throw new GatewayError("MODERATION_BLOCKED", detail, { status: response.status });
            }
            throw errorFromStatus(response.status, detail);
        }
        if (!json) throw new GatewayError("PROVIDER_FAILED", `invalid JSON from provider (HTTP ${response.status})`, { retryable: true });
        return json;
    }

    async function generate(task: ImageTask): Promise<Record<string, string>> {
        const fields: Record<string, unknown> = { model: task.model, prompt: task.prompt, n: 1, size: size(task), user: task.endUserId, ...task.params };
        let json: Json;
        if (!task.references.length) {
            json = await call("images/generations", JSON.stringify(dropEmpty(fields)), { "content-type": "application/json" });
        } else {
            const form = new FormData();
            for (const [name, value] of Object.entries(dropEmpty(fields))) form.append(name, typeof value === "string" ? value : JSON.stringify(value));
            const files = await Promise.all(task.references.map((reference) => download(fetch, reference)));
            files.forEach((file, index) => form.append(files.length === 1 ? "image" : "image[]", file, `reference-${index + 1}.${file.type.split("/")[1] ?? "png"}`));
            json = await call("images/edits", form, {});
        }
        const result = parseImage(json);
        const usage = asObject(json.usage);
        const cost = provider === "openrouter" && typeof usage.cost === "number" ? Math.round(usage.cost * 1e6) : Number(usage.cost_microusd ?? NaN);
        if (Number.isSafeInteger(cost) && cost >= 0) result.providerCostMicrousd = String(cost);
        return result;
    }

    const toOutput = (handle: Record<string, string>) => {
        const width = Number(handle.width) || undefined;
        const height = Number(handle.height) || undefined;
        return { url: handle.image, ...(handle.providerCostMicrousd ? { providerCostMicrousd: Number(handle.providerCostMicrousd) } : {}), ...(handle.contentType ? { contentType: handle.contentType } : {}), ...(width && height ? { width, height } : {}) };
    };

    return {
        provider,
        mode: "live",
        kinds: ["image"],
        maxConcurrent,
        pollIntervalMs: 200,

        async run(task) {
            if (task.kind !== "image") throw new GatewayError("INVALID_INPUT", "the image routes only make images", { retryable: false });
            return toOutput(await generate(task));
        },

        async submit(task) {
            if (task.kind !== "image") throw new GatewayError("INVALID_INPUT", "the image routes only make images", { retryable: false });
            return generate(task);
        },

        async poll(handle) {
            return { state: "succeeded", output: toOutput(handle) };
        },
    };
}

/** The first image of an answer: base64 bytes (as a data: URI, with their type and size) or the provider's URL. */
function parseImage(json: Json): Record<string, string> {
    const first = asObject(Array.isArray(json.data) ? json.data[0] : undefined);
    const b64 = asString(first.b64_json);
    if (b64) {
        const bytes = Buffer.from(b64, "base64");
        const info = imageInfo(bytes);
        if (!info) throw new GatewayError("PROVIDER_FAILED", "b64_json is not a PNG, JPEG or WebP image", { retryable: false });
        return { image: `data:${info.contentType};base64,${b64}`, contentType: info.contentType, width: String(info.width), height: String(info.height) };
    }
    const url = asString(first.url);
    if (/^https?:\/\//.test(url)) return { image: url };
    throw new GatewayError("PROVIDER_FAILED", "no image in the answer", { retryable: true });
}

/** A reference image as a file to upload: data: URIs are decoded, links downloaded. */
async function download(fetch: FetchLike, reference: MediaInput): Promise<Blob> {
    const inline = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(reference.url);
    if (inline) {
        const bytes = inline[2] ? Buffer.from(inline[3], "base64") : Buffer.from(decodeURIComponent(inline[3]));
        return new Blob([bytes], { type: inline[1] || imageInfo(bytes)?.contentType || "image/png" });
    }
    let response: Response;
    try {
        response = await fetch(reference.url, { signal: AbortSignal.timeout(60_000) });
    } catch (error) {
        throw new GatewayError("PROVIDER_FAILED", `reference download: ${(error as Error).message}`, { retryable: true });
    }
    if (!response.ok) throw new GatewayError("PROVIDER_FAILED", `reference download: HTTP ${response.status}`, { retryable: response.status >= 500 });
    const bytes = new Uint8Array(await response.arrayBuffer());
    return new Blob([bytes], { type: imageInfo(bytes)?.contentType ?? response.headers.get("content-type") ?? "image/png" });
}

function dropEmpty(fields: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== null));
}
