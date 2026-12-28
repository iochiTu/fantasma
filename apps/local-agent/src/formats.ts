import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isSamePicture, makeFormat, pictureMark, type FormatDescription, type VideoFormat, type VideoStudy } from "@fantasmai/contracts";
import { runInBrowser } from "./browser";
import { UserError, type LocalMedia } from "./library";

/**
 * "Make one like this" on this computer (AGENT_PLATFORM_PLAN.md, part 3): what was measured of the videos that were studied here, and
 * the formats saved without an account. Small files in the Fantasmai folder, without a sentence or a picture of the originals.
 */

export type SavedStudy = {
    /** The same for the same file, so studying it again goes on where it was. */
    id: string; media: string; name: string; study: VideoStudy; language?: string;
    /** The transcript's or subtitle file's id. */
    transcript?: string;
    sound?: { music: number; reactions: { kind: string; startSec: number; endSec: number }[] };
    /** What couldn't be found out, and why. */
    problems?: string[];
};
export type SavedFormat = { id: string; studyId: string; study: VideoStudy; description: FormatDescription; format: VideoFormat; savedAt: string };

const idOf = ({ id, bytes, modifiedMs }: LocalMedia) => `st_${createHash("sha256").update(`${id}:${bytes}:${modifiedMs}`).digest("hex").slice(0, 12)}`;

export class Formats {
    constructor(private readonly home: string, private readonly page: string) {}

    private get folder() { return join(this.home, "formats"); }
    private file(id: string) { return join(this.folder, `${id.replace(/[^\w-]/g, "")}.json`); }

    private read<T>(id: string): Promise<T | null> {
        return readFile(this.file(id), "utf8").then((text) => JSON.parse(text) as T, () => null);
    }
    private async write(id: string, value: unknown): Promise<void> {
        await mkdir(this.folder, { recursive: true });
        const temporary = `${this.file(id)}.${process.pid}.tmp`;
        await writeFile(temporary, JSON.stringify(value));
        await rename(temporary, this.file(id));
    }
    private async all<T>(kind: "st" | "f"): Promise<T[]> {
        const names = (await readdir(this.folder).catch(() => [])).filter((name) => name.startsWith(`${kind}_`) && name.endsWith(".json"));
        return (await Promise.all(names.map((name) => this.read<T>(name.slice(0, -5))))).filter((item) => item !== null);
    }

    // ── Studies ──

    idOf = idOf;
    study = (id: string) => this.read<SavedStudy>(id);
    saveStudy = (saved: SavedStudy) => this.write(saved.id, saved);

    async mustStudy(id: string): Promise<SavedStudy> {
        const saved = id.startsWith("st_") ? await this.study(id) : null;
        if (!saved) throw new UserError(`There is no study "${id}" on this computer: call study_video with the video first.`);
        return saved;
    }

    /** Whether a video was studied as someone else's: then its pictures aren't the user's to use. */
    isOthers = async (item: LocalMedia): Promise<boolean> => (await this.study(idOf(item)))?.study.whose === "someone_else";

    /** Refuses pictures that were taken from someone else's video, however they came here. */
    async refuseOthersPictures(items: LocalMedia[], signal?: AbortSignal): Promise<void> {
        const pictures = items.filter(({ kind, usable }) => kind === "image" && usable);
        const marks = pictures.length ? (await this.all<SavedStudy>("st")).filter(({ study }) => study.whose === "someone_else").flatMap(({ study }) => study.marks) : [];
        if (!marks.length) return;
        const copied: string[] = [];
        await runInBrowser({
            page: this.page, signal, paths: new Map(pictures.map(({ id, path }) => [id, path])), job: { type: "small", files: pictures.map(({ id, contentType }) => ({ id, contentType })) },
            onEvent: (event) => {
                if (event.type !== "small" || !event.pixels) return;
                const mark = pictureMark(event.pixels, 4);
                if (mark && isSamePicture(mark, marks)) copied.push(pictures.find(({ id }) => id === event.id)!.name);
            },
        });
        if (copied.length) throw new UserError(`${copied.map((name) => `"${name}"`).join(", ")} ${copied.length > 1 ? "are pictures" : "is a picture"} from a video that was studied as someone else's, so AI can't work from ${copied.length > 1 ? "them" : "it"}. Describe a new picture in words, or use the user's own photos. If the video is the user's own, call study_video with it again and whose "mine".`);
    }

    // ── Formats saved here ──

    async list(): Promise<SavedFormat[]> {
        return (await this.all<SavedFormat>("f")).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
    }

    async get(id: string): Promise<SavedFormat> {
        const saved = id.startsWith("f_") ? await this.read<SavedFormat>(id) : null;
        if (!saved) throw new UserError(`There is no format "${id}" on this computer. list_formats lists them.`);
        return saved;
    }

    async save(studyId: string, description: FormatDescription): Promise<SavedFormat> {
        const { study } = await this.mustStudy(studyId), made = makeFormat(study, description);
        if ("problems" in made) {
            throw new UserError(made.problems.map(({ field, issue, words }) => issue === "copied_words" ? `${field} repeats the original ("${words}"): say what it does in your own words, so that it fits any subject.`
                : issue === "past_end" ? `${field} is after the video's end (${study.durationSec} s).` : `${field} isn't later than the part before it.`).join(" "));
        }
        const before = (await this.list()).find((format) => format.studyId === studyId && format.format.name === description.name);
        const saved: SavedFormat = { id: before?.id ?? `f_${randomBytes(5).toString("hex")}`, studyId, study, description, format: made.format, savedAt: new Date().toISOString() };
        await this.write(saved.id, saved);
        return saved;
    }

    async delete(id: string): Promise<SavedFormat> {
        const saved = await this.get(id);
        await rm(this.file(id), { force: true });
        return saved;
    }
}
