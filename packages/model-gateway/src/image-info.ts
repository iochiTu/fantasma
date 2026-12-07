/** An image's type and pixel size, read from its first bytes (PNG, JPEG or WebP), without decoding it. */
export function imageInfo(bytes: Uint8Array): { contentType: string; extension: "png" | "jpg" | "webp"; width: number; height: number } | undefined {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
    if (bytes.length >= 24 && bytes[0] === 0x89 && ascii(1, 4) === "PNG") {
        return { contentType: "image/png", extension: "png", width: view.getUint32(16), height: view.getUint32(20) };
    }
    if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
        // Walk the segments to the first start-of-frame marker.
        let offset = 2;
        while (offset + 9 < bytes.length) {
            if (bytes[offset] !== 0xff) return undefined;
            const marker = bytes[offset + 1];
            const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
            if (isFrame) return { contentType: "image/jpeg", extension: "jpg", height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) };
            offset += 2 + view.getUint16(offset + 2);
        }
        return undefined;
    }
    if (bytes.length >= 32 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") {
        const webp = (width: number, height: number) => ({ contentType: "image/webp", extension: "webp" as const, width, height });
        const chunk = ascii(12, 16);
        if (chunk === "VP8 ") return webp(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
        if (chunk === "VP8L") {
            const bits = view.getUint32(21, true);
            return webp((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
        }
        if (chunk === "VP8X") return webp(1 + (view.getUint32(24, true) & 0xffffff), 1 + (view.getUint32(27, true) & 0xffffff));
    }
    return undefined;
}
