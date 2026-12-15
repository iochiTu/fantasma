import { imageInfo } from "@fantasmai/model-gateway";
import type { BlobStore } from "./blobs";
import type { Renderer } from "./render";

/** A missing codec or failed preview write must never discard a usable original. */
export async function savePreview(
    { blobs, renderer }: { blobs: BlobStore; renderer?: Renderer | null },
    storageKey: string, bytes: Uint8Array, contentType: string, signal: AbortSignal,
): Promise<string | undefined> {
    if (!renderer?.posterFrame || contentType.startsWith("audio/")) return;
    if (contentType.startsWith("image/") && bytes.length < 128 * 1024) return;
    const key = storageKey.replace(/\.[^.]+$/, "-thumb.webp");
    try {
        const preview = await renderer.posterFrame(bytes, contentType, signal);
        if (!preview) return;
        await blobs.put(key, preview, "image/webp");
        return key;
    } catch {
        return undefined;
    }
}

/** Pixel size from a PNG, JPEG or WebP header, without decoding the image. */
export function imageDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
    const info = imageInfo(bytes);
    return info?.width && info.height ? { width: info.width, height: info.height } : undefined;
}

/** An uploaded image's type, read from its first bytes (never from what the client claims). */
export function sniffImage(bytes: Uint8Array): { contentType: string; extension: "png" | "jpg" | "webp" } | undefined {
    const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
    if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(1, 4) === "PNG" && bytes[4] === 0x0d && bytes[5] === 0x0a) return { contentType: "image/png", extension: "png" };
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { contentType: "image/jpeg", extension: "jpg" };
    if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { contentType: "image/webp", extension: "webp" };
    return undefined;
}

/**
 * An uploaded audio file's type, read from its first bytes: MP3 (ID3 tag or frame sync), M4A (an MP4 file
 * whose brand says audio), AAC (ADTS), WAV or Ogg. Music beds for renders.
 */
export function sniffAudio(bytes: Uint8Array): { contentType: string; extension: "mp3" | "m4a" | "aac" | "wav" | "ogg" } | undefined {
    const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
    if (bytes.length >= 10 && ascii(0, 3) === "ID3") return { contentType: "audio/mpeg", extension: "mp3" };
    if (bytes.length >= 12 && ascii(4, 8) === "ftyp" && /^M4[AB] $/.test(ascii(8, 12))) return { contentType: "audio/mp4", extension: "m4a" };
    if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return { contentType: "audio/wav", extension: "wav" };
    if (bytes.length >= 4 && ascii(0, 4) === "OggS") return { contentType: "audio/ogg", extension: "ogg" };
    if (bytes.length >= 2 && bytes[0] === 0xff) {
        // Frame sync (11 bits set). Layer bits 00 mark ADTS (AAC); anything else is MPEG audio (MP3).
        if ((bytes[1] & 0xf6) === 0xf0) return { contentType: "audio/aac", extension: "aac" };
        if ((bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) !== 0) return { contentType: "audio/mpeg", extension: "mp3" };
    }
    return undefined;
}

/**
 * An uploaded video's type, read from its first bytes: MP4 or QuickTime (an ISO media file whose brand isn't an audio
 * one) or WebM. Only temporary uploads take video: the web app's clips going into a render.
 */
export function sniffVideo(bytes: Uint8Array): { contentType: string; extension: "mp4" | "mov" | "webm" } | undefined {
    const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
    if (bytes.length >= 12 && ascii(4, 8) === "ftyp" && !/^M4[AB] $/.test(ascii(8, 12))) {
        return ascii(8, 12) === "qt  " ? { contentType: "video/quicktime", extension: "mov" } : { contentType: "video/mp4", extension: "mp4" };
    }
    if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return { contentType: "video/webm", extension: "webm" };
    return undefined;
}

/** Decodes a data: URI. Returns undefined for anything that isn't base64 data. */
export function decodeDataUri(uri: string): { bytes: Uint8Array; contentType: string } | undefined {
    const match = /^data:([\w/+.-]+);base64,(.*)$/s.exec(uri);
    if (!match) return undefined;
    return { contentType: match[1], bytes: new Uint8Array(Buffer.from(match[2], "base64")) };
}

export function toDataUri(bytes: Uint8Array, contentType: string): string {
    return `data:${contentType};base64,${Buffer.from(bytes).toString("base64")}`;
}
