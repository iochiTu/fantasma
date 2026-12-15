import { GatewayError, type GatewayErrorCode } from "./errors";
import { asObject, asString, endpoint, requestJson, type Json } from "./http";
import type { FetchLike, ProviderAdapter } from "./types";

export type MinimaxOptions = {
    apiKey: string;
    /**
     * Where the v2 API lives, up to (not including) `/v2`: https://api.minimax.io (MiniMax, international,
     * the default) or a provider that serves the same API, e.g. https://cp.compshare.cn/minimax.
     */
    baseUrl?: string;
    /** The provider's name in settings and stored tasks. */
    provider?: string;
    /**
     * How the provider takes the sound switch: MiniMax's `generate_audio`, or `mute_audio` (the inverse;
     * Compshare). Providers that copy the API differ here.
     */
    audioField?: "generate_audio" | "mute_audio";
    fetch?: FetchLike;
    maxConcurrent?: number;
};

const RESOLUTIONS: Record<string, string> = { "480p": "480P", "768p": "768P", "1080p": "1080P", "2k": "2K", "4k": "4K" };

/** Legacy `base_resp.status_code` values, in case a 200 response still carries one. */
const BASE_RESP_CODES: Record<number, GatewayErrorCode> = {
    1002: "RATE_LIMITED",
    1004: "PROVIDER_AUTH",
    2049: "PROVIDER_AUTH",
    1008: "PROVIDER_BALANCE",
    1026: "MODERATION_BLOCKED",
    1027: "MODERATION_BLOCKED",
    2013: "INVALID_INPUT",
};

function checkBaseResp(json: Json) {
    const code = Number(asObject(json.base_resp).status_code ?? 0);
    if (code) throw new GatewayError(BASE_RESP_CODES[code] ?? "PROVIDER_FAILED", `${code} ${asString(asObject(json.base_resp).status_msg)}`.trim(), { retryable: code === 1002 });
    // Some providers answer errors with HTTP 200 and their own code (Compshare: `RetCode`).
    const retCode = Number(json.RetCode ?? 0);
    if (retCode) throw new GatewayError("PROVIDER_FAILED", `${retCode} ${asString(json.Message)}`.trim(), { retryable: false });
}

/**
 * The `minimax-v2` protocol: MiniMax H3 through the v2 video API, as MiniMax serves it
 * (platform.minimax.io) and as others copy it (Compshare, PackyAPI). POST {base}/v2/video_generation with
 * a `content` array (text plus images tagged first_frame / last_frame / reference_image), then
 * GET {base}/v2/query/video_generation/{task_id} until `task.status` ends; `task.content.url` holds a
 * time-limited download URL. HTTP status codes carry the error class.
 */
export function createMinimaxAdapter({
    apiKey, baseUrl = "https://api.minimax.io", provider = "minimax", audioField = "generate_audio", fetch = globalThis.fetch, maxConcurrent = 5,
}: MinimaxOptions): ProviderAdapter {
    const headers = { authorization: `Bearer ${apiKey}`, "content-type": "application/json", accept: "application/json" };

    return {
        provider,
        mode: "live",
        kinds: ["video"],
        maxConcurrent,
        pollIntervalMs: 5000,

        async submit(task) {
            if (task.kind !== "video") throw new GatewayError("INVALID_INPUT", "MiniMax H3 only generates video", { retryable: false });
            const resolution = RESOLUTIONS[task.resolution];
            if (!resolution) throw new GatewayError("INVALID_INPUT", `unsupported resolution ${task.resolution}`, { retryable: false });
            const usesFrames = Boolean(task.firstFrame || task.lastFrame);
            if (usesFrames && task.references.length) throw new GatewayError("INVALID_INPUT", "frames and reference images can't be mixed", { retryable: false });
            const content: Json[] = [{ type: "text", text: task.prompt }];
            if (task.firstFrame) content.push({ type: "image_url", image_url: { url: task.firstFrame.url }, role: "first_frame" });
            if (task.lastFrame) content.push({ type: "image_url", image_url: { url: task.lastFrame.url }, role: "last_frame" });
            for (const reference of task.references) content.push({ type: "image_url", image_url: { url: reference.url }, role: "reference_image" });
            const json = await requestJson(fetch, endpoint(baseUrl, "v2/video_generation"), {
                method: "POST",
                headers: task.idempotencyKey ? { ...headers, "idempotency-key": task.idempotencyKey } : headers,
                body: JSON.stringify({
                    model: task.model,
                    content,
                    resolution,
                    duration: task.durationSec,
                    // Image-to-video takes its shape from the first frame; text-to-video must name a ratio.
                    ratio: usesFrames ? "adaptive" : task.aspectRatio,
                    ...(audioField === "mute_audio" ? { mute_audio: !task.generateAudio } : { generate_audio: task.generateAudio }),
                }),
            }, { 422: "MODERATION_BLOCKED" });
            checkBaseResp(json);
            const taskId = asString(json.task_id);
            if (!taskId) throw new GatewayError("PROVIDER_FAILED", "submit response has no task_id", { retryable: false });
            return { taskId };
        },

        async poll(handle) {
            const json = await requestJson(fetch, endpoint(baseUrl, `v2/query/video_generation/${encodeURIComponent(handle.taskId)}`), { headers });
            checkBaseResp(json);
            const task = json.task ? asObject(json.task) : json;
            const status = asString(task.status);
            if (status === "succeeded") {
                const url = asString(asObject(task.content).url);
                if (!url) return { state: "failed", error: new GatewayError("PROVIDER_FAILED", "succeeded without content.url", { retryable: false }) };
                const durationSec = Number(task.duration) || undefined;
                return { state: "succeeded", output: { url, contentType: "video/mp4", durationSec } };
            }
            if (status === "failed" || status === "cancelled" || status === "blocked") {
                const error = asObject(task.error);
                const code = asString(error.code);
                const moderated = status === "blocked" || code === "1026" || code === "1027";
                return { state: "failed", error: new GatewayError(moderated ? "MODERATION_BLOCKED" : "PROVIDER_FAILED", `${status} ${code} ${asString(error.message)}`.trim(), { retryable: false }) };
            }
            return { state: "pending" };
        },

        async cancel(handle) {
            if (!handle.taskId) return;
            await fetch(endpoint(baseUrl, `v2/video_generation/${encodeURIComponent(handle.taskId)}`), {
                method: "DELETE",
                headers,
                signal: AbortSignal.timeout(10_000),
            }).then((res) => res.body?.cancel()).catch(() => undefined);
        },
    };
}
