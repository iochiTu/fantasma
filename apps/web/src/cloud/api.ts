import { apiErrorSchema, type ApiErrorCode } from "@fantasmai/contracts";
import type { z } from "zod";
import { i18n, t } from "@workbench/lib/i18n";
import { cloudConfig } from "./config";

/** An API error, with its message already in the user's language. NETWORK: the API couldn't be reached. */
export class CloudApiError extends Error {
    constructor(readonly code: ApiErrorCode | "NETWORK", message: string, readonly status?: number, /** What was wrong, as codes. */ readonly fields?: Record<string, string[]>) {
        super(message);
        this.name = "CloudApiError";
    }
}

/** A signed-in request to the Fantasmai API. Errors become CloudApiError; aborts stay aborts. */
export async function cloudFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const { accessToken } = await import("./auth");
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${await accessToken()}`);
    headers.set("Accept-Language", i18n.language);
    let response: Response;
    try {
        response = await fetch(`${cloudConfig().apiUrl}${path}`, { ...init, headers, cache: "no-store" });
    } catch {
        init.signal?.throwIfAborted();
        throw new CloudApiError("NETWORK", t("errors:NETWORK"));
    }
    if (response.ok) return response;
    const body = apiErrorSchema.safeParse(await response.json().catch(() => null));
    if (body.success) throw new CloudApiError(body.data.error.code, body.data.error.message, response.status, body.data.error.fields);
    throw new CloudApiError("INTERNAL", t("errors:INTERNAL"), response.status);
}

export async function cloudJson<T>(path: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>, init?: RequestInit): Promise<T> {
    return schema.parse(await (await cloudFetch(path, init)).json());
}
