import { randomUUID } from "node:crypto";
import { checkRetCode } from "./compshare-image";
import { GatewayError } from "./errors";
import { asObject, asString, endpoint, requestJson } from "./http";
import type { FetchLike, ProviderAdapter } from "./types";

export type CompshareSpeechOptions = {
    apiKey: string;
    /** https://cp.compshare.cn (the default). */
    baseUrl?: string;
    provider?: string;
    fetch?: FetchLike;
    maxConcurrent?: number;
};

/**
 * Our voice ids (contracts SPEECH_VOICES) → Compshare's preset voices (GET {base}/audio/v1/voices). The recordings are Chinese, but
 * IndexTTS speaks every language it knows with them. There are two women and two men, so the patient man is the deep one, slower.
 */
export const COMPSHARE_VOICES: Record<string, { voiceId: string; speed?: number }> = {
    "calm-woman": { voiceId: "01a0a95a-52fa-7129-bbd0-8a622a37111b" }, // 晚晴
    "wise-woman": { voiceId: "01a0a957-517a-727f-a0e6-4fc14c6e57a2" }, // 知夏
    "friendly-man": { voiceId: "01a0a955-e464-7e6c-8272-99bb05f97d45" }, // 明川
    "deep-man": { voiceId: "01a0a95d-9255-79a5-9050-4eca1064620d" }, // 承泽
    "patient-man": { voiceId: "01a0a95d-9255-79a5-9050-4eca1064620d", speed: 0.88 },
};

const LANGUAGES: Record<string, string> = { zh: "ZH", en: "EN", ja: "JA", es: "ES", ar: "AR" };

/**
 * The language IndexTTS is told to read `text` in, or undefined when it speaks none that fits. The letters decide before `language`
 * does (a story's language can differ from one line's), and without either Latin letters are read as English.
 */
export function compshareLanguage(text: string, language?: string): string | undefined {
    const named = language?.toLowerCase().split(/[-_]/)[0];
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return "JA";
    if (/\p{Script=Arabic}/u.test(text)) return named && named !== "ar" && !(named in LANGUAGES) ? undefined : "AR";
    if (/\p{Script=Han}/u.test(text)) return named === "ja" ? "JA" : "ZH";
    if (/[\p{Script=Hangul}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Hebrew}\p{Script=Thai}\p{Script=Devanagari}]/u.test(text)) return undefined;
    if (!named || named === "und") return /[¿¡ñ]/i.test(text) ? "ES" : "EN";
    // Latin letters in a line of a Chinese, Japanese or Arabic story: a name or an English phrase.
    return named === "zh" || named === "ja" || named === "ar" ? "EN" : LANGUAGES[named];
}

/**
 * The `compshare-speech` protocol: Compshare's speech tasks (IndexTTS 2.5), docs at
 * compshare.cn/docs/minimax-h3/api/text-to-speech-api, with the same `sk-ml-` key as its videos and images. POST
 * {base}/audio/v1/speech/jobs reads one text of at most 2,000 characters; GET …/jobs/{id} until it ends, then `task.output_url`, a WAV.
 * The answer carries no length, so the job runner measures the file.
 */
export function createCompshareSpeechAdapter({
    apiKey, baseUrl = "https://cp.compshare.cn", provider = "compshare-speech", fetch = globalThis.fetch, maxConcurrent = 5,
}: CompshareSpeechOptions): ProviderAdapter {
    const headers = { authorization: `Bearer ${apiKey}`, "content-type": "application/json", accept: "application/json" };
    const jobUrl = (taskId: string, action = "") => endpoint(baseUrl, `audio/v1/speech/jobs/${encodeURIComponent(taskId)}${action}`);

    return {
        provider,
        mode: "live",
        kinds: ["audio"],
        maxConcurrent,
        pollIntervalMs: 2000,

        async submit(task) {
            if (task.kind !== "audio") throw new GatewayError("INVALID_INPUT", "this provider only makes speech", { retryable: false });
            const voice = COMPSHARE_VOICES[task.voice];
            if (!voice) throw new GatewayError("INVALID_INPUT", `unknown voice ${task.voice}`, { retryable: false });
            const language = compshareLanguage(task.text, task.language);
            // Not the request's fault: a provider that knows the language may still read it.
            if (!language) throw new GatewayError("NOT_FOUND", `${task.model} doesn't speak ${task.language ?? "this language"} (only Chinese, English, Japanese, Spanish and Arabic)`, { retryable: false });
            const json = await requestJson(fetch, endpoint(baseUrl, "audio/v1/speech/jobs"), {
                method: "POST",
                // Sent again after a lost answer, the same key finds the task already made.
                headers: { ...headers, "idempotency-key": task.idempotencyKey || randomUUID() },
                body: JSON.stringify({
                    model: task.model, text: task.text, language, voice: { source: "preset", voice_id: voice.voiceId }, speed: voice.speed ?? 1, auto_emotion: true, ...task.params,
                }),
            });
            checkRetCode(json);
            const taskId = asString(json.task_id);
            if (!taskId) throw new GatewayError("PROVIDER_FAILED", "submit response has no task_id", { retryable: false });
            return { taskId };
        },

        async poll(handle) {
            const json = await requestJson(fetch, jobUrl(handle.taskId), { headers });
            checkRetCode(json);
            const task = asObject(json.task);
            const status = asString(task.status);
            if (status === "succeeded") {
                const url = asString(task.output_url);
                if (!url) return { state: "failed", error: new GatewayError("PROVIDER_FAILED", "succeeded without output_url", { retryable: false }) };
                return { state: "succeeded", output: { url, contentType: "audio/wav" } };
            }
            if (status === "failed" || status === "cancelled") {
                return { state: "failed", error: new GatewayError("PROVIDER_FAILED", `${status} ${asString(task.error_message)}`.trim(), { retryable: false }) };
            }
            return { state: "pending" };
        },

        async cancel(handle) {
            if (!handle.taskId) return;
            // Works only while it waits; one that has begun is finished and paid for.
            await fetch(jobUrl(handle.taskId, "/cancel"), { method: "POST", headers, signal: AbortSignal.timeout(10_000) }).then((res) => res.body?.cancel()).catch(() => undefined);
        },
    };
}
