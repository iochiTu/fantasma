import { mkdir, open, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { MAX_WAIT_SEC, SERVER_RENDER_LIMITS, agentHandOver } from "@fantasmai/contracts";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { Cloud } from "./cloud";
import { adviceHere } from "./open-app";
import type { LocalJob, LocalJobs } from "./jobs";
import { UserError, type Library, type LocalMedia } from "./library";

/**
 * plan_video and its four companions with an account (AGENT_PLATFORM_PLAN.md, part 2): the server writes, prices and makes the
 * parts; this computer adds the user's own videos and joins everything, free, without uploading them. What is known here of each
 * video is a small file in the Fantasmai folder, so a restarted app goes on where it was.
 */

/** A file on this computer that plays in a shot. `shot`: its number in the video, for when the server gives the shot another id. */
export type OwnShot = { shot: number; media: string; startSec?: number; endSec?: number };
type Note = {
    id: string;
    /** By shot id. */
    own: Record<string, OwnShot>;
    /** Being made: this app joins it as soon as its parts are there. */
    following?: boolean;
    joined?: { media?: string; path: string; durationSec: number; attribution?: string[] };
};
type Args = Record<string, unknown>;
type Shot = { shot?: number | string; remove?: boolean; videoAssetId?: string; startSec?: number; endSec?: number } & Args;
/** What of the server's answer is used here. */
type Answer = {
    video?: { id: string; status: string; step?: string; title?: string; onUsersComputer?: boolean } & Args;
    script?: { shot: number; shotId?: string }[];
    joinOnComputer?: { storyId: string; ownShots: { shot: number; shotId: string }[] };
    next?: string;
} & Args;
type JoinRequest = { storyId: string; shotClips: { shotId: string; media: string; startSec?: number; endSec?: number }[] };

export type AccountVideosDeps = {
    library: Library; jobs: LocalJobs; cloud: Cloud;
    /** Starts the render of an account's story here. */
    renderStory(input: JoinRequest): Promise<{ job: LocalJob; details: Args }>;
    /** The user chose to have videos joined by the server. */
    joinsOnline?(): Promise<boolean>;
    /** What was studied on this computer: someone else's pictures aren't sent, nor their video used, and formats saved here can be used there. */
    originals?: { isOthers(item: LocalMedia): Promise<boolean>; refusePictures(items: LocalMedia[]): Promise<void>; formatInAccount(id: string): Promise<string> };
    /** Aborted when this app is closed: what it was joining waits for the next time. */
    ended?: AbortSignal;
    /** Shorter in tests. */
    timing?: { heartbeatMs: number; retryMs: number };
};

const LOCAL_ID = /^m_[0-9a-f]+$/;
/** A lock older than this belongs to an app that is gone. */
const LOCK_MS = 3 * 60_000;
/** Set by this app alone, so assistants don't see them here. */
const HIDDEN = new Set(["joiningOnComputer", "joinedOnComputerSec", "videoOnComputer", "study"]);
/** Pictures AI works from, and music, have to be in the account. */
const SENT = new Set(["pictureAssetId", "refAssetIds", "music", "logoAssetId"]);

const HERE: Record<string, string> = {
    plan_video: " Files on this computer (m_… ids, from add_local_files) can be used too. A video goes in a shot's videoAssetId: it stays on this computer and is put in when the video is joined here. A photo goes in pictureAssetId or refAssetIds, and is then sent to the user's account, because the AI works from it: say so to the user first.",
    start_video: " Here the finished parts are joined on this computer (unless the user chose online with choose_local_services), free, into a file on it (the credits planned for joining are only used if this app is closed and the server has to do it; one over 5 minutes waits for this app or the open web app).",
    get_video: " When all parts are made, this also joins them on this computer and gives the file's path.",
    change_video: " Files on this computer (m_… ids) can be used as in plan_video.",
    save_brand: " The logo may be a file on this computer (an m_… id, from add_local_files): it is sent to the account, so say so.",
    make_cover: " pictureAssetId may be a file on this computer (an m_… id): it is sent to the account. save_to_computer brings the cover here.",
};

export const without = (schema: unknown): unknown => {
    if (Array.isArray(schema)) return schema.map(without);
    if (!schema || typeof schema !== "object") return schema;
    return Object.fromEntries(Object.entries(schema).map(([key, value]) => [key, key === "properties" && value && typeof value === "object"
        ? Object.fromEntries(Object.entries(value).filter(([name]) => !HIDDEN.has(name)).map(([name, field]) => [name, without(field)])) : without(value)]));
};

/** Which number a shot has once the shots in `removed` are gone. */
export const renumbered = (shot: number, removed: number[]) => shot - removed.filter((other) => other < shot).length;

/**
 * Which files play in which shots after a plan or a change: those given now, and those from before. A copy in another language has
 * new shots, so there the ones from before are found by their number.
 */
export function ownAfter({ before = {}, given = [], removed = [], copied = false, shots }: {
    before?: Record<string, OwnShot>; given?: { shot: number | string; own: Omit<OwnShot, "shot"> | null }[]; removed?: number[]; copied?: boolean; shots: { shot: number; shotId?: string }[];
}): Record<string, OwnShot> {
    return Object.fromEntries(shots.flatMap(({ shot, shotId }) => {
        if (!shotId) return [];
        const now = [...given].reverse().find((item) => item.shot === shotId || (typeof item.shot === "number" && !removed.includes(item.shot) && renumbered(item.shot, removed) === shot));
        const own = now ? now.own : copied ? Object.values(before).find((item) => !removed.includes(item.shot) && renumbered(item.shot, removed) === shot) : before[shotId];
        return own ? [[shotId, { ...own, shot }]] : [];
    }));
}

export class AccountVideos {
    private readonly joining = new Map<string, LocalJob>();
    private readonly following = new Map<string, Promise<void>>();
    /** Photos sent to the account while this app runs, so that planning again doesn't send them again. */
    private readonly sent = new Map<string, string>();
    private readonly ended: AbortSignal;
    private readonly timing: { heartbeatMs: number; retryMs: number };

    constructor(private readonly deps: AccountVideosDeps) {
        this.ended = deps.ended ?? new AbortController().signal;
        this.timing = deps.timing ?? { heartbeatMs: 60_000, retryMs: 30_000 };
    }

    static readonly tools = ["plan_video", "start_video", "get_video", "change_video", "stop_video", "save_brand", "make_cover"] as const;

    /** The server's tool as it is offered here. */
    describe(tool: Tool): Tool {
        return { ...tool, description: `${tool.description ?? ""}${HERE[tool.name] ?? ""}`, inputSchema: without(tool.inputSchema) as Tool["inputSchema"] };
    }

    call(name: string, args: Args): Promise<CallToolResult> {
        switch (name) {
            case "plan_video": return this.plan(args);
            case "start_video": return this.start(args);
            case "get_video": return this.get(args);
            case "change_video": return this.change(args);
            case "save_brand": case "make_cover": return this.withFiles(name, args);
            default: return this.stop(args);
        }
    }

    /** Goes on with the videos that were being made when this app was last closed. */
    async resume(): Promise<void> {
        for (const name of await readdir(this.folder).catch(() => [])) {
            const note = name.endsWith(".json") ? await this.note(name.slice(0, -5)) : undefined;
            if (note?.following) this.follow(note.id);
        }
    }

    // ── What is known here ──

    private get folder() { return join(this.deps.library.home, "account-videos"); }
    private file(id: string, extension = "json") { return join(this.folder, `${id.replace(/[^\w-]/g, "")}.${extension}`); }

    private async note(id: string): Promise<Note> {
        const saved = await readFile(this.file(id), "utf8").then((text) => JSON.parse(text) as Note, () => null);
        return { own: {}, ...saved, id };
    }

    private async save(note: Note): Promise<void> {
        await mkdir(this.folder, { recursive: true });
        const temporary = this.file(note.id, `${process.pid}.tmp`);
        await writeFile(temporary, JSON.stringify(note, null, 1));
        await rename(temporary, this.file(note.id));
    }

    // ── The five tools ──

    private async hosted(name: string, args: Args): Promise<{ result: CallToolResult; answer: Answer }> {
        const result = await this.deps.cloud.callTool(name, args);
        if (result.isError) return { result, answer: {} };
        // Without what is only for the hosted server's card in the chat.
        const { next, ...rest } = (result.structuredContent ?? {}) as Answer, answer: Answer = { ...rest, ...(next === undefined ? {} : { next: adviceHere(next) }) };
        return { result: result._meta?.["fantasmai/card"] ? this.answer(answer) : result, answer };
    }

    private answer(answer: Answer, more: Args = {}): CallToolResult {
        const all = { ...answer, ...more };
        return { content: [{ type: "text", text: JSON.stringify(all) }], structuredContent: all };
    }

    private async plan(args: Args): Promise<CallToolResult> {
        const script = args.script as { scenes?: { shots?: Shot[] }[] } | undefined;
        const given: { shot: number; own: Omit<OwnShot, "shot"> | null }[] = [];
        let count = 0;
        const scenes = await Promise.all((script?.scenes ?? []).map(async (scene) => ({ ...scene, shots: await Promise.all((scene.shots ?? []).map(async (shot) => {
            const number = ++count, taken = await this.ownVideo(shot);
            given.push({ shot: number, own: taken.own });
            return taken.shot;
        })) })));
        const { originals } = this.deps, format = String(args.formatId ?? ""), formatId = originals && format.startsWith("f_") ? { formatId: await originals.formatInAccount(format) } : {};
        const { value, uploaded } = await this.send({ ...args, ...formatId, ...(script ? { script: { ...script, ...(script.scenes ? { scenes } : {}) } } : {}) });
        const { result, answer } = await this.hosted("plan_video", value);
        if (!answer.video) return result;
        const own = ownAfter({ given, shots: answer.script ?? [] });
        if (Object.keys(own).length) await this.save({ id: answer.video.id, own });
        return this.answer(answer, this.told(uploaded));
    }

    private async change(args: Args): Promise<CallToolResult> {
        const id = String(args.id ?? ""), before = await this.note(id);
        const given: { shot: number | string; own: Omit<OwnShot, "shot"> | null }[] = [];
        const removed: number[] = [];
        const shots = args.shots ? await Promise.all((args.shots as Shot[]).map(async (shot) => {
            const name = shot.shot ?? "", was = typeof name === "number" ? Object.values(before.own).find((own) => own.shot === name) : before.own[name];
            const number = typeof name === "number" ? name : was?.shot;
            if (shot.remove && number !== undefined) removed.push(number);
            // Another part of the file that plays there already.
            const again = was && !shot.videoAssetId && (shot.startSec !== undefined || shot.endSec !== undefined) ? { videoAssetId: was.media } : {};
            const taken = await this.ownVideo({ ...shot, ...again });
            const replaced = was && (shot.videoAssetId || shot.pictureAssetId);
            // By number where it is known: a copy's shots have ids of their own.
            if (taken.own || replaced) given.push({ shot: number ?? name, own: taken.own });
            return replaced && !taken.own ? { ...taken.shot, videoOnComputer: false } : taken.shot;
        })) : undefined;
        const { value, uploaded } = await this.send({ ...args, ...(shots ? { shots } : {}) });
        const { result, answer } = await this.hosted("change_video", value);
        if (!answer.video) return result;
        const own = ownAfter({ before: before.own, given, removed, copied: answer.video.id !== id, shots: answer.script ?? [] });
        if (Object.keys(own).length || Object.keys(before.own).length || before.joined) await this.save({ id: answer.video.id, own });
        return this.answer(answer, this.told(uploaded));
    }

    /** A tool of the account that may name photos of this computer. */
    private async withFiles(name: string, args: Args): Promise<CallToolResult> {
        const { value, uploaded } = await this.send(args), { result, answer } = await this.hosted(name, value);
        return result.isError || !uploaded.length ? result : this.answer(answer, this.told(uploaded));
    }

    private async start(args: Args): Promise<CallToolResult> {
        const id = String(args.id ?? "");
        const joinOn = args.joinOn ?? await this.joinsAt(id), { result, answer } = await this.hosted("start_video", { ...args, joinOn });
        if (!answer.video) return result;
        if (answer.video.status === "running" && joinOn === "computer") {
            await this.save({ ...await this.note(id), following: true, joined: undefined });
            this.follow(id);
        }
        return this.answer(answer);
    }

    /** Here, unless the user prefers the server and it can: it has none of the files that are only here, and makes up to 5 minutes. */
    private async joinsAt(id: string): Promise<"computer" | "server"> {
        if (!await this.deps.joinsOnline?.() || Object.keys((await this.note(id)).own).length) return "computer";
        const { answer } = await this.hosted("get_video", { id }), lengthSec = Number(answer.video?.lengthSec);
        return lengthSec <= SERVER_RENDER_LIMITS.maxDurationSec ? "server" : "computer";
    }

    private async stop(args: Args): Promise<CallToolResult> {
        const id = String(args.id ?? ""), note = await this.note(id);
        if (note.following) await this.save({ ...note, following: false });
        const { result } = await this.hosted("stop_video", args);
        const job = this.joining.get(id);
        if (job) await this.deps.jobs.cancel(job.id).catch(() => undefined);
        return result;
    }

    private async get(args: Args): Promise<CallToolResult> {
        const deadline = Date.now() + Math.min(MAX_WAIT_SEC, Number(args.waitSeconds) || 0) * 1000;
        const { result, answer } = await this.hosted("get_video", args);
        const { video, joinOnComputer } = answer;
        if (!args.id || !video) return result;
        if (joinOnComputer) {
            if (await this.reportAgain(video.id)) return this.get({ ...args, waitSeconds: 0 });
            // Asked for by the user's assistant, so one that failed here before is tried again.
            const { job, problem } = await this.join(video.id, joinOnComputer);
            if (!job) return this.answer(answer, { problem, next: `${problem} Then call get_video again.` });
            const now = await this.deps.jobs.get(job.id, Math.max(0, (deadline - Date.now()) / 1000));
            if (now.status === "queued" || now.status === "running") {
                return this.answer(answer, { joinOnComputer: undefined, joining: { progress: now.progress }, next: `All parts are made. This computer is joining them now: call get_video with this id and waitSeconds ${MAX_WAIT_SEC} until status is "done".` });
            }
            if (now.status !== "succeeded") {
                const own = joinOnComputer.ownShots.length > 0;
                return this.answer(answer, {
                    joinOnComputer: undefined, problem: now.error ?? "Joining was stopped.",
                    next: `This computer couldn't join it. ${own ? "Fix what problem says, then call get_video again: only this computer has the user's files." : "The server does it in a few minutes; call get_video again. Or fix what problem says and call it now."}`,
                });
            }
            await this.reported.get(video.id);
            return this.get({ ...args, waitSeconds: 0 });
        }
        if (video.status !== "done" || !video.onUsersComputer) return result;
        const { joined } = await this.note(video.id);
        const file = joined && await stat(joined.path).catch(() => null);
        if (!joined || !file) return this.answer(answer, { next: `Its file isn't on this computer (any more). It is on the one that made it, or make it again here, free, with render_local_story and storyId "${String(video.storyId)}".` });
        const { onUsersComputer: _here, ...rest } = video;
        return this.answer(answer, {
            video: { ...rest, file: joined },
            next: `Look at it with view_local_media (id "${joined.media}") before you hand it over. Fix what is wrong or in warnings with change_video, which costs only what changes. Then ${agentHandOver("both")} The video is its path; open_app with file "${joined.media}" plays it for them.${answer.nextEpisode ? " Then offer nextEpisode." : ""}`,
        });
    }

    // ── The user's files ──

    /** A shot whose video is on this computer, as the server is told of it: a file plays there, this long. */
    private async ownVideo(shot: Shot): Promise<{ shot: Shot; own: Omit<OwnShot, "shot"> | null }> {
        if (typeof shot.videoAssetId !== "string" || !LOCAL_ID.test(shot.videoAssetId)) return { shot, own: null };
        const item = await this.deps.library.get(shot.videoAssetId), { videoAssetId: _file, startSec, endSec, ...rest } = shot;
        if (item.kind === "image") throw new UserError(`"${item.name}" is a picture: give it as pictureAssetId.`);
        if (item.kind !== "video" || !item.usable || !item.durationSec) throw new UserError(`"${item.name}" isn't a video this computer can read.`);
        if (await this.deps.originals?.isOthers(item)) throw new UserError(`"${item.name}" was studied as someone else's video, so it can't play in a new one. Have the shot made instead, or use the user's own files. If the video is the user's, call study_video with it and whose "mine".`);
        const from = startSec ?? 0, to = Math.min(endSec ?? item.durationSec, item.durationSec);
        if (to - from < 0.5) throw new UserError(`"${item.name}" is ${item.durationSec} s long: choose a part inside it with startSec and endSec.`);
        return {
            shot: { ...rest, videoOnComputer: true, durationSec: Math.min(30, Math.max(1, Math.round((to - from) * 10) / 10)) },
            own: { media: item.id, ...(from > 0 ? { startSec: from } : {}), ...(to < item.durationSec ? { endSec: to } : {}) },
        };
    }

    /** Replaces the photos and sounds of this computer that the account needs by their copies there. */
    private async send(args: Args): Promise<{ value: Args; uploaded: string[] }> {
        const uploaded: string[] = [], ids = new Set<string>();
        const look = (value: unknown, sent: boolean): void => {
            if (typeof value === "string") { if (sent && LOCAL_ID.test(value)) ids.add(value); }
            else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) look(item, Array.isArray(value) ? sent : SENT.has(key));
        };
        look(args, false);
        if (ids.size) await this.deps.originals?.refusePictures(await Promise.all([...ids].map((id) => this.deps.library.get(id))));
        const walk = async (value: unknown, sent: boolean): Promise<unknown> => {
            if (typeof value === "string") return sent && LOCAL_ID.test(value) ? this.upload(await this.deps.library.get(value), uploaded) : value;
            if (Array.isArray(value)) { const list: unknown[] = []; for (const item of value) list.push(await walk(item, sent)); return list; }
            if (!value || typeof value !== "object") return value;
            const entries: [string, unknown][] = [];
            for (const [key, item] of Object.entries(value)) entries.push([key, await walk(item, SENT.has(key))]);
            return Object.fromEntries(entries);
        };
        return { value: await walk(args, false) as Args, uploaded };
    }

    private async upload(item: LocalMedia, uploaded: string[]): Promise<string> {
        const { cloud } = this.deps, key = `${item.id}:${item.bytes}:${item.modifiedMs}`;
        // One that came from the account, or was sent a moment ago, is there already, unless the user deleted it.
        const known = this.sent.get(key) ?? (item.owned ? item.assetId : undefined);
        if (known && await cloud.asset(known).then(() => true, () => false)) return known;
        if (item.kind !== "image" && item.kind !== "audio") throw new UserError(`"${item.name}" isn't a picture or a sound. A video goes in a shot's videoAssetId.`);
        if (item.bytes > 20 * 1024 ** 2) throw new UserError(`"${item.name}" is larger than 20 MB, the most the account takes.`);
        const { id } = await cloud.upload(item.path, item.contentType);
        this.sent.set(key, id);
        uploaded.push(item.name);
        return id;
    }

    private told = (uploaded: string[]): Args => uploaded.length
        ? { uploaded, uploadedNote: "These files were sent to the user's account, because the AI works from them. Tell the user; delete_asset removes them again." } : {};

    // ── Joining ──

    /** Follows a video in the background until it is finished or needs the user, and joins it when its parts are there. */
    private follow(id: string): void {
        if (this.following.has(id) || this.ended.aborted) return;
        const run = async () => {
            for (let failures = 0; failures < 60 && !this.ended.aborted;) {
                const answer = await this.hosted("get_video", { id, waitSeconds: MAX_WAIT_SEC }).then(({ answer: got }) => got, () => null);
                if (this.ended.aborted) return;
                if (!answer) { failures++; await this.pause(this.timing.retryMs); continue; }
                failures = 0;
                if (answer.joinOnComputer) {
                    if (await this.reportAgain(id)) break;
                    const { job } = await this.join(id, answer.joinOnComputer);
                    if (job && (await this.deps.jobs.finished(job.id)).status === "succeeded") { await this.reported.get(id); break; }
                    // Without files of its own the server does it now; with them, the assistant is told when it asks.
                    if (answer.joinOnComputer.ownShots.length || !(await this.note(id)).following) break;
                    await this.pause(this.timing.retryMs);
                    continue;
                }
                if (answer.video?.status !== "running") break;
            }
            if (this.ended.aborted) return;
            const note = await this.note(id);
            if (note.following) await this.save({ ...note, following: false });
        };
        this.following.set(id, run().catch((error: unknown) => console.error("[fantasmai] following a video broke", error)).finally(() => this.following.delete(id)));
    }

    /** Resolved once the server knows that the video was joined here. */
    private readonly reported = new Map<string, Promise<void>>();

    private readonly beginning = new Map<string, ReturnType<AccountVideos["beginJoin"]>>();

    /** Joins a video here, once at a time: the follower and an assistant that asks may both want to at the same moment. */
    private join(id: string, what: NonNullable<Answer["joinOnComputer"]>): ReturnType<AccountVideos["beginJoin"]> {
        const begun = this.beginning.get(id) ?? this.beginJoin(id, what).finally(() => this.beginning.delete(id));
        this.beginning.set(id, begun);
        return begun;
    }

    /** The lock is for two assistants that each run this app. */
    private async beginJoin(id: string, { storyId, ownShots }: NonNullable<Answer["joinOnComputer"]>): Promise<{ job?: LocalJob; problem?: string }> {
        const running = this.joining.get(id);
        if (running) return { job: running };
        const { own } = await this.note(id);
        const missing = ownShots.filter(({ shotId }) => !own[shotId]).map(({ shot }) => shot);
        if (missing.length) return { problem: `Shot ${missing.join(", ")} plays a file that was given on another computer. Join it there, or give it here with change_video (videoAssetId).` };
        if (!await this.lock(id)) return { problem: "Another assistant's Fantasmai app on this computer is joining it now." };
        try {
            const again = this.joining.get(id);
            if (again) return { job: again };
            const { job } = await this.deps.renderStory({ storyId, shotClips: ownShots.map(({ shotId }) => { const { shot: _number, ...clip } = own[shotId]!; return { shotId, ...clip }; }) });
            this.joining.set(id, job);
            const beat = () => {
                void utimes(this.file(id, "lock"), new Date(), new Date()).catch(() => undefined);
                void this.hosted("start_video", { id, joiningOnComputer: true }).catch(() => undefined);
            };
            beat();
            const timer = setInterval(beat, this.timing.heartbeatMs);
            this.reported.set(id, this.deps.jobs.finished(job.id).then(async (done) => {
                clearInterval(timer);
                if (done.status === "succeeded") await this.report(id, done.result as { media?: string; path: string; durationSec: number; attribution?: string[] });
            }).catch((error: unknown) => console.error("[fantasmai] a joined video couldn't be reported", error)).finally(async () => {
                this.joining.delete(id);
                await this.unlock(id);
            }));
            return { job };
        } catch (error) {
            await this.unlock(id);
            if (error instanceof UserError) return { problem: error.message };
            throw error;
        }
    }

    private async report(id: string, { media, path, durationSec, attribution }: { media?: string; path: string; durationSec: number; attribution?: string[] }): Promise<void> {
        await this.save({ ...await this.note(id), joined: { media, path, durationSec, ...(attribution?.length ? { attribution } : {}) } });
        for (let attempt = 0; attempt < 3 && !this.ended.aborted; attempt++) {
            try { return void await this.hosted("stop_video", { id, joinedOnComputerSec: durationSec }); } catch { await this.pause(this.timing.retryMs); }
        }
    }

    /** It was joined here, but the server didn't hear of it: tells it now. False when there is nothing to tell. */
    private async reportAgain(id: string): Promise<boolean> {
        const { joined } = await this.note(id);
        if (this.joining.has(id) || !joined?.path || !await stat(joined.path).catch(() => null)) return false;
        return this.hosted("stop_video", { id, joinedOnComputerSec: joined.durationSec }).then(({ answer }) => answer.video?.status === "done", () => false);
    }

    private async lock(id: string): Promise<boolean> {
        await mkdir(this.folder, { recursive: true });
        const path = this.file(id, "lock");
        const held = await stat(path).catch(() => null);
        if (held && Date.now() - held.mtimeMs > LOCK_MS) await rm(path, { force: true });
        return open(path, "wx").then(async (handle) => { await handle.close(); return true; }, () => false);
    }

    private unlock(id: string): Promise<void> {
        return rm(this.file(id, "lock"), { force: true });
    }

    private pause(ms: number): Promise<void> {
        return new Promise((resolve) => {
            const end = () => { clearTimeout(timer); this.ended.removeEventListener("abort", end); resolve(); };
            const timer = setTimeout(end, ms);
            this.ended.addEventListener("abort", end);
        });
    }
}
