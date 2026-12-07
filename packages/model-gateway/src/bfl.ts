import { GatewayError } from "./errors";
import { asObject, asString, requestJson } from "./http";
import type { FetchLike, ProviderAdapter } from "./types";

/** Output sizes per aspect ratio: about one megapixel, sides multiples of 16. */
export const FLUX_SIZES = {
    "1:1": [1024, 1024],
    "16:9": [1360, 768],
    "9:16": [768, 1360],
} as const satisfies Record<string, readonly [number, number]>;

export type BflOptions = {
    apiKey: string;
    /** https://api.bfl.ai (global), or a regional host such as https://api.eu.bfl.ai. */
    baseUrl?: string;
    /** The provider's name in settings and stored tasks. */
    provider?: string;
    fetch?: FetchLike;
    /** BFL allows 24 active tasks per key; keep headroom for retries. */
    maxConcurrent?: number;
};

const MAX_REFERENCES = 8;
const MODERATED = new Set(["Request Moderated", "Content Moderated"]);
const FAILED = new Set(["Error", "Failed"]);

/**
 * Black Forest Labs FLUX.2 (docs.bfl.ai). Submit: POST /v1/<model> with `x-key`; the response's
 * `polling_url` is polled until `status` is "Ready" and `result.sample` holds a signed URL that is
 * valid for 10 minutes. Statuses not listed here (Pending, Queued, …) count as still running.
 */
export function createBflAdapter({ apiKey, baseUrl = "https://api.bfl.ai", provider = "bfl", fetch = globalThis.fetch, maxConcurrent = 20 }: BflOptions): ProviderAdapter {
    const base = new URL(baseUrl);

    // The polling URL comes from the provider and gets our key: only ever send it to BFL hosts.
    function checkedPollingUrl(raw: string): string {
        const url = new URL(raw);
        const trusted = url.host === base.host || (url.protocol === "https:" && (url.hostname === "bfl.ai" || url.hostname.endsWith(".bfl.ai")));
        if (!trusted) throw new GatewayError("PROVIDER_FAILED", `refusing to poll untrusted host ${url.hostname}`, { retryable: false });
        return url.toString();
    }

    return {
        provider,
        mode: "live",
        kinds: ["image"],
        maxConcurrent,
        pollIntervalMs: 1500,

        async submit(task) {
            if (task.kind !== "image") throw new GatewayError("INVALID_INPUT", "FLUX.2 only generates images", { retryable: false });
            if (task.references.length > MAX_REFERENCES) throw new GatewayError("INVALID_INPUT", `at most ${MAX_REFERENCES} reference images`, { retryable: false });
            const body: Record<string, unknown> = {
                prompt: task.prompt,
                width: task.width,
                height: task.height,
                output_format: "jpeg",
                safety_tolerance: 2,
            };
            if (task.seed !== undefined) body.seed = task.seed;
            if (task.endUserId) body.user = task.endUserId;
            task.references.forEach((reference, index) => {
                body[index === 0 ? "input_image" : `input_image_${index + 1}`] = reference.url;
            });
            const json = await requestJson(fetch, new URL(`/v1/${encodeURIComponent(task.model)}`, base), {
                method: "POST",
                headers: { "x-key": apiKey, "content-type": "application/json", accept: "application/json" },
                body: JSON.stringify(body),
            });
            const id = asString(json.id);
            const pollingUrl = asString(json.polling_url);
            if (!id || !pollingUrl) throw new GatewayError("PROVIDER_FAILED", "submit response has no id or polling_url", { retryable: false });
            return { id, pollingUrl: checkedPollingUrl(pollingUrl) };
        },

        async poll(handle) {
            const json = await requestJson(fetch, checkedPollingUrl(handle.pollingUrl), { headers: { "x-key": apiKey, accept: "application/json" } });
            const status = asString(json.status);
            if (status === "Ready") {
                const sample = asString(asObject(json.result).sample) || asString(json.sample);
                if (!sample) return { state: "failed", error: new GatewayError("PROVIDER_FAILED", "Ready without result.sample", { retryable: false }) };
                return { state: "succeeded", output: { url: sample, contentType: "image/jpeg" } };
            }
            if (MODERATED.has(status)) return { state: "failed", error: new GatewayError("MODERATION_BLOCKED", status) };
            if (FAILED.has(status)) return { state: "failed", error: new GatewayError("PROVIDER_FAILED", status, { retryable: false }) };
            if (status === "Task not found") return { state: "failed", error: new GatewayError("NOT_FOUND", status) };
            return { state: "pending" };
        },
    };
}
