import { randomUUID } from "node:crypto";
import { GatewayError } from "./errors";
import { asObject, asString, endpoint, requestJson, type Json } from "./http";
import { imageInfo } from "./image-info";
import type { FetchLike, MediaInput, ProviderAdapter } from "./types";

export type CompshareImageOptions = {
    apiKey: string;
    /** https://cp.compshare.cn (the default). */
    baseUrl?: string;
    provider?: string;
    /** Output size tier: "1K" (default, about one megapixel like the other image models), "2K" or "4K". */
    resolution?: "1K" | "2K" | "4K";
    fetch?: FetchLike;
    maxConcurrent?: number;
};

const ASPECT_RATIOS = new Set(["21:9", "16:9", "5:4", "4:3", "3:2", "1:1", "2:3", "3:4", "4:5", "9:16"]);
const MAX_REFERENCES = 10;
const MAX_REFERENCE_BYTES = 30 * 1024 * 1024;

/** Compshare answers some errors with HTTP 200 and a non-zero `RetCode`. */
export function checkRetCode(json: Json) {
    const retCode = Number(json.RetCode ?? 0);
    if (retCode) throw new GatewayError("PROVIDER_FAILED", `${retCode} ${asString(json.Message)}`.trim(), { retryable: false });
}

/**
 * The `compshare-image` protocol: Compshare's image tasks (MiniMax-H3-Image, Qwen-Image), docs at
 * compshare.cn/docs/minimax-h3/api/minimax-h3-image-api. POST {base}/image/v1/tasks makes one PNG; GET
 * {base}/image/v1/tasks/{id} until it ends, then `task.output_url`. Reference images can't be links: each is
 * uploaded first (upload_urls → PUT to their storage → assets) and passed by `asset_id`.
 */
export function createCompshareImageAdapter({
    apiKey, baseUrl = "https://cp.compshare.cn", provider = "compshare-image", resolution = "1K", fetch = globalThis.fetch, maxConcurrent = 5,
}: CompshareImageOptions): ProviderAdapter {
    const headers = { authorization: `Bearer ${apiKey}`, "content-type": "application/json", accept: "application/json" };
    const post = async (path: string, body: Json, extra: Record<string, string> = {}) => {
        const json = await requestJson(fetch, endpoint(baseUrl, path), { method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify(body) });
        checkRetCode(json);
        return json;
    };

    async function download(input: MediaInput): Promise<Uint8Array<ArrayBuffer>> {
        const data = /^data:[\w/+.-]+;base64,(.*)$/s.exec(input.url);
        if (data) return new Uint8Array(Buffer.from(data[1], "base64"));
        let response: Response;
        try {
            response = await fetch(input.url, { signal: AbortSignal.timeout(60_000) });
        } catch (error) {
            throw new GatewayError("PROVIDER_FAILED", `reference download: ${(error as Error).message}`, { retryable: true });
        }
        if (!response.ok) throw new GatewayError("INVALID_INPUT", `reference download: HTTP ${response.status}`, { retryable: response.status >= 500 });
        return new Uint8Array(await response.arrayBuffer());
    }

    /** Uploads one reference image to Compshare and returns its asset id. */
    async function upload(input: MediaInput, index: number): Promise<string> {
        const bytes = await download(input);
        const info = imageInfo(bytes);
        if (!info) throw new GatewayError("INVALID_INPUT", "reference image must be PNG, JPEG or WebP", { retryable: false });
        if (bytes.length > MAX_REFERENCE_BYTES) throw new GatewayError("INVALID_INPUT", "reference image is over 30 MiB", { retryable: false });
        const file = { file_name: `reference-${index + 1}.${info.extension}`, content_type: info.contentType, file_size: bytes.length };
        const target = await post("image/v1/upload_urls", file);
        let put: Response;
        try {
            put = await fetch(asString(target.upload_url), {
                method: "PUT",
                headers: {
                    "content-type": info.contentType,
                    authorization: asString(target.authorization),
                    bucket: asString(target.bucket),
                    ufile_indicated_region: asString(target.region),
                },
                body: bytes,
                signal: AbortSignal.timeout(120_000),
            });
        } catch (error) {
            throw new GatewayError("PROVIDER_FAILED", `reference upload: ${(error as Error).message}`, { retryable: true });
        }
        if (!put.ok) throw new GatewayError("PROVIDER_FAILED", `reference upload: HTTP ${put.status}`, { retryable: put.status >= 500, status: put.status });
        const registered = await post("image/v1/assets", { object_key: asString(target.object_key), ...file, width: info.width, height: info.height });
        const assetId = asString(asObject(registered.reference).asset_id);
        if (!assetId) throw new GatewayError("PROVIDER_FAILED", "asset registration returned no asset_id", { retryable: false });
        return assetId;
    }

    return {
        provider,
        mode: "live",
        kinds: ["image"],
        maxConcurrent,
        pollIntervalMs: 3000,

        async submit(task) {
            if (task.kind !== "image") throw new GatewayError("INVALID_INPUT", "this provider only generates images", { retryable: false });
            if (!ASPECT_RATIOS.has(task.aspectRatio)) throw new GatewayError("INVALID_INPUT", `unsupported aspect ratio ${task.aspectRatio}`, { retryable: false });
            if (task.references.length > MAX_REFERENCES) throw new GatewayError("INVALID_INPUT", `at most ${MAX_REFERENCES} reference images`, { retryable: false });
            const assetIds: string[] = [];
            for (const [index, reference] of task.references.entries()) assetIds.push(await upload(reference, index));
            const json = await post("image/v1/tasks", {
                model: task.model,
                prompt: task.prompt,
                aspect_ratio: task.aspectRatio,
                resolution,
                ...(assetIds.length ? { reference_images: assetIds.map((asset_id) => ({ asset_id })) } : {}),
            }, { "idempotency-key": task.idempotencyKey || randomUUID() });
            const taskId = asString(json.task_id);
            if (!taskId) throw new GatewayError("PROVIDER_FAILED", "submit response has no task_id", { retryable: false });
            return { taskId };
        },

        async poll(handle) {
            const json = await requestJson(fetch, endpoint(baseUrl, `image/v1/tasks/${encodeURIComponent(handle.taskId)}`), { headers });
            checkRetCode(json);
            const task = asObject(json.task);
            const status = asString(task.status);
            if (status === "succeeded") {
                const url = asString(task.output_url);
                if (!url) return { state: "failed", error: new GatewayError("PROVIDER_FAILED", "succeeded without output_url", { retryable: false }) };
                const input = asObject(task.input);
                return { state: "succeeded", output: { url, contentType: "image/png", width: Number(input.width) || undefined, height: Number(input.height) || undefined } };
            }
            if (status === "failed" || status === "cancelled" || status === "blocked") {
                const detail = `${status} ${asString(task.error_code)} ${asString(task.error_message)}`.trim();
                return { state: "failed", error: new GatewayError(status === "blocked" ? "MODERATION_BLOCKED" : "PROVIDER_FAILED", detail, { retryable: false }) };
            }
            return { state: "pending" };
        },

        async cancel(handle) {
            if (!handle.taskId) return;
            await fetch(endpoint(baseUrl, `image/v1/tasks/${encodeURIComponent(handle.taskId)}`), {
                method: "DELETE",
                headers,
                signal: AbortSignal.timeout(10_000),
            }).then((res) => res.body?.cancel()).catch(() => undefined);
        },
    };
}
