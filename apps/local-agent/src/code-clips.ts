import { mkdir, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { capturePage, devServerUrl, type Capture } from "./capture";
import { runInBrowser } from "./browser";
import { serveFolder } from "./content-server";
import { UserError, expandPath, safeName, sniffFile, type Library } from "./library";
import { hostsForPage } from "./recipes";

/** Where a page's code is: exactly one of these. */
export type CodeSource = { file?: string; html?: string; url?: string };
/** The page as it is opened for filming, with what limits it. */
export type OpenedCode = Pick<Capture, "url" | "hosts">;

/** Pictures passed from what draws them to what encodes them, a few at a time, so neither runs ahead of the other. */
export class Handover {
    private readonly ready = new Map<number, Uint8Array>();
    private waiting: (() => void)[] = [];
    private failure?: { error: unknown };

    constructor(private readonly ahead = 3) {}

    private async until<Value>(value: () => Value | undefined): Promise<Value> {
        for (;;) {
            if (this.failure) throw this.failure.error;
            const found = value();
            if (found !== undefined) return found;
            await new Promise<void>((resolve) => { this.waiting.push(resolve); });
        }
    }

    private changed() {
        const waiting = this.waiting;
        this.waiting = [];
        for (const wake of waiting) wake();
    }

    async put(index: number, picture: Uint8Array): Promise<void> {
        await this.until(() => this.ready.size < this.ahead || undefined);
        this.ready.set(index, picture);
        this.changed();
    }

    async take(index: number): Promise<Uint8Array> {
        const picture = await this.until(() => this.ready.get(index));
        this.ready.delete(index);
        this.changed();
        return picture;
    }

    fail(error: unknown) {
        this.failure ??= { error };
        this.changed();
    }
}

/** Opens the code for as long as `work` needs it: from its folder, from text (saved first), or from the user's dev server. */
export async function withCode<Result>(library: Library, { file, html, url }: CodeSource, name: string, work: (code: OpenedCode) => Promise<Result>): Promise<Result> {
    if ([file, html, url].filter((value) => value !== undefined).length !== 1) throw new UserError("Give the code in exactly one way: file, html or url.");
    if (url !== undefined) return work({ url: devServerUrl(url) });
    let path: string;
    if (html !== undefined) {
        // Kept, so it can be changed and rendered again.
        await mkdir(library.code, { recursive: true });
        const folder = join(library.code, safeName(name, "clip"));
        await mkdir(folder, { recursive: true });
        path = join(folder, "index.html");
        await writeFile(path, html);
    } else {
        path = expandPath(file!);
        const info = await stat(path).catch(() => null);
        if (!info) throw new UserError(`Nothing is at ${path}.`);
        if (info.isDirectory()) path = join(path, "index.html");
        if (!/^\.html?$/i.test(extname(path))) throw new UserError("The file must be an HTML page. For React or TypeScript, build the project and give the built index.html, or run its dev server and give url. For a video file, use add_local_files.");
        if (!(await stat(path).catch(() => null))?.isFile()) throw new UserError(`Nothing is at ${path}.`);
        path = await realpath(path);
    }
    const hosts = await hostsForPage(path), server = await serveFolder(dirname(path));
    try {
        return await work({ url: `${server.origin}/${encodeURIComponent(basename(path))}`, hosts });
    } finally {
        server.close();
    }
}

type ClipSize = { width: number; height: number; scale: number };

/** Captures a page and encodes it at the same time. Returns what was written to `outputPath` and the page's errors. */
export async function captureClip({ page, outputPath, frames, signal, onProgress, ...capture }:
    ClipSize & OpenedCode & Pick<Capture, "fps" | "transparent"> & { page: string; outputPath: string; frames: number; signal: AbortSignal; onProgress(progress: number): void }) {
    const link = new AbortController(), either = AbortSignal.any([signal, link.signal]), pictures = new Handover();
    const drawing = capturePage({ ...capture, frames: Array.from({ length: frames }, (_, index) => index), signal: either, onFrame: (index, png) => pictures.put(index, png) });
    const encoding = runInBrowser({
        page, signal: either, outputPath, paths: new Map(), picture: (index) => pictures.take(index),
        job: { type: "encode", frames, fps: capture.fps, transparent: capture.transparent },
        onEvent: (event) => { if (event.type === "progress") onProgress(event.progress); },
    });
    try {
        const [problems, done] = await Promise.all([drawing, encoding]);
        return { problems, ...done };
    } catch (error) {
        // Whichever failed first says why; the other stops.
        pictures.fail(error);
        link.abort(error);
        await Promise.allSettled([drawing, encoding]);
        throw error;
    }
}

export const MAX_SEQUENCE_FRAMES = 18_000;

/** The numbered pictures in a folder, in order (frame2 before frame10). */
export async function sequenceFiles(folder: string): Promise<string[]> {
    const path = expandPath(folder);
    const entries = await readdir(path, { withFileTypes: true }).catch(() => { throw new UserError(`There is no folder at ${path}.`); });
    const groups = new Map<string, string[]>();
    for (const entry of entries) {
        if (!entry.isFile() || !/\.(png|jpe?g|webp)$/i.test(entry.name) || !/\d/.test(entry.name)) continue;
        // Frames of one render differ only in their number.
        const pattern = entry.name.toLowerCase().replace(/\d+(?=\D*$)/, "#");
        groups.set(pattern, [...groups.get(pattern) ?? [], entry.name]);
    }
    if (groups.size > 1) throw new UserError(`${path} has more than one set of numbered pictures (${[...groups.keys()].slice(0, 4).join(", ")}). Put the frames of one clip in a folder of their own.`);
    const [names] = groups.values();
    if (!names || names.length < 2) throw new UserError(`${path} has no numbered PNG, JPEG or WebP pictures, such as frame_0001.png. Render to one of those formats (EXR and TIFF can't be read).`);
    if (names.length > MAX_SEQUENCE_FRAMES) throw new UserError(`${path} has ${names.length} pictures; the most is ${MAX_SEQUENCE_FRAMES}.`);
    return names.sort(new Intl.Collator("en", { numeric: true }).compare).map((name) => join(path, name));
}

/** Joins numbered pictures into a clip at `outputPath`. */
export function sequenceClip({ page, files, fps, transparent, outputPath, signal, onProgress }:
    { page: string; files: string[]; fps: number; transparent: boolean; outputPath: string; signal: AbortSignal; onProgress(progress: number): void }) {
    return runInBrowser({
        page, signal, outputPath, paths: new Map(),
        job: { type: "encode", frames: files.length, fps, transparent },
        picture: async (index) => {
            const file = files[index];
            if (!file || (await sniffFile(file))?.kind !== "image") throw new UserError(`${file ?? `Picture ${index + 1}`} isn't a PNG, JPEG or WebP picture.`);
            return readFile(file);
        },
        onEvent: (event) => { if (event.type === "progress") onProgress(event.progress); },
    });
}

