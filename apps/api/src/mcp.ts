import {
    MAX_WAIT_SEC, RENDER_LIMITS, RENDER_RESOLUTIONS, RENDER_SECONDS_PER_CREDIT, aspectRatioSchema, estimateCredits, generationRequestSchema, requestIssues,
    type GenerationRequest,
} from "@fantasmai/contracts";
import type { I18n } from "@fantasmai/i18n";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ZodError, z } from "zod";
import { waitForJob } from "./agents";
import { ApiError, errorBody, validationError } from "./errors";
import { assetToContract, jobToContract, jobsToContract, type Signer } from "./serialize";
import type { Services } from "./services";
import type { UserRow } from "./store";

/**
 * Fantasmai's MCP server, for agents (Claude, ChatGPT, Cursor…) signed in with an API key or connected through
 * OAuth (the user approves the app on the web app's consent screen). It only makes
 * media: the agent plans the video, sends prompts and images, waits for the clips, downloads them and
 * does the rest (editing, posting) with its own tools. Every call runs as the key's (or app's) user, with the
 * same moderation, credit holds and key or app cap as the REST API.
 */

const INSTRUCTIONS = `Fantasmai generates images and short video clips for the signed-in account, joins clips into finished videos, and charges its credits.

Typical flow for a video:
1. list_models to see models, durations, resolutions and prices; get_account for the credit balance.
2. Optional: upload_image for reference images or a first/last frame (a public URL or base64), or generate_image to make a keyframe.
3. estimate_cost, then generate_video (one clip of a few seconds; use aspectRatio "9:16" for TikTok, Reels and Shorts). Pass an idempotencyKey so a retry never pays twice.
4. get_generation with waitSeconds (up to ${MAX_WAIT_SEC}) until status is "succeeded", "failed" or "canceled". Video usually takes a few minutes, so call it again while it is still running.
5. Download each result's url (an MP4, valid for at least 6 hours) and use it with your own tools.
6. For a longer video, make several clips (use a clip's ending image as the next clip's firstFrameAssetId for continuity), then render_video joins them in order with burned-in captions and an optional music bed (upload_audio first). Follow it with get_generation like any job.

Credits are held when a job starts and only outputs that succeed are charged; failures and cancellations are refunded.`;

const aspectRatio = aspectRatioSchema.describe("16:9 landscape, 9:16 portrait (TikTok, Reels, Shorts) or 1:1 square.");
const assetId = z.string().min(1);
const idempotencyKey = z.string().min(1).max(255).optional()
    .describe("Any unique string for this request (e.g. a UUID). Repeating the call with the same key returns the same job instead of starting and paying for another.");

const videoInput = {
    prompt: z.string().min(1).max(4000).describe("What happens in the clip: subject, action, camera, style."),
    modelId: z.string().optional().describe("A video model id from list_models. Default: the first video model."),
    durationSec: z.number().int().positive().optional().describe("Clip length in seconds; one of the model's durationsSec. Default 6 (or the model's first)."),
    resolution: z.string().optional().describe("One of the model's resolutions, e.g. \"768p\" (draft) or \"2k\". Default: the model's first."),
    aspectRatio: aspectRatio.optional(),
    firstFrameAssetId: assetId.optional().describe("Image asset to start the clip from (image to video)."),
    lastFrameAssetId: assetId.optional().describe("Image asset to end on; needs firstFrameAssetId."),
    referenceAssetIds: z.array(assetId).max(9).optional().describe("Character or style reference images. Not together with firstFrameAssetId."),
    generateAudio: z.boolean().optional().describe("Also generate sound for the clip, where the model supports it."),
};

const imageInput = {
    prompt: z.string().min(1).max(4000).describe("What the image shows."),
    modelId: z.string().optional().describe("An image model id from list_models. Default: the first image model."),
    aspectRatio: aspectRatio.optional(),
    count: z.number().int().min(1).max(4).optional().describe("How many images to make (1-4). Default 1."),
    referenceAssetIds: z.array(assetId).max(10).optional().describe("Reference images to edit or combine."),
    seed: z.number().int().optional(),
};

type Context = {
    services: Services;
    user: UserRow;
    apiKeyId?: string;
    sign: Signer;
    i18n: I18n;
    requestId?: string;
};

type ToolResult = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };

function ok(result: Record<string, unknown>): ToolResult {
    return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
}

export function createAgentMcpServer({ services, user, apiKeyId, sign, i18n, requestId }: Context): McpServer {
    const { catalog, store, jobs, assets } = services;
    const server = new McpServer({ name: "fantasmai", version: "1.0.0" }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });

    /** Runs a tool body; API errors come back to the agent as a code and a message in the user's language. */
    const run = async (body: () => Promise<Record<string, unknown>>): Promise<ToolResult> => {
        try {
            return ok(await body());
        } catch (error) {
            const apiError = error instanceof ApiError ? error : error instanceof ZodError ? validationError(error) : null;
            if (!apiError) console.error("[api] MCP tool failed", { requestId, error });
            return { isError: true, content: [{ type: "text", text: JSON.stringify(errorBody(apiError ?? new ApiError("INTERNAL"), i18n, requestId)) }] };
        }
    };

    const mediaModels = () => catalog.publicEntries().filter((entry) => entry.enabled && catalog.get(entry.id)?.kind !== "text");
    /** The model a request names, else the first enabled one of its kind. None at all: the agent is told no model is available. */
    const modelFor = (kind: "image" | "video", id?: string) => {
        const resolved = id ?? mediaModels().find((entry) => catalog.get(entry.id)?.kind === kind)?.id;
        if (!resolved) throw new ApiError("MODEL_UNAVAILABLE");
        return { id: resolved, model: catalog.get(resolved) };
    };

    const videoRequest = (input: z.infer<z.ZodObject<typeof videoInput>>): GenerationRequest => {
        const { id, model } = modelFor("video", input.modelId);
        const durations = model?.durationsSec ?? [];
        return generationRequestSchema.parse({
            kind: "video",
            modelId: id,
            prompt: input.prompt,
            durationSec: input.durationSec ?? (durations.includes(6) ? 6 : durations[0] ?? 6),
            resolution: input.resolution ?? model?.resolutions?.[0] ?? "768p",
            aspectRatio: input.aspectRatio,
            firstFrameAssetId: input.firstFrameAssetId,
            lastFrameAssetId: input.lastFrameAssetId,
            referenceAssetIds: input.referenceAssetIds,
            generateAudio: input.generateAudio,
        });
    };

    const imageRequest = (input: z.infer<z.ZodObject<typeof imageInput>>): GenerationRequest => generationRequestSchema.parse({
        kind: "image",
        modelId: modelFor("image", input.modelId).id,
        prompt: input.prompt,
        aspectRatio: input.aspectRatio,
        count: input.count,
        referenceAssetIds: input.referenceAssetIds,
        seed: input.seed,
    });

    const start = async (request: GenerationRequest, key?: string) => {
        const { job, existing } = await jobs.create(user, request, { apiKeyId, idempotencyKey: key });
        return { job: await jobToContract(store, job, sign), ...(existing ? { existing: true } : {}) };
    };

    const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

    server.registerTool("get_account", {
        title: "Account and credits",
        description: "The signed-in account's credit balance (available and held by running jobs) and, for this API key or connected app, its credit cap and what it has used.",
        annotations: readOnly,
    }, () => run(async () => {
        const key = apiKeyId ? await store.apiKeyUsage(apiKeyId, user.id) : undefined;
        return {
            user: { id: user.id, email: user.email, displayName: user.displayName },
            credits: await store.balance(user.id),
            ...(key ? { apiKey: { name: key.name, creditLimit: key.creditLimit, creditsUsed: key.creditsUsed } } : {}),
        };
    }));

    server.registerTool("list_models", {
        title: "List models",
        description: "Image and video models available to this account, with capabilities, allowed durations, resolutions, aspect ratios, reference image limits and credit prices.",
        annotations: readOnly,
    }, () => run(async () => ({ models: mediaModels().map(({ enabled: _enabled, ...entry }) => ({ ...entry, kind: catalog.get(entry.id)?.kind })) })));

    server.registerTool("estimate_cost", {
        title: "Estimate cost",
        description: "Checks a video (kind \"video\") or image (kind \"image\") request against its model and returns the credits it would hold, without starting anything.",
        inputSchema: { kind: z.enum(["video", "image"]), ...videoInput, count: imageInput.count, seed: imageInput.seed },
        annotations: readOnly,
    }, (input) => run(async () => {
        const request = input.kind === "video" ? videoRequest(input) : imageRequest(input);
        const model = catalog.get(request.modelId);
        if (!model?.enabled || model.kind !== request.kind) throw new ApiError("MODEL_UNAVAILABLE");
        const issues = requestIssues(model, request);
        return { request, credits: estimateCredits(model, request), issues, balance: await store.balance(user.id) };
    }));

    server.registerTool("upload_image", {
        title: "Upload image",
        description: "Adds a PNG, JPEG or WebP image (up to 20 MB) to the account, for use as a reference image or a video's first/last frame. Give either a public http(s) url or base64 data. Returns the asset id.",
        inputSchema: {
            url: z.string().url().max(2048).optional().describe("Public link to the image."),
            data: z.string().optional().describe("The image as base64, or a data: URI."),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    }, (input) => run(async () => {
        if (!input.url === !input.data) throw new ApiError("VALIDATION_FAILED", { _: ["url_or_data_required"] });
        const row = await assets.importFile(user.id, input.url ? { url: input.url } : { data: input.data! }, { kinds: ["image"], apiKeyId });
        return { asset: await assetToContract(row, sign) };
    }));

    server.registerTool("upload_audio", {
        title: "Upload audio",
        description: "Adds an MP3, M4A, AAC, WAV or Ogg file (up to 20 MB) to the account, for use as a render's music bed. Give either a public http(s) url or base64 data. Use only music the user has the rights to. Returns the asset id.",
        inputSchema: {
            url: z.string().url().max(2048).optional().describe("Public link to the audio file."),
            data: z.string().optional().describe("The file as base64, or a data: URI."),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    }, (input) => run(async () => {
        if (!input.url === !input.data) throw new ApiError("VALIDATION_FAILED", { _: ["url_or_data_required"] });
        const row = await assets.importFile(user.id, input.url ? { url: input.url } : { data: input.data! }, { kinds: ["audio"], apiKeyId });
        return { asset: await assetToContract(row, sign) };
    }));

    server.registerTool("render_video", {
        title: "Render video",
        description: `Joins the account's video clips, in order, into one MP4 (up to ${RENDER_LIMITS.maxDurationSec} s), with optional trims, burned-in captions and a music bed. `
            + `Costs 1 credit per started ${RENDER_SECONDS_PER_CREDIT} s of output. Returns the job right away; follow it with get_generation. The result's parentAssetIds are the clips and music it used.`,
        inputSchema: {
            clips: z.array(z.object({
                assetId,
                startSec: z.number().nonnegative().optional().describe("Trim: where in the clip to start."),
                endSec: z.number().positive().optional().describe("Trim: where in the clip to stop."),
            })).min(1).max(RENDER_LIMITS.clips).describe("Video assets (e.g. generate_video results) in playing order."),
            title: z.string().max(200).optional().describe("Name shown in the library."),
            aspectRatio: aspectRatio.optional().describe("Output frame; clips of another shape get black bars. Default: the first clip's shape."),
            resolution: z.enum(RENDER_RESOLUTIONS).optional().describe("Default 720p."),
            captions: z.array(z.object({
                text: z.string().min(1).max(300),
                startSec: z.number().nonnegative(),
                endSec: z.number().positive(),
            })).max(RENDER_LIMITS.captions).optional().describe("Captions on the finished video's timeline (seconds from its start). \\n breaks a line."),
            music: z.object({
                assetId: assetId.describe("An audio asset from upload_audio."),
                volume: z.number().min(0).max(1).optional().describe("Music level under the clips' sound, 0-1. Default 0.25."),
                startSec: z.number().nonnegative().optional().describe("Where in the track to start."),
            }).optional(),
            clipAudio: z.boolean().optional().describe("Keep each clip's own sound. Default true."),
            idempotencyKey,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, ({ idempotencyKey: key, ...input }) => run(async () => {
        const { job, existing } = await jobs.createRender(user, { kind: "render", ...input }, { apiKeyId, idempotencyKey: key });
        return { job: await jobToContract(store, job, sign), ...(existing ? { existing: true } : {}) };
    }));

    server.registerTool("generate_video", {
        title: "Generate video clip",
        description: "Starts one video clip (a few seconds) from a prompt, optionally from a first frame, first+last frames or reference images. Holds its credits and returns the job right away; follow it with get_generation.",
        inputSchema: { ...videoInput, idempotencyKey },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, ({ idempotencyKey: key, ...input }) => run(() => start(videoRequest(input), key)));

    server.registerTool("generate_image", {
        title: "Generate image",
        description: "Starts 1-4 images from a prompt, optionally with reference images (e.g. a keyframe for a video clip). Returns the job right away; follow it with get_generation.",
        inputSchema: { ...imageInput, idempotencyKey },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, ({ idempotencyKey: key, ...input }) => run(() => start(imageRequest(input), key)));

    server.registerTool("get_generation", {
        title: "Get generation",
        description: `A job's status, progress and results (each with a download url). With waitSeconds (up to ${MAX_WAIT_SEC}) it waits for the job to finish first, returning early when it does.`,
        inputSchema: {
            id: z.string().min(1).describe("The job id from generate_video, generate_image or render_video."),
            waitSeconds: z.number().int().min(0).max(MAX_WAIT_SEC).optional(),
        },
        annotations: readOnly,
    }, ({ id, waitSeconds }, extra) => run(async () => {
        const job = waitSeconds ? await waitForJob(services, user.id, id, waitSeconds * 1000, extra.signal) : await store.getJob(id, user.id);
        if (!job) throw new ApiError("NOT_FOUND");
        return { job: await jobToContract(store, job, sign) };
    }));

    server.registerTool("list_generations", {
        title: "List generations",
        description: "The account's most recent jobs, newest first, with their status and results.",
        inputSchema: { limit: z.number().int().min(1).max(50).optional() },
        annotations: readOnly,
    }, ({ limit }) => run(async () => ({ jobs: await jobsToContract(store, await store.listJobs(user.id, limit ?? 10), sign) })));

    server.registerTool("delete_asset", {
        title: "Delete file",
        description: "Deletes a file this API key or connected app made (an upload, or a generation's or render's result) for good: it leaves the account and its links stop working. Files the user made in the apps can't be deleted here. Refused while an unfinished job uses the file.",
        inputSchema: { id: z.string().min(1).describe("The asset id.") },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    }, ({ id }) => run(async () => {
        await assets.delete(user.id, id, apiKeyId);
        return { deleted: true, id };
    }));

    server.registerTool("cancel_generation", {
        title: "Cancel generation",
        description: "Stops a running job. Outputs that already finished are kept and charged; the rest of the held credits are returned.",
        inputSchema: { id: z.string().min(1) },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    }, ({ id }) => run(async () => {
        const job = await store.cancelJob(id, user.id);
        if (!job) throw new ApiError("NOT_FOUND");
        services.events.publish(user.id, job.id);
        return { job: await jobToContract(store, job, sign) };
    }));

    return server;
}
