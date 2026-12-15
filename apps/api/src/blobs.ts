import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { openAsBlob } from "node:fs";
import { mkdir, open as openFile, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { AwsClient } from "aws4fetch";

/** Storage keys look like "<userId>/<assetId>.<ext>"; anything else is rejected before touching storage. */
export const STORAGE_KEY_PATTERN = /^[A-Za-z0-9_-]{1,80}\/[A-Za-z0-9_-]{1,80}\.(png|jpg|webp|mp4|webm|mp3|m4a|aac|wav|ogg)$/;
/** Web sync files: "sync/<userId>/<objectId>". Never served through signed file links. */
export const SYNC_KEY_PATTERN = /^sync\/[A-Za-z0-9_-]{1,80}\/[A-Za-z0-9_-]{1,80}$/;

const validKey = (key: string) => STORAGE_KEY_PATTERN.test(key) || SYNC_KEY_PATTERN.test(key);

export type FileLink = { url: string; expiresAt: string };

/** Object storage. Local disk for development; R2/S3 with presigned URLs in production (PLAN.md §4.6). */
/** A streamed upload went past its maxBytes; what was written of it has been removed. */
export class BlobTooLargeError extends Error {
    constructor() {
        super("file too large");
    }
}

export type StreamOptions = { contentType?: string; maxBytes: number };

export interface BlobStore {
    put(key: string, bytes: Uint8Array, contentType?: string): Promise<void>;
    /**
     * Writes a stream as it arrives, without holding all of it in memory, and returns its size. Past maxBytes it
     * stops, removes what it wrote and throws BlobTooLargeError. Stores without it get the bytes through put.
     */
    putStream?(key: string, body: ReadableStream<Uint8Array>, options: StreamOptions): Promise<number>;
    read(key: string): Promise<Uint8Array | undefined>;
    /** Disk-backed Blob for signed downloads with byte-range seeking. */
    open?(key: string): Promise<Blob | undefined>;
    /** Private sync downloads from remote storage. */
    stream?(key: string): Promise<ReadableStream<Uint8Array> | undefined>;
    /** Removes the object; missing objects are fine. */
    delete(key: string): Promise<void>;
    /** Whether the object is there, without downloading it (restore checks). */
    exists?(key: string): Promise<boolean>;
    /**
     * A link that downloads the file straight from storage, valid for at least ttlSec, where the storage can
     * make one (S3/R2). Without it, files are served by the API through signFileUrl links.
     */
    presign?(key: string, options: { now: number; ttlSec: number }): Promise<FileLink>;
}

/** Writes a stream to storage, as it arrives where the storage can (putStream), else read whole first. Returns its size. */
export async function putStream(store: BlobStore, key: string, body: ReadableStream<Uint8Array>, options: StreamOptions): Promise<number> {
    if (store.putStream) return store.putStream(key, body, options);
    const reader = new ChunkReader(body, options.maxBytes);
    const { bytes } = await reader.take(options.maxBytes + 1);
    await store.put(key, bytes, options.contentType);
    return bytes.length;
}

/** Reads a stream in pieces of a set size, counting it against maxBytes (BlobTooLargeError past it). */
export class ChunkReader {
    private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
    private leftover: Uint8Array | undefined;
    private ended = false;
    total = 0;

    constructor(body: ReadableStream<Uint8Array>, private readonly maxBytes: number) {
        this.reader = body.getReader();
    }

    /** Up to `size` bytes; `done` once the stream has nothing more after them. */
    async take(size: number): Promise<{ bytes: Uint8Array; done: boolean }> {
        const parts: Uint8Array[] = [];
        let length = 0;
        if (this.leftover) {
            parts.push(this.leftover);
            length = this.leftover.length;
            this.leftover = undefined;
        }
        while (length < size && !this.ended) {
            const { done, value } = await this.reader.read();
            if (done) {
                this.ended = true;
                break;
            }
            this.total += value.length;
            if (this.total > this.maxBytes) {
                await this.cancel();
                throw new BlobTooLargeError();
            }
            parts.push(value);
            length += value.length;
        }
        const joined = parts.length === 1 ? parts[0]! : Buffer.concat(parts);
        const bytes = joined.length > size ? joined.subarray(0, size) : joined;
        if (joined.length > size) this.leftover = joined.subarray(size);
        return { bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length), done: this.ended && !this.leftover };
    }

    async cancel() {
        await this.reader.cancel().catch(() => undefined);
    }
}

export async function openBlob(store: BlobStore, key: string) {
    if (store.open) return store.open(key);
    const bytes = await store.read(key);
    return bytes && new Blob([bytes.slice()]);
}

export class LocalBlobStore implements BlobStore {
    constructor(private readonly root: string) {}

    private file(key: string): string {
        if (!validKey(key)) throw new Error(`invalid storage key ${key}`);
        return path.join(this.root, key);
    }

    async put(key: string, bytes: Uint8Array) {
        const file = this.file(key);
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, bytes);
    }

    async putStream(key: string, body: ReadableStream<Uint8Array>, { maxBytes }: StreamOptions) {
        const file = this.file(key);
        await mkdir(path.dirname(file), { recursive: true });
        const reader = new ChunkReader(body, maxBytes);
        const handle = await openFile(file, "w");
        try {
            for (;;) {
                const { bytes, done } = await reader.take(1024 * 1024);
                if (bytes.length) await handle.write(bytes);
                if (done) break;
            }
            await handle.close();
            return reader.total;
        } catch (error) {
            await reader.cancel();
            await handle.close().catch(() => undefined);
            await rm(file, { force: true });
            throw error;
        }
    }

    async open(key: string) {
        try {
            return await openAsBlob(this.file(key));
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
            throw error;
        }
    }

    async read(key: string) {
        try {
            return new Uint8Array(await readFile(this.file(key)));
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
            throw error;
        }
    }

    async delete(key: string) {
        await rm(this.file(key), { force: true });
    }

    async exists(key: string) {
        return stat(this.file(key)).then((info) => info.isFile(), () => false);
    }
}

export type S3Settings = {
    /** e.g. https://<account id>.r2.cloudflarestorage.com */
    endpoint: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
    /** "auto" for R2. */
    region: string;
};

const HOUR_MS = 3600_000;
/**
 * Streamed uploads go up in parts of this size (S3 needs at least 5 MiB, R2 the same size for all but the last), so an
 * upload holds one part in memory at a time.
 */
export const S3_PART_BYTES = 8 * 1024 * 1024;
/** SigV4 links can't last longer than a week. */
const MAX_PRESIGN_SEC = 7 * 24 * 3600;
/** 20261206T130000Z */
const amzDate = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "");

/**
 * Cloudflare R2, or any S3-compatible storage, addressed path-style (<endpoint>/<bucket>/<key>) with
 * SigV4-signed requests. Downloads go straight to storage through presigned links.
 */
export class S3BlobStore implements BlobStore {
    private readonly client: AwsClient;
    private readonly base: string;

    constructor(settings: S3Settings, private readonly fetchImpl: typeof globalThis.fetch = globalThis.fetch) {
        this.client = new AwsClient({ accessKeyId: settings.accessKeyId, secretAccessKey: settings.secretAccessKey, service: "s3", region: settings.region });
        this.base = `${settings.endpoint.replace(/\/+$/, "")}/${encodeURIComponent(settings.bucket)}`;
    }

    async reachable() {
        const response = await this.fetchImpl(await this.client.sign(this.base, { method: "HEAD" }));
        return response.ok;
    }

    private url(key: string): string {
        if (!validKey(key)) throw new Error(`invalid storage key ${key}`);
        return `${this.base}/${key}`;
    }

    private async send(key: string, init: RequestInit): Promise<Response> {
        return this.fetchImpl(await this.client.sign(this.url(key), init));
    }

    private async fail(response: Response, action: string, key: string): Promise<never> {
        const detail = (await response.text().catch(() => "")).slice(0, 300);
        throw new Error(`storage ${action} ${key}: HTTP ${response.status} ${detail}`.trim());
    }

    async put(key: string, bytes: Uint8Array, contentType = "application/octet-stream") {
        // Signing the payload hash (instead of S3's UNSIGNED-PAYLOAD) makes the bucket reject a corrupted upload.
        const headers = { "Content-Type": contentType, "X-Amz-Content-Sha256": createHash("sha256").update(bytes).digest("hex") };
        const response = await this.send(key, { method: "PUT", body: bytes as Uint8Array<ArrayBuffer>, headers });
        if (!response.ok) await this.fail(response, "PUT", key);
        await response.body?.cancel();
    }

    /**
     * A streamed upload: one PUT when it fits in a part, else a multipart upload of S3_PART_BYTES parts, each signed with
     * its hash like put. A failed or oversized upload is aborted, so the bucket keeps none of its parts.
     */
    async putStream(key: string, body: ReadableStream<Uint8Array>, { contentType = "application/octet-stream", maxBytes }: StreamOptions) {
        const reader = new ChunkReader(body, maxBytes);
        let uploadId: string | undefined;
        try {
            const first = await reader.take(S3_PART_BYTES);
            if (first.done) {
                await this.put(key, first.bytes, contentType);
                return reader.total;
            }
            uploadId = await this.startMultipart(key, contentType);
            const etags = [await this.putPart(key, uploadId, 1, first.bytes)];
            for (;;) {
                const { bytes, done } = await reader.take(S3_PART_BYTES);
                if (bytes.length) etags.push(await this.putPart(key, uploadId, etags.length + 1, bytes));
                if (done) break;
            }
            await this.completeMultipart(key, uploadId, etags);
            return reader.total;
        } catch (error) {
            await reader.cancel();
            if (uploadId) await this.multipart(key, `uploadId=${encodeURIComponent(uploadId)}`, { method: "DELETE" }).then((response) => response.body?.cancel()).catch(() => undefined);
            throw error;
        }
    }

    private async multipart(key: string, query: string, init: RequestInit): Promise<Response> {
        return this.fetchImpl(await this.client.sign(`${this.url(key)}?${query}`, init));
    }

    private async startMultipart(key: string, contentType: string): Promise<string> {
        const response = await this.multipart(key, "uploads", { method: "POST", headers: { "Content-Type": contentType } });
        if (!response.ok) await this.fail(response, "multipart start", key);
        const uploadId = /<UploadId>([^<]+)<\/UploadId>/.exec(await response.text())?.[1];
        if (!uploadId) throw new Error(`storage multipart start ${key}: no UploadId`);
        return uploadId;
    }

    private async putPart(key: string, uploadId: string, part: number, bytes: Uint8Array): Promise<string> {
        const headers = { "X-Amz-Content-Sha256": createHash("sha256").update(bytes).digest("hex") };
        const response = await this.multipart(key, `partNumber=${part}&uploadId=${encodeURIComponent(uploadId)}`, { method: "PUT", body: bytes as Uint8Array<ArrayBuffer>, headers });
        if (!response.ok) await this.fail(response, `part ${part}`, key);
        await response.body?.cancel();
        const etag = response.headers.get("ETag");
        if (!etag) throw new Error(`storage part ${part} ${key}: no ETag`);
        return etag;
    }

    private async completeMultipart(key: string, uploadId: string, etags: string[]) {
        const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        const xml = `<CompleteMultipartUpload>${etags.map((etag, index) => `<Part><PartNumber>${index + 1}</PartNumber><ETag>${escape(etag)}</ETag></Part>`).join("")}</CompleteMultipartUpload>`;
        const headers = { "Content-Type": "application/xml", "X-Amz-Content-Sha256": createHash("sha256").update(xml).digest("hex") };
        const response = await this.multipart(key, `uploadId=${encodeURIComponent(uploadId)}`, { method: "POST", body: xml, headers });
        // S3 may answer 200 and still report an error in the body.
        const text = await response.text();
        if (!response.ok || /<Error>/.test(text)) throw new Error(`storage multipart complete ${key}: HTTP ${response.status} ${text.slice(0, 300)}`.trim());
    }

    async stream(key: string) {
        const response = await this.send(key, { method: "GET" });
        if (response.status === 404) {
            await response.body?.cancel();
            return undefined;
        }
        if (!response.ok) await this.fail(response, "GET", key);
        return response.body ?? new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } });
    }

    async read(key: string) {
        const stream = await this.stream(key);
        return stream && new Uint8Array(await new Response(stream).arrayBuffer());
    }

    async delete(key: string) {
        const response = await this.send(key, { method: "DELETE" });
        if (!response.ok && response.status !== 404) await this.fail(response, "DELETE", key);
        await response.body?.cancel();
    }

    async exists(key: string) {
        const response = await this.send(key, { method: "HEAD" });
        await response.body?.cancel();
        if (response.status === 404) return false;
        if (!response.ok) await this.fail(response, "HEAD", key);
        return true;
    }

    /** Signed as of the start of the hour, so links made within the same hour are identical and cacheable. */
    async presign(key: string, { now, ttlSec }: { now: number; ttlSec: number }): Promise<FileLink> {
        const signedAt = Math.floor(now / HOUR_MS) * HOUR_MS;
        const expiresSec = Math.min(ttlSec + 3600, MAX_PRESIGN_SEC);
        const url = new URL(this.url(key));
        url.searchParams.set("X-Amz-Expires", String(expiresSec));
        const signed = await this.client.sign(url.toString(), { method: "GET", aws: { signQuery: true, datetime: amzDate(signedAt) } });
        return { url: signed.url, expiresAt: new Date(signedAt + expiresSec * 1000).toISOString() };
    }
}

/**
 * R2 (or another S3-compatible store) from S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID and
 * S3_SECRET_ACCESS_KEY (+ S3_REGION, default "auto"). None set: null, and files stay on local disk.
 */
export function s3SettingsFromEnv(env: NodeJS.ProcessEnv): S3Settings | null {
    const names = ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const;
    // A Fly app's Tigris bucket (`fly storage create`) comes with its own names for the same settings.
    if (names.every((name) => !env[name]) && env.BUCKET_NAME && env.AWS_ENDPOINT_URL_S3) {
        env = { S3_ENDPOINT: env.AWS_ENDPOINT_URL_S3, S3_BUCKET: env.BUCKET_NAME, S3_ACCESS_KEY_ID: env.AWS_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY: env.AWS_SECRET_ACCESS_KEY, S3_REGION: env.AWS_REGION };
    }
    const missing = names.filter((name) => !env[name]);
    if (missing.length === names.length) return null;
    if (missing.length) throw new Error(`[api] File storage needs ${missing.join(", ")} as well (or none of the S3_ settings, for local disk).`);
    const endpoint = new URL(env.S3_ENDPOINT!);
    if (endpoint.protocol !== "https:" && endpoint.protocol !== "http:") throw new Error("[api] S3_ENDPOINT must be an http(s) URL.");
    return { endpoint: endpoint.toString(), bucket: env.S3_BUCKET!, accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY!, region: env.S3_REGION || "auto" };
}

export class MemoryBlobStore implements BlobStore {
    readonly files = new Map<string, Uint8Array>();

    async put(key: string, bytes: Uint8Array) {
        if (!validKey(key)) throw new Error(`invalid storage key ${key}`);
        this.files.set(key, bytes);
    }

    async read(key: string) {
        return this.files.get(key);
    }

    async delete(key: string) {
        this.files.delete(key);
    }

    async exists(key: string) {
        return this.files.has(key);
    }
}

export const CONTENT_TYPE_EXTENSIONS: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "audio/mpeg": "mp3",
    "audio/mp4": "m4a",
    "audio/aac": "aac",
    "audio/wav": "wav",
    "audio/ogg": "ogg",
};

export const EXTENSION_CONTENT_TYPES: Record<string, string> = Object.fromEntries(Object.entries(CONTENT_TYPE_EXTENSIONS).map(([type, ext]) => [ext, type]));

function signature(key: string, expiresAt: number, secret: string): string {
    return createHmac("sha256", secret).update(`${key}\n${expiresAt}`).digest("base64url");
}

/**
 * Signed link to a stored file. Expiry is rounded up to the hour so repeated requests produce the same
 * URL and clients can cache it.
 */
export function signFileUrl({ baseUrl, key, secret, now, ttlSec = 6 * 3600 }: { baseUrl: string; key: string; secret: string; now: number; ttlSec?: number }) {
    const hour = 3600_000;
    const expiresAt = Math.ceil((now + ttlSec * 1000) / hour) * hour;
    const exp = Math.floor(expiresAt / 1000);
    const url = `${baseUrl}/v1/files/${key}?exp=${exp}&sig=${signature(key, exp, secret)}`;
    return { url, expiresAt: new Date(expiresAt).toISOString() };
}

export function verifyFileSignature({ key, exp, sig, secret, now }: { key: string; exp: string | undefined; sig: string | undefined; secret: string; now: number }): boolean {
    const expiresAt = Number(exp);
    if (!Number.isInteger(expiresAt) || expiresAt * 1000 < now || !sig) return false;
    const expected = Buffer.from(signature(key, expiresAt, secret));
    const given = Buffer.from(sig);
    return expected.length === given.length && timingSafeEqual(expected, given);
}
