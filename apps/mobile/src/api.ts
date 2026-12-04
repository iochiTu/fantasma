import AsyncStorage from "@react-native-async-storage/async-storage";
import {
    apiErrorSchema,
    assetListSchema,
    generationJobResponseSchema,
    meResponseSchema,
    modelListSchema,
    type ApiErrorCode,
    type GenerationRequest,
} from "@fantasmai/contracts";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { i18n } from "./i18n";

const TOKEN_KEY = "fantasmai:devToken";
const API_PORT = 8787;

/**
 * Where the API runs. EXPO_PUBLIC_API_URL wins. Otherwise, in development, the API is on the machine
 * that serves the app: the page's host on web, Metro's host in Expo Go, the emulator's host alias on
 * Android.
 */
export function apiBaseUrl(): string {
    const configured = process.env.EXPO_PUBLIC_API_URL;
    if (configured) return configured.replace(/\/$/, "");
    const webHost = Platform.OS === "web" ? (globalThis as { location?: Location }).location?.hostname : undefined;
    if (webHost) return `http://${webHost}:${API_PORT}`;
    const metroHost = Constants.expoConfig?.hostUri?.split(":")[0];
    if (metroHost) return `http://${metroHost}:${API_PORT}`;
    return Platform.OS === "android" ? `http://10.0.2.2:${API_PORT}` : `http://localhost:${API_PORT}`;
}

let token: Promise<string> | null = null;

/**
 * Development sign-in: a random id saved on the device, sent as `Bearer dev_<id>`. Replaced by the real
 * auth provider's session token once one is chosen.
 */
function devToken(): Promise<string> {
    token ??= (async () => {
        const saved = await AsyncStorage.getItem(TOKEN_KEY).catch(() => null);
        if (saved) return saved;
        const id = Array.from({ length: 24 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)]).join("");
        const created = `dev_${id}`;
        await AsyncStorage.setItem(TOKEN_KEY, created).catch(() => undefined);
        return created;
    })();
    return token;
}

/** An API failure. `code` has a translation under errors:<code>. */
export class ApiClientError extends Error {
    constructor(readonly code: ApiErrorCode | "NETWORK", readonly status: number, readonly fields?: Record<string, string[]>) {
        super(code);
        this.name = "ApiClientError";
    }
}

async function request<T>(path: string, schema: { parse(input: unknown): T }, init: { method?: string; body?: unknown } = {}): Promise<T> {
    let response: Response;
    try {
        response = await fetch(`${apiBaseUrl()}${path}`, {
            method: init.method ?? "GET",
            headers: {
                Authorization: `Bearer ${await devToken()}`,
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
    models: () => request("/v1/models", modelListSchema),
    me: () => request("/v1/me", meResponseSchema),
    createGeneration: (body: GenerationRequest) => request("/v1/generations", generationJobResponseSchema, { method: "POST", body }),
    generation: (id: string) => request(`/v1/generations/${encodeURIComponent(id)}`, generationJobResponseSchema),
    assets: (cursor?: string) => request(`/v1/assets?limit=30${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, assetListSchema),
};
