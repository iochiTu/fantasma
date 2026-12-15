import { SyncTransportError, type SyncTransport } from "@infinite-canvas/plugin-sdk";

/** Raised for problems sync can't solve by retrying: the user must act (free up space, sign in again). */
export class CloudSyncError extends Error {
    constructor(readonly code: "STORAGE_QUOTA_EXCEEDED" | "UNAUTHENTICATED") {
        super(code);
        this.name = "CloudSyncError";
    }
}

const MANIFEST_TIMEOUT_MS = 60_000;
/** A manifest's content without the time it was written, which changes on every sync. */
function manifestContent(text: string) {
    try { return JSON.stringify({ ...JSON.parse(text), exportedAt: undefined }); } catch { return text; }
}
/** Files get 2 minutes plus 10 seconds per MB, like upstream's WebDAV transport. */
const fileTimeout = (bytes: number) => 120_000 + Math.ceil(bytes / 1_048_576) * 10_000;

/**
 * Upstream's sync engine (services/app-sync) talking to the user's private tree on the Fantasmai API
 * (/v1/sync/*). Manifests are replaced with If-Match, so a device that read an old revision gets
 * REMOTE_CONFLICT and the engine merges again instead of overwriting another device's changes.
 */
export function createCloudTransport(apiUrl: string, token: () => Promise<string>): SyncTransport {
    /**
     * The manifest last read at each path. Upstream publishes every domain on every sync (it was a
     * button); syncing automatically, re-uploading an unchanged manifest would only cost bandwidth.
     */
    const lastRead = new Map<string, { revision: string; blob: Blob }>();
    const revisionPattern = /^"[A-Za-z0-9]+"$/;

    async function send(path: string, init: RequestInit & { timeoutMs: number }, failure: "READ" | "WRITE") {
        const caller = init.signal ?? undefined;
        const signal = AbortSignal.any([AbortSignal.timeout(init.timeoutMs), ...(caller ? [caller] : [])]);
        const headers = new Headers(init.headers);
        headers.set("Authorization", `Bearer ${await token()}`);
        let response: Response;
        try {
            response = await fetch(`${apiUrl}/v1/sync/${path.split("/").map(encodeURIComponent).join("/")}`, { ...init, headers, signal, cache: "no-store" });
        } catch (error) {
            caller?.throwIfAborted();
            throw new SyncTransportError(failure, error instanceof Error ? error.message : undefined);
        }
        if (response.status === 401) throw new CloudSyncError("UNAUTHENTICATED");
        if (response.status === 413) throw new CloudSyncError("STORAGE_QUOTA_EXCEEDED");
        return response;
    }

    async function get(path: string, signal: AbortSignal | undefined, revision?: string) {
        const headers = revision ? { "If-None-Match": revision } : undefined;
        const response = await send(path, { method: "GET", signal, headers, timeoutMs: MANIFEST_TIMEOUT_MS }, "READ");
        if (response.status === 304 && revision) return response;
        if (response.status === 404) return null;
        if (!response.ok) throw new SyncTransportError("READ", `HTTP ${response.status}`);
        return response;
    }

    async function put(path: string, blob: Blob, contentType: string, signal: AbortSignal | undefined, condition?: [string, string]) {
        const headers = new Headers({ "Content-Type": contentType || "application/octet-stream" });
        if (condition) headers.set(...condition);
        const response = await send(path, { method: "PUT", headers, body: blob, signal, timeoutMs: fileTimeout(blob.size) }, "WRITE");
        if (response.status === 412) throw new SyncTransportError("REMOTE_CONFLICT");
        if (!response.ok) throw new SyncTransportError("WRITE", `HTTP ${response.status}`);
        return response.headers.get("ETag");
    }

    return {
        async read(path, signal) {
            return (await get(path, signal))?.blob() ?? null;
        },
        async write(path, file, contentType, signal) {
            await put(path, file, contentType, signal);
        },
        async readManifest(path, signal) {
            const cached = lastRead.get(path);
            const response = await get(path, signal, cached?.revision);
            if (!response) {
                lastRead.delete(path);
                return null;
            }
            if (response.status === 304 && cached) return cached;
            const revision = response.headers.get("ETag");
            if (!revision || !revisionPattern.test(revision)) throw new SyncTransportError("REVISION_UNAVAILABLE");
            const blob = await response.blob();
            lastRead.set(path, { revision, blob });
            return { blob, revision };
        },
        async publishManifest(path, blob, expected, signal) {
            const read = lastRead.get(path);
            // Same content as the revision this sync started from: nothing to publish. A newer revision
            // from another device, if any, is pulled by the next sync.
            if (expected !== null && read?.revision === expected && manifestContent(await read.blob.text()) === manifestContent(await blob.text())) return;
            const revision = await put(path, blob, "application/json", signal, expected === null ? ["If-None-Match", "*"] : ["If-Match", expected]);
            if (revision && revisionPattern.test(revision)) lastRead.set(path, { revision, blob });
            else lastRead.delete(path);
        },
    };
}
