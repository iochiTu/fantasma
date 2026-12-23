export type LocalKind = "video" | "audio" | "image" | "subtitles";
export type SniffedType = { kind: LocalKind; contentType: string; extension: string };

/**
 * A file's type from its first bytes, never from its name or what a server claims: only pictures, videos, sound and
 * subtitles get in, so a document or a key file can't be opened through this server.
 */
export function sniffMedia(bytes: Uint8Array): SniffedType | undefined {
    const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
    const of = (kind: LocalKind, contentType: string, extension: string): SniffedType => ({ kind, contentType, extension });
    if (bytes.length < 4) return undefined;
    if (bytes[0] === 0x89 && ascii(1, 4) === "PNG") return of("image", "image/png", "png");
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return of("image", "image/jpeg", "jpg");
    if (ascii(0, 4) === "RIFF") {
        if (ascii(8, 12) === "WEBP") return of("image", "image/webp", "webp");
        if (ascii(8, 12) === "WAVE") return of("audio", "audio/wav", "wav");
        return undefined;
    }
    if (ascii(4, 8) === "ftyp") {
        const brand = ascii(8, 12);
        if (/^(heic|heix|hevc|mif1|msf1|avif|avis)$/.test(brand)) return undefined;
        if (/^M4[AB] $/.test(brand)) return of("audio", "audio/mp4", "m4a");
        return brand === "qt  " ? of("video", "video/quicktime", "mov") : of("video", "video/mp4", "mp4");
    }
    if (/^(moov|mdat|wide|free|skip)$/.test(ascii(4, 8))) return of("video", "video/quicktime", "mov");
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
        return ascii(0, 64).includes("webm") ? of("video", "video/webm", "webm") : of("video", "video/x-matroska", "mkv");
    }
    if (bytes[0] === 0x47 && bytes[188] === 0x47) return of("video", "video/mp2t", "ts");
    if (ascii(0, 4) === "OggS") return of("audio", "audio/ogg", "ogg");
    if (ascii(0, 4) === "fLaC") return of("audio", "audio/flac", "flac");
    if (ascii(0, 3) === "ID3") return of("audio", "audio/mpeg", "mp3");
    if (isSubtitles(bytes)) return of("subtitles", "text/vtt", ascii(0, 12).includes("WEBVTT") ? "vtt" : "srt");
    if (bytes[0] === 0xff) {
        if ((bytes[1]! & 0xf6) === 0xf0) return of("audio", "audio/aac", "aac");
        if ((bytes[1]! & 0xe0) === 0xe0 && (bytes[1]! & 0x06) !== 0) return of("audio", "audio/mpeg", "mp3");
    }
    return undefined;
}

/** Starts like a WebVTT or SubRip file. */
function isSubtitles(bytes: Uint8Array): boolean {
    const text = new TextDecoder().decode(bytes.subarray(0, 512)).replace(/^\uFEFF/, "").trimStart();
    return text.startsWith("WEBVTT") || /^\d+\s*\r?\n\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->/.test(text);
}
