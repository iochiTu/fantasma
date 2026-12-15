import { GatewayError, errorFromStatus } from "./errors";
import { asObject, asString, endpoint } from "./http";
import { MINIMAX_VOICES } from "./minimax-speech";
import type { FetchLike, ProviderAdapter } from "./types";

/** Our voice ids (contracts SPEECH_VOICES) → OpenAI's voices, for `voices=openai`. */
export const OPENAI_VOICES: Record<string, string> = {
    "calm-woman": "nova",
    "wise-woman": "sage",
    "friendly-man": "echo",
    "deep-man": "onyx",
    "patient-man": "fable",
};

export type OpenAISpeechOptions = {
    apiKey: string;
    /** Where the API lives, including `/v1`: https://api.openai.com/v1 (the default) or a gateway serving the same route. */
    baseUrl?: string;
    provider?: string;
    fetch?: FetchLike;
    maxConcurrent?: number;
    /**
     * Which names `voice` carries: "minimax" (MiniMax system voices, for gateways such as new-api that relay MiniMax
     * speech through this route; the default) or "openai" (alloy, nova…).
     */
    voices?: "minimax" | "openai";
};

/** Audio types the API stores (we ask for mp3; some gateways label it audio/mp3). */
const AUDIO_TYPES = new Set(["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/aac", "audio/ogg"]);

/**
 * The `openai-speech` protocol: OpenAI's text-to-speech route, POST {base}/audio/speech, which answers with the audio
 * bytes themselves. OpenAI-compatible gateways (new-api, one-api and the resellers built on them) serve other
 * companies' speech models through it. Like MiniMax's T2A it is one synchronous call: `submit` does the work and
 * `poll` hands the audio over as a data: URI. The answer carries no length, so the job runner measures the file.
 */
export function createOpenAISpeechAdapter({
    apiKey, baseUrl = "https://api.openai.com/v1", provider = "openai-speech", fetch = globalThis.fetch, maxConcurrent = 5, voices = "minimax",
}: OpenAISpeechOptions): ProviderAdapter {
    const names = voices === "openai" ? OPENAI_VOICES : MINIMAX_VOICES;
    async function synthesize(task: Parameters<ProviderAdapter["submit"]>[0]) {
        if (task.kind !== "audio") throw new GatewayError("INVALID_INPUT", "speech only makes audio", { retryable: false });
        const voice = names[task.voice];
        if (!voice) throw new GatewayError("INVALID_INPUT", `unknown voice ${task.voice}`, { retryable: false });
        let response: Response;
        try {
            response = await fetch(endpoint(baseUrl, "audio/speech"), {
                method: "POST",
                headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", accept: "audio/mpeg, application/json" },
                body: JSON.stringify({ model: task.model, input: task.text, voice, response_format: "mp3" }),
                // Speech for a long line can take a while; it is still one request.
                signal: AbortSignal.timeout(120_000),
            });
        } catch (error) {
            throw new GatewayError("PROVIDER_FAILED", `network: ${(error as Error).message}`, { retryable: true });
        }
        const contentType = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (!response.ok || !(AUDIO_TYPES.has(contentType) || (contentType === "application/octet-stream" && bytes.length))) {
            const text = new TextDecoder().decode(bytes.slice(0, 2000));
            let detail = text.slice(0, 200);
            try { detail = asString(asObject(asObject(JSON.parse(text)).error).message) || detail; } catch { /* not JSON */ }
            if (!response.ok) throw errorFromStatus(response.status, detail);
            throw new GatewayError("PROVIDER_FAILED", `no audio in the answer (${contentType || "no content type"}): ${detail}`, { retryable: true });
        }
        if (!bytes.length) throw new GatewayError("PROVIDER_FAILED", "empty audio", { retryable: true });
        const type = contentType === "audio/mp3" || contentType === "application/octet-stream" ? "audio/mpeg" : contentType === "audio/x-wav" ? "audio/wav" : contentType;
        return { audio: `data:${type};base64,${Buffer.from(bytes).toString("base64")}`, contentType: type };
    }

    return {
        provider,
        mode: "live",
        kinds: ["audio"],
        maxConcurrent,
        pollIntervalMs: 200,

        async run(task) {
            const result = await synthesize(task);
            return { url: result.audio, contentType: result.contentType };
        },

        async submit(task) {
            return synthesize(task);
        },

        async poll(handle) {
            return { state: "succeeded", output: { url: handle.audio, contentType: handle.contentType } };
        },
    };
}
