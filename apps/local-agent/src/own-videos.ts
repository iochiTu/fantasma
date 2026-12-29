import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BUILTIN_BGM_IDS, CAPTION_LOOKS, MAX_WAIT_SEC, RENDER_LIMITS, STORY_LIMITS, agentHandOver, aspectRatioSchema, copiedWords, formatLength, formatWarnings, planFormatInput, spokenSeconds, spokenWords, type BuiltinBgmId } from "@fantasmai/contracts";
import { z } from "zod";
import { SearchUnavailable, type FreeVideo } from "./free-videos";
import type { Formats, SavedFormat } from "./formats";
import type { LocalJob, LocalJobs } from "./jobs";
import { UserError, expandPath, type Library, type LocalMedia } from "./library";
import type { LocalRenderInput } from "./plan";

/**
 * plan_video and its four companions without an account (AGENT_PLATFORM_PLAN.md, part 2): a video from the user's files, free videos and
 * pages the assistant writes, with captions and Fantasmai's own music, all on this computer. Each is a small file in the Fantasmai folder.
 */

const seconds = z.number().finite().nonnegative().max(36_000);
const shotInput = {
    media: z.string().min(1).optional().describe("A video or picture of the user's, by id (m_…, from add_local_files). Look at it first with view_local_media."),
    find: z.string().trim().min(1).max(200).optional().describe("Or what a free video should show, in two to four plain English words, e.g. \"ocean waves\". One is searched on Wikimedia Commons."),
    html: z.string().min(1).max(500_000).optional().describe("Or a page you write, as text: titles, numbers, charts, maps, drawings, anything that moves exactly (get_guide, topic \"code\")."),
    file: z.string().min(1).max(2000).optional().describe("Or the full path of such a page on this computer."),
    ai: z.string().trim().min(1).max(4000).optional().describe("Or what an AI clip should show, made on this computer's graphics card (only if check_computer says it can; minutes for each): one shot, who or what, doing what, where, the light, how the camera moves."),
    startSec: seconds.optional().describe("Videos: play from here."),
    endSec: seconds.optional().describe("Videos: …to here."),
    durationSec: z.number().positive().max(60).optional().describe("Leave it out: the shot is then as long as its caption takes to read, or its voice to speak."),
    caption: z.string().trim().max(300).optional().describe("The text on screen. One short sentence."),
    voice: z.string().min(1).optional().describe("An audio file spoken over it, by id: the user's own recording."),
    sound: z.boolean().optional().describe("Whether the video's own sound is heard. Default: yes for the user's videos, no for found ones."),
    crossfade: z.boolean().optional().describe("Dissolve from the shot before."),
};
const videoInput = {
    captions: z.enum(["off", ...Object.keys(CAPTION_LOOKS) as (keyof typeof CAPTION_LOOKS)[]]).optional().describe("Default \"viral\"."),
    music: z.string().min(1).max(100).optional().describe(`Built-in music (${BUILTIN_BGM_IDS.join(", ")}), an audio file's id, or "none". Default "upbeat".`),
    targetSec: z.number().int().min(5).max(STORY_LIMITS.maxTargetSec).optional().describe("The length the user asked for, in seconds."),
    aspectRatio: aspectRatioSchema.optional().describe("Default 9:16."),
    hasAiMedia: z.boolean().optional().describe("true if a file or page in it shows or plays something made by AI."),
    formatId: planFormatInput,
};

export const planOwnVideoInput = {
    title: z.string().trim().min(1).max(200),
    shots: z.array(z.object(shotInput).strict()).min(1).max(RENDER_LIMITS.clips).describe("In order. Each has one of media, find, html, file or ai."),
    ...videoInput,
};
export const changeOwnVideoInput = {
    id: z.string().min(1).describe("The video's id (v_…)."),
    shots: z.array(z.object({
        shot: z.number().int().positive().describe("Its number, from 1."), ...shotInput,
        another: z.boolean().optional().describe("true: take the next free video that was found for it, or make its AI clip anew."), remove: z.boolean().optional(),
    }).strict()).max(RENDER_LIMITS.clips).optional().describe("Only the shots that change, and in them only what changes."),
    add: z.array(z.object({ after: z.number().int().nonnegative().describe("The number of the shot it follows; 0 for the opening."), ...shotInput }).strict()).max(RENDER_LIMITS.clips).optional(),
    title: z.string().trim().min(1).max(200).optional(), ...videoInput,
};
const planSchema = z.object(planOwnVideoInput), changeSchema = z.object(changeOwnVideoInput);

type ShotInput = z.infer<typeof planSchema>["shots"][number];
export type OwnVideoShot = ShotInput & {
    /** Free videos that fit `find`, and which of them plays. */
    found?: FreeVideo[];
    pick?: number;
    /** Why they couldn't be searched; start_video tries again. */
    unsearched?: string;
    /** The clip a page or an AI prompt became, and from what. */
    made?: { media: string; from: string };
};
export type OwnVideo = {
    id: string; title: string; status: "planned" | "running" | "done" | "failed" | "stopped"; shots: OwnVideoShot[];
    settings: Pick<z.infer<typeof planSchema>, "captions" | "music" | "targetSec" | "aspectRatio" | "hasAiMedia" | "formatId">;
    warnings: string[]; error?: string; result?: Record<string, unknown> & { media?: string; path: string; durationSec: number }; updatedAt: string;
};

/** How long one call searches for free videos before the rest is left to the next. */
const SEARCH_MS = 35_000;
const SOURCES = ["media", "find", "html", "file", "ai"] as const;
/** A shot with a caption is on screen at least this long. */
export const LEAST_SHOT_SEC = 2.5;
const tenth = (value: number) => Math.round(value * 10) / 10;
/** As long as it takes to read a caption, with a moment to look at the picture. */
export const readingSeconds = (caption = "") => tenth(Math.min(8, Math.max(LEAST_SHOT_SEC, spokenSeconds(caption) + 0.8)));

/** What is known of a shot when its length is worked out: `most` is how much of its video there is. */
export type ShotTiming = { caption?: string; durationSec?: number; voiceSec?: number; trimmedSec?: number; most?: number };
/** How long each shot plays: as told, else as its words need, stretched or pressed towards the length asked for, never past its video's end. */
export function shotLengths(shots: ShotTiming[], targetSec?: number): number[] {
    const fixed = shots.map((shot) => shot.trimmedSec ?? shot.durationSec), least = shots.map((shot) => shot.voiceSec ? shot.voiceSec + 0.4 : 0);
    const natural = shots.map((shot, index) => fixed[index] ?? Math.max(least[index]!, shot.voiceSec ? 0 : readingSeconds(shot.caption)));
    const open = natural.reduce((sum, value, index) => sum + (fixed[index] === undefined ? value : 0), 0), set = natural.reduce((sum, value) => sum + value, 0) - open;
    const factor = targetSec && open ? Math.min(2, Math.max(0.75, (targetSec - set) / open)) : 1;
    return shots.map((shot, index) => tenth(Math.min(shot.most ?? Infinity, fixed[index] ?? Math.max(least[index]!, natural[index]! * factor))));
}

/** The free videos worth trying for a shot of about `wanted` seconds, best first: long enough and sharp enough before the search's own order. */
export function bestFirst(found: FreeVideo[], wanted: number): FreeVideo[] {
    const score = (video: FreeVideo) => ((video.durationSec ?? 0) >= wanted ? 2 : 0) + (Math.min(video.width ?? 0, video.height ?? 0) >= 480 ? 1 : 0) - ((video.durationSec ?? 0) > 1200 ? 2 : 0);
    return found.map((video, index) => ({ video, index })).filter(({ video }) => (video.durationSec ?? 2) >= 1).sort((a, b) => score(b.video) - score(a.video) || a.index - b.index).map(({ video }) => video);
}

/** Where a found video starts to play: past a title or a fade at its beginning, if there is enough of it. */
export const skipOpening = (lengthSec: number, wanted: number) => tenth(Math.min(5, Math.max(0, (lengthSec - wanted) / 3)));

/** What would make it weak, for the assistant to put right first. */
export function ownVideoWarnings(shots: OwnVideoShot[], lengths: number[], targetSec?: number): string[] {
    const total = lengths.reduce((sum, value) => sum + value, 0), first = lengths[0] ?? 0;
    const none = shots.flatMap((shot, index) => shot.find && !shot.media && !shot.unsearched && !shot.found?.length ? [index + 1] : []);
    const unsearched = shots.flatMap((shot, index) => shot.find && shot.unsearched ? [index + 1] : []);
    return [
        ...(unsearched.length ? [`Shot ${unsearched.join(", ")}: the free videos couldn't be searched. ${shots[unsearched[0]! - 1]!.unsearched} start_video searches again.`] : []),
        ...none.map((shot) => `Shot ${shot}: no free video was found for "${shots[shot - 1]!.find}". Try other, simpler English words, or show something you make with html.`),
        ...(first > 6.5 ? ["The opening is slow: shot 1 lasts more than 6 seconds."] : []),
        ...(!shots.some((shot) => shot.caption || shot.voice || shot.media) ? ["Nothing is said or written in it, so nobody will know what it is about. Give the shots captions."] : []),
        ...(targetSec && Math.abs(total - targetSec) > Math.max(4, targetSec * 0.3) ? [`It lasts about ${Math.round(total)} s, not the ${targetSec} s asked for. ${total > targetSec ? "Cut or shorten shots." : "Add shots."}`] : []),
    ];
}

type Work = { signal: AbortSignal; onProgress(progress: number): void };
export type OwnVideosDeps = {
    library: Library; jobs: LocalJobs; formats: Pick<Formats, "get" | "isOthers">;
    find(query: string, limit: number): Promise<FreeVideo[]>;
    download(video: FreeVideo, work: Work): Promise<LocalMedia>;
    codeClip(input: { html?: string; file?: string; name: string; durationSec: number; aspectRatio: NonNullable<OwnVideo["settings"]["aspectRatio"]>; aiGenerated?: boolean }, work: Work): Promise<{ media: string; problems: string[] }>;
    /** Whether this computer makes AI clips now, and how long they get. `notReady`: what has to happen first. */
    aiReady(): Promise<{ mostSec: number; notReady?: string }>;
    aiClip(input: { prompt: string; name: string; seconds: number; aspectRatio: NonNullable<OwnVideo["settings"]["aspectRatio"]> }, work: Work): Promise<{ media: string }>;
    music(sound: BuiltinBgmId): Promise<{ id: string; volume: number }>;
    render(input: LocalRenderInput, work: Work): Promise<{ result: NonNullable<OwnVideo["result"]>; warnings: string[] }>;
};

export class OwnVideos {
    private readonly running = new Map<string, LocalJob>();

    constructor(private readonly deps: OwnVideosDeps) {}

    // ── Kept on disk ──

    private get folder() { return join(this.deps.library.home, "video-plans"); }
    private file(id: string) { return join(this.folder, `${id.replace(/[^\w-]/g, "")}.json`); }

    private async read(id: string): Promise<OwnVideo> {
        const video = await readFile(this.file(id), "utf8").then((text) => JSON.parse(text) as OwnVideo, () => null);
        if (!video) throw new UserError(`There is no video "${id}" here. get_video without an id lists them.`);
        // The app was closed while it was being made.
        if (video.status === "running" && !this.running.has(id)) video.status = "stopped";
        return video;
    }

    private async save(video: OwnVideo): Promise<OwnVideo> {
        video.updatedAt = new Date().toISOString();
        await mkdir(this.folder, { recursive: true });
        const temporary = `${this.file(video.id)}.${process.pid}.tmp`;
        await writeFile(temporary, JSON.stringify(video, null, 1));
        await rename(temporary, this.file(video.id));
        return video;
    }

    // ── The five tools ──

    async plan(input: unknown) {
        const { title, shots, ...given } = planSchema.strict().parse(input);
        const settings = given.formatId ? { ...this.likeFormat(await this.deps.formats.get(given.formatId)), ...given } : given;
        const video: OwnVideo = { id: `v_${randomBytes(5).toString("hex")}`, title, status: "planned", shots: shots.map((shot) => ({ ...shot })), settings, warnings: [], updatedAt: "" };
        await this.prepare(video, video.shots);
        return this.view(await this.save(video), true);
    }

    async change(input: unknown) {
        const { id, shots = [], add = [], title, ...settings } = changeSchema.strict().parse(input);
        const video = await this.read(id);
        if (video.status === "running") throw new UserError("It is being made. Wait for it with get_video, or stop_video first.");
        const touched: OwnVideoShot[] = [], before = [...video.shots];
        const numbered = (number: number) => {
            const shot = before[number - 1];
            if (!shot) throw new UserError(`There is no shot ${number}: the video has ${before.length}.`);
            return shot;
        };
        for (const { shot: number, another, remove, ...changes } of shots) {
            const shot = numbered(number), source = SOURCES.find((key) => changes[key] !== undefined);
            if (remove) { video.shots = video.shots.filter((item) => item !== shot); continue; }
            // What it showed before goes when it gets something else to show.
            if (source) { for (const key of [...SOURCES, "startSec", "endSec", "found", "pick", "unsearched", "made"] as const) delete shot[key]; }
            Object.assign(shot, Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)));
            if (another && shot.ai) delete shot.made;
            else if (another) {
                if (!shot.found?.length) throw new UserError(`Shot ${number} shows no free video, so there is no other one. Give it media, find, html, file or ai.`);
                if ((shot.pick ?? 0) + 1 >= shot.found.length) throw new UserError(`Shot ${number}: that was the last video found for "${shot.find}". Give it other words in find.`);
                shot.pick = (shot.pick ?? 0) + 1;
                delete shot.startSec; delete shot.endSec;
            }
            if (source) touched.push(shot);
        }
        for (const { after, ...given } of add) {
            const shot: OwnVideoShot = { ...given }, at = after ? video.shots.indexOf(numbered(after)) : -1;
            video.shots.splice(after && at < 0 ? video.shots.length : at + 1, 0, shot);
            touched.push(shot);
        }
        if (!video.shots.length) throw new UserError("No shot would be left.");
        Object.assign(video, { ...(title ? { title } : {}), status: "planned", settings: { ...video.settings, ...Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined)) } });
        delete video.error; delete video.result;
        await this.prepare(video, touched);
        return this.view(await this.save(video), true);
    }

    private readonly starting = new Map<string, Promise<void>>();

    async start(id: string, waitSeconds = 0) {
        // Searching again can take longer than an assistant waits, which then asks a second time.
        const begun = this.starting.get(id) ?? this.begin(id).finally(() => this.starting.delete(id));
        this.starting.set(id, begun);
        await begun;
        return this.get(id, waitSeconds);
    }

    private async begin(id: string): Promise<void> {
        const video = await this.read(id);
        if (video.status === "done") throw new UserError("It is finished: see get_video. Change it with change_video first.");
        if (video.status !== "running") {
            const again = video.shots.filter((shot) => shot.find && shot.unsearched);
            if (again.length) {
                await this.prepare(video, again);
                await this.save(video);
                const still = again.find((shot) => shot.unsearched);
                if (still) throw new UserError(`${still.unsearched} The plan is kept: call start_video again then, or give those shots media or html with change_video.`);
            }
            const empty = video.shots.flatMap((shot, index) => shot.find && !shot.found?.length ? [index + 1] : []);
            if (empty.length) throw new UserError(`Shot ${empty.join(", ")} shows nothing yet: no free video was found. Give it other words in find, or media or html, with change_video.`);
            if (video.shots.some((shot) => shot.ai)) {
                const { notReady } = await this.deps.aiReady();
                if (notReady) throw new UserError(`Shots with ai can't be made yet; the plan is kept. ${notReady}`);
            }
            video.status = "running";
            delete video.error; delete video.result;
            await this.save(video);
            const job = this.deps.jobs.start("render", video.title, async (signal, onProgress) => {
                try {
                    const { result, warnings } = await this.make(video, { signal, onProgress });
                    await this.save(Object.assign(video, { status: "done" as const, result, warnings }));
                    return result;
                } catch (error) {
                    await this.save(Object.assign(video, signal.aborted ? { status: "stopped" as const } : { status: "failed" as const, error: error instanceof Error ? error.message : String(error) }));
                    throw error;
                }
            });
            this.running.set(id, job);
            void this.deps.jobs.finished(job.id).then(() => this.running.delete(id));
        }
    }

    async get(id: string | undefined, waitSeconds = 0, script = false) {
        if (!id) {
            const names = (await readdir(this.folder).catch(() => [])).filter((name) => /^v_\w+\.json$/.test(name));
            const videos = (await Promise.all(names.map((name) => this.read(name.slice(0, -5)).catch(() => null)))).filter((video) => video !== null)
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5).map((video) => ({ id: video.id, title: video.title, status: video.status, updatedAt: video.updatedAt }));
            return { videos, next: videos.length ? "get_video with an id shows one." : "No videos yet: plan_video." };
        }
        const job = this.running.get(id);
        if (job) await this.deps.jobs.get(job.id, waitSeconds);
        return this.view(await this.read(id), script);
    }

    async stop(id: string) {
        await this.read(id);
        const job = this.running.get(id);
        if (job) {
            await this.deps.jobs.cancel(job.id);
            // One that was still waiting for its turn never got to note that it stopped.
            const video = await this.read(id);
            if (video.status === "running") await this.save({ ...video, status: "stopped" });
            this.running.delete(id);
        }
        return this.view(await this.read(id));
    }

    // ── Planning ──

    /** Checks the files of `shots`, and searches the free videos they ask for. */
    private async prepare(video: OwnVideo, shots: OwnVideoShot[]): Promise<void> {
        const { library, find, formats } = this.deps;
        const like = video.settings.formatId ? await formats.get(video.settings.formatId) : undefined;
        if (like) await this.checkWords(video, like);
        for (const shot of shots) {
            const at = `Shot ${video.shots.indexOf(shot) + 1}`, given = SOURCES.filter((key) => shot[key] !== undefined);
            if (given.length !== 1) throw new UserError(`${at} needs exactly one of media, find, html, file or ai${given.length ? `, not ${given.join(" and ")}` : ""}.`);
            if (shot.media) {
                const item = await library.get(shot.media);
                if ((item.kind !== "video" && item.kind !== "image") || !item.usable) throw new UserError(`${at}: "${item.name}" isn't a video or picture this computer can read.`);
                if (like && await formats.isOthers(item)) throw new UserError(`${at}: "${item.name}" was studied as someone else's video, so it can't be shown in this one. Use the user's own files, find or html.`);
            }
            if (shot.file && !await stat(expandPath(shot.file)).catch(() => null)) throw new UserError(`${at}: nothing is at ${shot.file}.`);
        }
        if (video.settings.music && video.settings.music !== "none" && !BUILTIN_BGM_IDS.some((sound) => sound === video.settings.music) && (await library.get(video.settings.music)).kind !== "audio") throw new UserError("music isn't a sound file.");
        const searched = shots.filter((shot) => shot.find && !shot.found);
        const begun = Date.now();
        let unavailable: string | undefined;
        for (const shot of searched) {
            delete shot.unsearched;
            // Once it didn't answer, the other shots don't wait for it as well. An assistant gives up on a tool after about a minute.
            if (Date.now() - begun > SEARCH_MS) unavailable ??= "There was no time for more searches.";
            if (unavailable) { shot.unsearched = unavailable; continue; }
            try {
                shot.found = bestFirst(await find(shot.find!, 10), shot.durationSec ?? readingSeconds(shot.caption));
            } catch (error) {
                if (!(error instanceof UserError)) throw error;
                if (error instanceof SearchUnavailable) shot.unsearched = unavailable = error.message;
                else shot.found = [];
            }
        }
        for (const shot of searched) {
            if (!shot.found) continue;
            const taken = new Set(video.shots.flatMap((other) => other !== shot && other.found?.length && other.pick !== undefined ? [other.found[other.pick]!.downloadUrl] : []));
            const free = shot.found.findIndex((found) => !taken.has(found.downloadUrl));
            shot.pick = Math.max(0, free);
        }
        const lengths = await this.lengths(video);
        const own = video.shots.flatMap((shot, index) => shot.ai ? [index + 1] : []), ai = own.length ? await this.deps.aiReady() : undefined;
        video.warnings = [...(ai ? [ai.notReady ? `Shot ${own.join(", ")}: AI clips can't be made here yet. ${ai.notReady}` : `${own.length === 1 ? "One AI clip is" : `${own.length} AI clips are`} made on this computer, which takes minutes for each and keeps its graphics card busy: tell the user.`] : []), ...ownVideoWarnings(video.shots, lengths, video.settings.targetSec), ...(like ? formatWarnings(like.format, {
            lengthSec: lengths.reduce((sum, value) => sum + value, 0), shots: lengths.length, firstSec: lengths[0] ?? 0,
            words: spokenWords(video.shots.map((shot) => shot.caption ?? "").join(" ")),
        }, LEAST_SHOT_SEC) : [])];
    }

    /** What a format says about a whole video. What the assistant gives counts more. */
    private likeFormat({ format }: SavedFormat): Partial<OwnVideo["settings"]> {
        const { captions, sound } = format, targetSec = formatLength(format);
        return { aspectRatio: format.aspectRatio, ...(targetSec ? { targetSec } : {}), ...(captions ? { captions: captions.look } : {}), ...(sound?.music ? { music: sound.music } : {}) };
    }

    /** Refuses a script that repeats the video its format was taken from. */
    private async checkWords(video: OwnVideo, { study, format }: SavedFormat): Promise<void> {
        const pages = await Promise.all(video.shots.map(async ({ html, file }) => {
            const page = html ?? (file ? await readFile(expandPath(file), "utf8").catch(() => "") : "");
            return page.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ").trim();
        }));
        // The captions one after the other: a sentence spread over several shots is still one.
        const copied = copiedWords([video.title, ...video.shots.map(({ caption = "" }) => caption), ...pages], study.fingerprints);
        if (copied.length) throw new UserError(`This repeats the video that "${format.name}" was taken from: ${copied.slice(0, 5).map(({ text, words }) => `${text ? `shot ${(text - 1) % video.shots.length + 1}` : "title"} "${words}"`).join("; ")}. Write ${copied.length > 1 ? "these" : "this"} again about the user's subject, in new sentences: keep what the line does, not what it says.`);
    }

    private async lengths(video: OwnVideo): Promise<number[]> {
        const { library } = this.deps, aiSec = video.shots.some((shot) => shot.ai) ? (await this.deps.aiReady()).mostSec : undefined;
        const timings = await Promise.all(video.shots.map(async (shot): Promise<ShotTiming> => {
            const item = shot.media ? await library.get(shot.media) : undefined, whole = item ? item.kind === "video" ? item.durationSec : undefined : shot.ai ? aiSec : shot.found?.[shot.pick ?? 0]?.durationSec;
            const from = shot.startSec ?? 0, to = Math.min(shot.endSec ?? Infinity, whole ?? Infinity);
            return {
                caption: shot.caption, durationSec: shot.durationSec, voiceSec: shot.voice ? (await library.get(shot.voice)).durationSec : undefined,
                ...(shot.endSec !== undefined ? { trimmedSec: Math.max(0.1, to - from) } : {}), ...(whole ? { most: Math.max(0.1, whole - from) } : {}),
            };
        }));
        return shotLengths(timings, video.settings.targetSec);
    }

    // ── Making it ──

    private async make(video: OwnVideo, { signal, onProgress }: Work) {
        const { library, download, codeClip, aiClip, music, render } = this.deps, { settings } = video;
        const aspectRatio = settings.aspectRatio ?? "9:16", lengths = await this.lengths(video), problems: string[] = [];
        const clips: LocalRenderInput["clips"] = [];
        for (const [index, shot] of video.shots.entries()) {
            const work: Work = { signal, onProgress: (progress) => onProgress((0.6 * (index + progress)) / video.shots.length) };
            signal.throwIfAborted();
            const words = { ...(shot.caption && settings.captions !== "off" ? { caption: shot.caption } : {}), ...(shot.voice ? { voice: shot.voice } : {}), ...(shot.crossfade && index ? { crossfade: true } : {}) };
            let length = lengths[index]!;
            if (shot.html !== undefined || shot.file !== undefined) {
                const page = shot.html ?? `${shot.file}:${(await stat(expandPath(shot.file!))).mtimeMs}`, from = createHash("sha256").update(`${page}|${length}|${aspectRatio}`).digest("hex");
                if (shot.made?.from !== from || !await library.get(shot.made.media).catch(() => null)) {
                    const made = await codeClip({ html: shot.html, file: shot.file, name: `${video.title} - shot ${index + 1}`, durationSec: length, aspectRatio, aiGenerated: settings.hasAiMedia }, work);
                    shot.made = { media: made.media, from };
                    problems.push(...made.problems.map((problem) => `Shot ${index + 1}'s page: ${problem}`));
                    await this.save(video);
                }
                clips.push({ media: shot.made.media, ...words });
                continue;
            }
            if (shot.ai) {
                const wanted = Math.ceil(length), from = createHash("sha256").update(`ai|${shot.ai}|${wanted}|${aspectRatio}`).digest("hex");
                let item = shot.made?.from === from ? await library.get(shot.made.media).catch(() => null) : null;
                if (!item) {
                    const { media } = await aiClip({ prompt: shot.ai, name: `${video.title} - shot ${index + 1}`, seconds: wanted, aspectRatio }, work);
                    shot.made = { media, from };
                    await this.save(video);
                    item = await library.get(media);
                }
                clips.push({ media: item.id, startSec: 0, endSec: tenth(Math.min(length, item.durationSec ?? length)), sound: shot.sound ?? Boolean(item.hasSound && !shot.voice), ...words });
                continue;
            }
            const item = shot.media ? await library.get(shot.media) : await this.free(shot, index + 1, download, work);
            if (!shot.media) await this.save(video);
            if (item.kind === "image") { clips.push({ media: item.id, durationSec: length, ...words }); continue; }
            const whole = item.durationSec ?? length;
            const from = shot.startSec ?? (shot.media ? 0 : skipOpening(whole, length));
            length = Math.min(length, whole - from);
            clips.push({ media: item.id, startSec: from, endSec: tenth(from + length), sound: shot.sound ?? Boolean(shot.media && !shot.voice), ...words });
        }
        const bed = settings.music ?? "upbeat", builtin = BUILTIN_BGM_IDS.find((sound) => sound === bed);
        const sound = bed === "none" ? undefined : builtin ? await music(builtin) : { id: bed, volume: 0.25 };
        const { result, warnings } = await render({
            title: video.title, aspectRatio, clips, hasAiMedia: settings.hasAiMedia ?? false, captionLook: settings.captions === "off" ? undefined : settings.captions ?? "viral",
            ...(sound ? { music: { media: sound.id, volume: sound.volume } } : {}),
        }, { signal, onProgress: (progress) => onProgress(0.6 + 0.4 * progress) });
        const target = settings.targetSec, off = target && Math.abs(result.durationSec - target) > Math.max(4, target * 0.3);
        return { result, warnings: [...problems, ...warnings, ...(off ? [`It lasts ${Math.round(result.durationSec)} s; ${target} s were asked for.`] : [])] };
    }

    /** The free video a shot plays, saved here. One that can't be had makes room for the next that was found. */
    private async free(shot: OwnVideoShot, number: number, download: OwnVideosDeps["download"], work: Work): Promise<LocalMedia> {
        let why = "";
        for (let tries = 0; tries < 3; tries++) {
            const video = shot.found?.[shot.pick ?? 0];
            if (!video) break;
            const saved = this.deps.library.find((item) => item.source?.url === video.downloadUrl);
            const item = saved && await this.deps.library.get(saved.id).catch(() => null) || await download(video, work).catch((error: unknown) => { if (work.signal.aborted || !(error instanceof UserError)) throw error; why = error.message; return null; });
            if (item?.usable && item.kind === "video") return item;
            shot.pick = (shot.pick ?? 0) + 1;
        }
        shot.pick = Math.min(shot.pick ?? 0, Math.max(0, (shot.found?.length ?? 1) - 1));
        throw new UserError(`Shot ${number}: none of the free videos for "${shot.find}" could be used.${why ? ` ${why}` : ""} Give it other words in find, or media or html, with change_video.`);
    }

    // ── What the assistant reads ──

    private async view(video: OwnVideo, script = false): Promise<Record<string, unknown>> {
        const { id, title, status, settings, result } = video, job = this.running.get(id), planned = status === "planned";
        const lengths = planned || script ? await this.lengths(video).catch(() => []) : [];
        return {
            video: {
                id, title, status, aspectRatio: settings.aspectRatio ?? "9:16", ...(job && status === "running" ? { progress: job.progress } : {}),
                lengthSec: result?.durationSec ?? tenth(lengths.reduce((sum, value) => sum + value, 0)), ...(result ? { file: result } : {}), ...(video.error ? { error: video.error } : {}),
            },
            ...(planned || script ? { script: video.shots.map((shot, index) => {
                const found = shot.found?.[shot.pick ?? 0];
                return {
                    shot: index + 1, seconds: lengths[index], ...(shot.caption ? { caption: shot.caption } : {}), ...(shot.media ? { media: shot.media } : {}),
                    ...(shot.html || shot.file ? { shows: "your page" } : {}), ...(shot.ai ? { shows: "an AI clip made on this computer", ai: shot.ai } : {}), ...(found ? { shows: { title: found.title, author: found.author, license: found.license, lengthSec: found.durationSec, page: found.pageUrl }, othersFound: shot.found!.length - 1 } : {}),
                };
            }) } : {}),
            ...(video.warnings.length ? { warnings: video.warnings } : {}),
            next: planned ? "Fix what warnings names first, with change_video. Then start_video: it is free, so don't ask."
                : status === "running" ? `Call get_video with this id and waitSeconds ${MAX_WAIT_SEC} until status isn't "running".`
                : status === "done" ? `Look at it with view_local_media (id "${result?.media}") before you hand it over. A found video that doesn't fit its line: change_video with another: true or other words in find, then start_video; only that is made again. Then ${agentHandOver("local")} The video is its path; open_app with file "${result?.media}" plays it for them.`
                : status === "failed" ? "Fix what error says with change_video, then start_video: what is ready is used again." : "Stopped. start_video goes on; what is ready is used again.",
        };
    }
}
