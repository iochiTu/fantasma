import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/** Storage keys look like "<userId>/<assetId>.<ext>"; anything else is rejected before touching storage. */
export const STORAGE_KEY_PATTERN = /^[A-Za-z0-9_-]{1,80}\/[A-Za-z0-9_-]{1,80}\.(png|jpg|webp|mp4|webm)$/;
/** Web sync files: "sync/<userId>/<objectId>". Never served through signed file links. */
export const SYNC_KEY_PATTERN = /^sync\/[A-Za-z0-9_-]{1,80}\/[A-Za-z0-9_-]{1,80}$/;

const validKey = (key: string) => STORAGE_KEY_PATTERN.test(key) || SYNC_KEY_PATTERN.test(key);

/** Object storage. Local disk for development; R2/S3 with presigned URLs in production (PLAN.md §4.6). */
export interface BlobStore {
    put(key: string, bytes: Uint8Array): Promise<void>;
    read(key: string): Promise<Uint8Array | undefined>;
    /** Removes the object; missing objects are fine. */
    delete(key: string): Promise<void>;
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
