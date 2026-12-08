import {
    apiErrorSchema,
    assetListSchema,
    assetResponseSchema,
    generationJobResponseSchema,
    meResponseSchema,
    modelListSchema,
    redeemReferralResponseSchema,
    referralResponseSchema,
    type ApiErrorCode,
    type GenerationRequest,
} from "@fantasmai/contracts";
import { accessToken } from "./auth";
import { devMachineHost } from "./devMachine";
import { i18n } from "./i18n";

const API_PORT = 8787;

/** Where the API runs. EXPO_PUBLIC_API_URL wins; otherwise port 8787 on the machine serving the app. */
export function apiBaseUrl(): string {
    const configured = process.env.EXPO_PUBLIC_API_URL;
    if (configured) return configured.replace(/\/$/, "");
    return `http://${devMachineHost()}:${API_PORT}`;
}

/** An API failure. `code` has a translation under errors:<code>. */
export class ApiClientError extends Error {
    constructor(readonly code: ApiErrorCode | "NETWORK", readonly status: number, readonly fields?: Record<string, string[]>) {
        super(code);
        this.name = "ApiClientError";
    }
}

async function request<T>(path: string, schema: { parse(input: unknown): T }, init: { method?: string; body?: unknown; public?: boolean } = {}): Promise<T> {
    const token = await accessToken();
    if (!token && !init.public) throw new ApiClientError("UNAUTHENTICATED", 401);
    let response: Response;
    try {
        response = await fetch(`${apiBaseUrl()}${path}`, {
            method: init.method ?? "GET",
            headers: {
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
                "Accept-Language": i18n.language,
                ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
            },
            body: init.body === undefined ? undefined : JSON.stringify(init.body),
        });
    } catch {
        throw new ApiClientError("NETWORK", 0);
    }
    const json: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
        const parsed = apiErrorSchema.safeParse(json);
        throw new ApiClientError(parsed.success ? parsed.data.error.code : "INTERNAL", response.status, parsed.success ? parsed.data.error.fields : undefined);
    }
    return schema.parse(json);
}

/** The error code to translate for anything thrown by the API client. */
export function errorCode(error: unknown): ApiErrorCode | "NETWORK" {
    return error instanceof ApiClientError ? error.code : "INTERNAL";
}

export const api = {
    models: () => request("/v1/models", modelListSchema, { public: true }),
    me: () => request("/v1/me", meResponseSchema),
    createGeneration: (body: GenerationRequest) => request("/v1/generations", generationJobResponseSchema, { method: "POST", body }),
    generation: (id: string) => request(`/v1/generations/${encodeURIComponent(id)}`, generationJobResponseSchema),
    /** Stop a job: finished outputs are kept and charged, the rest of the hold is returned. */
    cancelGeneration: (id: string) => request(`/v1/generations/${encodeURIComponent(id)}/cancel`, generationJobResponseSchema, { method: "POST" }),
    referral: () => request("/v1/referrals", referralResponseSchema),
    redeemReferral: (code: string) => request("/v1/referrals/redeem", redeemReferralResponseSchema, { method: "POST", body: { code } }),
    asset: (id: string) => request(`/v1/assets/${encodeURIComponent(id)}`, assetResponseSchema),
    assets: (cursor?: string) => request(`/v1/assets?limit=30${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, assetListSchema),
};
