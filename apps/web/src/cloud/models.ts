import {
    assetSchema, generationJobResponseSchema, isFinishedStatus,
    type GenerationJob, type ImageGenerationRequest, type ModelCatalogEntry, type VideoGenerationRequest,
} from "@fantasmai/contracts";
import { ModelExecutionError, type ModelMediaInput } from "@infinite-canvas/shared/model-http";
import { z } from "zod";
import type { ModelAdapter, VideoGenerationTaskState } from "@workbench/services/api/models/types";
import { readImageBlob } from "@workbench/services/image-storage";
import { t } from "@workbench/lib/i18n";
import { CloudApiError, cloudJson } from "./api";
import { CLOUD_GROUP_ID, catalogEntry } from "./channels";
import { refreshCredits } from "./credits";
import { imageRequest, videoRequest } from "./generation-options";

const POLL_MS = 2_000;
/** What the API accepts as a reference image; anything else is converted to PNG first. */
const UPLOAD_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

const uploadResponseSchema = z.object({ asset: assetSchema });

/** Errors the workbench shows on the node: always a ModelExecutionError with a translated message. */
function modelError(error: unknown, signal?: AbortSignal): never {
    signal?.throwIfAborted();
    if (error instanceof ModelExecutionError) throw error;
    if (error instanceof CloudApiError) throw new ModelExecutionError("MODEL_FAILED", error.message);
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

async function referenceBlob(media: ModelMediaInput, signal?: AbortSignal): Promise<Blob> {
    if (media.storageKey) return readImageBlob(media.storageKey, undefined, { signal });
    if (!media.url) throw new ModelExecutionError("MODEL_REFERENCE_MISSING");
    const response = await fetch(media.url, { signal });
    if (!response.ok) throw new ModelExecutionError("MODEL_REFERENCE_MISSING");
    return response.blob();
}

/** PNG, JPEG and WebP go as they are; other formats, and files over the size limit, are re-encoded. */
async function uploadable(blob: Blob): Promise<Blob> {
    if (UPLOAD_TYPES.has(blob.type) && blob.size <= MAX_UPLOAD_BYTES) return blob;
    const bitmap = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    bitmap.close();
    const png = await canvas.convertToBlob({ type: "image/png" });
    return png.size <= MAX_UPLOAD_BYTES ? png : canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
}

/** Uploads by content hash, so generating again from the same image doesn't upload it again. */
const uploads = new Map<string, Promise<string>>();

async function uploadReference(media: ModelMediaInput, signal?: AbortSignal): Promise<string> {
    let blob: Blob;
    try { blob = await uploadable(await referenceBlob(media, signal)); }
    catch (error) {
        signal?.throwIfAborted();
        throw error instanceof ModelExecutionError ? error : new ModelExecutionError("MODEL_REFERENCE_MISSING");
    }
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
    const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
    let upload = uploads.get(hash);
    if (!upload) {
        upload = cloudJson("/v1/assets", uploadResponseSchema, { method: "POST", body: blob, headers: { "Content-Type": blob.type } }).then(({ asset }) => asset.id);
        uploads.set(hash, upload);
        upload.catch(() => uploads.delete(hash));
    }
    return upload;
}

// ── Jobs ────────────────────────────────────────────────────────────────────

async function submit(request: ImageGenerationRequest | VideoGenerationRequest, signal?: AbortSignal): Promise<GenerationJob> {
    const { job } = await cloudJson("/v1/generations", generationJobResponseSchema, {
        method: "POST", body: JSON.stringify(request), headers: { "Content-Type": "application/json" }, signal,
    });
    void refreshCredits();
    return job;
}

async function readJob(id: string, signal?: AbortSignal): Promise<GenerationJob> {
    return (await cloudJson(`/v1/generations/${encodeURIComponent(id)}`, generationJobResponseSchema, { signal })).job;
}

/** Polls until the job finishes. Leaving (abort) stops waiting; the job itself keeps running on the server. */
async function finished(job: GenerationJob, signal?: AbortSignal): Promise<GenerationJob> {
    while (!isFinishedStatus(job.status)) {
        await pause(POLL_MS, signal);
        job = await readJob(job.id, signal);
    }
    void refreshCredits();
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

// ── Adapter ─────────────────────────────────────────────────────────────────

/**
 * Runs models from the Fantasmai channel on the API (credits, moderation and provider keys stay on the
 * server). Every other channel keeps upstream's in-browser calls with the user's own keys.
 */
export function cloudModels(browser: ModelAdapter): ModelAdapter {
    const isCloud = (call: { groupId?: string }) => call.groupId === CLOUD_GROUP_ID;
    return {
        ...browser,
        async generateImages(request, options) {
            if (!isCloud(request.call)) return browser.generateImages(request, options);
            const signal = options?.signal;
            try {
                const entry = entryFor(request.call.model);
                const referenceAssetIds = await Promise.all(request.images.map((media) => uploadReference(media, signal)));
                const job = await finished(await submit(imageRequest(entry, request.prompt, referenceAssetIds, request.options), signal), signal);
                const images = job.results.filter((asset) => asset.kind === "image");
                if (!images.length) throw new ModelExecutionError("MODEL_FAILED", failure(job));
                return await Promise.all(images.map(async (asset) => URL.createObjectURL(await download(asset.url, signal))));
            } catch (error) { return modelError(error, signal); }
        },
        async createVideoTask(request, options) {
            if (!isCloud(request.call)) return browser.createVideoTask(request, options);
            const signal = options?.signal;
            try {
                if (request.videos?.length || request.audios?.length) throw new ModelExecutionError("MODEL_FAILED", t("workbench:cloud.models.mediaReferencesUnsupported"));
                const entry = entryFor(request.call.model);
                const ids = await Promise.all(request.images.map((media) => uploadReference(media, signal)));
                const job = await submit(videoRequest(entry, request.prompt, ids, request.options), signal);
                return { id: job.id };
            } catch (error) { return modelError(error, signal); }
        },
        async queryVideoTask(request, options): Promise<VideoGenerationTaskState> {
            if (!isCloud(request.call)) return browser.queryVideoTask(request, options);
            const signal = options?.signal;
            try {
                const job = await readJob(request.taskId, signal);
                if (!isFinishedStatus(job.status)) return { status: "pending" };
                void refreshCredits();
                const video = job.results.find((asset) => asset.kind === "video");
                if (!video) return { status: "failed", error: failure(job) };
                return { status: "completed", result: { blob: await download(video.url, signal), mimeType: video.contentType } };
            } catch (error) { return modelError(error, signal); }
        },
    };
}
