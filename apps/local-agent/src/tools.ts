import { rename, rm, stat, readFile } from "node:fs/promises";
import {
    AGENT_GUIDE_TOPICS, AI_GENERATED_TAG, agentGuide, animaticPlan, renderAssetIds, renderRequestSchema, storyRenderPlan,
    type AgentGuideMode, type CaptionCue, type RenderRequest,
} from "@fantasmai/contracts";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z, type ZodRawShape } from "zod";
import { runInBrowser } from "./browser";
import type { Cloud } from "./cloud";
import { downloadFile } from "./download";
import { findFreeVideos } from "./free-videos";
import type { LocalJob, LocalJobs } from "./jobs";
import { UserError, describe, type Library, type LocalMedia } from "./library";
import { localRenderInput, planCredits, planLocalRender, planMediaIds } from "./plan";
import { parseSubtitles } from "./subtitles";

const MAX_WAIT_SEC = 50;
/** Largest image or sound the account takes (as the hosted upload tools). */
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_FRAMES = 12;

export type LocalTool = {
    name: string;
    title: string;
    description: string;
    input: ZodRawShape;
    annotations: ToolAnnotations;
    run(args: never, signal?: AbortSignal): Promise<CallToolResult>;
};

export function ok(result: Record<string, unknown>): CallToolResult {
    return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
}

const reads: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const writes: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

type Deps = { library: Library; jobs: LocalJobs; cloud: Cloud | null; page: string };

/** The tools that run on the user's computer. The ones that need the account are there only with an API key. */
export function localTools({ library, jobs, cloud, page }: Deps): LocalTool[] {
    const mode: AgentGuideMode = cloud ? "both" : "local";
    const tools: LocalTool[] = [];
    const tool = <Shape extends ZodRawShape>(name: string, title: string, description: string, input: Shape, annotations: ToolAnnotations, run: (args: z.objectOutputType<Shape, z.ZodTypeAny>, signal?: AbortSignal) => Promise<CallToolResult>) => {
        tools.push({ name, title, description, input, annotations, run });
    };
    const waitSeconds = z.number().int().min(0).max(MAX_WAIT_SEC).optional().describe(`Wait up to this long for it to finish (at most ${MAX_WAIT_SEC}). Default 25.`);
    const followed = async (job: LocalJob, wait = 25) => ok({ job: await jobs.get(job.id, wait) });

    /** Saves a cloud asset here once; asking again gives the same file. */
    const saveAsset = async (assetId: string, signal: AbortSignal, onProgress?: (progress: number) => void): Promise<LocalMedia> => {
        if (!cloud) throw new UserError(`"${assetId}" is a file in the Fantasmai account, which needs an API key.`);
        const saved = library.find((item) => item.assetId === assetId);
        if (saved) {
            const still = await library.get(saved.id).catch(() => undefined);
            if (still) return still;
        }
        const asset = await cloud.asset(assetId);
        const path = await downloadFile(library, asset.url, { signal, trusted: true, name: asset.prompt?.slice(0, 40) || `fantasmai ${asset.kind}`, onProgress });
        const { added: [item], refused } = await library.add([path], { assetId, owned: true, ...(asset.source === "generated" ? { ai: true as const } : {}) });
        if (!item) throw new UserError(refused[0]?.reason ?? "The file couldn't be read.");
        return item;
    };

    const render = (request: RenderRequest, files: LocalMedia[], details: { title: string; ai: boolean; used: LocalMedia[] }) =>
        async (signal: AbortSignal, onProgress: (progress: number) => void): Promise<Record<string, unknown>> => {
            // "music" and "voice" ids may repeat clips': each file is sent once.
            const unique = [...new Map(files.map((file) => [file.id, file])).values()];
            const temporary = await library.freePath(library.videos, `partial-${process.pid}-${Date.now()}`, "part");
            try {
                const done = await runInBrowser({
                    page, signal, outputPath: temporary, paths: new Map(unique.map((file) => [file.id, file.path])),
                    job: { type: "render", request, files: unique.map((file) => ({ id: file.id, contentType: file.contentType, kind: file.kind as "video" | "image" | "audio" })), comment: details.ai ? AI_GENERATED_TAG : null },
                    onEvent: (event) => { if (event.type === "progress") onProgress(event.progress); },
                });
                const path = await library.freePath(library.videos, details.title || "Fantasmai video", "mp4");
                await rename(temporary, path);
                const { added: [item] } = await library.add([path], { owned: true, ...(details.ai ? { ai: true as const } : {}) });
                const credits = planCredits(details.used);
                return {
                    media: item?.id, path, bytes: (await stat(path)).size, width: done.width, height: done.height, durationSec: done.durationSec,
                    aiLabelled: details.ai, ...(credits.length ? { credits } : {}),
                };
            } finally {
                await rm(temporary, { force: true });
            }
        };

    tool("get_guide", "How to use Fantasmai", "Read this first. Everything Fantasmai can do, on this computer and in the cloud: which tool to use for what, step-by-step workflows, limits and costs, and what the user can do in the app itself. Free.",
        { topic: z.enum([...AGENT_GUIDE_TOPICS, "all"]).optional().describe("Default overview.") }, reads, async ({ topic }) => {
            if (cloud) await cloud.listTools();
            const status = cloud?.problem ? `NOTE: the cloud tools aren't available right now. ${cloud.problem} Local tools work. Tell the user, and ask them to restart this server once it is fixed.\n\n` : "";
            return { content: [{ type: "text", text: `${status}${agentGuide(topic, mode)}\n\nFiles made here are saved in ${library.home}.` }] };
        });

    tool("add_local_files", "Use files on this computer", "Lets you use videos, images, audio or subtitle files (.srt, .vtt) that are on this computer: give full paths, or a folder to add its media files. Nothing is copied, changed or uploaded. Returns an id, length, size and whether it has sound for each file.",
        {
            paths: z.array(z.string().min(1).max(2000)).min(1).max(50).describe("Full paths, e.g. C:\\Users\\me\\Videos\\talk.mp4 or ~/Movies/trip."),
            aiGenerated: z.boolean().optional().describe("true if these files were made by AI."),
        }, { ...writes, idempotentHint: true }, async ({ paths, aiGenerated }) => {
            const refused: { path: string; reason: string }[] = [], found: string[] = [];
            for (const path of paths) {
                try { found.push(...await library.expand(path)); } catch (error) {
                    if (!(error instanceof UserError)) throw error;
                    refused.push({ path, reason: error.message });
                }
            }
            const result = await library.add([...new Set(found)], aiGenerated ? { ai: true } : {});
            return ok({ files: result.added.map(describe), ...(refused.length || result.refused.length ? { refused: [...refused, ...result.refused] } : {}) });
        });

    tool("find_free_videos", "Find free videos online", "Searches Wikimedia Commons for videos that are openly licensed or in the public domain, with a direct link, licence and author for each. Pass those to download_media. For other sources use your own web search and give download_media a direct file link.",
        { query: z.string().trim().min(1).max(200).describe("A few plain words in English, e.g. \"ocean waves\"."), limit: z.number().int().min(1).max(20).optional().describe("Default 8.") },
        { ...reads, openWorldHint: true }, async ({ query, limit }) => ok({ videos: await findFreeVideos(query, limit ?? 8), note: "Most licences ask for credit: name the author and licence when the video is published." }));

    tool("download_media", "Download a video or other media", "Saves a video, image, audio or subtitle file from a direct public link to this computer (up to 2 GB), ready to use in a render. A web page that only plays a video isn't a direct link. Only download what the user may use; pass its licence and author so the credit is kept.",
        {
            url: z.string().url().max(4000).describe("Direct link to the file."),
            name: z.string().trim().min(1).max(80).optional().describe("What to call it."),
            license: z.string().trim().max(200).optional().describe("Its licence, e.g. \"CC BY 4.0\" or \"own video\"."),
            author: z.string().trim().max(200).optional(),
            pageUrl: z.string().url().max(2000).optional().describe("The page it comes from."),
            aiGenerated: z.boolean().optional().describe("true if it was made by AI."),
            waitSeconds,
        }, { ...writes, openWorldHint: true }, ({ url, name, license, author, pageUrl, aiGenerated, waitSeconds: wait }) => followed(jobs.start("download", name ?? url.slice(0, 200), async (signal, onProgress) => {
            const path = await downloadFile(library, url, { signal, name, onProgress });
            const { added: [item], refused } = await library.add([path], { owned: true, source: { url, pageUrl, author, license }, ...(aiGenerated ? { ai: true as const } : {}) });
            if (!item) throw new UserError(refused[0]?.reason ?? "The file couldn't be read.");
            return { file: describe(item) };
        }), wait));

    tool("list_local_media", "List local files", "The files you can use here (added, downloaded, saved or rendered), newest first, with their ids and paths.",
        { kind: z.enum(["video", "image", "audio", "subtitles"]).optional() }, reads, async ({ kind }) => ok({ files: library.list().filter((item) => !kind || item.kind === kind).slice(0, 200).map(describe), folder: library.home }));

    tool("view_local_media", "Look at a video or image", "Shows you frames of a local video, each with its time in seconds, or an image, so you can choose what to use, trim well, write captions that fit the picture, and check a finished render. The frames go to you (the assistant) and nowhere else. A subtitle file is returned as text.",
        {
            media: z.string().min(1).describe("The file's id."),
            count: z.number().int().min(1).max(MAX_FRAMES).optional().describe("How many frames, spread evenly. Default 6."),
            startSec: z.number().nonnegative().optional().describe("Look only from here."),
            endSec: z.number().positive().optional().describe("Look only up to here."),
            size: z.number().int().min(160).max(1280).optional().describe("Longest side of each frame in pixels. Default 512."),
        }, reads, async ({ media, count, startSec, endSec, size }, signal) => {
            const item = await library.get(media);
            if (item.kind === "subtitles") return ok({ file: describe(item), captions: parseSubtitles(await readFile(item.path, "utf8")).slice(0, 500) });
            if (item.kind === "audio") throw new UserError(`"${item.name}" is an audio file, so there is nothing to look at.`);
            if (!item.usable || !item.width || !item.height) throw new UserError(`This computer's browser can't read "${item.name}".`);
            const length = item.durationSec ?? 0, from = Math.min(startSec ?? 0, length), to = Math.min(endSec ?? length, length);
            if (item.kind === "video" && to <= from) throw new UserError(`"${item.name}" is ${length} s long: choose a part inside it.`);
            const frames = count ?? 6, scale = Math.min(1, (size ?? 512) / Math.max(item.width, item.height));
            const content: CallToolResult["content"] = [{ type: "text", text: JSON.stringify({ file: describe(item) }) }];
            await runInBrowser({
                page, signal, paths: new Map([[item.id, item.path]]),
                job: {
                    type: "frames", file: { id: item.id, contentType: item.contentType }, kind: item.kind, durationSec: length,
                    times: Array.from({ length: frames }, (_, index) => Math.round((from + ((to - from) * (index + 0.5)) / frames) * 100) / 100),
                    width: Math.max(2, Math.round(item.width * scale)), height: Math.max(2, Math.round(item.height * scale)),
                },
                onEvent: (event) => {
                    if (event.type !== "frame") return;
                    if (item.kind === "video") content.push({ type: "text", text: `At ${event.atSec} s:` });
                    content.push({ type: "image", data: event.base64, mimeType: "image/webp" });
                },
            });
            return { content };
        });

    tool("render_local_video", "Make the finished video here", "Trims and joins local videos and images, in order, into one MP4 on this computer, with on-screen captions, subtitle files, voiceovers, music, sound effects, crossfades and a watermark. Uses this computer's Chrome or Edge: free, and nothing is uploaded. Returns a job; when it has succeeded, its result has the file's path and any credits to give. Check it with view_local_media before you hand it over.",
        { ...localRenderInput, waitSeconds }, writes, async ({ waitSeconds: wait, ...input }, signal) => {
            const files = new Map<string, LocalMedia>(), cues = new Map<string, CaptionCue[]>();
            for (const id of planMediaIds(input)) {
                const item = id.startsWith("a_") ? await saveAsset(id, signal ?? new AbortController().signal) : await library.get(id);
                files.set(id, item).set(item.id, item);
                if (item.kind === "subtitles") cues.set(id, parseSubtitles(await readFile(item.path, "utf8")));
            }
            const plan = planLocalRender(input, files, cues);
            const media = renderAssetIds(plan.request).map((id) => files.get(id)!);
            const job = jobs.start("render", input.title ?? "Fantasmai video", render(plan.request, media, { title: input.title ?? "", ai: plan.ai, used: plan.used }));
            return ok({ job: await jobs.get(job.id, wait ?? 25), plannedDurationSec: plan.durationSec, ...(plan.warnings.length ? { warnings: plan.warnings } : {}) });
        });

    tool("get_local_job", "Follow a local job", `A download's or render's status, progress and result. With waitSeconds (up to ${MAX_WAIT_SEC}) it waits for it to finish first; call again while it is still running.`,
        { id: z.string().min(1).describe("The local job id (l_…)."), waitSeconds: z.number().int().min(0).max(MAX_WAIT_SEC).optional() }, reads, async ({ id, waitSeconds: wait }) => ok({ job: await jobs.get(id, wait) }));

    tool("cancel_local_job", "Stop a local job", "Stops a download or render on this computer.", { id: z.string().min(1) }, { ...writes, idempotentHint: true }, async ({ id }) => ok({ job: await jobs.cancel(id) }));

    tool("remove_local_media", "Remove a local file", "Takes a file off the list. The user's own files are never deleted. With deleteFile, a file this server downloaded or rendered is also deleted from the disk for good: do that only when the user asks.",
        { id: z.string().min(1).describe("The file's id."), deleteFile: z.boolean().optional().describe("Default false.") }, { ...writes, destructiveHint: true }, async ({ id, deleteFile }) => {
            const { item, deleted } = await library.remove(id, deleteFile ?? false);
            return ok({ removed: item.id, path: item.path, fileDeleted: deleted });
        });

    if (cloud) {
        tool("save_to_computer", "Save cloud files here", "Downloads generated images, clips, voiceovers or uploads from the Fantasmai account to this computer, by asset id (a_…, from a finished job's results or a story). render_local_video also accepts asset ids directly.",
            { assetIds: z.array(z.string().min(1)).min(1).max(30), waitSeconds }, { ...writes, idempotentHint: true }, ({ assetIds, waitSeconds: wait }) => followed(jobs.start("download", `${assetIds.length} cloud files`, async (signal, onProgress) => {
                const files: LocalMedia[] = [];
                for (const [index, id] of assetIds.entries()) files.push(await saveAsset(id, signal, (progress) => onProgress((index + progress) / assetIds.length)));
                return { files: files.map(describe) };
            }), wait));

        tool("render_local_story", "Make a story's video here", "Renders a cloud story on this computer instead of the server: downloads its clips, keyframes, voice lines and music, then joins them with its captions and transitions. Free. preview: true makes the animatic (stills only). Returns a local job.",
            { storyId: z.string().min(1), preview: z.boolean().optional(), resolution: z.enum(["720p", "1080p"]).optional().describe("Default 1080p."), waitSeconds }, writes, async ({ storyId, preview, resolution, waitSeconds: wait }) => {
                const story = await cloud.story(storyId);
                const plan = (preview ? animaticPlan : storyRenderPlan)(story, resolution ?? "1080p");
                if (!plan) throw new UserError("No shot has a keyframe yet. Make keyframes with make_story_keyframe first.");
                const request = renderRequestSchema.parse(plan.request);
                const job = jobs.start("render", request.title, async (signal, onProgress) => {
                    const ids = renderAssetIds(request), files: LocalMedia[] = [];
                    for (const [index, id] of ids.entries()) files.push(await saveAsset(id, signal, (progress) => onProgress((0.3 * (index + progress)) / ids.length)));
                    const local = new Map(ids.map((id, index) => [id, files[index]!.id]));
                    const own: RenderRequest = {
                        ...request, clips: request.clips.map((clip) => ({ ...clip, assetId: local.get(clip.assetId)!, ...(clip.voiceAssetId ? { voiceAssetId: local.get(clip.voiceAssetId)! } : {}) })),
                        ...(request.music ? { music: { ...request.music, assetId: local.get(request.music.assetId)! } } : {}),
                    };
                    return render(own, files, { title: request.title, ai: true, used: files })(signal, (progress) => onProgress(0.3 + progress * 0.7));
                });
                return ok({ job: await jobs.get(job.id, wait ?? 25), shotsWithoutKeyframe: plan.skipped, clips: plan.clips });
            });

        tool("upload_local_file", "Send a local file to the account", "Uploads ONE local image or audio file (up to 20 MB) to the user's Fantasmai account and returns its asset id, for tools that need it there: a first frame or reference for generate_video or generate_image. The file leaves this computer and is kept in the account's cloud storage, which costs credits past a free amount when the account's storage has a price (get_account: storage.pricing). Tell the user both before uploading, and delete it with delete_asset once it isn't needed. Not needed for render_local_video. Videos can't be uploaded.",
            { media: z.string().min(1).describe("The file's id.") }, { ...writes, openWorldHint: true }, async ({ media }) => {
                const item = await library.get(media);
                if (item.kind !== "image" && item.kind !== "audio") throw new UserError("Only images and audio can be uploaded. Videos stay on this computer: use them in render_local_video.");
                if (item.bytes > MAX_UPLOAD_BYTES) throw new UserError(`"${item.name}" is larger than 20 MB.`);
                const asset = await cloud.upload(item.path, item.contentType);
                const storage = await cloud.storage().catch(() => undefined);
                return ok({ asset, ...(storage ? { storage } : {}) });
            });
    }
    return tools;
}

/** For add_local_files' probe: what each file is, read in the browser that will render it. */
export function browserProbe(page: string): Parameters<typeof Library.open>[1] {
    return async (files) => {
        const probes = new Map<string, import("@fantasmai/story-render").MediaProbe | null>();
        await runInBrowser({
            page, paths: new Map(files.map((file) => [file.id, file.path])), job: { type: "probe", files: files.map(({ id, contentType }) => ({ id, contentType })) },
            onEvent: (event) => { if (event.type === "probe") probes.set(event.id, event.probe); },
        });
        return probes;
    };
}

