import { GatewayError, errorFromStatus } from "./errors";
import { asObject, asString, endpoint, requestJson, type Json } from "./http";
import type { FetchLike, ImageTask, PollResult, ProviderAdapter, VideoTask } from "./types";

export type FalOptions = {
    apiKey: string;
    /** fal's queue: https://queue.fal.run (the default), or a proxy serving the same API. */
    baseUrl?: string;
    provider?: string;
    fetch?: FetchLike;
    /** fal runs 10 requests at once per account by default; keep headroom. */
    maxConcurrent?: number;
};

/** fal's errors name the safety checker or a content policy when it refuses a prompt or an output. */
const MODERATED = /content[ _-]?policy|nsfw|safety|moderat/i;

/**
 * The `fal` protocol: fal.ai's queue (docs.fal.ai/model-endpoints/queue), one API in front of hundreds of image and
 * video models, each named by its endpoint id (e.g. "fal-ai/flux-2-pro", "fal-ai/kling-video/v2.1/standard/image-to-video").
 * POST {base}/{model} queues a request; its `status_url` is polled until COMPLETED, then `response_url` holds the result.
 *
 * Models differ in their inputs, so the body uses the names most of them share: `prompt`, `image_size` {width,height}
 * and `aspect_ratio`, `seed`, `image_urls` (references), and for video `image_url` (first frame), `end_image_url`,
 * `duration` (seconds, as a string), `resolution`, `generate_audio`. fal ignores fields a model doesn't take; a model
 * that names one differently gets it from its route's params (CATALOG_MODELS), which win over these.
 */
export function createFalAdapter({ apiKey, baseUrl = "https://queue.fal.run", provider = "fal", fetch = globalThis.fetch, maxConcurrent = 8 }: FalOptions): ProviderAdapter {
    const base = new URL(baseUrl);
    const headers = { authorization: `Key ${apiKey}`, accept: "application/json" };

    // Status and result URLs come from the provider and get our key: only ever send them to fal hosts.
    function checked(raw: string): string {
        const url = new URL(raw);
        const falHost = url.hostname === "fal.run" || url.hostname.endsWith(".fal.run") || url.hostname === "fal.ai" || url.hostname.endsWith(".fal.ai");
        if (url.host !== base.host && !(url.protocol === "https:" && falHost)) {
            throw new GatewayError("PROVIDER_FAILED", `refusing to send the key to ${url.hostname}`, { retryable: false });
        }
        return url.toString();
    }

    function failure(detail: string, type = ""): GatewayError {
        if (MODERATED.test(detail) || MODERATED.test(type)) return new GatewayError("MODERATION_BLOCKED", detail || type);
        return new GatewayError("PROVIDER_FAILED", detail || type || "failed", { retryable: false });
    }

    return {
        provider,
        mode: "live",
        kinds: ["image", "video"],
        maxConcurrent,
        pollIntervalMs: 2000,

        async submit(task) {
            if (task.kind === "audio") throw new GatewayError("INVALID_INPUT", "the fal protocol makes images and video", { retryable: false });
            // A param of null takes a field away (settings are JSON, which has no undefined).
            const body = Object.fromEntries(Object.entries({ ...(task.kind === "image" ? imageInput(task) : videoInput(task)), ...task.params }).filter(([, value]) => value !== null));
            const json = await requestJson(fetch, endpoint(base, task.model), {
                method: "POST",
                headers: { ...headers, "content-type": "application/json" },
                body: JSON.stringify(body),
            });
            const requestId = asString(json.request_id);
            const statusUrl = asString(json.status_url);
            const responseUrl = asString(json.response_url);
            const cancelUrl = asString(json.cancel_url);
            if (!requestId || !statusUrl || !responseUrl) throw new GatewayError("PROVIDER_FAILED", "queue answer has no request_id, status_url or response_url", { retryable: false });
            return { requestId, statusUrl: checked(statusUrl), responseUrl: checked(responseUrl), ...(cancelUrl ? { cancelUrl: checked(cancelUrl) } : {}) };
        },

        async poll(handle): Promise<PollResult> {
            const status = await requestJson(fetch, checked(handle.statusUrl), { headers });
            const state = asString(status.status);
            // IN_QUEUE, IN_PROGRESS, or a state this code doesn't know yet.
            if (state !== "COMPLETED") return { state: "pending" };
            if (status.error) return { state: "failed", error: failure(asString(status.error), asString(status.error_type)) };
            let response: Response;
            try {
                response = await fetch(checked(handle.responseUrl), { headers, signal: AbortSignal.timeout(30_000) });
            } catch (error) {
                throw new GatewayError("PROVIDER_FAILED", `network: ${(error as Error).message}`, { retryable: true });
            }
            const text = await response.text();
            let result: Json | undefined;
            try { result = asObject(JSON.parse(text)); } catch { result = undefined; }
            if (!response.ok) {
                // A finished request whose result is an error: 422 for refused or bad input, final; 5xx may pass.
                const details = Array.isArray(result?.detail) ? result.detail.map(asObject) : [];
                const detail = details.map((item) => asString(item.msg)).filter(Boolean).join("; ") || asString(result?.detail) || text.slice(0, 200);
                const types = details.map((item) => asString(item.type)).join(" ");
                if (MODERATED.test(types) || MODERATED.test(detail)) return { state: "failed", error: new GatewayError("MODERATION_BLOCKED", detail, { status: response.status }) };
                const error = errorFromStatus(response.status, detail);
                if (error.retryable) throw error;
                return { state: "failed", error };
            }
            const output = result && parseOutput(result);
            if (!output) return { state: "failed", error: new GatewayError("PROVIDER_FAILED", "no image or video in the result", { retryable: false }) };
            return { state: "succeeded", output };
        },

        async cancel(handle) {
            const target = handle.cancelUrl || (handle.statusUrl ? handle.statusUrl.replace(/\/status(?=\?|$)/, "/cancel") : "");
            if (!target) return;
            await fetch(checked(target), {
                method: "PUT",
                headers,
                signal: AbortSignal.timeout(10_000),
            }).then((res) => res.body?.cancel()).catch(() => undefined);
        },
    };

}

function imageInput(task: ImageTask): Json {
    return {
        prompt: task.prompt,
        num_images: 1,
        image_size: { width: task.width, height: task.height },
        aspect_ratio: task.aspectRatio,
        enable_safety_checker: true,
        ...(task.seed === undefined ? {} : { seed: task.seed }),
        ...(task.references.length ? { image_urls: task.references.map((reference) => reference.url) } : {}),
    };
}

function videoInput(task: VideoTask): Json {
    return {
        prompt: task.prompt,
        duration: String(task.durationSec),
        aspect_ratio: task.aspectRatio,
        resolution: task.resolution,
        generate_audio: task.generateAudio,
        ...(task.firstFrame ? { image_url: task.firstFrame.url } : {}),
        ...(task.lastFrame ? { end_image_url: task.lastFrame.url } : {}),
        ...(task.references.length ? { image_urls: task.references.map((reference) => reference.url) } : {}),
    };
}

/** The result's file: `images[0]`, `image` or `video`, each `{url, content_type?, width?, height?}`. */
function parseOutput(result: Json) {
    const file = asObject(Array.isArray(result.images) ? result.images[0] : undefined);
    const media = asString(file.url) ? file : asString(asObject(result.image).url) ? asObject(result.image) : asObject(result.video);
    const url = asString(media.url);
    if (!url) return undefined;
    const width = Number(media.width) || undefined;
    const height = Number(media.height) || undefined;
    const contentType = asString(media.content_type) || undefined;
    return { url, ...(contentType ? { contentType } : {}), ...(width && height ? { width, height } : {}) };
}
