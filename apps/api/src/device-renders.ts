import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, open, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { BROWSER_RENDER_PROVIDER, DEVICE_RENDER_UPLOAD_MAX_BYTES, RENDER_LIMITS, RENDER_MODEL_ID, UPLOAD_VIDEO_MAX_BYTES, browserRenderStartRequestSchema } from "@fantasmai/contracts";
import { BlobTooLargeError, putStream, type BlobStore } from "./blobs";
import type { BlobCleanup } from "./cleanup";
import { ApiError } from "./errors";
import type { Moderator } from "./jobs";
import type { RemoteOpener } from "./remote";
import { clipModerationFrameTimes, moderationFrameTimes, type Renderer, type VideoFileInspection } from "./render";
import type { StorageBilling } from "./storage-billing";
import type { AssetRow, Store } from "./store";

/** How far an uploaded render may run past the length it was paid for (encoders round the last frame up). */
const LENGTH_SLACK_SEC = 1;
/** Reading the length, the moderation stills and the poster of an upload. */
const INSPECT_TIMEOUT_MS = 60_000;

type Deps = {
    store: Store;
    /** The tracked storage: a write that never gets its row is swept (cleanup.ts). */
    blobs: BlobStore;
    cleanup: Pick<BlobCleanup, "removeNow">;
    renderer?: Renderer | null;
    moderator?: Moderator;
    storage: Pick<StorageBilling, "checkRoom">;
    openRemote: RemoteOpener;
    tmpDir?: string;
};

/** What is known of an uploaded video before its bytes are read, and how it is checked and saved after. */
type Incoming = {
    maxBytes: number;
    maxDurationSec: number;
    frameTimes(durationSec: number): number[];
    apiKeyId?: string;
    /** What the asset says besides its file. */
    details(): Promise<Pick<AssetRow, "source" | "parentAssetIds"> & Partial<AssetRow>>;
    storyTake?: { storyId: string; target: "animatic" | "render" };
};

/**
 * Videos that reach the account as files: ones a phone rendered itself (a finished /v1/renders/browser render), when the
 * user asks, and ones the user or their agent made elsewhere (filmed, or drawn with code). They count against the account's file quota, and are checked as a server render would be before they are saved.
 */
export class DeviceRenderUploads {
    constructor(private readonly deps: Deps) {}

    /** Checks what a render will name before its credits are held: the story and the files must be the user's. */
    async checkStart(userId: string, { storyId, parentAssetIds = [] }: { storyId?: string; parentAssetIds?: string[] }): Promise<void> {
        if (storyId && !(await this.deps.store.getStory(userId, storyId))) throw new ApiError("NOT_FOUND");
        const ids = [...new Set(parentAssetIds)];
        if (ids.length && (await this.deps.store.assetsByIds(userId, ids)).length !== ids.length) {
            throw new ApiError("VALIDATION_FAILED", { parentAssetIds: ["not_found"] });
        }
    }

    /**
     * Saves the MP4 of the user's finished render `renderId` as a generated video, once (a second upload answers the
     * first file): streamed to a temporary file (never held whole in memory), refused past the quota or
     * DEVICE_RENDER_UPLOAD_MAX_BYTES, measured (no longer than what was paid for) and moderated on stills like a server
     * render. A story render becomes that story's take.
     */
    async upload(userId: string, renderId: string, body: ReadableStream<Uint8Array> | null, declaredBytes: number): Promise<{ asset: AssetRow; existing: boolean }> {
        const { store } = this.deps;
        const job = await store.getJob(renderId, userId);
        if (!job || job.provider !== BROWSER_RENDER_PROVIDER) throw new ApiError("NOT_FOUND");
        if (job.status !== "succeeded") throw new ApiError("VALIDATION_FAILED", { render: ["not_finished"] });
        const earlier = await store.assetByJob(userId, job.id);
        if (earlier) return { asset: earlier, existing: true };
        const meta = browserRenderStartRequestSchema.safeParse(job.request);
        if (!meta.success) throw new ApiError("NOT_FOUND");
        const wanted = meta.data.parentAssetIds ?? [];
        return this.receive(userId, body, declaredBytes, {
            maxBytes: DEVICE_RENDER_UPLOAD_MAX_BYTES, maxDurationSec: meta.data.durationSec, frameTimes: moderationFrameTimes, apiKeyId: job.apiKeyId,
            details: async () => {
                const live = new Set((await store.assetsByIds(userId, wanted)).map((asset) => asset.id));
                return { source: "generated", prompt: job.prompt || undefined, modelId: RENDER_MODEL_ID, jobId: job.id, parentAssetIds: [...new Set(wanted)].filter((id) => live.has(id)) };
            },
            storyTake: meta.data.storyId ? { storyId: meta.data.storyId, target: meta.data.target } : undefined,
        });
    }

    /**
     * Saves an MP4 the user has the file of: filmed, or drawn with code by their agent. Unlike a render, nothing in it was
     * checked before, so it is moderated as closely as a generated clip. At most UPLOAD_VIDEO_MAX_BYTES and as long as a render.
     */
    async uploadVideo(userId: string, body: ReadableStream<Uint8Array> | null, declaredBytes: number, { apiKeyId, name }: { apiKeyId?: string; name?: string } = {}): Promise<AssetRow> {
        const { asset } = await this.receive(userId, body, declaredBytes, {
            maxBytes: UPLOAD_VIDEO_MAX_BYTES, maxDurationSec: RENDER_LIMITS.maxDurationSec, frameTimes: clipModerationFrameTimes, apiKeyId,
            details: async () => ({ source: "upload", prompt: name?.trim().slice(0, 200) || undefined, parentAssetIds: [] }),
        });
        return asset;
    }

    /** The same from a public link, streamed through. */
    async importVideo(userId: string, { url, name }: { url: string; name?: string }, { apiKeyId }: { apiKeyId?: string } = {}): Promise<AssetRow> {
        // Room for at least something, before anything is downloaded.
        await this.deps.storage.checkRoom(userId, 1);
        return this.uploadVideo(userId, await this.deps.openRemote(url, { maxBytes: UPLOAD_VIDEO_MAX_BYTES }), 0, { apiKeyId, name });
    }

    private async receive(userId: string, body: ReadableStream<Uint8Array> | null, declaredBytes: number, incoming: Incoming): Promise<{ asset: AssetRow; existing: boolean }> {
        const { store, renderer } = this.deps;
        if (!renderer?.inspectVideoFile) throw new ApiError("MODEL_UNAVAILABLE");
        if (declaredBytes > incoming.maxBytes) throw new ApiError("VALIDATION_FAILED", { _: ["too_large"] });
        const quotaBytes = await this.deps.storage.checkRoom(userId, Math.max(1, declaredBytes));
        const room = Math.max(0, quotaBytes - (await store.assetUsageBytes(userId)));
        if (declaredBytes > room) throw new ApiError("STORAGE_QUOTA_EXCEEDED");
        const maxBytes = Math.min(incoming.maxBytes, room);

        const dir = await mkdtemp(path.join(this.deps.tmpDir ?? os.tmpdir(), "fantasmai-upload-"));
        const file = path.join(dir, "render.mp4");
        const keys: string[] = [];
        try {
            const bytes = await saveBody(body, file, maxBytes).catch((error: unknown) => {
                if (!(error instanceof BlobTooLargeError)) throw error;
                throw maxBytes < incoming.maxBytes ? new ApiError("STORAGE_QUOTA_EXCEEDED") : new ApiError("VALIDATION_FAILED", { _: ["too_large"] });
            });
            if (!(await isMp4(file))) throw new ApiError("VALIDATION_FAILED", { file: ["unsupported_type"] });
            // The size wasn't known before: ask again whether what arrived fits and can be paid for.
            if (bytes > declaredBytes) await this.deps.storage.checkRoom(userId, bytes);
            const inspection: VideoFileInspection | null = await renderer.inspectVideoFile(file, incoming.frameTimes, AbortSignal.timeout(INSPECT_TIMEOUT_MS));
            if (!inspection) throw new ApiError("VALIDATION_FAILED", { file: ["unsupported_type"] });
            if (inspection.probe.durationSec > incoming.maxDurationSec + LENGTH_SLACK_SEC) throw new ApiError("VALIDATION_FAILED", { file: ["too_long"] });
            await this.moderate(userId, inspection.frames, incoming.apiKeyId);

            const assetId = `a_${randomUUID()}`;
            const storageKey = `${userId}/${assetId}.mp4`;
            keys.push(storageKey);
            await putStream(this.deps.blobs, storageKey, Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>, { contentType: "video/mp4", maxBytes: bytes });
            let thumbnailKey: string | undefined;
            if (inspection.poster) {
                thumbnailKey = `${userId}/${assetId}-thumb.webp`;
                keys.push(thumbnailKey);
                await this.deps.blobs.put(thumbnailKey, inspection.poster, "image/webp");
            }
            const saved = await store.saveRenderUpload({
                id: assetId, userId, kind: "video", contentType: "video/mp4", storageKey, thumbnailKey, bytes,
                width: inspection.probe.width, height: inspection.probe.height, durationSec: inspection.probe.durationSec,
                ...await incoming.details(), apiKeyId: incoming.apiKeyId,
            }, { quotaBytes, storyTake: incoming.storyTake });
            if (!saved.ok) throw new ApiError("STORAGE_QUOTA_EXCEEDED");
            if (saved.existing) await this.deps.cleanup.removeNow(keys).catch(() => undefined);
            keys.length = 0;
            return { asset: saved.asset, existing: saved.existing };
        } finally {
            // Written but never named by a row: removed now, or by the sweep once its grace period is over.
            if (keys.length) await this.deps.cleanup.removeNow(keys).catch(() => undefined);
            await rm(dir, { recursive: true, force: true });
        }
    }

    /** As a finished server render: the stills in one request where the moderator can, and none read is a failure. */
    private async moderate(userId: string, frames: Uint8Array[], apiKeyId?: string) {
        const { moderator } = this.deps;
        if (!moderator || (!moderator.checkFrames && !moderator.checkMedia)) return;
        if (!frames.length) throw new ApiError("VALIDATION_FAILED", { file: ["unsupported_type"] });
        if (moderator.checkFrames) return moderator.checkFrames(userId, frames, apiKeyId);
        for (const frame of frames) await moderator.checkMedia?.(userId, frame, "image/jpeg", apiKeyId);
    }
}

/** Writes a request body to `file`, stopping with BlobTooLargeError past maxBytes. Returns its size. */
async function saveBody(body: ReadableStream<Uint8Array> | null, file: string, maxBytes: number): Promise<number> {
    const handle = await open(file, "w");
    let size = 0;
    try {
        if (!body) return 0;
        const reader = body.getReader();
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxBytes) {
                await reader.cancel().catch(() => undefined);
                throw new BlobTooLargeError();
            }
            await handle.write(value);
        }
        return size;
    } finally {
        await handle.close();
    }
}

/** Whether a file starts as an MP4 (ISO base media) does: a size, then an "ftyp" box. */
async function isMp4(file: string): Promise<boolean> {
    const handle = await open(file, "r");
    try {
        const head = new Uint8Array(12);
        const { bytesRead } = await handle.read(head, 0, 12, 0);
        return bytesRead === 12 && new TextDecoder().decode(head.subarray(4, 8)) === "ftyp";
    } finally {
        await handle.close();
    }
}
