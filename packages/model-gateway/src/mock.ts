import { GatewayError } from "./errors";
import { renderPlaceholder } from "./png";
import type { ProviderAdapter } from "./types";

export type MockOptions = {
    /** Provider this adapter stands in for, so catalog routing stays the same as with a real key. */
    provider: string;
    /** How long a task stays "running" before its output is ready. */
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
 * Local stand-in for an image provider, for development without API keys. It never calls the network:
 * after `delayMs` it returns a placeholder PNG as a data: URI. Put "mock:moderated", "mock:fail" or
 * "mock:reject" in a prompt to exercise moderation, failure and rejected submits.
 */
export function createMockAdapter({ provider, delayMs = 2500, now = Date.now }: MockOptions): ProviderAdapter {
    let counter = 0;
    return {
        provider,
        mode: "mock",
        kinds: ["image"],
        maxConcurrent: 8,
        pollIntervalMs: 500,

        async submit(task) {
            if (task.kind !== "image") throw new GatewayError("INVALID_INPUT", "the mock provider only makes images", { retryable: false });
            if (task.prompt.includes("mock:reject")) throw new GatewayError("MODERATION_BLOCKED", "mock rejection");
            const scale = Math.min(1, MAX_SIDE / Math.max(task.width, task.height));
            counter += 1;
            return {
                id: `mock_${counter}_${now()}`,
                readyAt: String(now() + delayMs),
                seed: String(hash(`${task.prompt}|${task.seed ?? counter}`)),
                width: String(Math.round(task.width * scale)),
                height: String(Math.round(task.height * scale)),
                outcome: task.prompt.includes("mock:moderated") ? "moderated" : task.prompt.includes("mock:fail") ? "fail" : "ok",
            };
        },

        async poll(handle) {
            if (now() < Number(handle.readyAt)) return { state: "pending" };
            if (handle.outcome === "moderated") return { state: "failed", error: new GatewayError("MODERATION_BLOCKED", "mock moderation") };
            if (handle.outcome === "fail") return { state: "failed", error: new GatewayError("PROVIDER_FAILED", "mock failure", { retryable: false }) };
            const width = Number(handle.width);
            const height = Number(handle.height);
            const png = renderPlaceholder(width, height, Number(handle.seed));
            return { state: "succeeded", output: { url: `data:image/png;base64,${png.toString("base64")}`, contentType: "image/png", width, height } };
        },
    };
}
