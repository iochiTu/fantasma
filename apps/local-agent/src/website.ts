import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, open, rm, stat } from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { REFERENCE_TYPES, THIS_COMPUTER_LIMITS, THIS_COMPUTER_VERSION, localJobRequestSchema, type LocalError, type LocalJobState, type LocalModel, type LocalStatus } from "@fantasmai/contracts";
import { AiClips, AiPictures, needsOf, type Picture } from "./ai-clips";
import { Comfy } from "./comfy";
import { IMAGE_MODELS, LOCAL_IMAGE_MODELS, MAX_LOCAL_REFERENCES, type LocalImageModel } from "./image-models";
import type { LocalJob, LocalJobs } from "./jobs";
import { UserError } from "./library";
import { webAppAddress } from "./open-app";
import type { Computer } from "./performance";
import { sniffMedia } from "./sniff";
import { LOCAL_VIDEO_MODELS, VIDEO_MODELS, filesGb, type LocalVideoModel } from "./video-models";

/**
 * "This computer" for the web app (contracts `this-computer.ts`): a server on 127.0.0.1 that makes pictures and clips in
 * the user's ComfyUI. It answers only pages of our own web app: any site can send requests to this address, so the
 * browser's `Origin` decides, and the `Host` must be this address itself, or another site could take its name.
 */

const isImageModel = (model: string): model is LocalImageModel => LOCAL_IMAGE_MODELS.includes(model as LocalImageModel);
const isVideoModel = (model: string): model is LocalVideoModel => LOCAL_VIDEO_MODELS.includes(model as LocalVideoModel);
/** "720p" for 1280x704: its sides are cut to what the model's blocks allow. */
const linesOf = ([width, height]: [number, number]) => { const side = Math.min(width, height); return `${side === 704 ? 720 : side}p`; };
/** The names of a clip model's two sizes. */
const resolutionsOf = (model: LocalVideoModel) => ({ full: linesOf(VIDEO_MODELS[model].sizes.full["16:9"]), draft: linesOf(VIDEO_MODELS[model].sizes.draft["16:9"]) });
/** Files the web app never fetched or deleted; the oldest go first. */
const KEEP_FILES = 60;
const STATUS: Record<LocalError, number> = { not_ready: 409, bad_request: 400, bad_picture: 415, too_long: 413, unknown_job: 404, not_finished: 409, failed: 500 };

class Refused extends Error {
    constructor(readonly code: LocalError, message?: string) { super(message ?? code); }
}

type Kept = { path: string; contentType: string };
type Deps = { computer: Computer; jobs: LocalJobs; /** The web app's addresses. */ origins: string[]; find?: () => Promise<Comfy | undefined> };

async function readJson(request: IncomingMessage): Promise<unknown> {
    const parts: Buffer[] = [];
    let bytes = 0;
    for await (const part of request) {
        if ((bytes += (part as Buffer).length) > 64 * 1024) throw new Refused("too_long");
        parts.push(part as Buffer);
    }
    try { return JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { throw new Refused("bad_request"); }
}

export class Website {
    private readonly uploads = new Map<string, Kept>();
    private readonly results = new Map<string, Kept>();
    private folder: Promise<string> | undefined;
    private readonly pictures: AiPictures;
    private readonly clips: AiClips;
    private readonly find: () => Promise<Comfy | undefined>;

    constructor(private readonly deps: Deps) {
        this.find = deps.find ?? (() => Comfy.find());
        const save = async (_name: string, make: (path: string) => Promise<unknown>) => {
            const path = await this.newPath();
            try { await make(path); } catch (error) { await rm(path, { force: true }); throw error; }
            return { id: path };
        };
        this.pictures = new AiPictures({ computer: deps.computer, save, find: this.find });
        this.clips = new AiClips({ computer: deps.computer, save, find: this.find });
    }

    private async newPath() {
        return join(await (this.folder ??= mkdtemp(join(tmpdir(), "fantasmai-website-"))), randomBytes(12).toString("hex"));
    }

    private keep(files: Map<string, Kept>, id: string, file: Kept) {
        files.set(id, file);
        for (const [old, { path }] of files) {
            if (files.size <= KEEP_FILES) break;
            files.delete(old);
            void rm(path, { force: true });
        }
    }

    /** Everything it kept, when the app closes. */
    async clear() {
        const folder = await this.folder?.catch(() => undefined);
        if (folder) await rm(folder, { recursive: true, force: true });
    }

    async status(): Promise<LocalStatus> {
        const { computer } = this.deps, [{ computer: { graphics }, services }, comfy] = await Promise.all([computer.advice(), this.find()]);
        const works = (options: { choice: string; works: LocalModel["works"] }[], model: string) => options.find(({ choice }) => choice === model)?.works ?? "no";
        const models = await Promise.all([
            ...LOCAL_IMAGE_MODELS.map(async (id): Promise<LocalModel> => {
                const spec = IMAGE_MODELS[id], needs = await needsOf(spec, comfy), tookSec = await computer.took(id);
                return {
                    id, name: spec.name, kind: "image", works: works(services.aiPictures.options, id), template: spec.template, gb: filesGb(spec.files), aspectRatios: ["16:9", "9:16", "1:1"], references: MAX_LOCAL_REFERENCES,
                    ...(needs ? { needs } : {}), ...(tookSec ? { tookSec } : {}),
                };
            }),
            ...LOCAL_VIDEO_MODELS.map(async (id): Promise<LocalModel> => {
                const spec = VIDEO_MODELS[id], needs = await computer.accepted(id) ? await needsOf(spec, comfy) : { what: "licence" as const }, tookSec = await computer.took(id);
                const well = works(services.aiClips.options, id), { full, draft } = resolutionsOf(id);
                return {
                    id, name: spec.name, kind: "video", works: well, resolutions: well === "well" ? [full, draft] : [draft, full], template: spec.template, gb: filesGb(spec.files), aspectRatios: ["16:9", "9:16", "1:1"], references: spec.lastFrame ? 2 : 1,
                    leastSec: spec.leastSec, mostSec: spec.mostSec, sound: spec.sound,
                    ...(needs ? { needs } : {}), ...(tookSec ? { tookSec } : {}), ...(spec.notInRegions && spec.licenceUrl ? { licence: { url: spec.licenceUrl, notIn: spec.notInRegions } } : {}), ...(spec.credit ? { credit: spec.credit } : {}),
                };
            }),
        ]);
        return { app: "fantasmai-local", version: THIS_COMPUTER_VERSION, ...(graphics ? { graphics: { name: graphics.name, memoryGb: graphics.memoryGb } } : {}), comfyui: Boolean(comfy), models };
    }

    private async upload(request: IncomingMessage) {
        const path = await this.newPath();
        let bytes = 0;
        try {
            await pipeline(request, async function* (parts: AsyncIterable<Buffer>) {
                for await (const part of parts) {
                    if ((bytes += part.length) > THIS_COMPUTER_LIMITS.referenceBytes) throw new Refused("too_long");
                    yield part;
                }
            }, createWriteStream(path));
            const type = (await this.typeOf(path)).contentType;
            if (!(REFERENCE_TYPES as readonly string[]).includes(type)) throw new Refused("bad_picture");
            const id = randomBytes(12).toString("hex");
            this.keep(this.uploads, id, { path, contentType: type });
            return { id };
        } catch (error) {
            await rm(path, { force: true });
            throw error;
        }
    }

    private async typeOf(path: string) {
        const file = await open(path);
        try {
            const { buffer, bytesRead } = await file.read(Buffer.alloc(512), 0, 512, 0);
            return sniffMedia(buffer.subarray(0, bytesRead)) ?? { contentType: "application/octet-stream" };
        } finally { await file.close(); }
    }

    private async start(body: unknown): Promise<LocalJobState> {
        const parsed = localJobRequestSchema.safeParse(body);
        if (!parsed.success) throw new Refused("bad_request", parsed.error.issues[0]?.message);
        const { model, prompt, aspectRatio, references: ids, seconds, resolution, sound } = parsed.data, name = prompt.slice(0, 60);
        const references = ids.map((id): Picture => {
            const file = this.uploads.get(id);
            if (!file) throw new Refused("bad_picture", "A picture is no longer here. Send it again.");
            return file;
        });
        const comfy = await this.find();
        const work = async (make: Promise<{ id: string }>) => {
            const { id: path, ...made } = await make;
            return { ...made, path, contentType: (await this.typeOf(path)).contentType };
        };
        let job: LocalJob;
        if (isImageModel(model)) {
            if (!comfy || await needsOf(IMAGE_MODELS[model], comfy)) throw new Refused("not_ready");
            job = this.deps.jobs.start("picture", name, (signal, onProgress) => work(this.pictures.make({ model, comfy }, { prompt, references, aspectRatio, name }, { signal, onProgress })));
        } else if (isVideoModel(model)) {
            if (!comfy || !await this.deps.computer.accepted(model) || await needsOf(VIDEO_MODELS[model], comfy)) throw new Refused("not_ready");
            const [image, lastImage] = references, sizes = resolutionsOf(model), size = resolution === sizes.full ? "full" as const : resolution === sizes.draft ? "draft" as const : undefined;
            const request = { prompt, image, lastImage, aspectRatio, seconds, size, sound, name };
            if (references.length > 2) throw new Refused("bad_request", "A clip takes its first and its last picture.");
            try { this.clips.check(model, request); } catch (error) { throw error instanceof UserError ? new Refused("bad_request", error.message) : error; }
            job = this.deps.jobs.start("clip", name, (signal, onProgress) => work(this.clips.make({ model, comfy }, request, { signal, onProgress })));
        } else throw new Refused("bad_request", "This model isn't known here.");
        void this.deps.jobs.finished(job.id).then(({ status, result }) => {
            if (status === "succeeded" && result) this.keep(this.results, job.id, { path: String(result.path), contentType: String(result.contentType) });
        });
        return this.state(job);
    }

    /** Never the file's path. */
    private state({ id, status, progress, error, result }: LocalJob): LocalJobState {
        return { id, status, progress, ...(error ? { error } : {}), ...(result ? { contentType: String(result.contentType) } : {}) };
    }

    private async job(id: string, waitSec = 0): Promise<LocalJob> {
        try { return await this.deps.jobs.get(id, waitSec); } catch { throw new Refused("unknown_job"); }
    }

    private async remove(id: string): Promise<LocalJobState> {
        await this.job(id);
        const job = await this.deps.jobs.cancel(id), path = this.results.get(id)?.path ?? job.result?.path;
        this.results.delete(id);
        if (typeof path === "string") await rm(path, { force: true });
        return this.state(job);
    }

    private async send(id: string, response: ServerResponse) {
        const { status, result } = await this.job(id);
        if (status !== "succeeded" || !result) throw new Refused("not_finished");
        const path = String(result.path), size = await stat(path).then((file) => file.size, () => { throw new Refused("unknown_job"); });
        response.writeHead(200, { "Content-Type": String(result.contentType), "Content-Length": size });
        await pipeline(createReadStream(path), response);
    }

    private async answer(request: IncomingMessage, response: ServerResponse, url: URL) {
        const json = (value: unknown, status = 200) => { response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value)); };
        const { method } = request, [, , what, id, part] = url.pathname.split("/");
        if (url.pathname === "/v1/status" && method === "GET") return json(await this.status());
        if (url.pathname === "/v1/pictures" && method === "POST") return json(await this.upload(request), 201);
        if (url.pathname === "/v1/jobs" && method === "POST") return json(await this.start(await readJson(request)), 201);
        if (what === "licences" && id && !part && method === "POST") {
            if (!isVideoModel(id)) throw new Refused("bad_request");
            await this.deps.computer.accept(id);
            return json(await this.status());
        }
        if (what === "jobs" && id) {
            const wait = Math.min(THIS_COMPUTER_LIMITS.waitSec, Math.max(0, Number(url.searchParams.get("wait")) || 0));
            if (!part && method === "GET") return json(this.state(await this.job(id, wait)));
            if (!part && method === "DELETE") return json(await this.remove(id));
            if (part === "file" && method === "GET") return this.send(id, response);
        }
        return json({ error: "bad_request" satisfies LocalError }, 404);
    }

    /** Resolves once it listens; `port` 0 takes any free one (tests). */
    async listen(port: number): Promise<{ port: number; close(): Promise<void> }> {
        const { origins } = this.deps;
        const server = http.createServer((request, response) => void (async () => {
            const { port: own } = server.address() as { port: number }, { host, origin } = request.headers;
            response.setHeader("Vary", "Origin");
            response.setHeader("Cache-Control", "no-store");
            response.setHeader("X-Content-Type-Options", "nosniff");
            if (host !== `127.0.0.1:${own}` && host !== `localhost:${own}`) return void response.writeHead(403).end();
            // Someone who opens the address itself.
            if (!origin && request.method === "GET" && request.url === "/") return void response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end("Fantasmai is running on this computer. Go back to the web app.\n");
            if (!origin || !origins.includes(origin)) return void response.writeHead(403).end();
            response.setHeader("Access-Control-Allow-Origin", origin);
            if (request.method === "OPTIONS") {
                return void response.writeHead(204, {
                    "Access-Control-Allow-Methods": "GET, POST, DELETE", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "600",
                    ...(request.headers["access-control-request-private-network"] ? { "Access-Control-Allow-Private-Network": "true" } : {}),
                }).end();
            }
            await this.answer(request, response, new URL(request.url ?? "/", "http://127.0.0.1"));
        })().catch((error: unknown) => {
            if (!(error instanceof Refused)) console.error("[fantasmai]", error);
            if (response.headersSent) return void response.destroy();
            // The rest of an upload that was refused isn't read.
            response.writeHead(error instanceof Refused ? STATUS[error.code] : 500, { "Content-Type": "application/json", Connection: "close" })
                .end(JSON.stringify(error instanceof Refused ? { error: error.code, ...(error.message !== error.code ? { message: error.message } : {}) } : { error: "failed" satisfies LocalError }));
        }));
        await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
        return {
            port: (server.address() as { port: number }).port,
            close: async () => { server.close(); server.closeAllConnections(); await this.clear(); },
        };
    }
}

/** The addresses of our web app it answers: the one it was built for, or named by the user. */
export function websiteOrigins(given: (string | undefined)[]): string[] {
    const origins = [...new Set(given.flatMap((value) => webAppAddress(value) ?? []))];
    if (!origins.length) throw new UserError("The web app's address isn't known here. Copy the whole command from the web app: Settings, This computer.");
    return origins;
}
