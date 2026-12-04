export const GATEWAY_ERROR_CODES = [
    "RATE_LIMITED",
    "MODERATION_BLOCKED",
    "INVALID_INPUT",
    "PROVIDER_AUTH",
    "PROVIDER_BALANCE",
    "PROVIDER_FAILED",
    "NOT_FOUND",
] as const;
export type GatewayErrorCode = (typeof GATEWAY_ERROR_CODES)[number];

const RETRYABLE_BY_DEFAULT: readonly GatewayErrorCode[] = ["RATE_LIMITED", "PROVIDER_FAILED"];

/**
 * A provider failure, normalized. `retryable` says whether trying the same call again later can help
 * (rate limits, 5xx, network); moderation, bad input, auth and balance problems never are.
 */
export class GatewayError extends Error {
    readonly retryable: boolean;
    readonly status?: number;

    constructor(readonly code: GatewayErrorCode, readonly detail = "", options: { retryable?: boolean; status?: number } = {}) {
        super(detail ? `${code}: ${detail}` : code);
        this.name = "GatewayError";
        this.retryable = options.retryable ?? RETRYABLE_BY_DEFAULT.includes(code);
        this.status = options.status;
    }
}

export function errorFromStatus(status: number, detail: string, overrides: Partial<Record<number, GatewayErrorCode>> = {}): GatewayError {
    const override = overrides[status];
    if (override) return new GatewayError(override, detail, { status });
    if (status === 401 || status === 403) return new GatewayError("PROVIDER_AUTH", detail, { status });
    if (status === 402) return new GatewayError("PROVIDER_BALANCE", detail, { status });
    if (status === 404) return new GatewayError("NOT_FOUND", detail, { status });
    if (status === 429) return new GatewayError("RATE_LIMITED", detail, { status });
    if (status === 400 || status === 422) return new GatewayError("INVALID_INPUT", detail, { status });
    return new GatewayError("PROVIDER_FAILED", detail, { status, retryable: status >= 500 });
}
