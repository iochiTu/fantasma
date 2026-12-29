import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from "node:path";
import type { MediaProbe } from "@fantasmai/story-render";
import { sniffMedia, type LocalKind, type SniffedType } from "./sniff";
import { besideTranscript } from "./transcripts";

const MAX_FOLDER_FILES = 100;
const MEDIA_EXTENSIONS = new Set([".mp4", ".mov", ".m4v", ".webm", ".mkv", ".ts", ".png", ".jpg", ".jpeg", ".webp", ".mp3", ".m4a", ".aac", ".wav", ".ogg", ".flac", ".srt", ".vtt"]);

/** Where a downloaded file came from, for the credit the user has to give. */
export type MediaSource = { url?: string; pageUrl?: string; author?: string; license?: string };

/** A file this server may use. It stays where it is; only its path and what is known about it are noted. */
export type LocalMedia = {
    id: string;
    kind: LocalKind;
    name: string;
    path: string;
    contentType: string;
    bytes: number;
    modifiedMs: number;
    durationSec?: number;
    width?: number;
    height?: number;
    hasSound?: boolean;
    /** A video that may have see-through parts, for an overlay. */
    transparent?: boolean;
    /** False: this computer's browser can't read it, so it can't be used in a render. */
    usable: boolean;
    /** Made by AI, as far as known (Fantasmai's results always are). */
    ai?: true;
    source?: MediaSource;
    /** A cloud asset's id, when it was saved from the account. */
    assetId?: string;
    /** Whether it lives in this server's own folder (a download or a render), so removing it may delete the file. */
    owned?: true;
    addedAt: string;
};

export class UserError extends Error {}

/** `~/…` and quotes around a path, as people and agents write them. */
export function expandPath(input: string): string {
    const path = input.trim().replace(/^(["'])(.*)\1$/, "$2");
    const full = path === "~" || path.startsWith("~/") || path.startsWith("~\\") ? join(homedir(), path.slice(1)) : path;
    if (!isAbsolute(full)) throw new UserError(`Give the file's full path, not "${input}".`);
    return resolve(full);
}

/** A name that is safe on Windows, macOS and Linux. */
export function safeName(name: string, fallback = "video"): string {
    const clean = name.normalize("NFC").replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80).replace(/[. ]+$/, "");
    return !clean || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(clean) ? fallback : clean;
}

export async function sniffFile(path: string): Promise<SniffedType | undefined> {
    const handle = await open(path, "r");
    try {
        const { buffer, bytesRead } = await handle.read(new Uint8Array(1024), 0, 1024, 0);
        return sniffMedia(buffer.subarray(0, bytesRead));
    } finally {
        await handle.close();
    }
}

type Probe = (files: { id: string; path: string; contentType: string }[]) => Promise<Map<string, MediaProbe | null>>;

/** The files agents work with, listed in `library.json` in the Fantasmai folder. */
export class Library {
    private items = new Map<string, LocalMedia>();
    private saving: Promise<void> = Promise.resolve();

    private constructor(readonly home: string, private readonly probe: Probe) {}

    get downloads() { return join(this.home, "downloads"); }
    get videos() { return join(this.home, "videos"); }
    /** Clips made from code, and the code sent as text. */
    get clips() { return join(this.home, "clips"); }
    get code() { return join(this.home, "code"); }
    /** Frames and covers saved as pictures, and Fantasmai's own music. */
    get images() { return join(this.home, "images"); }
    get sounds() { return join(this.home, "sounds"); }
    get transcripts() { return join(this.home, "transcripts"); }
    /** How to make kinds of video, written here or added (recipes.ts), and the files made of them to pass on. */
    get recipes() { return join(this.home, "recipes"); }
    get sharedRecipes() { return join(this.home, "recipes to share"); }
    /** The speech model, kept for the next time. */
    get speech() { return join(this.home, "speech"); }

    static async open(home: string, probe: Probe): Promise<Library> {
        await mkdir(resolve(home), { recursive: true });
        // Files are kept by their real path (`add`), so the folder must be too, or a home behind a link would not know its own files.
        const library = new Library(await realpath(resolve(home)), probe);
        await mkdir(library.downloads, { recursive: true });
        await mkdir(library.videos, { recursive: true });
        const saved = await readFile(join(library.home, "library.json"), "utf8").catch(() => null);
        if (saved) {
            try {
                for (const item of (JSON.parse(saved) as { media: LocalMedia[] }).media) library.items.set(item.id, item);
            } catch {
                // An unreadable list only means files are added again; keep it aside rather than write over it.
                await rename(join(library.home, "library.json"), join(library.home, `library-unreadable-${Date.now()}.json`));
            }
        }
        return library;
    }

    private save(): Promise<void> {
        const write = async () => {
            const file = join(this.home, "library.json"), temporary = `${file}.${process.pid}.tmp`;
            await writeFile(temporary, JSON.stringify({ media: [...this.items.values()] }, null, 1));
            await rename(temporary, file);
        };
        this.saving = this.saving.then(write, write);
        return this.saving;
    }

    list(): LocalMedia[] {
        return [...this.items.values()].reverse();
    }

    find(match: (item: LocalMedia) => boolean): LocalMedia | undefined {
        return this.list().find(match);
    }

    /** A file by id, checked to still be there and unchanged. */
    async get(id: string): Promise<LocalMedia> {
        const item = this.items.get(id);
        if (!item) throw new UserError(`There is no local file "${id}". Call list_local_media for the ids, or add_local_files first.`);
        const info = await stat(item.path).catch(() => null);
        if (!info) throw new UserError(`"${item.name}" is no longer at ${item.path}. Add it again from where it is now.`);
        if (info.size === item.bytes && Math.abs(info.mtimeMs - item.modifiedMs) < 2) return item;
        const [again] = (await this.add([item.path], item)).added;
        if (!again) throw new UserError(`"${item.name}" has changed and can't be read any more.`);
        return again;
    }

    /** Media files in a folder (not its subfolders), or the file itself. */
    async expand(input: string): Promise<string[]> {
        const path = expandPath(input);
        const info = await stat(path).catch(() => null);
        if (!info) throw new UserError(`Nothing is at ${path}.`);
        if (!info.isDirectory()) return [path];
        const names = (await readdir(path, { withFileTypes: true })).filter((entry) => entry.isFile() && MEDIA_EXTENSIONS.has(extname(entry.name).toLowerCase())).map((entry) => entry.name).sort();
        if (names.length > MAX_FOLDER_FILES) throw new UserError(`${path} has ${names.length} media files. Add at most ${MAX_FOLDER_FILES} at a time, by path.`);
        return names.map((name) => join(path, name));
    }

    /** Notes files so they can be used. The same file keeps its id. */
    async add(paths: string[], details: Partial<Pick<LocalMedia, "ai" | "source" | "assetId" | "name" | "owned">> = {}): Promise<{ added: LocalMedia[]; refused: { path: string; reason: string }[] }> {
        const refused: { path: string; reason: string }[] = [];
        const found: (SniffedType & { id: string; path: string; bytes: number; modifiedMs: number })[] = [];
        for (const given of paths) {
            const path = await realpath(given).catch(() => null);
            const info = path ? await stat(path) : null;
            if (!path || !info?.isFile()) { refused.push({ path: given, reason: "It isn't a file." }); continue; }
            if (found.some((file) => file.path === path)) continue;
            const type = await sniffFile(path);
            if (!type) { refused.push({ path: given, reason: "It isn't a supported video, image, sound or subtitle file (MP4, MOV, WebM, MKV, PNG, JPEG, WebP, MP3, M4A, AAC, WAV, Ogg, FLAC, SRT, VTT)." }); continue; }
            const known = this.find((item) => item.path === path);
            found.push({ ...type, id: known?.id ?? `m_${randomBytes(5).toString("hex")}`, path, bytes: info.size, modifiedMs: info.mtimeMs });
        }
        const media = found.filter((file) => file.kind !== "subtitles");
        const probes = media.length ? await this.probe(media) : new Map<string, MediaProbe | null>();
        const added = found.map((file): LocalMedia => {
            const before = this.items.get(file.id);
            const probe = probes.get(file.id);
            return {
                id: file.id, kind: probe?.kind ?? file.kind, name: details.name ?? before?.name ?? basename(file.path), path: file.path, contentType: file.contentType,
                bytes: file.bytes, modifiedMs: file.modifiedMs,
                ...(probe?.durationSec ? { durationSec: Math.round(probe.durationSec * 100) / 100 } : {}),
                ...(probe?.width && probe.height ? { width: probe.width, height: probe.height } : {}),
                ...(probe?.hasSound !== undefined ? { hasSound: probe.hasSound } : {}),
                ...(probe?.transparent ? { transparent: true } : {}),
                usable: file.kind === "subtitles" || Boolean(probe?.decodable),
                ...(details.ai ?? before?.ai ? { ai: true as const } : {}),
                ...(details.source ?? before?.source ? { source: details.source ?? before?.source } : {}),
                ...(details.assetId ?? before?.assetId ? { assetId: details.assetId ?? before?.assetId } : {}),
                ...(details.owned ?? before?.owned ? { owned: true as const } : {}),
                addedAt: before?.addedAt ?? new Date().toISOString(),
            };
        });
        for (const item of added) this.items.set(item.id, item);
        if (added.length) await this.save();
        return { added, refused };
    }

    /** Forgets a file. `deleteFile` also deletes it, only when this server made or downloaded it. */
    async remove(id: string, deleteFile: boolean): Promise<{ item: LocalMedia; deleted: boolean }> {
        const item = this.items.get(id);
        if (!item) throw new UserError(`There is no local file "${id}".`);
        const inside = [this.downloads, this.videos, this.clips, this.transcripts, this.images, this.sounds].some((folder) => item.path.startsWith(folder + sep));
        if (deleteFile && !(item.owned && inside)) throw new UserError(`"${item.name}" is the user's own file, so it is never deleted here. Call again without deleteFile to only take it off the list.`);
        if (deleteFile) await rm(item.path, { force: true });
        // What is saved beside a transcript goes too.
        if (deleteFile && item.path.startsWith(this.transcripts + sep) && item.path.endsWith(".srt")) for (const path of Object.values(besideTranscript(item.path))) await rm(path, { force: true });
        this.items.delete(id);
        await this.save();
        return { item, deleted: deleteFile };
    }

    /** A free path in `folder` for `name`. */
    async freePath(folder: string, name: string, extension: string): Promise<string> {
        await mkdir(folder, { recursive: true });
        const base = safeName(name);
        for (let count = 1; ; count++) {
            const path = join(folder, `${base}${count > 1 ? ` (${count})` : ""}.${extension}`);
            if (dirname(path) !== resolve(folder)) throw new UserError("That name can't be used.");
            if (!(await stat(path).catch(() => null))) return path;
        }
    }
}

/** What an agent sees of a file. */
export function describe(item: LocalMedia) {
    const { modifiedMs: _modified, contentType: _type, owned: _owned, ...rest } = item;
    return item.usable ? rest : { ...rest, problem: "This computer's browser can't read this file's format. Convert it to MP4 (H.264), or to WebM (VP9) if parts of it are see-through, and add that." };
}
