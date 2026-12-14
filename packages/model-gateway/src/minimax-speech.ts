import { GatewayError, type GatewayErrorCode } from "./errors";
import { asObject, asString, endpoint, requestJson, type Json } from "./http";
import type { FetchLike, ProviderAdapter } from "./types";

export type MinimaxSpeechOptions = {
    apiKey: string;
    /** Where the API lives, up to (not including) `/v1`: https://api.minimax.io (the default) or a provider serving the same API. */
    baseUrl?: string;
    provider?: string;
    fetch?: FetchLike;
    maxConcurrent?: number;
};

/**
 * Our voice ids (contracts SPEECH_VOICES) → MiniMax system voices. MiniMax's voices are named per language, but
 * they read other languages too when `language_boost` names the text's language.
 */
export const MINIMAX_VOICES: Record<string, string> = {
    "calm-woman": "English_CalmWoman",
    "wise-woman": "English_Wiselady",
    "friendly-man": "English_FriendlyPerson",
    "deep-man": "English_ManWithDeepVoice",
    "patient-man": "English_PatientMan",
};

/** BCP-47 primary language → MiniMax's `language_boost`. Anything else is "auto". */
const LANGUAGES: Record<string, string> = {
    en: "English", es: "Spanish", pt: "Portuguese", zh: "Chinese", fr: "French", de: "German", it: "Italian", ja: "Japanese",
    ko: "Korean", ru: "Russian", ar: "Arabic", tr: "Turkish", nl: "Dutch", vi: "Vietnamese", id: "Indonesian", th: "Thai",
    pl: "Polish", hi: "Hindi", uk: "Ukrainian",
};

export function minimaxLanguage(language: string | undefined): string {
    const primary = language?.toLowerCase().split(/[-_]/)[0] ?? "";
    if (language?.toLowerCase() === "zh-hk" || language?.toLowerCase() === "yue") return "Chinese,Yue";
    return LANGUAGES[primary] ?? "auto";
}

const STATUS_CODES: Record<number, GatewayErrorCode> = {
    1001: "PROVIDER_FAILED",
    1002: "RATE_LIMITED",
    1039: "RATE_LIMITED",
    1004: "PROVIDER_AUTH",
    2049: "PROVIDER_AUTH",
    1008: "PROVIDER_BALANCE",
    1026: "MODERATION_BLOCKED",
    1027: "MODERATION_BLOCKED",
    1042: "INVALID_INPUT",
    2013: "INVALID_INPUT",
};

/**
 * The `minimax-speech` protocol: MiniMax's synchronous text-to-speech (T2A v2). POST {base}/v1/t2a_v2 answers with
 * the audio once it is made, so `submit` does the work and `poll` hands the result over at once. The audio comes back
 * as a download URL that lasts 24 hours (`output_format: "url"`); the job runner copies it to storage right away.
 */
export function createMinimaxSpeechAdapter({
    apiKey, baseUrl = "https://api.minimax.io", provider = "minimax-speech", fetch = globalThis.fetch, maxConcurrent = 5,
}: MinimaxSpeechOptions): ProviderAdapter {
    async function synthesize(task: Parameters<ProviderAdapter["submit"]>[0]) {
        if (task.kind !== "audio") throw new GatewayError("INVALID_INPUT", "MiniMax speech only makes audio", { retryable: false });
        const voice = MINIMAX_VOICES[task.voice];
        if (!voice) throw new GatewayError("INVALID_INPUT", `unknown voice ${task.voice}`, { retryable: false });
        const json = await requestJson(fetch, endpoint(baseUrl, "v1/t2a_v2"), {
            method: "POST",
            headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", accept: "application/json" },
            body: JSON.stringify({
                model: task.model,
                text: task.text,
                stream: false,
                voice_setting: { voice_id: voice, speed: 1, vol: 1, pitch: 0 },
                audio_setting: { sample_rate: 32000, bitrate: 128000, format: "mp3", channel: 1 },
                language_boost: minimaxLanguage(task.language),
                output_format: "url",
            }),
            // Speech for a long line can take a while; it is still one request.
            signal: AbortSignal.timeout(120_000),
        });
        return parseSpeech(json);
    }

    const toOutput = (handle: Record<string, string>) => {
        const durationSec = Number(handle.durationMs) / 1000;
        return { url: handle.audio, contentType: "audio/mpeg", ...(durationSec > 0 ? { durationSec } : {}) };
    };

    return {
        provider,
        mode: "live",
        kinds: ["audio"],
        maxConcurrent,
        pollIntervalMs: 200,

        async run(task) {
            return toOutput(await synthesize(task));
        },

        async submit(task) {
            return synthesize(task);
        },

        async poll(handle) {
            return { state: "succeeded", output: toOutput(handle) };
        },
    };
}

/** The audio from a T2A v2 answer: a URL (output_format "url"), or hex bytes as a data: URI if a provider sends those. */
export function parseSpeech(json: Json): { audio: string; durationMs: string } {
    const base = asObject(json.base_resp);
    const code = Number(base.status_code ?? 0);
    if (code) {
        throw new GatewayError(STATUS_CODES[code] ?? "PROVIDER_FAILED", `${code} ${asString(base.status_msg)}`.trim(), {
            retryable: code === 1001 || code === 1002 || code === 1039 || code === 1000,
        });
    }
    const audio = asString(asObject(json.data).audio);
    if (!audio) throw new GatewayError("PROVIDER_FAILED", "no audio in the answer", { retryable: true });
    const durationMs = asString(asObject(json.extra_info).audio_length);
    if (/^https?:\/\//.test(audio)) return { audio, durationMs };
    if (!/^[0-9a-f]+$/i.test(audio) || audio.length % 2) throw new GatewayError("PROVIDER_FAILED", "audio is neither a URL nor hex", { retryable: false });
    return { audio: `data:audio/mpeg;base64,${Buffer.from(audio, "hex").toString("base64")}`, durationMs };
}
