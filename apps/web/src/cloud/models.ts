import {
    APP_COMMAND_HEADER, IDEMPOTENCY_HEADER, assetSchema, generationJobResponseSchema, isFinishedStatus,
    type GenerationJob, type ImageGenerationRequest, type ModelCatalogEntry, type SpeechGenerationRequest, type VideoGenerationRequest,
} from "@fantasmai/contracts";
import type { AiTextMessage } from "@infinite-canvas/shared/model-execution";
import { modelAssetUrl, ModelExecutionError, type ModelAsset, type ModelMediaInput } from "@infinite-canvas/shared/model-http";
import { toast } from "sonner";
import { z } from "zod";
import type { ModelAdapter, ModelRequestOptions, VideoGenerationTaskState } from "@workbench/services/api/models/types";
import { readImageBlob, saveImageBlob } from "@workbench/services/image-storage";
import { storage } from "@workbench/services/storage/runtime";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { i18n, t } from "@workbench/lib/i18n";
import { CloudApiError, cloudFetch, cloudJson } from "./api";
import { refreshActiveJobs } from "./active-jobs";
import { buyCreditsAction } from "./billing";
import { canvasJobs, isStop } from "./canvas-jobs";
import { CLOUD_GROUP_ID, catalogEntry } from "./channels";
import { cloudConfig } from "./config";
import { refreshCredits } from "./credits";
import { commandOf } from "./app-link/commands";
import { audioRequest, imageRequest, videoRequest } from "./generation-options";
import { readEventStream } from "./sse";

const POLL_MS = 2_000;
/** What the API accepts as a reference image; anything else is converted to PNG first. */
const UPLOAD_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

const uploadResponseSchema = z.object({ asset: assetSchema });

/** Errors the workbench shows on the node: always a ModelExecutionError with a translated message. */
function modelError(error: unknown, signal?: AbortSignal): never {
    signal?.throwIfAborted();
    if (error instanceof ModelExecutionError) throw error;
    if (error instanceof CloudApiError) {
        if (error.code === "INSUFFICIENT_CREDITS") toast.error(error.message, { ...workbenchMessageOptions.error, ...buyCreditsAction() });
        // With the API's own answer, for callers that need its code.
        throw Object.assign(new ModelExecutionError("MODEL_FAILED", error.message), { cause: error });
    }
    if (error instanceof Error && error.name === "AbortError") throw error;
    console.error("[cloud] generation failed", error);
    throw new ModelExecutionError("MODEL_FAILED", t("errors:INTERNAL"));
}

const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
    const id = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(id); reject(signal.reason); }, { once: true });
});

function entryFor(model: string): ModelCatalogEntry {
    const entry = catalogEntry(model);
    if (!entry) throw new ModelExecutionError("MODEL_FAILED", t("errors:MODEL_UNAVAILABLE"));
    return entry;
}

// ── References ──────────────────────────────────────────────────────────────

export async function referenceBlob(media: ModelMediaInput, signal?: AbortSignal): Promise<Blob> {
    if (media.storageKey) return readImageBlob(media.storageKey, undefined, { signal });
    if (!media.url) throw new ModelExecutionError("MODEL_REFERENCE_MISSING");
    const response = await fetch(media.url, { signal });
    if (!response.ok) throw new ModelExecutionError("MODEL_REFERENCE_MISSING");
    return response.blob();
}

/** PNG, JPEG and WebP go as they are; other formats, and files over the size limit, are re-encoded. */
export async function uploadableImage(blob: Blob): Promise<Blob> {
    if (UPLOAD_TYPES.has(blob.type) && blob.size <= MAX_UPLOAD_BYTES) return blob;
    const bitmap = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    bitmap.close();
    const png = await canvas.convertToBlob({ type: "image/png" });
    return png.size <= MAX_UPLOAD_BYTES ? png : canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
}

/**
 * Uploads by content hash, so generating again from the same image doesn't upload it again. References go up as
 * temporary files (`keep=false`): this browser keeps the original, and the server removes its copy after a few days, so
 * a cached upload is reused for a day at most.
 */
const uploads = new Map<string, { id: Promise<string>; at: number }>();
const UPLOAD_REUSE_MS = 24 * 60 * 60_000;

async function uploadReference(media: ModelMediaInput, signal?: AbortSignal): Promise<string> {
    let blob: Blob;
    try { blob = await uploadableImage(await referenceBlob(media, signal)); }
    catch (error) {
        signal?.throwIfAborted();
        throw error instanceof ModelExecutionError ? error : new ModelExecutionError("MODEL_REFERENCE_MISSING");
    }
    return uploadTemporary(blob);
}

/** Uploads a file this browser keeps as a temporary server file (a job's input), once per content for a day. Answers its id. */
export async function uploadTemporary(blob: Blob): Promise<string> {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
    const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const cached = uploads.get(hash);
    if (cached && Date.now() - cached.at < UPLOAD_REUSE_MS) return cached.id;
    const id = cloudJson("/v1/assets?keep=false", uploadResponseSchema, { method: "POST", body: blob, headers: { "Content-Type": blob.type } }).then(({ asset }) => asset.id);
    uploads.set(hash, { id, at: Date.now() });
    id.catch(() => uploads.delete(hash));
    return id;
}

// ── Jobs ────────────────────────────────────────────────────────────────────

/** Stops a job on the server. Outputs that already finished are kept (and charged); the rest are refunded. */
function cancel(id: string) {
    cloudFetch(`/v1/generations/${encodeURIComponent(id)}/cancel`, { method: "POST" })
        .then(() => refreshCredits(), (error) => console.warn("[cloud] cancel failed", error));
}

/** Generations assistants start wait here one after another, since only a few jobs may run at once. */
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(start: () => Promise<T>): Promise<T> {
    const next = turn.then(start, start);
    turn = next.catch(() => undefined);
    return next;
}

/** Starts a job for an assistant's command (app-link/), which its key pays for: waits for room when the account's jobs are all busy. */
async function submitFor(commandId: string, request: unknown, signal?: AbortSignal, headers: Record<string, string> = {}) {
    return inTurn(async () => {
        // Stopped before its turn: nothing was sent, which canvas-jobs.ts takes from a 4xx.
        if (signal?.aborted) throw Object.assign(new Error("Stopped before it was sent"), { status: 499 });
        for (;;) {
            try {
                return await cloudJson("/v1/generations", generationJobResponseSchema, {
                    method: "POST", body: JSON.stringify(request), headers: { ...headers, "Content-Type": "application/json", [APP_COMMAND_HEADER]: commandId },
                });
            } catch (error) {
                if (!(error instanceof CloudApiError) || error.code !== "RATE_LIMITED" || !signal) throw error;
                // Stopped while waiting for room: the server's "no" stands, so there is no job to look for.
                await pause(2_500, signal).catch(() => { throw error; });
            }
        }
    });
}

/**
 * Starts a job. The request itself isn't aborted: once the server has accepted it, the job exists and
 * has to be canceled, which needs its id. So a Stop that arrives meanwhile cancels the job afterwards.
 */
async function submit(request: ImageGenerationRequest | VideoGenerationRequest | SpeechGenerationRequest, { signal, target }: ModelRequestOptions = {}): Promise<GenerationJob> {
    signal?.throwIfAborted();
    const commandId = commandOf(target);
    // keep: false: the result belongs in this browser, so the server keeps it only until it is downloaded (discard).
    const { job } = commandId ? await submitFor(commandId, { ...request, keep: false }, signal) : await cloudJson("/v1/generations", generationJobResponseSchema, {
        method: "POST", body: JSON.stringify({ ...request, keep: false }), headers: { "Content-Type": "application/json" },
    });
    void refreshCredits();
    void refreshActiveJobs();
    if (signal?.aborted) {
        cancel(job.id);
        signal.throwIfAborted();
    }
    return job;
}

/** Video jobs to cancel when their signal reports a Stop, so each job is watched once per signal. */
const stopWatches = new WeakMap<AbortSignal, Map<string, AbortController>>();

export function cancelOnStop(id: string, signal?: AbortSignal, stop: (id: string) => void = cancel) {
    if (!signal) return;
    if (signal.aborted) {
        if (isStop(signal)) stop(id);
        return;
    }
    const watches = stopWatches.get(signal) ?? new Map<string, AbortController>();
    stopWatches.set(signal, watches);
    if (watches.has(id)) return;
    const watch = new AbortController();
    watches.set(id, watch);
    signal.addEventListener("abort", () => { if (isStop(signal)) stop(id); }, { once: true, signal: watch.signal });
}

export function stopWatching(id: string, signal?: AbortSignal) {
    const watches = signal && stopWatches.get(signal);
    watches?.get(id)?.abort();
    watches?.delete(id);
}

async function readJob(id: string, signal?: AbortSignal): Promise<GenerationJob> {
    return (await cloudJson(`/v1/generations/${encodeURIComponent(id)}`, generationJobResponseSchema, { signal })).job;
}

/**
 * Polls until the job finishes. The job is canceled when the wait is aborted for any reason: without a task id
 * (canvas-jobs.ts) nothing can pick it up again later, so its result would be paid for and lost.
 */
async function finished(job: GenerationJob, signal?: AbortSignal): Promise<GenerationJob> {
    try {
        while (!isFinishedStatus(job.status)) {
            await pause(POLL_MS, signal);
            job = await readJob(job.id, signal);
        }
    } catch (error) {
        if (signal?.aborted) cancel(job.id);
        throw error;
    }
    void refreshCredits();
    void refreshActiveJobs();
    return job;
}

function failure(job: GenerationJob): string {
    if (job.status === "canceled") return t("workbench:cloud.models.canceled");
    return t(`errors:${job.errorCode ?? "PROVIDER_FAILED"}`);
}

/** Result files are signed links that expire, so the bytes are fetched now and kept in the browser. */
async function download(url: string, signal?: AbortSignal): Promise<Blob> {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new ModelExecutionError("MODEL_RESULT_MISSING");
    return response.blob();
}

/**
 * Deletes the server's copy of a result this browser now has (it was made with keep: false). A delete that fails is
 * harmless: the server removes temporary files on its own after a few days.
 */
export function discard(assetIds: string[]) {
    for (const id of assetIds) {
        void cloudFetch(`/v1/assets/${encodeURIComponent(id)}`, { method: "DELETE" }).catch((error) => console.warn("[cloud] couldn't delete a result's server copy", error));
    }
}

/** Pictures and voice lines for canvas items and Create records, which a reload doesn't lose. */
const forCanvas = canvasJobs({
    commandOf,
    async start(request, idempotencyKey, { commandId, signal }) {
        const body = { ...request, keep: false }, headers = { [IDEMPOTENCY_HEADER]: idempotencyKey };
        if (commandId) return (await submitFor(commandId, body, signal, headers)).job;
        return (await cloudJson("/v1/generations", generationJobResponseSchema, {
            method: "POST", body: JSON.stringify(body), headers: { ...headers, "Content-Type": "application/json" },
        })).job;
    },
    read: readJob,
    cancel: async (id) => (await cloudJson(`/v1/generations/${encodeURIComponent(id)}/cancel`, generationJobResponseSchema, { method: "POST" })).job,
    save: (job, signal) => Promise.all(job.results.map(async (asset): Promise<ModelAsset> => {
        const file = await download(asset.url, signal);
        const blob = file.type.startsWith(`${asset.kind}/`) ? file : new Blob([file], { type: asset.contentType });
        if (asset.kind === "image") return { collection: "images", key: await saveImageBlob(blob), mimeType: blob.type };
        const key = `${asset.kind}:${crypto.randomUUID()}`;
        await storage.media.setItem(key, blob);
        return { collection: "media", key, mimeType: blob.type };
    })),
    discard: (job) => discard(job.results.map((asset) => asset.id)),
    failure,
    changed() {
        void refreshCredits();
        void refreshActiveJobs();
    },
    fail: modelError,
});

// ── Text ────────────────────────────────────────────────────────────────────

/** Text models see images at about this size anyway; larger ones only make the request slower. */
const CHAT_IMAGE_EDGE = 2_048;
const CHAT_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

const readAsDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
});

/** A reference image as a data URL, scaled down to what text models read. */
async function chatImageUrl(media: ModelMediaInput, signal?: AbortSignal): Promise<string> {
    let blob: Blob;
    try { blob = await referenceBlob(media, signal); }
    catch (error) {
        signal?.throwIfAborted();
        throw error instanceof ModelExecutionError ? error : new ModelExecutionError("MODEL_REFERENCE_MISSING");
    }
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, CHAT_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && CHAT_IMAGE_TYPES.has(blob.type)) {
        bitmap.close();
        return readAsDataUrl(blob);
    }
    const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return readAsDataUrl(await canvas.convertToBlob({ type: blob.type === "image/png" ? "image/png" : "image/jpeg", quality: 0.9 }));
}

async function chatMessages(messages: AiTextMessage[], signal?: AbortSignal) {
    return Promise.all(messages.map(async (message) => typeof message.content === "string" ? message : {
        ...message,
        content: await Promise.all(message.content.map(async (part) => part.type === "image_url"
            ? { type: "image_url" as const, image_url: { url: await chatImageUrl(part.image_url, signal) } }
            : part)),
    }));
}

const chatChunkSchema = z.object({
    choices: z.array(z.object({ delta: z.object({ content: z.string().nullish() }).passthrough().optional(), finish_reason: z.string().nullish() })).optional(),
    error: z.object({ code: z.string().optional(), message: z.string() }).optional(),
}).passthrough();

/** Reads an OpenAI-style event stream: calls onChunk for every JSON event until [DONE]. */
async function readEvents(response: Response, onChunk: (chunk: z.infer<typeof chatChunkSchema>) => void) {
    await readEventStream(response, ({ data }) => {
        if (data === "[DONE]") return false;
        if (data) onChunk(chatChunkSchema.parse(JSON.parse(data)));
    });
}

/** Streams a reply from the API's /v1/chat/completions, reporting the whole text so far after each piece. */
async function streamText(model: string, messages: AiTextMessage[], signal: AbortSignal | undefined, onText: (text: string) => void): Promise<string> {
    const response = await cloudFetch("/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages: await chatMessages(messages, signal), stream: true }),
        signal,
    });
    let text = "";
    let finish: string | null | undefined;
    await readEvents(response, (chunk) => {
        if (chunk.error) throw new ModelExecutionError("MODEL_FAILED", chunk.error.message);
        for (const choice of chunk.choices ?? []) {
            finish = choice.finish_reason ?? finish;
            if (!choice.delta?.content) continue;
            text += choice.delta.content;
            onText(text);
        }
    });
    if (finish === "length" || !text) throw new ModelExecutionError("MODEL_FAILED", t("workbench:cloud.models.textIncomplete"));
    return text;
}

/** Calls the credits balance again once a response body has been read to the end (or abandoned). */
function refreshWhenRead(response: Response): Response {
    if (!response.body) {
        void refreshCredits();
    void refreshActiveJobs();
        return response;
    }
    const body = response.body.pipeThrough(new TransformStream({ flush: () => { void refreshCredits(); } }));
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

/**
 * Requests from chat and the create agent (upstream's AI SDK loop) to the API: signed with the session,
 * in the user's language, and with only the headers the API allows. The SDK reads error bodies itself and
 * the chat panels show a generic failure, so the API's own message (e.g. not enough credits) goes in a toast.
 */
async function fetchCloudText(url: string, init: RequestInit = {}): Promise<Response> {
    const { accessToken } = await import("./auth");
    const headers = new Headers({ "Content-Type": "application/json", Authorization: `Bearer ${await accessToken()}`, "Accept-Language": i18n.language });
    let response: Response;
    try { response = await fetch(url, { ...init, headers, cache: "no-store" }); }
    catch (error) {
        if (init.signal?.aborted) throw error;
        throw new Error("TEXT_NETWORK_FAILED", { cause: error });
    }
    if (!response.ok) {
        const body = await response.clone().json().catch(() => null) as { error?: { message?: string } } | null;
        toast.error(body?.error?.message ?? t("errors:INTERNAL"), { ...workbenchMessageOptions.error, ...(response.status === 402 ? buyCreditsAction() : {}) });
        void refreshCredits();
    void refreshActiveJobs();
        return response;
    }
    return refreshWhenRead(response);
}

// ── Adapter ─────────────────────────────────────────────────────────────────

/**
 * Runs models from the Fantasmai channel on the API (credits, moderation and provider keys stay on the
 * server). Every other channel keeps upstream's in-browser calls with the user's own keys.
 */
export function cloudModels(browser: ModelAdapter): ModelAdapter {
    const isCloud = (call: { groupId?: string }) => call.groupId === CLOUD_GROUP_ID;
    return {
        ...browser,
        mediaTasks: forCanvas,
        async fetchText(config, protocol, url, init) {
            if (config.groupId !== CLOUD_GROUP_ID || !url.startsWith(`${cloudConfig().apiUrl}/`)) return browser.fetchText(config, protocol, url, init);
            return fetchCloudText(url, init);
        },
        async generateText(request, options) {
            if (!isCloud(request.call)) return browser.generateText(request, options);
            const { signal, onEvent } = options;
            try {
                const entry = entryFor(request.call.model);
                return await streamText(entry.id, request.messages, signal, (text) => onEvent({ type: "text", text }));
            } catch (error) { return modelError(error, signal); }
            finally { void refreshCredits(); }
        },
        async generateAudio(request, options) {
            if (!isCloud(request.call)) return browser.generateAudio(request, options);
            const signal = options?.signal;
            try {
                const entry = entryFor(request.call.model);
                const sent = audioRequest(entry, request.prompt, request.options, i18n.language);
                if (options?.taskId) return modelAssetUrl((await forCanvas.run(sent, { ...options, taskId: options.taskId }))[0]);
                const job = await finished(await submit(sent, options), signal);
                const audio = job.results.find((asset) => asset.kind === "audio");
                if (!audio) throw new ModelExecutionError("MODEL_FAILED", failure(job));
                const blob = await download(audio.url, signal);
                discard(job.results.map((asset) => asset.id));
                return blob;
            } catch (error) { return modelError(error, signal); }
        },
        async generateImages(request, options) {
            if (!isCloud(request.call)) return browser.generateImages(request, options);
            const signal = options?.signal;
            try {
                const entry = entryFor(request.call.model);
                const referenceAssetIds = await Promise.all(request.images.map((media) => uploadReference(media, signal)));
                const sent = imageRequest(entry, request.prompt, referenceAssetIds, request.options);
                if (options?.taskId) return (await forCanvas.run(sent, { ...options, taskId: options.taskId })).map(modelAssetUrl);
                const job = await finished(await submit(sent, options), signal);
                const images = job.results.filter((asset) => asset.kind === "image");
                if (!images.length) throw new ModelExecutionError("MODEL_FAILED", failure(job));
                const blobs = await Promise.all(images.map((asset) => download(asset.url, signal)));
                discard(job.results.map((asset) => asset.id));
                return blobs.map((blob) => URL.createObjectURL(blob));
            } catch (error) { return modelError(error, signal); }
        },
        async createVideoTask(request, options) {
            if (!isCloud(request.call)) return browser.createVideoTask(request, options);
            const signal = options?.signal;
            try {
                if (request.videos?.length || request.audios?.length) throw new ModelExecutionError("MODEL_FAILED", t("workbench:cloud.models.mediaReferencesUnsupported"));
                const entry = entryFor(request.call.model);
                const ids = await Promise.all(request.images.map((media) => uploadReference(media, signal)));
                const job = await submit(videoRequest(entry, request.prompt, ids, request.options), options);
                cancelOnStop(job.id, signal);
                return { id: job.id };
            } catch (error) { return modelError(error, signal); }
        },
        async queryVideoTask(request, options): Promise<VideoGenerationTaskState> {
            if (!isCloud(request.call)) return browser.queryVideoTask(request, options);
            const signal = options?.signal;
            // Upstream keeps a stopped video to look up later; here Stop cancels it, which returns its credits.
            cancelOnStop(request.taskId, signal);
            try {
                const job = await readJob(request.taskId, signal);
                if (!isFinishedStatus(job.status)) return { status: "pending" };
                stopWatching(job.id, signal);
                void refreshCredits();
    void refreshActiveJobs();
                const video = job.results.find((asset) => asset.kind === "video");
                if (!video) return { status: "failed", error: failure(job) };
                const blob = await download(video.url, signal);
                discard(job.results.map((asset) => asset.id));
                return { status: "completed", result: { blob, mimeType: video.contentType } };
            } catch (error) { return modelError(error, signal); }
        },
    };
}
