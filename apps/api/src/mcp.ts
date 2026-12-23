import { logger } from "./log";
import {
    AGENT_GUIDE_TOPICS, DEFAULT_SPEECH_VOICE, MAX_WAIT_SEC, RENDER_LIMITS, RENDER_RESOLUTIONS, RENDER_SECONDS_PER_CREDIT, SERVER_RENDER_CREDIT_MULTIPLIER, SHEET_TARGETS, SHORT_LIMITS, SPEECH_MAX_CHARS, SPEECH_VOICES, STILL_MOTIONS, STORY_LIMITS, UPLOAD_VIDEO_MAX_BYTES,
    agentGuide, aspectRatioSchema, audioCueSchema, captionStyleSchema, estimateCredits, frameModeSchema, generationRequestSchema, idempotencyKeySchema, renderPlaceSchema, requestIssues, speechVoiceSchema, storyFormatSchema, type GenerationRequest,
} from "@fantasmai/contracts";
import type { I18n } from "@fantasmai/i18n";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ZodError, z } from "zod";
import { waitForJob } from "./agents";
import { ApiError, errorBody, validationError } from "./errors";
import { assetToContract, attachStoryAssets, attachStoryCovers, jobToContract, jobsToContract, type Signer } from "./serialize";
import type { Services } from "./services";
import type { UserRow } from "./store";

/**
 * Fantasmai's MCP server, for agents (Claude, ChatGPT, Cursor…) signed in with an API key or connected through
 * OAuth (the user approves the app on the web app's consent screen). It only makes
 * media: the agent plans the video, sends prompts and images, waits for the clips, downloads them and
 * does the rest (editing, posting) with its own tools. Every call runs as the key's (or app's) user, with the
 * same moderation, credit holds and key or app cap as the REST API.
 */

const INSTRUCTIONS = `Fantasmai generates images, short video clips and speech for the signed-in account, joins clips into finished videos, and charges its credits.

Call get_guide first: it lists everything Fantasmai can do, which tool to use, and what only the user can do in the app.

Typical flow for a quick social video (TikTok, Instagram Reels, YouTube Shorts):
1. list_models to see models, durations, resolutions and prices; get_account for the credit balance.
2. Optional: draft_short turns a topic or keyword into a 3-8 shot social short video script (title + shots with visual prompts, captions and durations).
3. Optional: upload_image for reference images or a first/last frame (a public URL or base64), or generate_image to make a keyframe or still visual.
4. estimate_cost, then generate_video (one clip of a few seconds; use aspectRatio "9:16" for TikTok, Reels and Shorts). Pass an idempotencyKey so a retry never pays twice.
5. get_generation with waitSeconds (up to ${MAX_WAIT_SEC}) until status is "succeeded", "failed" or "canceled". Video usually takes a few minutes, so call it again while it is still running.
6. Download each result's url (an MP4, valid for at least 6 hours) and use it with your own tools.
7. For a longer video, make several clips or still images (use a clip's ending image as the next clip's firstFrameAssetId for continuity) and optional per-shot voiceovers (generate_speech), then render_video joins them in order with optional Ken Burns zoom on stills, crossfades, per-clip voiceAssetId, styled burned-in captions (captionStyle), and a music bed with optional ducking (upload_audio first). Follow it with get_generation like any job. If the user lets their open Fantasmai web app render for agents, it may make the video there (render.on is "device"): the finished video is then on that computer (Assets in the web app) and has no url. Pass renderOn "server" whenever you need to download the video yourself.

generate_speech reads text aloud (a voiceover) as an audio file, for example as a clip's voiceAssetId or in render_video's music.

Multi-scene stories and vertical short dramas (mini-dramas):
- Use create_story (defaults to 9:16 vertical; pass previousStoryId to continue an existing series carrying over cast, locations, and visual style) -> draft_story_script -> draft_story_shots for each scene, or list_stories and get_story to read existing stories.
- Use make_story_sheet for character/location reference sheets, then make_story_keyframe, make_story_voice_line, and make_story_clip for each shot.
- Use render_story_animatic for a quick preview or render_story for the finished video (render.on). Each returns a job to follow with get_generation.

Credits are held when a job starts and only outputs that succeed are charged; failures and cancellations are refunded.`;

const aspectRatio = aspectRatioSchema.describe("16:9 landscape, 9:16 portrait (TikTok, Reels, Shorts) or 1:1 square.");
const assetId = z.string().min(1);
// The same key rules as the REST API's Idempotency-Key header (printable ASCII, up to 255 characters).
const idempotencyKey = idempotencyKeySchema.optional()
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

const speechInput = {
    text: z.string().min(1).max(SPEECH_MAX_CHARS).describe("What to read aloud."),
    voice: speechVoiceSchema.optional().describe(`One of ${SPEECH_VOICES.join(", ")}. Default ${DEFAULT_SPEECH_VOICE}.`),
    language: z.string().min(2).max(20).optional().describe("BCP-47 language of the text, e.g. \"en\", \"es\" or \"pt-BR\", so it is read with that language's sounds."),
    modelId: z.string().optional().describe("A speech model id from list_models (kind \"audio\"). Default: the first speech model."),
};

const renderOn = renderPlaceSchema.optional().describe("Where to render. \"auto\" (default): the user's open web app if they turned that on, else the server. "
    + "\"server\": always the server; use it when you need a download url. \"device\": only the user's web app, waiting up to 2 hours for them to open it.");
const RENDER_PRICE = `Costs ${SERVER_RENDER_CREDIT_MULTIPLIER} credits per started ${RENDER_SECONDS_PER_CREDIT} s of output on the server, `
    + `1 when the user's web app makes it (an "auto" render holds the server's price until then).`;
const DEVICE_NOTE = "A job whose render.on is \"device\" is made by the user's own open web app: once it succeeds, the video is on that computer (Assets in the web app) and results is empty.";

const storyId = z.string().min(1).describe("The story id from list_stories.");
const shotId = z.string().min(1).describe("A shot id from get_story (scenes[].shots[].id).");
const takeNote = z.string().max(STORY_LIMITS.noteChars).optional().describe("Extra direction for this take only, e.g. \"closer, warmer light\".");
const storyResolution = z.enum(["720p", "1080p"]).optional().describe("Default 720p.");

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
            if (!apiError) logger.error("[api] MCP tool failed", { requestId, error });
            return { isError: true, content: [{ type: "text", text: JSON.stringify(errorBody(apiError ?? new ApiError("INTERNAL"), i18n, requestId)) }] };
        }
    };

    const mediaModels = () => catalog.publicEntries().filter((entry) => entry.enabled && catalog.get(entry.id)?.kind !== "text");
    /** The model a request names, else the first enabled one of its kind. None at all: the agent is told no model is available. */
    const modelFor = (kind: "image" | "video" | "audio", id?: string) => {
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

    const speechRequest = (input: z.infer<z.ZodObject<typeof speechInput>>): GenerationRequest => generationRequestSchema.parse({
        kind: "audio",
        modelId: modelFor("audio", input.modelId).id,
        text: input.text,
        voice: input.voice ?? DEFAULT_SPEECH_VOICE,
        language: input.language,
    });

    const start = async (request: GenerationRequest, key?: string) => {
        const { job, existing } = await jobs.create(user, request, { apiKeyId, idempotencyKey: key });
        return { job: await jobToContract(store, job, sign), ...(existing ? { existing: true } : {}) };
    };

    const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

    server.registerTool("get_guide", {
        title: "How to use Fantasmai",
        description: "Read this first. Everything Fantasmai can do, which tool to use for what, step-by-step workflows, limits and costs, and what the user can do in the app itself. Free.",
        inputSchema: { topic: z.enum([...AGENT_GUIDE_TOPICS, "all"]).optional().describe("Default overview.") },
        annotations: readOnly,
    }, ({ topic }) => ({ content: [{ type: "text" as const, text: agentGuide(topic) }] }));

    server.registerTool("get_account", {
        title: "Account and credits",
        description: "The signed-in account's credit balance (available and held by running jobs), the cloud storage it uses and what that costs a month (storage.pricing, left out while storage is free), and, for this API key or connected app, its credit cap and what it has used.",
        annotations: readOnly,
    }, () => run(async () => {
        const key = apiKeyId ? await store.apiKeyUsage(apiKeyId, user.id) : undefined;
        return {
            user: { id: user.id, email: user.email, displayName: user.displayName },
            credits: await store.balance(user.id),
            storage: await services.storage.status(user.id),
            ...(key ? { apiKey: { name: key.name, creditLimit: key.creditLimit, creditsUsed: key.creditsUsed } } : {}),
        };
    }));

    server.registerTool("list_models", {
        title: "List models",
        description: "Image, video and speech models available to this account, with capabilities, allowed durations, resolutions, aspect ratios, reference image limits and credit prices.",
        annotations: readOnly,
    }, () => run(async () => ({ models: mediaModels().map(({ enabled: _enabled, ...entry }) => ({ ...entry, kind: catalog.get(entry.id)?.kind })) })));

    server.registerTool("estimate_cost", {
        title: "Estimate cost",
        description: "Checks a video (kind \"video\"), image (kind \"image\") or speech (kind \"audio\", with text) request against its model and returns the credits it would hold, without starting anything.",
        inputSchema: {
            kind: z.enum(["video", "image", "audio"]), ...videoInput, prompt: videoInput.prompt.optional().describe("For video and image: what to make."),
            count: imageInput.count, seed: imageInput.seed,
            text: speechInput.text.optional().describe("For speech: what to read aloud."), voice: speechInput.voice, language: speechInput.language,
        },
        annotations: readOnly,
    }, (input) => run(async () => {
        const request = input.kind === "audio" ? speechRequest({ ...input, text: input.text ?? "" })
            : input.kind === "video" ? videoRequest({ ...input, prompt: input.prompt ?? "" }) : imageRequest({ ...input, prompt: input.prompt ?? "" });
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

    server.registerTool("upload_video", {
        title: "Upload video",
        description: `Adds an MP4 (up to ${UPLOAD_VIDEO_MAX_BYTES / 1024 ** 2} MB and ${RENDER_LIMITS.maxDurationSec / 60} minutes) from a public http(s) link to the account: a clip made with code (Remotion, three.js, Blender, Manim…) or the user's own footage. Then join it with AI clips in render_video, or put it in a story with use_story_clip. Files on the user's computer are sent by the local agent's upload_local_file instead. It is kept in the account's cloud storage, which can cost credits past a free amount (get_account), so tell the user first. Returns the asset id.`,
        inputSchema: {
            url: z.string().url().max(2048).describe("Direct public link to the MP4 file."),
            name: z.string().trim().min(1).max(200).optional().describe("What to call it."),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    }, (input) => run(async () => ({ asset: await assetToContract(await services.deviceRenders.importVideo(user.id, input, { apiKeyId }), sign) })));

    server.registerTool("draft_short", {
        title: "Draft short video script",
        description: "Turns a topic or keyword into a 3–8 shot social short video script (title and shots with English visual prompts, localized captions/narration, and clip durations). Charged like a text request.",
        inputSchema: {
            idea: z.string().min(1).max(SHORT_LIMITS.ideaChars).describe("Topic, keyword or brief for the short video."),
            targetSec: z.number().int().min(10).max(RENDER_LIMITS.maxDurationSec).optional().describe("Target length in seconds (default 30)."),
            aspectRatio: aspectRatio.optional(),
            contentLocale: z.string().min(2).max(35).optional().describe("BCP-47 language for the title and captions/narration."),
            videoModelId: z.string().min(1).optional().describe("Video model id whose supported durations guide shot lengths."),
            style: z.string().max(200).optional().describe("Optional visual or narrative style direction."),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, (input) => run(() => services.shorts.draft(user, input, { locale: i18n.language, apiKeyId })));

    server.registerTool("render_video", {
        title: "Render video",
        description: `Joins the account's video clips or still images, in order, into one MP4 (up to ${RENDER_LIMITS.maxDurationSec} s), with optional trims, still motion, crossfades, per-clip voiceovers, styled burned-in captions and a ducked music bed. `
            + `${RENDER_PRICE} Returns the job right away; follow it with get_generation. The result's parentAssetIds are the clips, voiceovers and music it used. `
            + DEVICE_NOTE,
        inputSchema: {
            clips: z.array(z.object({
                assetId,
                startSec: z.number().nonnegative().optional().describe("Trim: where in the clip to start (videos only)."),
                endSec: z.number().positive().optional().describe("Trim: where in the clip to stop (videos only)."),
                durationSec: z.number().finite().positive().max(60).optional().describe("How long a still image is shown (required for images, omit for videos)."),
                motion: z.enum(STILL_MOTIONS).optional().describe("How a still image moves: \"zoom_in\" (slow push-in, default) or \"none\"."),
                voiceAssetId: assetId.optional().describe("Audio asset (from generate_speech or upload_audio) played over this clip."),
                sound: z.boolean().optional().describe("Whether this video's own sound is heard, whatever clipAudio says (e.g. keep a filmed clip's voice among silent ones)."),
                crossfade: z.boolean().optional().describe("Dissolve from the previous clip into this one."),
            })).min(1).max(RENDER_LIMITS.clips).describe("Video or image assets (e.g. generate_video or generate_image results) in playing order."),
            title: z.string().max(200).optional().describe("Name shown in the library."),
            aspectRatio: aspectRatio.optional().describe("Output frame; clips of another shape get black bars. Default: the first clip's shape."),
            frameMode: frameModeSchema.optional().describe("How clips of another aspect ratio fit the frame: \"fit\" (black bars, default) or \"fill\" (center crop)."),
            resolution: z.enum(RENDER_RESOLUTIONS).optional().describe("Default 720p."),
            captions: z.array(z.object({
                text: z.string().min(1).max(300),
                startSec: z.number().nonnegative(),
                endSec: z.number().positive(),
            })).max(RENDER_LIMITS.captions).optional().describe("Captions on the finished video's timeline (seconds from its start). \\n breaks a line."),
            captionStyle: captionStyleSchema.optional().describe("Subtitle styling: position (bottom, center, top), size (small, medium, large), text color, outlineColor, animation (none, karaoke, pop, highlight), and highlightColor (#RRGGBB)."),
            watermark: z.string().trim().max(60).optional().describe("Optional handle/watermark burned into the top-left safe zone (e.g. @yourhandle)."),
            audioCues: z.array(audioCueSchema).optional().describe("Audio assets at absolute times in the finished video. Each plays once."),
            music: z.object({
                assetId: assetId.describe("An audio asset from upload_audio."),
                volume: z.number().min(0).max(1).optional().describe("Music level under the clips' sound, 0-1. Default 0.25."),
                startSec: z.number().nonnegative().optional().describe("Where in the track to start."),
                atSec: z.number().nonnegative().optional().describe("Where on the video timeline to start the music."),
                duck: z.boolean().optional().describe("Lower the music automatically while clips' voiceovers or sound play."),
            }).optional(),
            clipAudio: z.boolean().optional().describe("Keep each clip's own sound. Default true."),
            renderOn,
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

    server.registerTool("generate_speech", {
        title: "Generate speech",
        description: `Reads up to ${SPEECH_MAX_CHARS} characters aloud in one of the voices, as an audio file (a voiceover). Charged per character (estimate_cost with kind "audio"). Returns the job right away; follow it with get_generation.`,
        inputSchema: { ...speechInput, idempotencyKey },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, ({ idempotencyKey: key, ...input }) => run(() => start(speechRequest(input), key)));

    // ── Stories: create, draft, read and make sheets/takes ──

    const options = (key?: string) => ({ locale: i18n.language, apiKeyId, idempotencyKey: key });
    const take = async (result: Promise<{ takeId: string; jobId: string }>) => {
        const { takeId, jobId } = await result;
        const job = await store.getJob(jobId, user.id);
        if (!job) throw new ApiError("NOT_FOUND");
        return { takeId, job: await jobToContract(store, job, sign) };
    };
    const starts = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

    server.registerTool("create_story", {
        title: "Create story",
        description: "Creates a new multi-scene story or vertical short drama (default 9:16), returning it with its id and version. Pass previousStoryId to continue a multi-episode series with the same cast, locations, and style. Next call draft_story_script.",
        inputSchema: {
            idea: z.string().min(1).max(STORY_LIMITS.ideaChars).describe("Premise, plot or topic for the story."),
            title: z.string().max(STORY_LIMITS.titleChars).optional(),
            aspect: aspectRatio.optional().describe("Default 9:16 (vertical TikTok, Reels, Shorts), or inherited from previousStoryId."),
            targetSec: z.number().int().min(STORY_LIMITS.minTargetSec).max(STORY_LIMITS.maxTargetSec).optional().describe("Target duration in seconds (default 180; 60-90 recommended for short dramas)."),
            format: storyFormatSchema.optional(),
            contentLocale: z.string().min(2).max(35).optional().describe("BCP-47 language for dialogue, voiceover and titles."),
            stylePreset: z.string().max(100).optional().describe("Visual style preset, e.g. \"cinematic\", \"anime\", \"3d animation\", \"documentary\"."),
            previousStoryId: z.string().min(1).max(100).optional().describe("Optional previous episode story id to carry over cast, locations, aspect ratio, and visual style into the next episode."),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, ({ stylePreset, aspect, ...input }) => run(async () => {
        const story = await services.stories.create(user, {
            ...input,
            ...(aspect !== undefined || !input.previousStoryId ? { aspect: aspect ?? "9:16" } : {}),
            ...(stylePreset ? { style: { preset: stylePreset } } : {}),
        }, { locale: i18n.language });
        return { story: await attachStoryAssets(store, user.id, story, sign) };
    }));

    server.registerTool("draft_story_script", {
        title: "Draft story script",
        description: "Drafts the story's title, logline, cast, locations and scenes from its idea. Charged like a text request.",
        inputSchema: {
            storyId,
            version: z.number().int().min(1).optional().describe("Story version; defaults to the current saved version."),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, ({ storyId: id, version }) => run(async () => {
        const resolvedVersion = version ?? (await services.stories.get(user.id, id)).version;
        const result = await services.stories.draftScript(user, id, { version: resolvedVersion }, { locale: i18n.language, apiKeyId });
        return { story: await attachStoryAssets(store, user.id, result.story, sign), credits: result.credits };
    }));

    server.registerTool("draft_story_shots", {
        title: "Draft scene shots",
        description: "Drafts shots (visual description, camera, duration, dialogue, voiceover) for one scene of a story. Charged like a text request.",
        inputSchema: {
            storyId,
            sceneId: z.string().min(1).describe("A scene id from get_story or draft_story_script (scenes[].id)."),
            version: z.number().int().min(1).optional().describe("Story version; defaults to the current saved version."),
            note: takeNote,
            videoModelId: z.string().min(1).optional().describe("Video model id whose supported durations guide shot lengths."),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, ({ storyId: id, sceneId, version, note, videoModelId }) => run(async () => {
        const resolvedVersion = version ?? (await services.stories.get(user.id, id)).version;
        const result = await services.stories.draftSceneShots(user, id, sceneId, { version: resolvedVersion, note, videoModelId }, { locale: i18n.language, apiKeyId });
        return { story: await attachStoryAssets(store, user.id, result.story, sign), credits: result.credits };
    }));

    server.registerTool("make_story_sheet", {
        title: "Make a character or location sheet",
        description: "Generates a reference sheet for a character (front/side/back views) or location in a story, charged like generate_image. Returns the take id and its job; follow it with get_generation.",
        inputSchema: {
            storyId,
            target: z.enum(SHEET_TARGETS),
            targetId: z.string().min(1).max(100).describe("A character or location id from the story's cast[] or locations[]."),
            modelId: z.string().optional().describe("An image model id from list_models. Default: the story's model."),
            note: takeNote,
            idempotencyKey,
        },
        annotations: starts,
    }, ({ storyId: id, idempotencyKey: key, ...input }) => run(() => take(services.stories.generateSheet(user, id, input, options(key)))));

    server.registerTool("list_stories", {
        title: "List stories",
        description: "The user's long-form stories, most recently changed first: title, idea, format, aspect ratio, which step it is at, how many scenes and shots, its length and a cover image.",
        inputSchema: {
            query: z.string().max(200).optional().describe("Only stories whose title or idea contains this."),
            limit: z.number().int().min(1).max(50).optional(),
        },
        annotations: readOnly,
    }, ({ query, limit }) => run(async () => {
        const rows = await services.stories.list(user.id, limit ?? 20, undefined, query?.trim() || undefined);
        return { stories: await attachStoryCovers(store, user.id, rows, sign) };
    }));

    server.registerTool("get_story", {
        title: "Get story",
        description: "One story in full: its style, cast and locations, scenes with their shots (description, camera, length, dialogue, voiceover), each shot's keyframe, voice line and clip with download urls, the takes made so far, the animatic and the render (renderedOn \"device\": that video is on the user's computer, without a url).",
        inputSchema: { id: storyId },
        annotations: readOnly,
    }, ({ id }) => run(async () => ({ story: await attachStoryAssets(store, user.id, await services.stories.get(user.id, id), sign) })));

    server.registerTool("make_story_keyframe", {
        title: "Make a shot's keyframe",
        description: "Draws a keyframe for one shot of a story from its description, its scene's location, its characters' reference images and the story's style, charged like generate_image. Returns the take id and its job; follow it with get_generation.",
        inputSchema: { storyId, shotId, modelId: z.string().optional().describe("An image model id from list_models. Default: the story's model."), note: takeNote, idempotencyKey },
        annotations: starts,
    }, ({ storyId: id, shotId: shot, idempotencyKey: key, ...input }) => run(() => take(services.stories.generateKeyframe(user, id, shot, input, options(key)))));

    server.registerTool("make_story_voice_line", {
        title: "Make a shot's voice line",
        description: "Reads one shot's voiceover and dialogue aloud in the story's voice and language, charged like generate_speech. Refused for a shot with no line. Returns the take id and its job; follow it with get_generation.",
        inputSchema: { storyId, shotId, idempotencyKey },
        annotations: starts,
    }, ({ storyId: id, shotId: shot, idempotencyKey: key }) => run(() => take(services.stories.generateVoiceLine(user, id, shot, options(key)))));

    server.registerTool("make_story_clip", {
        title: "Make a shot's clip",
        description: "Animates one shot from its keyframe at the shot's length, without sound, charged like generate_video. Needs a keyframe first (make_story_keyframe); a shot that continues the one before starts from that clip's last frame. Returns the take id and its job.",
        inputSchema: { storyId, shotId, modelId: z.string().optional().describe("A video model id from list_models that starts from a first frame. Default: the story's model."), note: takeNote, idempotencyKey },
        annotations: starts,
    }, ({ storyId: id, shotId: shot, idempotencyKey: key, ...input }) => run(() => take(services.stories.generateClip(user, id, shot, input, options(key)))));

    server.registerTool("use_story_clip", {
        title: "Use a video in a shot",
        description: "Plays one of the account's videos in a story's shot instead of an AI clip: one made with code (upload_video, or upload_local_file on the user's computer), the user's footage, or any generated clip. The shot keeps its voice line, caption and transition, and needs no keyframe. Free. Returns the story.",
        inputSchema: {
            storyId, shotId, assetId: z.string().min(1).describe("The video's asset id."),
            startSec: z.number().nonnegative().optional().describe("Play from here in the video."), endSec: z.number().positive().optional().describe("Play up to here."),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, ({ storyId: id, shotId: shot, ...input }) => run(async () => ({ story: await attachStoryAssets(store, user.id, await services.stories.useClip(user, id, shot, input), sign) })));

    server.registerTool("render_story_animatic", {
        title: "Render a story's animatic",
        description: `A preview of the story: each shot's keyframe held for its length with a slow zoom, its voice line and captions. Shots without a keyframe are left out. ${RENDER_PRICE} Returns the take id and its job. ${DEVICE_NOTE}`,
        inputSchema: { storyId, resolution: storyResolution, renderOn, idempotencyKey },
        annotations: starts,
    }, ({ storyId: id, idempotencyKey: key, ...input }) => run(() => take(services.stories.renderAnimatic(user, id, input, options(key)))));

    server.registerTool("render_story", {
        title: "Render a story",
        description: `The finished story: each shot's clip (or its held keyframe while it has none) with its voice line, captions, transitions and the story's music. ${RENDER_PRICE} Returns the take id and its job. ${DEVICE_NOTE}`,
        inputSchema: { storyId, resolution: storyResolution, renderOn, idempotencyKey },
        annotations: starts,
    }, ({ storyId: id, idempotencyKey: key, ...input }) => run(() => take(services.stories.renderStory(user, id, input, options(key)))));

    server.registerTool("get_generation", {
        title: "Get generation",
        description: `A job's status, progress and results (each with a download url). With waitSeconds (up to ${MAX_WAIT_SEC}) it waits for the job to finish first, returning early when it does.`,
        inputSchema: {
            id: z.string().min(1).describe("The job id from generate_video, generate_image, generate_speech, render_video or a story tool."),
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
        const job = await services.jobs.cancel(id, user.id);
        if (!job) throw new ApiError("NOT_FOUND");
        return { job: await jobToContract(store, job, sign) };
    }));

    return server;
}
