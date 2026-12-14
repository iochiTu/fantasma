import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { openAsBlob } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { AwsClient } from "aws4fetch";

/** Storage keys look like "<userId>/<assetId>.<ext>"; anything else is rejected before touching storage. */
export const STORAGE_KEY_PATTERN = /^[A-Za-z0-9_-]{1,80}\/[A-Za-z0-9_-]{1,80}\.(png|jpg|webp|mp4|webm|mp3|m4a|aac|wav|ogg)$/;
/** Web sync files: "sync/<userId>/<objectId>". Never served through signed file links. */
export const SYNC_KEY_PATTERN = /^sync\/[A-Za-z0-9_-]{1,80}\/[A-Za-z0-9_-]{1,80}$/;

const validKey = (key: string) => STORAGE_KEY_PATTERN.test(key) || SYNC_KEY_PATTERN.test(key);

export type FileLink = { url: string; expiresAt: string };

/** Object storage. Local disk for development; R2/S3 with presigned URLs in production (PLAN.md §4.6). */
export interface BlobStore {
    put(key: string, bytes: Uint8Array, contentType?: string): Promise<void>;
    read(key: string): Promise<Uint8Array | undefined>;
    /** Disk-backed Blob for signed downloads with byte-range seeking. */
    open?(key: string): Promise<Blob | undefined>;
    /** Private sync downloads from remote storage. */
    stream?(key: string): Promise<ReadableStream<Uint8Array> | undefined>;
    /** Removes the object; missing objects are fine. */
    delete(key: string): Promise<void>;
    /**
     * A link that downloads the file straight from storage, valid for at least ttlSec, where the storage can
     * make one (S3/R2). Without it, files are served by the API through signFileUrl links.
     */
    presign?(key: string, options: { now: number; ttlSec: number }): Promise<FileLink>;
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
