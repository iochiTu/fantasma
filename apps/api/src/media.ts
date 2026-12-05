/** Pixel size from a PNG or JPEG header, without decoding the image. */
export function imageDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // PNG: signature, then the IHDR chunk with width and height.
    if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
        return { width: view.getUint32(16), height: view.getUint32(20) };
    }
    // JPEG: walk the segments to the first start-of-frame marker.
    if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
        let offset = 2;
        while (offset + 9 < bytes.length) {
            if (bytes[offset] !== 0xff) return undefined;
            const marker = bytes[offset + 1];
            const length = view.getUint16(offset + 2);
            const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
            if (isFrame) return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) };
            offset += 2 + length;
        }
    }
    return undefined;
}

/** An uploaded image's type, read from its first bytes (never from what the client claims). */
export function sniffImage(bytes: Uint8Array): { contentType: string; extension: "png" | "jpg" | "webp" } | undefined {
    const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
    if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(1, 4) === "PNG" && bytes[4] === 0x0d && bytes[5] === 0x0a) return { contentType: "image/png", extension: "png" };
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { contentType: "image/jpeg", extension: "jpg" };
    if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { contentType: "image/webp", extension: "webp" };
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
