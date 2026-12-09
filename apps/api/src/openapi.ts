import {
    IDEMPOTENCY_HEADER, MAX_WAIT_SEC, apiErrorSchema, assetImportSchema, assetSchema, creditBalanceSchema, generationJobSchema,
    generationRequestSchema, meResponseSchema, modelCatalogEntrySchema, RENDER_SECONDS_PER_CREDIT, renderRequestSchema,
} from "@fantasmai/contracts";
import { toJsonSchemaCompat } from "@modelcontextprotocol/sdk/server/zod-json-schema-compat.js";
import type { ZodTypeAny } from "zod";

/**
 * The agent-facing part of the REST API as OpenAPI 3.1, built from the shared zod contracts so it can't
 * drift from what the API accepts. Import it in a custom GPT's Actions (auth: API key, Bearer) or any
 * OpenAPI tool. Summaries stay short: GPT Actions cut descriptions at 300 characters.
 */

function schema(zod: ZodTypeAny): Record<string, unknown> {
    const { $schema: _schema, ...rest } = toJsonSchemaCompat(zod as never) as Record<string, unknown>;
    return rest;
}

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (body: Record<string, unknown>) => ({ content: { "application/json": { schema: body } } });
const error = { description: "Error: a code and a message in the request's language.", ...json(ref("Error")) };
const errors = { 401: error, 402: error, 404: error, 422: error, 429: error };
const idParam = { name: "id", in: "path", required: true, schema: { type: "string" } };
const jobResponse = (description: string) => ({ description, ...json({ type: "object", properties: { job: ref("GenerationJob") }, required: ["job"] }) });

export function openApiDocument(baseUrl: string) {
    return {
        openapi: "3.1.0",
        info: {
            title: "Fantasmai API",
            version: "1.0.0",
            description: "Generate images and short video clips with a Fantasmai account. Upload reference images or frames, start a job, "
                + `wait for it (GET /v1/generations/{id}?wait=${MAX_WAIT_SEC}), then download each result's url. Credits are held when a job starts; only finished outputs are charged.`,
        },
        servers: [{ url: baseUrl }],
        security: [{ apiKey: [] }],
        paths: {
            "/v1/me": {
                get: { operationId: "getAccount", summary: "The signed-in account and its credit balance.", responses: { 200: { description: "Account", ...json(ref("Me")) }, 401: error } },
            },
            "/v1/models": {
                get: {
                    operationId: "listModels", summary: "Models with their capabilities, durations, resolutions, aspect ratios and credit prices.", security: [],
                    responses: { 200: { description: "Models", ...json({ type: "object", properties: { models: { type: "array", items: ref("Model") } }, required: ["models"] }) } },
                },
            },
            "/v1/assets": {
                post: {
                    operationId: "uploadImage",
                    summary: "Add a PNG, JPEG or WebP image (a reference or video frame) or an MP3, M4A, AAC, WAV or Ogg file (render music), ≤ 20 MB: a public url, base64 data, or the raw file.",
                    requestBody: {
                        required: true,
                        content: {
                            "application/json": { schema: ref("AssetImport") },
                            "image/*": { schema: { type: "string", format: "binary" } },
                            "audio/*": { schema: { type: "string", format: "binary" } },
                        },
                    },
                    responses: { 201: { description: "The new asset", ...json({ type: "object", properties: { asset: ref("Asset") }, required: ["asset"] }) }, ...errors },
                },
            },
            "/v1/assets/{id}": {
                get: {
                    operationId: "getAsset", summary: "One asset, with a fresh download url.", parameters: [idParam],
                    responses: { 200: { description: "Asset", ...json({ type: "object", properties: { asset: ref("Asset") }, required: ["asset"] }) }, ...errors },
                },
                delete: {
                    operationId: "deleteAsset",
                    summary: "Delete a file this key made (an upload, or a job's result) for good. ASSET_IN_USE (409) while an unfinished job uses it.",
                    parameters: [idParam],
                    responses: { 204: { description: "Deleted" }, 409: error, ...errors },
                },
            },
            "/v1/generations": {
                post: {
                    operationId: "startGeneration",
                    summary: "Start an image job (kind \"image\") or a video clip (kind \"video\"). Returns at once; follow it with getGeneration.",
                    parameters: [{
                        name: IDEMPOTENCY_HEADER, in: "header", required: false, schema: { type: "string", maxLength: 255 },
                        description: "Unique per request; a retry with the same key returns the first job instead of paying again.",
                    }],
                    requestBody: { required: true, ...json(ref("GenerationRequest")) },
                    responses: { 200: jobResponse("The job this Idempotency-Key already started"), 202: jobResponse("Job started"), 409: error, ...errors },
                },
                get: {
                    operationId: "listGenerations", summary: "Recent jobs, newest first.",
                    parameters: [{ name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 100 } }],
                    responses: { 200: { description: "Jobs", ...json({ type: "object", properties: { jobs: { type: "array", items: ref("GenerationJob") } }, required: ["jobs"] }) }, 401: error },
                },
            },
            "/v1/renders": {
                post: {
                    operationId: "startRender",
                    summary: `Join video clips in order into one MP4 with captions and a music bed. 1 credit per started ${RENDER_SECONDS_PER_CREDIT} s. Returns a job; follow it with getGeneration.`,
                    parameters: [{
                        name: IDEMPOTENCY_HEADER, in: "header", required: false, schema: { type: "string", maxLength: 255 },
                        description: "Unique per request; a retry with the same key returns the first job instead of paying again.",
                    }],
                    requestBody: { required: true, ...json(ref("RenderRequest")) },
                    responses: { 200: jobResponse("The job this Idempotency-Key already started"), 202: jobResponse("Render started"), 409: error, 503: error, ...errors },
                },
            },
            "/v1/generations/{id}": {
                get: {
                    operationId: "getGeneration",
                    summary: `A job's status and results. wait=N (≤ ${MAX_WAIT_SEC}) waits up to N seconds for it to finish.`,
                    parameters: [idParam, { name: "wait", in: "query", required: false, schema: { type: "integer", minimum: 0, maximum: MAX_WAIT_SEC } }],
                    responses: { 200: jobResponse("Job"), ...errors },
                },
            },
            "/v1/generations/{id}/cancel": {
                post: {
                    operationId: "cancelGeneration", summary: "Stop a job. Finished outputs are kept and charged; the rest is refunded.", parameters: [idParam],
                    responses: { 200: jobResponse("Job"), ...errors },
                },
            },
        },
        components: {
            securitySchemes: { apiKey: { type: "http", scheme: "bearer", description: "A Fantasmai API key (fm_…), made in the web app: account menu → Agents & API." } },
            schemas: {
                Me: schema(meResponseSchema),
                Credits: schema(creditBalanceSchema),
                Model: schema(modelCatalogEntrySchema),
                AssetImport: schema(assetImportSchema),
                Asset: schema(assetSchema),
                GenerationRequest: schema(generationRequestSchema),
                GenerationJob: schema(generationJobSchema),
                RenderRequest: schema(renderRequestSchema.omit({ kind: true })),
                Error: schema(apiErrorSchema),
            },
        },
    };
}
