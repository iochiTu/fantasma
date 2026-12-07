import { GatewayError, errorFromStatus, type GatewayErrorCode } from "./errors";
import type { FetchLike } from "./types";

// Provider JSON is untyped; adapters read it defensively through these helpers.
export type Json = Record<string, unknown>;

export function asObject(value: unknown): Json {
    return value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
}

export function asString(value: unknown): string {
    return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

/** A short, key-free description of a provider error body, for logs. */
function errorDetail(body: unknown, text: string): string {
    const json = asObject(body);
    const nested = asString(asObject(json.error).message);
    if (nested) return nested;
    if (Array.isArray(json.detail)) return json.detail.map((item) => asString(asObject(item).msg)).filter(Boolean).join("; ");
    return asString(json.detail) || asString(json.message) || text.slice(0, 200);
}

/**
 * `path` under `baseUrl`, keeping the base's own path: ("https://cp.compshare.cn/minimax", "v2/x") →
 * "https://cp.compshare.cn/minimax/v2/x". Providers often serve an API under a prefix.
 */
export function endpoint(baseUrl: string | URL, path: string): URL {
    const base = new URL(baseUrl);
    if (!base.pathname.endsWith("/")) base.pathname += "/";
    return new URL(path.replace(/^\/+/, ""), base);
}

/** fetch + JSON with provider errors normalized to GatewayError. */
export async function requestJson(
    fetchImpl: FetchLike,
    url: string | URL,
    init: RequestInit,
    statusOverrides: Partial<Record<number, GatewayErrorCode>> = {},
): Promise<Json> {
    let response: Response;
    try {
        response = await fetchImpl(url, { ...init, signal: init.signal ?? AbortSignal.timeout(30_000) });
    } catch (error) {
        throw new GatewayError("PROVIDER_FAILED", `network: ${(error as Error).message}`, { retryable: true });
    }
    const text = await response.text();
    let body: unknown = undefined;
    try {
        body = text ? JSON.parse(text) : {};
    } catch {
        body = undefined;
    }
    if (!response.ok) throw errorFromStatus(response.status, errorDetail(body, text), statusOverrides);
    if (body === undefined) throw new GatewayError("PROVIDER_FAILED", `invalid JSON from provider (HTTP ${response.status})`, { retryable: true });
    return asObject(body);
}
