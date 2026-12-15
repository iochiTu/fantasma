import type { ApiErrorCode } from "@fantasmai/contracts";
import { accessToken, SignedOutError } from "./auth";
import { apiUrl } from "./config";
import { i18n } from "./i18n";

export class ApiError extends Error {
    constructor(readonly code: ApiErrorCode | "NETWORK", message: string, readonly fields?: Record<string, string[]>) {
        super(message);
        this.name = "ApiError";
    }
}

/** Calls the API as the signed-in staff member, in the portal's language. */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const token = await accessToken();
    if (!token) throw new SignedOutError();
    let response: Response;
    try {
        response = await fetch(`${apiUrl()}${path}`, {
            method: init.method ?? "GET",
            headers: {
                Authorization: `Bearer ${token}`,
                "Accept-Language": i18n.language,
                ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
            },
            body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        });
    } catch {
        throw new ApiError("NETWORK", i18n.t("errors:NETWORK"));
    }
    if (response.status === 204) return undefined as T;
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = (body as { error?: { code?: ApiErrorCode; message?: string; fields?: Record<string, string[]> } }).error;
        const code = error?.code ?? "INTERNAL";
        throw new ApiError(code, i18n.exists(`errors:${code}`) ? i18n.t(`errors:${code}`) : error?.message ?? code, error?.fields);
    }
    return body as T;
}

/** Downloads a file the API makes (a CSV export) as the signed-in staff member, and saves it as `filename`. */
export async function download(path: string, filename: string): Promise<void> {
    const token = await accessToken();
    if (!token) throw new SignedOutError();
    let response: Response;
    try {
        response = await fetch(`${apiUrl()}${path}`, { headers: { Authorization: `Bearer ${token}`, "Accept-Language": i18n.language } });
    } catch {
        throw new ApiError("NETWORK", i18n.t("errors:NETWORK"));
    }
    if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: { code?: ApiErrorCode; message?: string; fields?: Record<string, string[]> } };
        const code = body.error?.code ?? "INTERNAL";
        throw new ApiError(code, i18n.exists(`errors:${code}`) ? i18n.t(`errors:${code}`) : body.error?.message ?? code, body.error?.fields);
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** A query string without empty values. */
export function query(params: Record<string, string | number | undefined | null>): string {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
    const text = search.toString();
    return text ? `?${text}` : "";
}
