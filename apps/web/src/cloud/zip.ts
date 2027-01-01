/**
 * Zip files put together from blobs and read back without holding them in memory (the workbench's lib/zip holds everything twice), so that a
 * backup may be as large as what this browser keeps. Stored, not compressed: pictures and videos wouldn't get smaller. Past 4 GB it uses
 * the format's 64-bit fields. Tested in tests/backup.test.ts.
 */

const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50, END64 = 0x06064b50, LOCATOR64 = 0x07064b50;
const FULL = 0xffffffff, FULL_COUNT = 0xffff;
/** 1 January 1980, as the format writes dates: when a file was added says nothing here. */
const DAY = 0x21;

const CRC = Uint32Array.from({ length: 256 }, (_, byte) => {
    let value = byte;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    return value >>> 0;
});

async function checksum(blob: Blob, signal?: AbortSignal): Promise<number> {
    let crc = FULL;
    const reader = blob.stream().getReader();
    for (;;) {
        const { done, value } = await reader.read();
        signal?.throwIfAborted();
        if (done) return (crc ^ FULL) >>> 0;
        for (let i = 0; i < value.length; i++) crc = CRC[(crc ^ value[i]!) & 255]! ^ (crc >>> 8);
    }
}

/** Little-endian fields one after another: [bytes, value]. */
function fields(...list: [2 | 4 | 8, number][]): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(list.reduce((sum, [size]) => sum + size, 0)), view = new DataView(bytes.buffer);
    let at = 0;
    for (const [size, value] of list) {
        if (size === 2) view.setUint16(at, value, true);
        else if (size === 4) view.setUint32(at, value, true);
        else view.setBigUint64(at, BigInt(value), true);
        at += size;
    }
    return bytes;
}

/** `largeFrom`: where the 64-bit fields begin, for the test. */
export async function zipBlobs(files: readonly { name: string; data: Blob }[], { signal, largeFrom = FULL }: { signal?: AbortSignal; largeFrom?: number } = {}): Promise<Blob> {
    const parts: BlobPart[] = [], central: Uint8Array<ArrayBuffer>[] = [];
    let at = 0;
    for (const { name, data } of files) {
        if (data.size >= FULL) throw new Error("[zip] a file is too large");
        const title = new TextEncoder().encode(name), crc = await checksum(data, signal), large = at >= largeFrom;
        // Version 2.0 (4.5 with 64-bit fields), names in UTF-8, stored.
        const about: [2 | 4, number][] = [[2, 0x800], [2, 0], [2, 0], [2, DAY], [4, crc], [4, data.size], [4, data.size], [2, title.length]];
        const head = fields([4, LOCAL], [2, 20], ...about, [2, 0]);
        central.push(fields([4, CENTRAL], [2, 45], [2, large ? 45 : 20], ...about, [2, large ? 12 : 0], [2, 0], [2, 0], [2, 0], [4, 0], [4, large ? FULL : at]), title, ...(large ? [fields([2, 1], [2, 8], [8, at])] : []));
        parts.push(head, title, data);
        at += head.length + title.length + data.size;
    }
    const size = central.reduce((sum, { length }) => sum + length, 0), large = at + size >= largeFrom || files.length >= FULL_COUNT;
    if (large) central.push(
        fields([4, END64], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, files.length], [8, files.length], [8, size], [8, at]),
        fields([4, LOCATOR64], [4, 0], [8, at + size], [4, 1]),
    );
    central.push(fields([4, END], [2, 0], [2, 0], [2, large ? FULL_COUNT : files.length], [2, large ? FULL_COUNT : files.length], [4, large ? FULL : size], [4, large ? FULL : at], [2, 0]));
    return new Blob([...parts, ...central], { type: "application/zip" });
}

const view = async (blob: Blob, from: number, to: number) => {
    if (from < 0 || to > blob.size || to < from) throw new Error("[zip] the file is cut off");
    return new DataView(await blob.slice(from, to).arrayBuffer());
};

/** The files of a zip made above, as slices of it: nothing is read until it is used. Throws for a zip made another way. */
export async function unzipBlobs(zip: Blob): Promise<Map<string, Blob>> {
    const tailAt = Math.max(0, zip.size - FULL_COUNT - 22), tail = await view(zip, tailAt, zip.size);
    let end = tail.byteLength - 22;
    while (end >= 0 && tail.getUint32(end, true) !== END) end--;
    if (end < 0) throw new Error("[zip] not a zip file");
    let count = tail.getUint16(end + 10, true), size = tail.getUint32(end + 12, true), at = tail.getUint32(end + 16, true);
    if (count === FULL_COUNT || size === FULL || at === FULL) {
        const locator = await view(zip, tailAt + end - 20, tailAt + end);
        if (locator.getUint32(0, true) !== LOCATOR64) throw new Error("[zip] not a zip file");
        const from = Number(locator.getBigUint64(8, true)), end64 = await view(zip, from, from + 56);
        if (end64.getUint32(0, true) !== END64) throw new Error("[zip] not a zip file");
        [count, size, at] = [32, 40, 48].map((offset) => Number(end64.getBigUint64(offset, true))) as [number, number, number];
    }
    const central = await view(zip, at, at + size), files = new Map<string, Blob>();
    for (let i = 0, entry = 0; i < count; i++) {
        if (central.getUint32(entry, true) !== CENTRAL || central.getUint16(entry + 10, true) !== 0) throw new Error("[zip] packed in another way");
        const bytes = central.getUint32(entry + 24, true), title = central.getUint16(entry + 28, true), extra = central.getUint16(entry + 30, true), note = central.getUint16(entry + 32, true);
        let from = central.getUint32(entry + 42, true);
        if (from === FULL) from = Number(central.getBigUint64(entry + 46 + title + 4, true));
        const name = new TextDecoder().decode(new Uint8Array(central.buffer, entry + 46, title)), head = await view(zip, from, from + 30);
        const start = from + 30 + head.getUint16(26, true) + head.getUint16(28, true);
        if (head.getUint32(0, true) !== LOCAL || start + bytes > at) throw new Error("[zip] the file is damaged");
        files.set(name, zip.slice(start, start + bytes));
        entry += 46 + title + extra + note;
    }
    return files;
}
