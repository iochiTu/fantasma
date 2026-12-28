import { createHash, randomBytes, randomUUID } from "node:crypto";
import { API_KEY_PREFIX, isFinishedStatus, type ApiKey, type AssetImport } from "@fantasmai/contracts";
import type { ApiConfig } from "./config";
import type { BlobStore } from "./blobs";
import type { BlobCleanup } from "./cleanup";
import { ApiError } from "./errors";
import type { JobEvents } from "./events";
import type { FormatService } from "./formats";
import { decodeDataUri, imageDimensions, savePreview, sniffAudio, sniffImage } from "./media";
import type { RemoteFetcher } from "./remote";
import type { Renderer } from "./render";
import type { StorageBilling } from "./storage-billing";
import type { ApiKeyUsageRow, AssetRow, JobRow, Store } from "./store";

// ── API keys ─────────────────────────────────────────────────────────────────

/** A new secret ("fm_" + 256 random bits) and the hint shown in lists. Only its hash is stored. */
export function newApiKeySecret(): { secret: string; hint: string } {
    const secret = `${API_KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
    return { secret, hint: secret.slice(0, API_KEY_PREFIX.length + 6) };
}

/** Keys carry 256 random bits, so a plain SHA-256 is enough (no slow hash needed). */
export function hashApiKeySecret(secret: string): string {
    return createHash("sha256").update(secret).digest("hex");
}

export function isApiKeyToken(token: string | undefined): token is string {
    return Boolean(token?.startsWith(API_KEY_PREFIX));
}

export function apiKeyToContract(row: ApiKeyUsageRow): ApiKey {
    return {
        id: row.id, kind: row.oauthClientId ? "app" : "key", name: row.name, hint: row.hint, ...(row.oauthClientId ? { clientId: row.oauthClientId } : {}),
        creditLimit: row.creditLimit, creditsUsed: row.creditsUsed, createdAt: row.createdAt, lastUsedAt: row.lastUsedAt,
        ...(row.expiresAt ? { expiresAt: row.expiresAt } : {}),
    };
}

/**
 * What a request signed with an API key, or with an OAuth access token issued to a connected app, may do: make and follow generations and renders, upload references and music, read the
 * account and its credits, use text models, delete files the key itself made, create/draft/read stories and make their sheets, keyframes, voice lines, clips, animatic
 * and render, and the MCP endpoint. Not: manage keys (a leaked key could otherwise make more), buy credits, redeem invites, change the profile,
 * edit/delete stories manually, or touch the synced workspace.
 */
export const KEY_ROUTES: readonly (readonly [method: string, path: RegExp])[] = [
    ["GET", /^\/v1\/agent-guide$/],
    ["GET", /^\/v1\/me$/],
    ["GET", /^\/v1\/credits$/],
    ["GET", /^\/v1\/storage$/],
    ["GET", /^\/v1\/models$/],
    ["GET", /^\/v1\/generations$/],
    ["POST", /^\/v1\/generations$/],
    ["GET", /^\/v1\/generations\/[^/]+$/],
    ["POST", /^\/v1\/generations\/[^/]+\/cancel$/],
    ["POST", /^\/v1\/renders$/],
    ["GET", /^\/v1\/assets$/],
    ["POST", /^\/v1\/assets$/],
    ["POST", /^\/v1\/assets\/video$/],
    ["GET", /^\/v1\/assets\/[^/]+$/],
    ["DELETE", /^\/v1\/assets\/[^/]+$/],
    ["GET", /^\/v1\/events$/],
    // Stories: create, draft scripts/shots, read, and make sheets/takes. Manual edits and deletes stay with the user's own session.
    ["GET", /^\/v1\/stories$/],
    ["POST", /^\/v1\/stories$/],
    ["GET", /^\/v1\/stories\/[^/]+$/],
    ["POST", /^\/v1\/stories\/[^/]+\/script\/draft$/],
    ["POST", /^\/v1\/stories\/[^/]+\/scenes\/[^/]+\/shots\/draft$/],
    ["POST", /^\/v1\/stories\/[^/]+\/sheets$/],
    ["POST", /^\/v1\/stories\/[^/]+\/shots\/[^/]+\/(keyframes|voice|clip)$/],
    // One of the user's own videos in a shot (a clip the agent made with code): the only edit of a shot open to agents.
    ["PUT", /^\/v1\/stories\/[^/]+\/shots\/[^/]+\/clip$/],
    ["POST", /^\/v1\/stories\/[^/]+\/(animatic|render)$/],
    ["POST", /^\/v1\/chat\/completions$/],
    ["*", /^\/mcp$/],
];

export function apiKeyMayUse(method: string, path: string): boolean {
    return KEY_ROUTES.some(([allowed, pattern]) => (allowed === "*" || allowed === method) && pattern.test(path));
}

// ── Assets from agents ──────────────────────────────────────────────────────

/** Largest upload: reference images and first/last frames (PNG, JPEG or WebP), or music for renders. */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

type AssetDeps = { moderator?: import("./jobs").Moderator; store: Store; blobs: BlobStore; cleanup: Pick<BlobCleanup, "removeNow">; fetchRemote: RemoteFetcher; renderer?: Renderer | null; storage: Pick<StorageBilling, "checkRoom">; formats?: Pick<FormatService, "refuseOthersPicture">; config: Pick<ApiConfig, "temporaryFileTtlMs">; now?: () => number; log?: Pick<Console, "info" | "error"> };
type UploadKind = "image" | "audio";

/** Saves files a user (or their agent) sends: images for references or video frames, audio for music beds. */
export class AssetService {
    constructor(private readonly deps: AssetDeps) {}

    /**
     * Stores the bytes as the user's image or audio file, checking the type from the bytes themselves. `apiKeyId`:
     * the key or connected app uploading it, which may then delete it. `keep: false`: the client keeps the file itself,
     * so it stays out of the Library and is removed after `temporaryFileTtlMs` unless the client deletes it first.
     * `about`: what is already known of a file the server made itself.
     */
    async save(userId: string, bytes: Uint8Array, { field = "file", kinds = ["image", "audio"], apiKeyId, keep = true, about }: { field?: string; kinds?: UploadKind[]; apiKeyId?: string; keep?: boolean; about?: Partial<Pick<AssetRow, "modelId" | "prompt" | "durationSec" | "parentAssetIds">> } = {}): Promise<AssetRow> {
        const image = kinds.includes("image") ? sniffImage(bytes) : undefined;
        const audio = !image && kinds.includes("audio") ? sniffAudio(bytes) : undefined;
        const type = image ?? audio;
        if (!type) throw new ApiError("VALIDATION_FAILED", { [field]: ["unsupported_type"] });
        // A raw upload that is too large reads as the whole body being too large, as before JSON imports existed.
        if (bytes.length > MAX_IMAGE_BYTES) throw new ApiError("VALIDATION_FAILED", { [field === "file" ? "_" : field]: ["too_large"] });
        await this.deps.storage.checkRoom(userId, bytes.length, { keep });
        const id = `a_${randomUUID()}`;
        const storageKey = `${userId}/${id}.${type.extension}`;
        // What an assistant adds is there for our models to work from.
        if (image && apiKeyId) await this.deps.formats?.refuseOthersPicture(userId, bytes, type.contentType, field);
        if (image) await this.deps.moderator?.checkMedia?.(userId, bytes, type.contentType, apiKeyId);
        await this.deps.blobs.put(storageKey, bytes, type.contentType);
        const signal = AbortSignal.timeout(15_000);
        const size = image ? imageDimensions(bytes) : undefined;
        const measured = audio ? await this.deps.renderer?.measure?.(bytes, type.contentType, signal).catch(() => null) : null;
        const durationSec = measured?.durationSec || undefined;
        const thumbnailKey = image ? await savePreview(this.deps, storageKey, bytes, type.contentType, signal) : undefined;
        return this.deps.store.createAsset({
            id, userId, kind: image ? "image" : "audio", contentType: type.contentType, storageKey, thumbnailKey, bytes: bytes.length,
            width: size?.width, height: size?.height, durationSec, source: "upload", parentAssetIds: [], apiKeyId,
            ...about,
            expiresAt: keep ? undefined : new Date((this.deps.now ?? Date.now)() + this.deps.config.temporaryFileTtlMs).toISOString(),
        });
    }

    /** A file from a public URL, or sent inline as base64 (with or without a data: prefix). */
    async importFile(userId: string, input: AssetImport, { kinds, apiKeyId, keep }: { kinds?: UploadKind[]; apiKeyId?: string; keep?: boolean } = {}): Promise<AssetRow> {
        if ("url" in input) return this.save(userId, await this.deps.fetchRemote(input.url, { maxBytes: MAX_IMAGE_BYTES }), { field: "url", kinds, apiKeyId, keep });
        const inline = input.data.trim();
        const bytes = inline.startsWith("data:") ? decodeDataUri(inline)?.bytes : base64(inline);
        if (!bytes?.length) throw new ApiError("VALIDATION_FAILED", { data: ["invalid_base64"] });
        return this.save(userId, bytes, { field: "data", kinds, apiKeyId, keep });
    }

    /**
     * Deletes one of the user's files (with `apiKeyId`, only one that key made): NOT_FOUND if there is no such
     * file, ASSET_IN_USE while an unfinished job uses it. The row goes first, so the file stops being served at
     * once; its bytes are recorded for removal in the same transaction, so a removal that fails now is retried.
     */
    async delete(userId: string, assetId: string, apiKeyId?: string): Promise<void> {
        const result = await this.deps.store.deleteAsset(userId, assetId, apiKeyId);
        if (!result) throw new ApiError("NOT_FOUND");
        if (result === "in_use") throw new ApiError("ASSET_IN_USE");
        await this.removeFiles(result, userId, assetId);
    }

    /** Removes a deleted file's bytes and preview; what fails stays recorded and the cleanup sweep retries it. */
    async removeFiles(result: { storageKey: string; thumbnailKey?: string }, userId: string, assetId: string) {
        const failed = await this.deps.cleanup.removeNow([result.storageKey, result.thumbnailKey])
            .catch((error: unknown) => { this.deps.log?.error("[api] file deleted, its bytes are left for the cleanup sweep", { userId, assetId, error }); return 0; });
        if (failed) this.deps.log?.info("[api] file deleted, its bytes are left for the cleanup sweep", { userId, assetId });
    }
}

function base64(text: string): Uint8Array | undefined {
    const compact = text.replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(compact)) return undefined;
    return new Uint8Array(Buffer.from(compact, compact.includes("-") || compact.includes("_") ? "base64url" : "base64"));
}

// ── Waiting for a job ────────────────────────────────────────────────────────

/**
 * Resolves with the job once it has finished, or as it stands when `ms` runs out or `signal` aborts, so an
 * agent can wait without polling in a tight loop. Undefined when the user has no such job.
 */
export async function waitForJob({ store, events }: { store: Store; events: JobEvents }, userId: string, jobId: string, ms: number, signal?: AbortSignal): Promise<JobRow | undefined> {
    let wake: () => void = () => undefined;
    let changed = false;
    // Subscribe before the first read, so a change between the two isn't missed.
    const unsubscribe = events.subscribe(userId, (id) => {
        if (id !== jobId) return;
        changed = true;
        wake();
    });
    try {
        const deadline = Date.now() + ms;
        for (;;) {
            const job = await store.getJob(jobId, userId);
            if (!job || isFinishedStatus(job.status)) return job;
            const left = deadline - Date.now();
            if (left <= 0 || signal?.aborted) return job;
            if (changed) {
                changed = false;
                continue;
            }
            await new Promise<void>((resolve) => {
                // Also look again every few seconds: another API server may have moved the job (no event here).
                const timer = setTimeout(resolve, Math.min(left, 5_000));
                const done = () => { clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); };
                wake = done;
                signal?.addEventListener("abort", done, { once: true });
            });
            changed = false;
        }
    } finally {
        unsubscribe();
    }
}
