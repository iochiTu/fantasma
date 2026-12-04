import { GatewayError, type GatewayErrorCode } from "./errors";
import { asObject, asString, requestJson, type Json } from "./http";
import type { FetchLike, ProviderAdapter } from "./types";

export type MinimaxOptions = {
    apiKey: string;
    /** https://api.minimax.io (international). */
    baseUrl?: string;
    fetch?: FetchLike;
    maxConcurrent?: number;
};

const RESOLUTIONS: Record<string, string> = { "480p": "480P", "768p": "768P", "2k": "2K" };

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
}

/**
 * MiniMax H3 through the v2 video API (platform.minimax.io): POST /v2/video_generation with a
 * `content` array (text plus images tagged first_frame / last_frame / reference_image), then
 * GET /v2/query/video_generation/{task_id} until `task.status` is "succeeded" and `task.content.url`
 * holds a time-limited download URL. HTTP status codes carry the error class.
 */
export function createMinimaxAdapter({ apiKey, baseUrl = "https://api.minimax.io", fetch = globalThis.fetch, maxConcurrent = 5 }: MinimaxOptions): ProviderAdapter {
    const base = new URL(baseUrl);
    const headers = { authorization: `Bearer ${apiKey}`, "content-type": "application/json", accept: "application/json" };

    return {
        provider: "minimax",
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
            const json = await requestJson(fetch, new URL("/v2/video_generation", base), {
                method: "POST",
                headers,
                body: JSON.stringify({
                    model: task.model,
                    content,
                    resolution,
                    duration: task.durationSec,
                    // Image-to-video takes its shape from the first frame; text-to-video must name a ratio.
                    ratio: usesFrames ? "adaptive" : task.aspectRatio,
                    generate_audio: task.generateAudio,
                }),
            }, { 422: "MODERATION_BLOCKED" });
            checkBaseResp(json);
            const taskId = asString(json.task_id);
            if (!taskId) throw new GatewayError("PROVIDER_FAILED", "submit response has no task_id", { retryable: false });
            return { taskId };
        },

        async poll(handle) {
            const json = await requestJson(fetch, new URL(`/v2/query/video_generation/${encodeURIComponent(handle.taskId)}`, base), { headers });
            checkBaseResp(json);
            const task = json.task ? asObject(json.task) : json;
            const status = asString(task.status);
            if (status === "succeeded") {
                const url = asString(asObject(task.content).url);
                if (!url) return { state: "failed", error: new GatewayError("PROVIDER_FAILED", "succeeded without content.url", { retryable: false }) };
                const durationSec = Number(task.duration) || undefined;
                return { state: "succeeded", output: { url, contentType: "video/mp4", durationSec } };
            }
            if (status === "failed" || status === "cancelled") {
                const error = asObject(task.error);
                const code = asString(error.code);
                const moderated = code === "1026" || code === "1027";
                return { state: "failed", error: new GatewayError(moderated ? "MODERATION_BLOCKED" : "PROVIDER_FAILED", `${status} ${code} ${asString(error.message)}`.trim(), { retryable: false }) };
            }
            return { state: "pending" };
        },
    };
}
