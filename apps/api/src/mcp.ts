import {
    AGENT_GUIDE_TOPICS, CAPTION_LOOKS, DEFAULT_SPEECH_VOICE, FEED_GENRES, FEED_KINDS, MAX_WAIT_SEC, RENDER_LIMITS, RENDER_RESOLUTIONS, SERVER_RENDER_LIMITS, SHORT_LIMITS, SPEECH_MAX_CHARS, SPEECH_VOICES, STILL_MOTIONS, STORY_LIMITS,
    agentGuide, agentPrompts, aspectRatioSchema, audioCueSchema, captionStyleSchema, estimateCredits, fitsServer, frameModeSchema, generationRequestSchema, renderClipSeconds, renderCredits, renderTimeline, requestIssues, serverRenderCredits, speechVoiceSchema, withoutRefs,
    type AspectRatio, type GenerationRequest,
} from "@fantasmai/contracts";
import { SUPPORTED_LOCALES, isLocale } from "@fantasmai/i18n";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ListToolsRequestSchema, type ListToolsResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { waitForJob } from "./agents";
import { ApiError } from "./errors";
import { publishedFeed } from "./feed";
import { ADDS, DEVICE_NOTE, LONG_VIDEO_NOTE, READS, RENDER_PRICE, STARTS, agentJob, assetId, idempotencyKey, renderOn, toolsFor, type AgentContext } from "./mcp-common";
import { registerAppTools } from "./mcp-app";
import { registerFileTools } from "./mcp-files";
import { registerBrandTools, viewBrand } from "./mcp-brand";
import { registerFormatTools } from "./mcp-formats";
import { registerRecipeTools } from "./mcp-recipes";
import { registerProductionTools } from "./mcp-productions";
import { batchResult, registerStoryTools } from "./mcp-stories";
import { registerVideoCard } from "./video-card";
import { jobsToContract } from "./serialize";
import type { StoryBatchRow } from "./store";

/**
 * Fantasmai's MCP server, for agents (Claude, ChatGPT, Gemini, Grok, Cursor…) signed in with an API key or connected through
 * OAuth (the user approves the app on the web app's consent screen). An agent can make everything the apps make: it
 * plans and writes, and these tools make, keep and join the media. Every call runs as the key's (or app's) user, with the
 * same moderation, credit holds and key or app cap as the REST API. Files: mcp-files.ts; stories: mcp-stories.ts.
 *
 * Clients cut long texts (Claude Code: server instructions and descriptions at about 4,000 characters), so what matters
 * most comes first and tests keep each under that. Details live in the guide (contracts agent-guide.ts).
 */

const INSTRUCTIONS = `Fantasmai makes videos (shorts for TikTok, Reels and Shorts, ads, explainers, dramas, documentaries, series), pictures, clips and voiceovers in the user's account. Use it whenever the user wants one made, or wants to go on with something they made in Fantasmai.

You do the thinking and writing; the tools make the media.

Which way:
- Any new video up to 20 minutes: plan_video with a script you write, then start_video with the price the user agreed to, then get_video until it is done. The server makes everything, also when the chat closes. Changes, and copies in another language: change_video, then start_video.
- "Make one like this video": study_upload, save_format, then plan_video with its formatId and the user's own subject.
- A template, several openings to choose from, a series: also plan_video (template, openings, season; previousVideoId for the next episode).
- The user's own handle, logo, colors and closing words on every video: save_brand, once. A thumbnail: make_cover. "Is it good?": check_video.
- One picture, clip or voiceover: generate_image, generate_video, generate_speech.
- Files the user already has or made before, only to be joined: list_files, then render_video.
- What the user has in the web app (a canvas or mood board, a Short, a story, a long video to cut into clips): list_app_projects or create_app_project, then edit_canvas, edit_short, edit_clips or the story tools, then run_app_project.
- Working on a video part by part with the user (every picture chosen): create_story, save_story_script, make_story_takes, render_story. get_story says what to do next. Every video from plan_video is such a story too.
- "My usual format" or something unusual: list_account_recipes, read_account_recipe. Invent missing formats. Offer to save one the user likes with save_account_recipe (get_guide topic recipes). Ideas: get_topics.

Rules:
1. Making media spends the user's credits. If they named a budget and the plan fits it, say the price in one line and start. Otherwise ask once, with the script in a few lines, the price and a cheaper version, and then work through to the end. Don't ask for what you can choose yourself. Planning with your own script, reading, editing and add_music are free.
2. Paid tools return at once. Follow a video with get_video and a job with get_generation, waitSeconds ${MAX_WAIT_SEC}, until status is no longer queued or running; clips take minutes. RATE_LIMITED means wait for a job to finish.
3. Send a new idempotencyKey with each paid request that takes one, and the same one when you repeat it.
4. Look at pictures and at the finished video with view_files before handing them over, and fix what is wrong.
5. Results carry "next" (what to do now) and errors carry "hint" (how to fix it): follow them.
6. Whatever you finish, let the user see it: give them the result's "link" (its page in Fantasmai, which doesn't run out as a url does), and in chats with Fantasmai's card also show_video, or show_files for pictures, clips and voices. Then end with one short question about what they want next, with two to four choices that fit, as buttons if your app has them.
7. You can't post to social networks, add credits or delete stories here; the user does that.`;

const aspectRatio = aspectRatioSchema.describe("16:9 landscape, 9:16 portrait (TikTok, Reels, Shorts) or 1:1 square.");

const videoInput = {
    prompt: z.string().min(1).max(4000).describe("What happens in the clip: subject, one clear action, setting, camera movement, light, style. For speech in the clip, set generateAudio and write the words in quotes."),
    modelId: z.string().optional().describe("A video model id from list_models. Default: the first video model."),
    durationSec: z.number().int().positive().optional().describe("Length in seconds, one of the model's durationsSec. Default 6 (or the model's first)."),
    resolution: z.string().optional().describe("One of the model's resolutions, e.g. \"768p\" (draft) or \"2k\". Default: the model's first, usually its cheapest."),
    aspectRatio: aspectRatioSchema.optional().describe("16:9 landscape, 9:16 portrait (TikTok, Reels, Shorts) or 1:1. Default: the shape of the first frame or first reference, else 16:9."),
    firstFrameAssetId: assetId.optional().describe("Image the clip starts from. The surest way to control what it looks like: make and check a still first."),
    lastFrameAssetId: assetId.optional().describe("Image it ends on; needs firstFrameAssetId."),
    referenceAssetIds: z.array(assetId).max(9).optional().describe("Images of the character or style to follow. Not together with firstFrameAssetId."),
    generateAudio: z.boolean().optional().describe("Also make sound (speech, ambience), where the model can."),
};

const imageInput = {
    prompt: z.string().min(1).max(4000).describe("What the image shows: subject, setting, framing, light, style. To change an existing image, give it in referenceAssetIds and say what to change and what to keep."),
    modelId: z.string().optional().describe("An image model id from list_models. Default: the first image model."),
    aspectRatio: aspectRatioSchema.optional().describe("16:9 landscape, 9:16 portrait (TikTok, Reels, Shorts) or 1:1. Default: the shape of the first reference image, else 1:1."),
    count: z.number().int().min(1).max(4).optional().describe("How many versions to make (1-4), each charged. Default 1."),
    referenceAssetIds: z.array(assetId).max(10).optional().describe("Images to edit, combine or stay consistent with (the same person, product or style)."),
    seed: z.number().int().optional(),
};

const speechInput = {
    text: z.string().min(1).max(SPEECH_MAX_CHARS).describe("What to read aloud, only the words. About 2.5 words a second, or 4 Chinese characters: 20 s is some 45-50 words, or 70-80 characters."),
    voice: speechVoiceSchema.optional().describe(`One of ${SPEECH_VOICES.join(", ")}. Default ${DEFAULT_SPEECH_VOICE}.`),
    language: z.string().min(2).max(20).optional().describe("BCP-47 language of the text, e.g. \"en\", \"es\" or \"pt-BR\", so it is pronounced right."),
    modelId: z.string().optional().describe("A speech model id from list_models (kind \"audio\"). Default: the first speech model."),
};

const captionLooks = Object.keys(CAPTION_LOOKS) as [keyof typeof CAPTION_LOOKS, ...(keyof typeof CAPTION_LOOKS)[]];

/** Tools without structured data in their answer: pictures, which some clients would drop for it (runWithImages), and the guide, which is text. */
const UNSTRUCTURED = new Set(["get_guide", "study_upload", "view_app_project", "view_files"]);

/** ChatGPT's directory asks for an output schema wherever a tool answers with structured data. What is in ours depends on the call, so it only says that much. */
function declareAnswers(server: McpServer) {
    const register = server.registerTool.bind(server) as (name: string, config: object, call: unknown) => ReturnType<McpServer["registerTool"]>;
    server.registerTool = ((name: string, config: object, call: unknown) => register(name, UNSTRUCTURED.has(name) ? config : { ...config, outputSchema: z.object({}).passthrough() }, call)) as McpServer["registerTool"];
}

/** Tool inputs go out without `$ref`s, which not every assistant follows (withoutRefs). Must come before the first tool, which makes the SDK set its handler (as `tools` among the server's capabilities would, at once). */
function listWithoutRefs(server: McpServer) {
    type Handler = (...args: unknown[]) => ListToolsResult | Promise<ListToolsResult>;
    const handle = server.server.setRequestHandler.bind(server.server) as (schema: unknown, handler: unknown) => void;
    server.server.setRequestHandler = ((schema: unknown, handler: Handler) => handle(schema, schema !== ListToolsRequestSchema ? handler : async (...args: unknown[]) => {
        const listed = await handler(...args);
        return { ...listed, tools: listed.tools.map((tool) => ({ ...tool, inputSchema: withoutRefs(tool.inputSchema) })) };
    })) as typeof server.server.setRequestHandler;
}

export function createAgentMcpServer(context: AgentContext): McpServer {
    const { services, user, apiKeyId, sign, i18n } = context;
    const { catalog, store, jobs } = services;
    const server = new McpServer({ name: "fantasmai", version: "1.2.0" }, { capabilities: { prompts: {} }, instructions: INSTRUCTIONS });
    listWithoutRefs(server);
    declareAnswers(server);
    registerVideoCard(server, context);
    const tools = toolsFor(context, server);
    const { run, jobResult, start } = tools;

    const mediaModels = () => catalog.publicEntries().filter((entry) => entry.enabled && catalog.get(entry.id)?.kind !== "text");
    /** The model a request names, else the first enabled one of its kind. None at all: the agent is told no model is available. */
    const modelFor = (kind: "image" | "video" | "audio", id?: string) => {
        const resolved = id ?? mediaModels().find((entry) => catalog.get(entry.id)?.kind === kind)?.id;
        if (!resolved) throw new ApiError("MODEL_UNAVAILABLE");
        return { id: resolved, model: catalog.get(resolved) };
    };

    /** The shape a request leaves out: that of the picture it starts from, so an edit or a clip of a portrait stays a portrait. */
    const shapeOf = async (id: string | undefined, offered: readonly AspectRatio[] = aspectRatioSchema.options): Promise<AspectRatio | undefined> => {
        const [asset] = id ? await store.assetsByIds(user.id, [id]) : [];
        return asset?.width && asset.height ? nearestShape(asset.width / asset.height, offered) : undefined;
    };

    const videoRequest = async (input: z.infer<z.ZodObject<typeof videoInput>>): Promise<GenerationRequest> => {
        const { id, model } = modelFor("video", input.modelId);
        const durations = model?.durationsSec ?? [];
        return generationRequestSchema.parse({
            kind: "video",
            modelId: id,
            prompt: input.prompt,
            durationSec: input.durationSec ?? (durations.includes(6) ? 6 : durations[0] ?? 6),
            resolution: input.resolution ?? model?.resolutions?.[0] ?? "768p",
            aspectRatio: input.aspectRatio ?? await shapeOf(input.firstFrameAssetId ?? input.referenceAssetIds?.[0], model?.aspectRatios),
            firstFrameAssetId: input.firstFrameAssetId,
            lastFrameAssetId: input.lastFrameAssetId,
            referenceAssetIds: input.referenceAssetIds,
            generateAudio: input.generateAudio,
        });
    };

    const imageRequest = async (input: z.infer<z.ZodObject<typeof imageInput>>): Promise<GenerationRequest> => {
        const { id, model } = modelFor("image", input.modelId);
        return generationRequestSchema.parse({
            kind: "image",
            modelId: id,
            prompt: input.prompt,
            aspectRatio: input.aspectRatio ?? await shapeOf(input.referenceAssetIds?.[0], model?.aspectRatios),
            count: input.count,
            referenceAssetIds: input.referenceAssetIds,
            seed: input.seed,
        });
    };

    const speechRequest = (input: z.infer<z.ZodObject<typeof speechInput>>): GenerationRequest => generationRequestSchema.parse({
        kind: "audio",
        modelId: modelFor("audio", input.modelId).id,
        text: input.text,
        voice: input.voice ?? DEFAULT_SPEECH_VOICE,
        language: input.language,
    });

    // ── Finding out ──

    registerProductionTools(tools);
    registerFormatTools(tools);
    registerRecipeTools(tools);
    registerBrandTools(tools);
    registerAppTools(tools);

    server.registerTool("get_guide", {
        title: "How to use Fantasmai",
        description: "Read this first. What Fantasmai can do and which tool does it, recipes for shorts, stories, dubbing, talking characters, series and captions, limits and costs, and what only the user can do in the app. Free.",
        inputSchema: { topic: z.enum([...AGENT_GUIDE_TOPICS, "all"]).optional().describe("Default overview, which lists the others.") },
        annotations: READS,
    }, ({ topic }) => ({ content: [{ type: "text" as const, text: agentGuide(topic) }] }));

    server.registerTool("get_account", {
        title: "Account and credits",
        description: "The account's credit balance (available, and held by running jobs), the cloud storage it uses and what that costs, the look saved for its videos (brand), and the credit cap of this key or connected app. Check it before large work. Free.",
        annotations: READS,
    }, () => run(async () => {
        const key = apiKeyId ? await store.apiKeyUsage(apiKeyId, user.id) : undefined, brand = await services.brands.get(user.id);
        return {
            user: { id: user.id, email: user.email, displayName: user.displayName },
            credits: await store.balance(user.id),
            storage: await services.storage.status(user.id),
            webApp: services.appLink.address(),
            uploadVideo: services.appLink.made("upload"),
            ...(brand ? { brand: viewBrand(brand) } : {}),
            ...(key ? { apiKey: { name: key.name, creditLimit: key.creditLimit, creditsUsed: key.creditsUsed } } : {}),
        };
    }));

    server.registerTool("list_models", {
        title: "List models",
        description: "The image, video and speech models this account can use now, with what each can do (start from a frame, follow references, make sound), its lengths, resolutions, shapes and prices in credits. Free.",
        annotations: READS,
    }, () => run(async () => ({ models: mediaModels().map(({ enabled: _enabled, ...entry }) => ({ ...entry, kind: catalog.get(entry.id)?.kind })) })));

    server.registerTool("estimate_cost", {
        title: "Estimate cost",
        description: "The credits a request would cost, and whether its model takes it, without starting anything: kind \"video\" or \"image\" (the fields of generate_video or generate_image that matter for the price; no prompt needed), \"audio\" (text), or \"render\" (durationSec, the finished video's length). It prices one request: multiply for several shots. For a story, get_story's missingCredits has the price of everything still to make. Free.",
        inputSchema: {
            kind: z.enum(["video", "image", "audio", "render"]), ...videoInput, prompt: videoInput.prompt.optional().describe("Not needed for a price."),
            durationSec: z.number().positive().max(RENDER_LIMITS.maxDurationSec).optional().describe("For video: the clip's length, one of the model's durationsSec. For render: the finished video's length."),
            count: imageInput.count, seed: imageInput.seed,
            text: speechInput.text.optional().describe("For audio: what to read aloud."), voice: speechInput.voice, language: speechInput.language,
        },
        annotations: READS,
    }, (input) => run(async () => {
        const balance = await store.balance(user.id);
        if (input.kind === "render") {
            if (input.durationSec === undefined) throw new ApiError("VALIDATION_FAILED", { durationSec: ["required"] });
            if (!fitsServer({ durationSec: input.durationSec, clips: 0 })) return { credits: renderCredits(input.durationSec), balance, note: LONG_VIDEO_NOTE };
            return {
                credits: serverRenderCredits(input.durationSec), creditsInUsersWebApp: renderCredits(input.durationSec), balance,
                ...(services.renderer ? {} : { note: "This server can't join videos at the moment. The user's open web app (renderOn \"device\") or the local agent can." }),
            };
        }
        if (input.kind === "audio" && !input.text) throw new ApiError("VALIDATION_FAILED", { text: ["required"] });
        const priced = { ...input, prompt: input.prompt ?? "Price only" };
        const request = input.kind === "audio" ? speechRequest({ ...input, text: input.text! }) : await (input.kind === "video" ? videoRequest(priced) : imageRequest(priced));
        const model = catalog.get(request.modelId);
        if (!model?.enabled || model.kind !== request.kind) throw new ApiError("MODEL_UNAVAILABLE");
        const issues = requestIssues(model, request);
        const { durationsSec, resolutions, aspectRatios, maxReferenceImages, capabilities } = model;
        return {
            modelId: model.id, credits: estimateCredits(model, request),
            ...(request.kind === "audio" ? {} : { aspectRatio: request.aspectRatio }),
            ...(request.kind === "video" ? { durationSec: request.durationSec, resolution: request.resolution } : request.kind === "image" ? { count: request.count } : {}),
            // As asked for, the model would refuse it: say what it takes instead.
            ...(Object.keys(issues).length ? { issues, allowed: { durationsSec, resolutions, aspectRatios, maxReferenceImages, capabilities } } : {}),
            balance,
        };
    }));

    server.registerTool("get_topics", {
        title: "Trends and video ideas",
        description: "Current trends, news, app updates and ready video ideas that Fantasmai's team publishes for creators, newest first, each with a short summary, a topic line to build a video on, and a link. Use it when the user asks what to make or what is trending. Check a story at its link before stating it as fact. Free.",
        inputSchema: {
            kind: z.enum(FEED_KINDS).optional(),
            genre: z.enum(FEED_GENRES).optional(),
            language: z.enum(SUPPORTED_LOCALES).optional().describe("Default: the user's."),
            limit: z.number().int().min(1).max(50).optional().describe("Default 15."),
        },
        annotations: READS,
    }, ({ kind, genre, language, limit = 15 }) => run(async () => {
        const all = await publishedFeed(services.database, services.now(), language ?? (isLocale(i18n.language) ? i18n.language : "en"));
        const topics = all.filter((item) => (!kind || item.kind === kind) && (!genre || item.genre === genre));
        return {
            topics: topics.slice(0, limit).map(({ id: _id, topic, ...item }) => ({ ...item, ...(topic && topic !== item.title ? { topic } : {}) })),
            ...(topics.length ? {} : { next: all.length ? "Nothing matches that filter now; try without it." : "Nothing is published at the moment. Use your own web search if you have one, or ask the user." }),
        };
    }));

    // ── Making ──

    server.registerTool("generate_image", {
        title: "Generate or edit an image",
        description: "Makes 1-4 images from a prompt: pictures, product shots, thumbnails and covers, stills for a video, or the first frame of a clip. With referenceAssetIds it edits or combines images and keeps a person or product the same. Costs credits. Returns a job to follow with get_generation, usually done in under a minute.",
        inputSchema: { ...imageInput, idempotencyKey },
        annotations: STARTS,
    }, ({ idempotencyKey: key, ...input }) => run(async () => start(await imageRequest(input), key)));

    server.registerTool("generate_video", {
        title: "Generate a video clip",
        description: "Makes one AI video clip of a few seconds from a prompt, best from a first frame you made and checked (generate_image, view_files), or following reference images. Longer videos are several clips joined with render_video. The costliest tool: tell the user the price first (estimate_cost). Returns a job to follow with get_generation; it takes minutes.",
        inputSchema: { ...videoInput, idempotencyKey },
        annotations: STARTS,
    }, ({ idempotencyKey: key, ...input }) => run(async () => start(await videoRequest(input), key)));

    server.registerTool("generate_speech", {
        title: "Generate a voiceover",
        description: `Reads up to ${SPEECH_MAX_CHARS} characters aloud as an audio file: one line per shot works best, so each fits its clip. Use the result as a clip's voiceAssetId in render_video. Works in many languages, also for dubbing. Costs credits by length. Returns a job to follow with get_generation.`,
        inputSchema: { ...speechInput, idempotencyKey },
        annotations: STARTS,
    }, ({ idempotencyKey: key, ...input }) => run(() => start(speechRequest(input), key)));

    server.registerTool("draft_short", {
        title: "Have a short's script drafted",
        description: "A text model turns an idea into a short's script: a title and 3-8 shots, each with a picture prompt, a spoken line or caption, and a length. Costs a few credits. You can also write the shots yourself for free, which suits the user's wishes better. Nothing is saved or made: show it to the user, then make the shots.",
        inputSchema: {
            idea: z.string().min(1).max(SHORT_LIMITS.ideaChars).describe("Topic, keyword or brief."),
            targetSec: z.number().int().min(10).max(SERVER_RENDER_LIMITS.maxDurationSec).optional().describe("Length in seconds. Default 30."),
            aspectRatio: aspectRatio.optional(),
            contentLocale: z.string().min(2).max(35).optional().describe("BCP-47 language of the title and spoken lines."),
            videoModelId: z.string().min(1).optional().describe("The video model the shots will use; their lengths then fit it."),
            style: z.string().max(200).optional().describe("Visual or narrative style."),
        },
        annotations: ADDS,
    }, (input) => run(() => services.shorts.draft(user, input, { locale: i18n.language, apiKeyId })));

    server.registerTool("render_video", {
        title: "Join clips into a finished video",
        description: `Joins the account's videos and images, in order, into one captioned MP4 (up to ${SERVER_RENDER_LIMITS.maxDurationSec / 60} minutes, or ${STORY_LIMITS.maxTargetSec / 60} in the user's open web app): trims, stills that slowly zoom, crossfades, a voiceover per clip, captions, music and sound effects. Give each clip its caption and voiceAssetId and the times work out by themselves. ${RENDER_PRICE} Returns a job to follow with get_generation; check the result with view_files, then give the user its url. ${DEVICE_NOTE}`,
        inputSchema: {
            clips: z.array(z.object({
                assetId: assetId.describe("A video or an image."),
                startSec: z.number().nonnegative().optional().describe("Videos: play from here."),
                endSec: z.number().positive().optional().describe("Videos: play up to here."),
                durationSec: z.number().finite().positive().max(60).optional().describe("Images: how long it is shown (required). Make it at least as long as its voiceover."),
                motion: z.enum(STILL_MOTIONS).optional().describe("Images: \"zoom_in\" (slow push in, default) or \"none\"."),
                caption: z.string().trim().min(1).max(300).optional().describe("Text shown while this clip plays, usually its spoken line."),
                voiceAssetId: assetId.optional().describe("A voiceover (generate_speech) that starts with the clip. It is cut off where the clip ends, so the clip must be as long as the voiceover."),
                sound: z.boolean().optional().describe("Whether this video's own sound is heard. Default: clipAudio."),
                crossfade: z.boolean().optional().describe("Dissolve from the clip before into this one."),
            }).strict()).min(1).max(RENDER_LIMITS.clips).describe("What to show, in order."),
            title: z.string().max(200).optional().describe("Its name in the user's Library."),
            aspectRatio: aspectRatio.optional().describe("Shape of the finished video. Default: the first clip's."),
            frameMode: frameModeSchema.optional().describe("Clips of another shape: \"fit\" (black bars, default) or \"fill\" (cropped to the middle)."),
            resolution: z.enum(RENDER_RESOLUTIONS).optional().describe("Default 720p."),
            captionLook: z.enum(captionLooks).optional().describe("How captions look: \"viral\" (big, centered, word by word; best for shorts), \"karaoke\", \"drama\" (bottom, spoken word highlighted) or \"minimal\". Default plain white at the bottom."),
            captionStyle: captionStyleSchema.optional().describe("A caption look of your own instead: position, size, colors and word animation."),
            captions: z.array(z.object({
                text: z.string().min(1).max(300),
                startSec: z.number().nonnegative(),
                endSec: z.number().positive(),
            })).max(RENDER_LIMITS.captions).optional().describe("Extra captions at times in the finished video; usually a clip's caption is enough. \\n breaks a line."),
            watermark: z.string().trim().max(60).optional().describe("The creator's @handle, in the top left corner."),
            music: z.object({
                assetId: assetId.describe("An audio file: add_music, or the user's from upload_audio."),
                volume: z.number().min(0).max(1).optional().describe("0-1. Default 0.25."),
                startSec: z.number().nonnegative().optional().describe("Where in the track to start."),
                atSec: z.number().nonnegative().optional().describe("When in the video it starts."),
                duck: z.boolean().optional().describe("Quieter while someone speaks. Use true with voiceovers."),
            }).optional().describe("Music under the whole video, repeated as needed."),
            audioCues: z.array(audioCueSchema).optional().describe("Sound effects or other audio at times in the finished video, each played once (add_music has effects)."),
            clipAudio: z.boolean().optional().describe("Whether videos keep their own sound. Default true; use false when voiceovers tell the story."),
            renderOn,
            idempotencyKey,
        },
        annotations: STARTS,
    }, ({ idempotencyKey: key, clips, captions = [], captionLook, captionStyle, ...input }) => run(async () => {
        const named = clips.flatMap((clip) => [clip.assetId, ...(clip.voiceAssetId ? [clip.voiceAssetId] : [])]);
        const durations = new Map((await store.assetsByIds(user.id, named)).map((asset) => [asset.id, asset.durationSec]));
        const warnings = clips.flatMap((clip, index) => {
            const seconds = renderClipSeconds(clip, durations.get(clip.assetId)), voice = durations.get(clip.voiceAssetId ?? "");
            return seconds && voice && voice > seconds + 0.2 ? [`Clip ${index + 1}'s voiceover is ${voice} s but the clip plays ${Math.round(seconds * 10) / 10} s, so its end is cut off.`] : [];
        });
        const { job, existing } = await jobs.createRender(user, {
            kind: "render", ...input, clips: clips.map(({ caption: _caption, ...clip }) => clip),
            captions: [...clipCaptions(clips, durations), ...captions].sort((a, b) => a.startSec - b.startSec),
            captionStyle: captionStyle ?? (captionLook && CAPTION_LOOKS[captionLook]),
        }, { apiKeyId, idempotencyKey: key });
        return { ...await jobResult(job), ...(warnings.length ? { warnings } : {}), ...(existing ? { existing: true } : {}) };
    }));

    registerStoryTools(tools);
    registerFileTools(tools);

    // ── Jobs ──

    server.registerTool("get_generation", {
        title: "Wait for a job",
        description: `Where a job is: status, progress, results (files with ids and download urls) and what to do next. With waitSeconds (up to ${MAX_WAIT_SEC}) it waits and returns as soon as the job finishes; call it again while status is queued or running. Also takes a batch id from make_story_takes. Free.`,
        inputSchema: {
            id: z.string().min(1).max(100).describe("The job.id a paid tool returned, or batch.id from make_story_takes."),
            waitSeconds: z.number().int().min(0).max(MAX_WAIT_SEC).optional().describe(`Use ${MAX_WAIT_SEC} rather than asking again and again.`),
        },
        annotations: READS,
    }, ({ id, waitSeconds = 0 }, extra) => run(async () => {
        if (id.startsWith("pv_")) throw new ApiError("VALIDATION_FAILED", { id: ["video_id"] });
        if (id.startsWith("sb_")) {
            const batch = await waitForBatch(() => store.getStoryBatch(user.id, id), waitSeconds * 1000, extra.signal);
            return { ...batchResult(batch, batch.status === "running" ? undefined : await services.stories.get(user.id, batch.storyId)), link: services.appLink.made(batch.storyId) };
        }
        const job = waitSeconds ? await waitForJob(services, user.id, id, waitSeconds * 1000, extra.signal) : await store.getJob(id, user.id);
        if (!job) throw new ApiError("NOT_FOUND");
        return jobResult(job);
    }));

    server.registerTool("list_generations", {
        title: "List recent jobs",
        description: "The account's latest jobs, newest first, with status, results and credits: to pick up work after a break, or to check whether a paid call started before repeating it. For finished files use list_files. Free.",
        inputSchema: { limit: z.number().int().min(1).max(50).optional().describe("Default 10.") },
        annotations: READS,
    }, ({ limit }) => run(async () => ({
        jobs: (await jobsToContract(store, await store.listJobs(user.id, limit ?? 10), sign)).map((job) => ({
            ...agentJob(job), prompt: job.prompt.length > 160 ? `${job.prompt.slice(0, 159)}…` : job.prompt, createdAt: job.createdAt,
        })),
    })));

    server.registerTool("cancel_generation", {
        title: "Stop a job",
        description: "Stops a job, or a batch from make_story_takes (shots already being made then finish). What already finished is kept and charged; the rest of the credits come back.",
        inputSchema: { id: z.string().min(1).max(100).describe("The job.id or batch.id.") },
        annotations: { ...STARTS, destructiveHint: true },
    }, ({ id }) => run(async () => {
        if (id.startsWith("pv_")) throw new ApiError("VALIDATION_FAILED", { id: ["video_id"] });
        if (id.startsWith("sb_")) {
            const batch = await store.getStoryBatch(user.id, id);
            if (!batch) throw new ApiError("NOT_FOUND");
            return batchResult((await store.cancelStoryBatch(user.id, batch.storyId, id))!);
        }
        const job = await jobs.cancel(id, user.id);
        if (!job) throw new ApiError("NOT_FOUND");
        return jobResult(job);
    }));

    for (const prompt of agentPrompts({ cloud: true, local: false })) {
        server.registerPrompt(prompt.name, {
            title: prompt.title, description: prompt.description,
            argsSchema: Object.fromEntries(prompt.args.map((arg) => [arg.name, arg.required ? z.string().describe(arg.description) : z.string().optional().describe(arg.description)])),
        }, (args) => ({ messages: [{ role: "user" as const, content: { type: "text" as const, text: prompt.text(args as Record<string, string | undefined>, false) } }] }));
    }

    return server;
}

/** The offered shape closest to a picture's width over height, by ratio (a 4:5 photo is nearer to 1:1 than to 9:16). */
export function nearestShape(ratio: number, offered: readonly AspectRatio[]): AspectRatio | undefined {
    const away = (shape: AspectRatio) => {
        const [width, height] = shape.split(":").map(Number) as [number, number];
        return Math.abs(Math.log(ratio * height / width));
    };
    return [...offered].sort((a, b) => away(a) - away(b))[0];
}

type CaptionedClip = Parameters<typeof renderClipSeconds>[0] & { caption?: string; voiceAssetId?: string };

/**
 * Each clip's caption at the time its clip plays, its words at the pace of its voiceover. During a dissolve the next clip's
 * takes over, so two never overlap. `durations`: how long the clips' and voiceovers' files are, by id.
 */
export function clipCaptions(clips: CaptionedClip[], durations: ReadonlyMap<string, number | undefined>) {
    const seconds = clips.map((clip) => renderClipSeconds(clip, durations.get(clip.assetId)));
    // An unknown length is refused by the render itself, with the clip's field.
    if (seconds.includes(null)) return [];
    const { overlaps } = renderTimeline(clips, seconds as number[]);
    let at = 0;
    return clips.flatMap(({ caption, voiceAssetId }, index) => {
        const startSec = at - overlaps[index]!;
        at = startSec + seconds[index]!;
        const endSec = at - (overlaps[index + 1] ?? 0), spokenSec = durations.get(voiceAssetId ?? "");
        return caption && endSec > startSec ? [{ text: caption, startSec: Math.round(startSec * 1000) / 1000, endSec: Math.round(endSec * 1000) / 1000, ...(spokenSec ? { spokenSec } : {}) }] : [];
    });
}

/** Resolves with the batch once it stops running, or as it stands when `ms` runs out. */
async function waitForBatch(read: () => Promise<StoryBatchRow | undefined>, ms: number, signal?: AbortSignal): Promise<StoryBatchRow> {
    const deadline = Date.now() + ms;
    for (;;) {
        const batch = await read();
        if (!batch) throw new ApiError("NOT_FOUND");
        const left = deadline - Date.now();
        if (batch.status !== "running" || left <= 0 || signal?.aborted) return batch;
        await new Promise((resolve) => setTimeout(resolve, Math.min(left, 2_000)));
    }
}
