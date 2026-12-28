/**
 * A finished video written to the browser's private files (OPFS) piece by piece, for ones too long to hold in memory. It is
 * copied to the Library from there and then deleted; what a closed tab left behind goes when the next one is written.
 */
const FOLDER = "fantasmai-renders";
/** Held for as long as a file is in use, so that no other tab deletes it. */
const lockName = (name: string) => `fantasmai-render-file:${name}`;

export type DiskFile = {
    write(position: number, data: Uint8Array<ArrayBuffer>): Promise<void>;
    /** The whole file, once everything is written. It reads from disk, so it is gone after `remove`. */
    finish(): Promise<Blob>;
    remove(): Promise<void>;
};

async function removeAbandoned(folder: FileSystemDirectoryHandle) {
    for await (const name of (folder as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> }).keys()) {
        await navigator.locks.request(lockName(name), { ifAvailable: true }, async (free) => {
            if (free) await folder.removeEntry(name).catch(() => undefined);
        });
    }
}

/** Null where the browser can't write such files (Safari before 26): the video is then made in memory. */
export async function openDiskFile(): Promise<DiskFile | null> {
    if (typeof navigator === "undefined" || !navigator.storage?.getDirectory || !navigator.locks || !("createWritable" in (globalThis.FileSystemFileHandle?.prototype ?? {}))) return null;
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true });
    await removeAbandoned(folder).catch(() => undefined);
    const name = `${crypto.randomUUID()}.mp4`;
    let letGo!: () => void;
    const inUse = new Promise<void>((resolve) => { letGo = resolve; });
    await new Promise<void>((held, failed) => {
        navigator.locks.request(lockName(name), () => { held(); return inUse; }).catch(failed);
    });
    try {
        const handle = await folder.getFileHandle(name, { create: true }), stream = await handle.createWritable();
        let open = true;
        return {
            write: (position, data) => stream.write({ type: "write", position, data }),
            finish: async () => {
                open = false;
                await stream.close();
                const file = await handle.getFile();
                return file.slice(0, file.size, "video/mp4");
            },
            remove: async () => {
                if (open) await stream.abort().catch(() => undefined);
                open = false;
                await folder.removeEntry(name).catch(() => undefined);
                letGo();
            },
        };
    } catch (error) {
        await folder.removeEntry(name).catch(() => undefined);
        letGo();
        throw error;
    }
}
