import { generationRequestSchema, type ModelCatalogEntry } from "@fantasmai/contracts";
import { LOCALE_NAMES, SUPPORTED_LOCALES, DEFAULT_LOCALE, textDirection, type I18n, type Locale } from "@fantasmai/i18n";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { requestId } from "hono/request-id";
import { ZodError } from "zod";
import { loadCatalog } from "./catalog";
import { ApiError, errorBody, validationError } from "./errors";
import { i18nFor, requestLocale } from "./i18n";

type Env = { Variables: { locale: Locale; i18n: I18n; requestId: string } };

export type AppOptions = {
    catalog?: ModelCatalogEntry[];
    /** Browser origins allowed to call the API (web app, Expo web). */
    corsOrigins?: string[];
};

export function createApp({ catalog = loadCatalog(), corsOrigins = ["http://localhost:3100", "http://localhost:8081", "http://localhost:8090"] }: AppOptions = {}) {
    const app = new Hono<Env>();

    app.use("*", requestId());
    app.use("*", cors({ origin: corsOrigins, allowHeaders: ["Content-Type", "Authorization", "Accept-Language"], exposeHeaders: ["Content-Language", "X-Request-Id"] }));
    app.use("*", async (c, next) => {
        const locale = requestLocale({ query: c.req.query("locale"), acceptLanguage: c.req.header("Accept-Language") });
        c.set("locale", locale);
        c.set("i18n", i18nFor(locale));
        await next();
        c.header("Content-Language", locale);
        c.header("Vary", "Accept-Language", { append: true });
    });

    app.get("/health", (c) => c.json({ ok: true }));

    app.get("/v1/locales", (c) => c.json({
        default: DEFAULT_LOCALE,
        current: c.get("locale"),
        locales: SUPPORTED_LOCALES.map((tag) => ({ tag, name: LOCALE_NAMES[tag], dir: textDirection(tag) })),
    }));

    app.get("/v1/models", (c) => c.json({ models: catalog }));

    app.post("/v1/generations", async (c) => {
        const body = generationRequestSchema.parse(await c.req.json().catch(() => ({})));
        const model = catalog.find((entry) => entry.id === body.modelId);
        if (!model?.enabled) throw new ApiError("MODEL_UNAVAILABLE");
        // Phase 1: moderate → estimate → hold credits → submit to the provider → return the job.
        throw new ApiError("NOT_IMPLEMENTED");
    });

    app.notFound(() => { throw new ApiError("NOT_FOUND"); });

    app.onError((error, c) => {
        const apiError = error instanceof ApiError ? error
            : error instanceof ZodError ? validationError(error)
                : error instanceof HTTPException && error.status === 404 ? new ApiError("NOT_FOUND")
                    : null;
        if (!apiError) console.error("[api] unhandled error", { requestId: c.get("requestId"), error });
        const resolved = apiError ?? new ApiError("INTERNAL");
        const locale = c.get("locale") ?? DEFAULT_LOCALE;
        c.header("Content-Language", locale);
        return c.json(errorBody(resolved, c.get("i18n") ?? i18nFor(locale), c.get("requestId")), resolved.status as 400);
    });

    return app;
}
