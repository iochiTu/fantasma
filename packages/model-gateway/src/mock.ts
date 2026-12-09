import { GatewayError } from "./errors";
import { mockSpeechSeconds, renderSpeechPlaceholder } from "./mock-audio";
import { MOCK_CLIP } from "./mock-clip";
import { renderPlaceholder } from "./png";
import type { GenerationTask, ProviderAdapter } from "./types";

export type MockOptions = {
    /** Provider this adapter stands in for, so catalog routing stays the same as with a real key. */
    provider: string;
    /** What it makes: images (the default, standing in for an image provider), video and/or speech. */
    kinds?: readonly GenerationTask["kind"][];
    /** How long a task stays "running" before its output is ready. Default 2.5 s for images, 8 s for video, 1.5 s for speech. */
    delayMs?: number;
    now?: () => number;
};

const MAX_SIDE = 768;

function hash(text: string): number {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return h >>> 0;
}

/**
 * Local stand-in for an image, video or speech provider, for development without API keys. It never calls the
 * network: after `delayMs` it returns a placeholder PNG, a short placeholder MP4, or a WAV with a beep per word
 * (renderSpeechPlaceholder), as a data: URI. Put
 * "mock:moderated", "mock:fail" or "mock:reject" in a prompt to exercise moderation, failure and
 * rejected submits.
 */
export function createMockAdapter({ provider, kinds = ["image"], delayMs, now = Date.now }: MockOptions): ProviderAdapter {
    let counter = 0;
    return {
        provider,
        mode: "mock",
        kinds,
        maxConcurrent: 8,
        pollIntervalMs: 500,

        async submit(task) {
            if (!kinds.includes(task.kind)) throw new GatewayError("INVALID_INPUT", `this mock provider doesn't make ${task.kind}`, { retryable: false });
            const prompt = task.kind === "audio" ? task.text : task.prompt;
            if (prompt.includes("mock:reject")) throw new GatewayError("MODERATION_BLOCKED", "mock rejection");
            counter += 1;
            const common = {
                id: `mock_${counter}_${now()}`,
                kind: task.kind,
                readyAt: String(now() + (delayMs ?? (task.kind === "video" ? 8000 : task.kind === "audio" ? 1500 : 2500))),
                outcome: prompt.includes("mock:moderated") ? "moderated" : prompt.includes("mock:fail") ? "fail" : "ok",
            };
            if (task.kind === "video") return { ...common, durationSec: String(task.durationSec) };
            if (task.kind === "audio") return { ...common, text: task.text };
            const scale = Math.min(1, MAX_SIDE / Math.max(task.width, task.height));
            return {
                ...common,
                seed: String(hash(`${task.prompt}|${task.seed ?? counter}`)),
                width: String(Math.round(task.width * scale)),
                height: String(Math.round(task.height * scale)),
            };
        },

        async poll(handle) {
            if (now() < Number(handle.readyAt)) return { state: "pending" };
            if (handle.outcome === "moderated") return { state: "failed", error: new GatewayError("MODERATION_BLOCKED", "mock moderation") };
            if (handle.outcome === "fail") return { state: "failed", error: new GatewayError("PROVIDER_FAILED", "mock failure", { retryable: false }) };
            if (handle.kind === "video") {
                // Always the same 2-second clip; the duration reported is the one asked for, as a provider would.
                const { width, height, base64 } = MOCK_CLIP;
                return { state: "succeeded", output: { url: `data:video/mp4;base64,${base64}`, contentType: "video/mp4", width, height, durationSec: Number(handle.durationSec) } };
            }
            if (handle.kind === "audio") {
                const durationSec = mockSpeechSeconds(handle.text);
                const wav = renderSpeechPlaceholder(handle.text, durationSec);
                return { state: "succeeded", output: { url: `data:audio/wav;base64,${Buffer.from(wav).toString("base64")}`, contentType: "audio/wav", durationSec } };
            }
            const width = Number(handle.width);
            const height = Number(handle.height);
            const png = renderPlaceholder(width, height, Number(handle.seed));
            return { state: "succeeded", output: { url: `data:image/png;base64,${png.toString("base64")}`, contentType: "image/png", width, height } };
        },
    };
}
