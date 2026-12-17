const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const LOOKUP = new Uint8Array(128).fill(255);
for (let i = 0; i < ALPHABET.length; i++) LOOKUP[ALPHABET.charCodeAt(i)] = i;

/**
 * Decodes standard base64 (with or without `=` padding) into bytes. The render page sends the video in base64
 * pieces of a few MB, so this avoids `atob`'s intermediate string.
 */
export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
    let end = base64.length;
    while (end > 0 && base64.charCodeAt(end - 1) === 61 /* = */) end--;
    const out = new Uint8Array(Math.floor((end * 3) / 4));
    let o = 0;
    let i = 0;
    const value = (index: number) => {
        const code = base64.charCodeAt(index);
        const v = code < 128 ? LOOKUP[code]! : 255;
        if (v === 255) throw new Error(`Invalid base64 at ${index}`);
        return v;
    };
    for (; i + 4 <= end; i += 4) {
        const n = (value(i) << 18) | (value(i + 1) << 12) | (value(i + 2) << 6) | value(i + 3);
        out[o++] = n >> 16;
        out[o++] = (n >> 8) & 255;
        out[o++] = n & 255;
    }
    const rest = end - i;
    if (rest === 1) throw new Error("Invalid base64 length");
    if (rest >= 2) {
        const n = (value(i) << 18) | (value(i + 1) << 12) | (rest === 3 ? value(i + 2) << 6 : 0);
        out[o++] = n >> 16;
        if (rest === 3) out[o++] = (n >> 8) & 255;
    }
    return out;
}

/** How many bytes standard base64 (with or without `=` padding) decodes to, without decoding it. */
export function base64ByteLength(base64: string): number {
    let end = base64.length;
    while (end > 0 && base64.charCodeAt(end - 1) === 61 /* = */) end--;
    return Math.floor((end * 3) / 4);
}
