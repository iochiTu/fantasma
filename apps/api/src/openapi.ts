import {
    ASSET_KINDS, IDEMPOTENCY_HEADER, MAX_WAIT_SEC, apiErrorSchema, assetImportSchema, assetListSchema, assetSchema, creditBalanceSchema, creditsResponseSchema,
    generationJobSchema, generationRequestSchema, meResponseSchema, modelCatalogEntrySchema, RENDER_SECONDS_PER_CREDIT, SERVER_RENDER_CREDIT_MULTIPLIER, renderRequestSchema, storageStatusSchema,
    sceneShotsDraftRequestSchema, storyAnimaticRequestSchema, storyClipRequestSchema, storyCreateRequestSchema, storyKeyframeRequestSchema, storyListResponseSchema,
    storyRecordSchema, storyRenderRequestSchema, storyScriptDraftRequestSchema, storySheetRequestSchema,
} from "@fantasmai/contracts";
import { toJsonSchemaCompat } from "@modelcontextprotocol/sdk/server/zod-json-schema-compat.js";
import type { ZodTypeAny } from "zod";
import { chatCompletionRequestSchema } from "./text";

/**
 * The agent-facing part of the REST API as OpenAPI 3.1, built from the shared zod contracts so it can't
 * drift from what the API accepts. Import it in a custom GPT's Actions (auth: API key, Bearer) or any
 * OpenAPI tool. Summaries stay short: GPT Actions cut descriptions at 300 characters. It names every route an API
 * key may use (apiKeyMayUse) except /mcp; tests/agents.test.ts keeps the two in step.
 */

/** A component's JSON Schema. The converter points repeated parts at the schema's own root ("#/properties/…"), which here is the component. */
function schema(zod: ZodTypeAny, name: string): Record<string, unknown> {
    const { $schema: _schema, ...rest } = toJsonSchemaCompat(zod as never) as Record<string, unknown>;
    return rebase(rest, `#/components/schemas/${name}`) as Record<string, unknown>;
}

function rebase(value: unknown, root: string): unknown {
    if (Array.isArray(value)) return value.map((item) => rebase(item, root));
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
        key,
        key === "$ref" && typeof item === "string" && item.startsWith("#") && !item.startsWith("#/components/") ? root + item.slice(1) : rebase(item, root),
    ]));
}

/** The components built from the shared contracts. */
const ZOD_COMPONENTS: Record<string, ZodTypeAny> = {
    Me: meResponseSchema,
    Credits: creditBalanceSchema,
    CreditHistory: creditsResponseSchema,
    Storage: storageStatusSchema,
    Model: modelCatalogEntrySchema,
    AssetImport: assetImportSchema,
    Asset: assetSchema,
    AssetList: assetListSchema,
    GenerationRequest: generationRequestSchema,
    GenerationJob: generationJobSchema,
    RenderRequest: renderRequestSchema.omit({ kind: true }),
    ChatCompletionRequest: chatCompletionRequestSchema,
    Story: storyRecordSchema,
    StoryList: storyListResponseSchema,
    StoryCreateRequest: storyCreateRequestSchema,
    StoryScriptDraftRequest: storyScriptDraftRequestSchema,
    SceneShotsDraftRequest: sceneShotsDraftRequestSchema,
    StorySheetRequest: storySheetRequestSchema,
    StoryKeyframeRequest: storyKeyframeRequestSchema,
    StoryClipRequest: storyClipRequestSchema,
    StoryAnimaticRequest: storyAnimaticRequestSchema.omit({ notify: true }),
    StoryRenderRequest: storyRenderRequestSchema.omit({ notify: true }),
    Error: apiErrorSchema,
};

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (body: Record<string, unknown>) => ({ content: { "application/json": { schema: body } } });
const error = { description: "Error: a code and a message in the request's language.", ...json(ref("Error")) };
const errors = { 401: error, 402: error, 404: error, 422: error, 429: error };
const idParam = { name: "id", in: "path", required: true, schema: { type: "string" } };
const jobResponse = (description: string) => ({ description, ...json({ type: "object", properties: { job: ref("GenerationJob") }, required: ["job"] }) });
const idempotency = {
    name: IDEMPOTENCY_HEADER, in: "header", required: false, schema: { type: "string", maxLength: 255 },
    description: "Unique per request; a retry with the same key returns the first job instead of paying again.",
};
const query = (name: string, schema: Record<string, unknown>, description?: string) => ({ name, in: "query", required: false, schema, ...(description ? { description } : {}) });
const cursor = query("cursor", { type: "string" }, "nextCursor from the previous page.");
const storyIdParam = { ...idParam, description: "The story id." };
const sceneIdParam = { name: "sceneId", in: "path", required: true, schema: { type: "string" }, description: "A scene id from the story's scenes[]." };
const shotIdParam = { name: "shotId", in: "path", required: true, schema: { type: "string" }, description: "A shot id from the story's scenes[].shots[]." };
const takeResponse = { description: "Take started; follow jobId with getGeneration", ...json(ref("StoryTake")) };
/** A story take: its request body (if any) and summary. Writing a story stays in the apps. */
const storyTake = (operationId: string, summary: string, parameters: unknown[], body?: string) => ({
    post: {
        operationId, summary, parameters: [...parameters, idempotency],
        ...(body ? { requestBody: { required: false, ...json(ref(body)) } } : {}),
        responses: { 202: takeResponse, 409: error, ...errors },
    },
});

export function openApiDocument(baseUrl: string) {
    return {
        openapi: "3.1.0",
        info: {
            title: "Fantasmai API",
            version: "1.0.0",
            description: "Generate images, short video clips and speech with a Fantasmai account, join clips into videos, and make the takes of the user's stories. "
                + `Upload reference images or frames, start a job, wait for it (GET /v1/generations/{id}?wait=${MAX_WAIT_SEC}), then download each result's url. `
                + "Credits are held when a job starts; only finished outputs are charged.",
        },
        servers: [{ url: baseUrl }],
        security: [{ apiKey: [] }],
        paths: {
            "/v1/agent-guide": {
                get: {
                    operationId: "getAgentGuide", summary: "Read this first: everything Fantasmai can do, step-by-step workflows, limits and costs, and what the user can do in the app.", security: [],
                    responses: { 200: { description: "The guide, as Markdown", ...json({ type: "object", properties: { guide: { type: "string" } }, required: ["guide"] }) } },
                },
            },
            "/v1/me": {
                get: { operationId: "getAccount", summary: "The signed-in account and its credit balance.", responses: { 200: { description: "Account", ...json(ref("Me")) }, 401: error } },
            },
            "/v1/credits": {
                get: {
                    operationId: "listCredits", summary: "The credit balance and the ledger of grants, purchases, holds and charges, newest first.",
                    parameters: [query("limit", { type: "integer", minimum: 1, maximum: 200 }), cursor],
                    responses: { 200: { description: "Balance and entries", ...json(ref("CreditHistory")) }, 401: error, 422: error },
                },
            },
            "/v1/storage": {
                get: { operationId: "getStorage", summary: "How much the account keeps on the server, its limit, and what that costs in credits a month (pricing is left out while storage is free).", responses: { 200: { description: "Storage", ...json(ref("Storage")) }, 401: error } },
            },
            "/v1/models": {
                get: {
                    operationId: "listModels", summary: "Models with their capabilities, durations, resolutions, aspect ratios and credit prices.", security: [],
                    responses: { 200: { description: "Models", ...json({ type: "object", properties: { models: { type: "array", items: ref("Model") } }, required: ["models"] }) } },
                },
            },
            "/v1/assets": {
                get: {
                    operationId: "listAssets", summary: "The account's files (uploads and results), newest first, each with a download url.",
                    parameters: [
                        query("kind", { type: "string", enum: [...ASSET_KINDS] }), query("q", { type: "string" }, "Only files whose prompt or name contains this."),
                        query("limit", { type: "integer", minimum: 1, maximum: 100 }), cursor,
                        query("hideIntermediates", { type: "boolean" }, "Leave out files made along the way, such as a story's keyframes."),
                        query("agentMade", { type: "boolean" }, "Only files generated through an API key or connected app."),
                    ],
                    responses: { 200: { description: "Files", ...json(ref("AssetList")) }, 401: error, 422: error },
                },
                post: {
                    operationId: "uploadImage",
                    summary: "Add a PNG, JPEG or WebP image (a reference or video frame) or an MP3, M4A, AAC, WAV or Ogg file (render music), ≤ 20 MB: a public url, base64 data, or the raw file.",
                    parameters: [query("keep", { type: "boolean" }, "false: you keep the file yourself. It stays out of the account's files and is removed after a few days unless you delete it first.")],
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
            "/v1/assets/video": {
                post: {
                    operationId: "uploadVideo",
                    summary: "Add an MP4 (≤ 200 MB, ≤ 5 minutes), such as a clip made with code or the user's footage: a public url, or the raw file. Then use it in startRender or useStoryClip.",
                    requestBody: {
                        required: true,
                        content: {
                            "application/json": { schema: { type: "object", properties: { url: { type: "string", format: "uri" }, name: { type: "string" } }, required: ["url"] } },
                            "video/mp4": { schema: { type: "string", format: "binary" } },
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
                    summary: "Start an image job (kind \"image\"), a video clip (kind \"video\") or speech (kind \"audio\": text read aloud in a voice). Returns at once; follow it with getGeneration.",
                    parameters: [idempotency],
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
                    summary: `Join video clips in order into one MP4 with captions and music. Per started ${RENDER_SECONDS_PER_CREDIT} s: ${SERVER_RENDER_CREDIT_MULTIPLIER} credits on the server, 1 in the user's web app. Returns a job for getGeneration. renderOn "server" gives a download url; else the web app may make and keep it (render.on "device"), and must over 5 minutes.`,
                    parameters: [idempotency],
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
            "/v1/events": {
                get: {
                    operationId: "streamEvents", summary: "Server-sent events: a \"job\" event (data: {\"job\": …}) each time one of the account's jobs changes. Not for GPT Actions; poll getGeneration there.",
                    responses: { 200: { description: "Event stream", content: { "text/event-stream": { schema: { type: "string" } } } }, 401: error, 429: error },
                },
            },
            "/v1/chat/completions": {
                post: {
                    operationId: "createChatCompletion",
                    summary: "OpenAI Chat Completions with a Fantasmai text model id (e.g. \"text-fast\"), so OpenAI clients work unchanged. Charged per token. With stream: true, server-sent chunks.",
                    requestBody: { required: true, ...json(ref("ChatCompletionRequest")) },
                    responses: {
                        200: {
                            description: "An OpenAI chat.completion object, or chat.completion.chunk events when streaming",
                            content: { "application/json": { schema: { type: "object" } }, "text/event-stream": { schema: { type: "string" } } },
                        },
                        ...errors,
                    },
                },
            },
            "/v1/stories": {
                get: {
                    operationId: "listStories", summary: "The user's long-form stories, most recently changed first.",
                    parameters: [query("q", { type: "string" }, "Only stories whose title or idea contains this."), query("limit", { type: "integer", minimum: 1, maximum: 200 }), cursor],
                    responses: { 200: { description: "Stories", ...json(ref("StoryList")) }, 401: error },
                },
                post: {
                    operationId: "createStory",
                    summary: "Create a new multi-scene story or vertical short drama (optionally pass previousStoryId to inherit cast, locations, and style for a next episode). Next draft its script with draftStoryScript.",
                    requestBody: { required: true, ...json(ref("StoryCreateRequest")) },
                    responses: { 201: { description: "Story", ...json({ type: "object", properties: { story: ref("Story") }, required: ["story"] }) }, ...errors },
                },
            },
            "/v1/stories/{id}": {
                get: {
                    operationId: "getStory", summary: "One story: style, cast, locations, scenes and shots, each shot's keyframe, voice line and clip with urls, its takes, the animatic and the render.",
                    parameters: [storyIdParam],
                    responses: { 200: { description: "Story", ...json({ type: "object", properties: { story: ref("Story") }, required: ["story"] }) }, ...errors },
                },
            },
            "/v1/stories/{id}/script/draft": {
                post: {
                    operationId: "draftStoryScript",
                    summary: "Have the text model draft the story's title, logline, cast, locations and scenes.",
                    parameters: [storyIdParam],
                    requestBody: { required: true, ...json(ref("StoryScriptDraftRequest")) },
                    responses: {
                        200: { description: "Drafted story", ...json({ type: "object", properties: { story: ref("Story"), credits: { type: "integer" } }, required: ["story", "credits"] }) },
                        409: error, ...errors,
                    },
                },
            },
            "/v1/stories/{id}/scenes/{sceneId}/shots/draft": {
                post: {
                    operationId: "draftStoryShots",
                    summary: "Have the text model draft one scene's shots (description, camera, length, dialogue, voiceover).",
                    parameters: [storyIdParam, sceneIdParam],
                    requestBody: { required: true, ...json(ref("SceneShotsDraftRequest")) },
                    responses: {
                        200: { description: "Drafted story", ...json({ type: "object", properties: { story: ref("Story"), credits: { type: "integer" } }, required: ["story", "credits"] }) },
                        409: error, ...errors,
                    },
                },
            },
            "/v1/stories/{id}/sheets": storyTake("makeStorySheet",
                "Generate a reference sheet for a character or location in a story. Charged like an image job.", [storyIdParam], "StorySheetRequest"),
            "/v1/stories/{id}/shots/{shotId}/keyframes": storyTake("makeStoryKeyframe",
                "Draw a shot's keyframe from its description, location, cast references and the story's style. Charged like an image job.", [storyIdParam, shotIdParam], "StoryKeyframeRequest"),
            "/v1/stories/{id}/shots/{shotId}/voice": storyTake("makeStoryVoiceLine",
                "Read a shot's voiceover and dialogue aloud in the story's voice. Charged like speech. Refused for a shot without a line.", [storyIdParam, shotIdParam]),
            "/v1/stories/{id}/shots/{shotId}/clip": {
                ...storyTake("makeStoryClip",
                    "Animate a shot from its keyframe at the shot's length, without sound. Charged like a video clip. Needs a keyframe first.", [storyIdParam, shotIdParam], "StoryClipRequest"),
                put: {
                    operationId: "useStoryClip",
                    summary: "Play one of the account's videos in a shot instead of an AI clip (uploadVideo: made with code, or footage). Free; needs no keyframe.",
                    parameters: [storyIdParam, shotIdParam],
                    requestBody: { required: true, ...json({ type: "object", properties: { assetId: { type: "string" }, startSec: { type: "number", minimum: 0 }, endSec: { type: "number", exclusiveMinimum: 0 } }, required: ["assetId"] }) },
                    responses: { 200: { description: "The story", ...json({ type: "object", properties: { story: ref("Story") }, required: ["story"] }) }, 409: error, ...errors },
                },
            },
            "/v1/stories/{id}/animatic": storyTake("renderStoryAnimatic",
                `Render a preview: each keyframe held for its shot with a slow zoom, voice lines and captions. Per started ${RENDER_SECONDS_PER_CREDIT} s: ${SERVER_RENDER_CREDIT_MULTIPLIER} credits on the server, 1 in the user's web app. renderOn works as in startRender.`, [storyIdParam], "StoryAnimaticRequest"),
            "/v1/stories/{id}/render": storyTake("renderStory",
                `Render the story: each shot's clip (or held keyframe) with voice lines, captions, transitions and music. Per started ${RENDER_SECONDS_PER_CREDIT} s: ${SERVER_RENDER_CREDIT_MULTIPLIER} credits on the server, 1 in the user's web app. renderOn works as in startRender.`, [storyIdParam], "StoryRenderRequest"),
        },
        components: {
            securitySchemes: { apiKey: { type: "http", scheme: "bearer", description: "A Fantasmai API key (fm_…), made in the web app: account menu → Agents & API." } },
            schemas: {
                ...Object.fromEntries(Object.entries(ZOD_COMPONENTS).map(([name, zod]) => [name, schema(zod, name)])),
                StoryTake: {
                    type: "object",
                    properties: { story: ref("Story"), takeId: { type: "string" }, jobId: { type: "string", description: "Follow it with getGeneration." } },
                    required: ["story", "takeId", "jobId"],
                },
            },
        },
    };
}
