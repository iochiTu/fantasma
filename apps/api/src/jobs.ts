import { randomUUID } from "node:crypto";
import {
    BROWSER_RENDER_PROVIDER, RENDER_LIMITS, RENDER_MODEL_ID, estimateCredits, fitsServer, generationRequestSchema, isFinishedStatus, renderAssetIds, renderCredits, renderDurationSec, serverRenderCredits,
    renderRequestSchema, requestAssetIds, requestIssues, type ApiErrorCode, type GenerationRequest, type JobKind, type RenderRequest,
} from "@fantasmai/contracts";
import { FLUX_SIZES, GatewayError, type FetchLike, type GenerationTask, type MediaInput, type ProviderAdapter, type ProviderHandle, type ProviderOutput } from "@fantasmai/model-gateway";
import { CONTENT_TYPE_EXTENSIONS, EXTENSION_CONTENT_TYPES, signFileUrl, type BlobStore } from "./blobs";
import type { Catalog, CatalogModel } from "./catalog";
import type { ApiConfig } from "./config";
import { DEVICE_WAIT_MS, type DeviceRenderJobs } from "./device-jobs";
import { ApiError } from "./errors";
import type { JobEvents } from "./events";
import type { PushService } from "./push";
import { decodeDataUri, imageDimensions, readUpTo, savePreview, toDataUri } from "./media";
import { RenderError, clipModerationFrameTimes, moderationFrameTimes, type Probe, type RenderedVideo, type Renderer } from "./render";
import type { AssetRow, JobRow, NewJob, Store, TakeTarget, TaskRow, UserRow } from "./store";

/** Checks prompts before any credits are held. */
export interface Moderator {
    checkMedia?(userId: string, bytes: Uint8Array, mime: string, apiKeyId?: string): Promise<void>;
    /** Classifies JPEG stills taken in order across one video (a generated clip or a finished render), in one request; blocked like checkMedia. */
    checkFrames?(userId: string, frames: Uint8Array[], apiKeyId?: string): Promise<void>;
    checkPrompt(prompt: string, userId?: string, apiKeyId?: string): Promise<{ allowed: boolean }>;
    /** Whether a script that follows someone else's video also takes a real person, a known character, a song or a logo; `what` names it. */
    checkCopying?(script: string, userId?: string, apiKeyId?: string): Promise<{ allowed: boolean; what?: string }>;
}

/** Stand-in until prompt moderation lands (PLAN.md §9, Phase 1). Providers still moderate on their side. */
export const allowAllModerator: Moderator = { checkPrompt: async () => ({ allowed: true }) };

/** After this long a job is failed and its credits returned, whatever the provider says. */
const DEADLINE_MS: Record<JobKind, number> = { image: 10 * 60_000, video: 30 * 60_000, audio: 10 * 60_000, render: 30 * 60_000 };
/**
 * A running render pushes its task's next time this far ahead, every RENDER_HEARTBEAT_MS. If the server
 * running it stops, the task falls due once that runs out and a server starts the render over.
 */
const RENDER_LEASE_MS = 30_000;
const RENDER_HEARTBEAT_MS = 5_000;
/** Errors a task may hit (submit, poll or download) before it fails for good. */
const MAX_ATTEMPTS = 5;
const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;

const backoffMs = (attempts: number) => Math.min(60_000, 2000 * 2 ** attempts);
/** Tries a provider gets at a task through errors that may pass (rate limits, 5xx, network) before it moves to the next route. */
const SAME_PROVIDER_TRIES = 2;
/** How often a task a provider is working on checks whether that provider is set up again (its key was removed). */
const GONE_PROVIDER_RECHECK_MS = 30_000;

/**
 * Whether a provider error moves a task to its model's next route (JobRunner.failOver), `tries` being the failed tries
 * on this provider so far, this one included: at once when our account there can't be used (key, balance), the model
 * isn't there or the provider refused the call outright; after SAME_PROVIDER_TRIES when the error may pass. Never for
 * moderation or input the provider refused: those are about the request, and another provider mustn't judge them again.
 */
export function movesToNextRoute(error: GatewayError, tries: number): boolean {
    switch (error.code) {
        case "MODERATION_BLOCKED":
        case "INVALID_INPUT": return false;
        case "PROVIDER_AUTH":
        case "PROVIDER_BALANCE":
        case "NOT_FOUND": return true;
        default: return !error.retryable || tries >= SAME_PROVIDER_TRIES;
    }
}

/** Errors that aren't the gateway's (a network failure in fetch, say) count as a provider failure that may pass. */
const asGatewayError = (error: unknown) => error instanceof GatewayError ? error : new GatewayError("PROVIDER_FAILED", (error as Error)?.message ?? String(error), { retryable: true });

/** What users see for a provider failure. Account problems on our side read as "model unavailable". */
export function apiCodeFor(error: GatewayError): ApiErrorCode {
    switch (error.code) {
        case "MODERATION_BLOCKED": return "MODERATION_BLOCKED";
        case "RATE_LIMITED": return "RATE_LIMITED";
        case "PROVIDER_AUTH":
        case "PROVIDER_BALANCE": return "MODEL_UNAVAILABLE";
        default: return "PROVIDER_FAILED";
    }
}

/** JSON with object keys sorted, so two equal requests compare equal whatever order their fields came in. */
function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
    if (value && typeof value === "object") {
        return `{${Object.keys(value).sort().filter((key) => (value as Record<string, unknown>)[key] !== undefined)
            .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
    }
    return JSON.stringify(value);
}

/** The job an Idempotency-Key already made, if it was made from this same request. */
function sameRequest(job: JobRow, request: GenerationRequest | RenderRequest): JobRow {
    if (canonical(job.request) !== canonical(request)) throw new ApiError("IDEMPOTENCY_KEY_REUSED");
    return job;
}

type JobDeps = {
    store: Store;
    catalog: Catalog;
    blobs: BlobStore;
    events: JobEvents;
    config: ApiConfig;
    now: () => number;
    /** Joins clips (FFmpeg); null when it isn't installed, and renders are refused. */
    renderer: Renderer | null;
};

type JobOptions = { apiKeyId?: string; productionId?: string; idempotencyKey?: string; storyTake?: { storyId: string; target: TakeTarget; targetId: string } };

/** What a refused credit hold is called to the user. */
export const HOLD_REFUSED = {
    insufficient_credits: "INSUFFICIENT_CREDITS", key_limit: "API_KEY_LIMIT_REACHED", video_limit: "VIDEO_LIMIT_REACHED", too_many_jobs: "RATE_LIMITED", too_many_requests: "RATE_LIMITED",
    idempotency_conflict: "IDEMPOTENCY_KEY_REUSED",
} as const satisfies Record<string, ApiErrorCode>;

/** The model id a video's last frame (JobService.lastFrame) is recorded under. */
export const LAST_FRAME_MODEL_ID = "last-frame";

/** Accepts generation requests: validate, moderate, price, hold credits, queue. */
export class JobService {
    constructor(private readonly deps: JobDeps & { moderator: Moderator; wake: () => void; devices: Pick<DeviceRenderJobs, "available"> }) {}

    /** Whether renders run at all (FFmpeg is installed). */
    get rendersAvailable(): boolean {
        return Boolean(this.deps.renderer);
    }

    /**
     * The last frame of one of the user's videos, saved as their image (made once per video, then reused), so a story's
     * next shot can start exactly where this one ends. Null without FFmpeg, or when the video can't be read.
     */
    async lastFrame(userId: string, videoAssetId: string): Promise<AssetRow | null> {
        const { store, blobs, renderer } = this.deps;
        if (!renderer?.lastFrame) return null;
        const earlier = await store.derivedAsset(userId, videoAssetId, LAST_FRAME_MODEL_ID);
        if (earlier) return earlier;
        const [video] = await store.assetsByIds(userId, [videoAssetId]);
        if (video?.kind !== "video") return null;
        const bytes = await blobs.read(video.storageKey);
        if (!bytes) return null;
        const frame = await renderer.lastFrame(bytes, video.contentType, AbortSignal.timeout(30_000)).catch(() => null);
        if (!frame) return null;
        const id = `a_${randomUUID()}`;
        const storageKey = `${userId}/${id}.jpg`;
        await this.deps.moderator.checkMedia?.(userId, frame.bytes, "image/jpeg");
        await blobs.put(storageKey, frame.bytes, "image/jpeg");
        const thumbnailKey = await savePreview(this.deps, storageKey, frame.bytes, "image/jpeg", AbortSignal.timeout(20_000));
        return store.createAsset({
            id, userId, kind: "image", contentType: "image/jpeg", storageKey, thumbnailKey, bytes: frame.bytes.length, width: frame.width, height: frame.height,
            source: "generated", prompt: video.prompt, modelId: LAST_FRAME_MODEL_ID, parentAssetIds: [video.id],
        });
    }

    /**
     * apiKeyId: the key the request came with, which is charged and capped. idempotencyKey: a retry with the
     * same key and the same request returns the job the first call made; with a different request it fails.
     */
    async create(user: UserRow, input: unknown, options: JobOptions = {}): Promise<{ job: JobRow; takeId?: string; existing: boolean }> {
        const { store, catalog, moderator } = this.deps;
        const { idempotencyKey } = options;
        const request = generationRequestSchema.parse(input);
        if (idempotencyKey) {
            const earlier = await store.jobByIdempotencyKey(user.id, idempotencyKey);
            if (earlier) {
                const takeId = options.storyTake ? await store.storyTakeForJob(earlier.id) : undefined;
                return { job: sameRequest(earlier, request), takeId, existing: true };
            }
        }
        await catalog.refresh();
        const model = catalog.get(request.modelId);
        if (!model?.enabled || model.kind !== request.kind) throw new ApiError("MODEL_UNAVAILABLE");

        const issues = requestIssues(model, request);
        if (Object.keys(issues).length) throw new ApiError("VALIDATION_FAILED", issues);
        await this.checkInputAssets(user, request);

        const credits = estimateCredits(model, request);
        if (credits === null) throw new ApiError("MODEL_UNAVAILABLE");
        // Verify balance, concurrency, and API key cap before calling external prompt moderation.
        await this.precheck(user, credits, options.apiKeyId);

        // A speech request's "prompt" is the words it reads.
        const prompt = request.kind === "audio" ? request.text : request.prompt;
        if (!(await moderator.checkPrompt(prompt, user.id, options.apiKeyId)).allowed) throw new ApiError("MODERATION_BLOCKED");

        const outputs = request.kind === "image" ? request.count : 1;
        return this.queue(user, {
            kind: request.kind,
            modelId: model.id,
            provider: model.provider,
            prompt,
            request,
            parentAssetIds: requestAssetIds(request),
            heldCredits: credits,
            taskCredits: Array.from({ length: outputs }, () => credits / outputs),
        }, options);
    }

    /**
     * Accepts a render: the clips must be the user's videos or images (stills), the voice lines and music their audio; the captions and title
     * are moderated like a prompt. A render the user's web app makes costs renderCredits (one per started 10 s of
     * output), one our server makes serverRenderCredits (twice that). An `auto` render given to a web app holds the server's
     * price, since it goes to the server if no tab makes it, and charges the web app's when a tab does (DeviceRenderJobs).
     *
     * `renderOn` decides who makes it: FFmpeg here, or the user's own open web app (device-jobs.ts), which needs no FFmpeg.
     * An agent's render, a story's included, goes to a connected web app by itself; the user's own session's only when asked.
     * One larger than SERVER_RENDER_LIMITS is made by a web app or not at all.
     */
    async createRender(user: UserRow, input: unknown, options: JobOptions = {}): Promise<{ job: JobRow; takeId?: string; existing: boolean }> {
        const { store, moderator, renderer } = this.deps;
        const request = renderRequestSchema.parse(input);
        if (options.idempotencyKey) {
            const earlier = await store.jobByIdempotencyKey(user.id, options.idempotencyKey);
            if (earlier) {
                const takeId = options.storyTake ? await store.storyTakeForJob(earlier.id) : undefined;
                // A large one was noted as the web app's when it was accepted.
                const forDevice = "renderOn" in earlier.request && earlier.request.renderOn === "device" && request.renderOn !== "server";
                return { job: sameRequest(earlier, forDevice ? { ...request, renderOn: "device" } : request), takeId, existing: true };
            }
        }
        const place = request.renderOn ?? (options.apiKeyId ? "auto" : "server");
        const found = new Map((await store.assetsByIds(user.id, renderAssetIds(request))).map((asset) => [asset.id, asset]));
        const durationSec = renderDurationSec(request, new Map([...found].map(([id, asset]) => [id, asset.durationSec])));
        // Too large for our server: only a web app may make it, and it waits for one.
        const large = durationSec !== null && !fitsServer({ durationSec, clips: request.clips.length, captions: request.captions.length });
        const onDevice = place === "device" || (place === "auto" && await this.deps.devices.available(user.id, request.resolution));
        if (!onDevice && !large && !renderer) throw new ApiError("MODEL_UNAVAILABLE", { renderOn: ["no_renderer"] });

        const fields: Record<string, string[]> = {};
        const add = (field: string, issue: string) => (fields[field] ??= []).push(issue);
        request.clips.forEach((clip, index) => {
            const asset = found.get(clip.assetId);
            if (!asset) add(`clips.${index}.assetId`, "not_found");
            else if (asset.kind === "image") {
                // A still: shown for durationSec, never trimmed.
                if (clip.durationSec === undefined) add(`clips.${index}.durationSec`, "required");
                if (clip.startSec !== undefined || clip.endSec !== undefined) add(`clips.${index}.startSec`, "not_for_images");
            } else if (asset.kind !== "video") add(`clips.${index}.assetId`, "not_video");
            else if (clip.durationSec !== undefined || clip.motion !== undefined) add(`clips.${index}.durationSec`, "only_for_images");
            else if (!asset.durationSec) add(`clips.${index}.assetId`, "no_duration");
            else if ((clip.startSec ?? 0) >= asset.durationSec) add(`clips.${index}.startSec`, "out_of_range");
            if (clip.voiceAssetId) {
                const voice = found.get(clip.voiceAssetId);
                if (!voice) add(`clips.${index}.voiceAssetId`, "not_found");
                else if (voice.kind !== "audio") add(`clips.${index}.voiceAssetId`, "not_audio");
            }
        });
        request.audioCues?.forEach((cue, index) => {
            const asset = found.get(cue.assetId);
            if (!asset) add(`audioCues.${index}.assetId`, "not_found");
            else if (asset.kind !== "audio") add(`audioCues.${index}.assetId`, "not_audio");
        });
        if (request.music) {
            const asset = found.get(request.music.assetId);
            if (!asset) add("music.assetId", "not_found");
            else if (asset.kind !== "audio") add("music.assetId", "not_audio");
        }
        if (request.logoAssetId && found.get(request.logoAssetId)?.kind !== "image") add("logoAssetId", found.has(request.logoAssetId) ? "not_an_image" : "not_found");
        // A story is made without them instead (JobRunner.render), carried by its voice lines.
        if (request.captions.length && !onDevice && !renderer?.captions && !options.storyTake) add("captions", "unsupported");
        if (durationSec !== null && durationSec > RENDER_LIMITS.maxDurationSec) add("clips", "too_long");
        else if (large && !onDevice) add("clips", "needs_computer");
        if (Object.keys(fields).length || durationSec === null) throw new ApiError("VALIDATION_FAILED", fields);

        const deviceOnly = onDevice && (place === "device" || large);
        const credits = onDevice ? renderCredits(durationSec) : serverRenderCredits(durationSec);
        const held = deviceOnly || !onDevice ? credits : serverRenderCredits(durationSec);
        await this.precheck(user, held, options.apiKeyId);

        const text = [request.title, request.watermark, ...request.captions.map((cue) => cue.text)].filter(Boolean).join("\n");
        if (text && !(await moderator.checkPrompt(text, user.id, options.apiKeyId)).allowed) throw new ApiError("MODERATION_BLOCKED");

        return this.queue(user, {
            kind: "render",
            modelId: RENDER_MODEL_ID,
            provider: onDevice ? BROWSER_RENDER_PROVIDER : RENDER_MODEL_ID,
            prompt: request.title,
            request: deviceOnly ? { ...request, renderOn: "device" } : request,
            parentAssetIds: renderAssetIds(request),
            heldCredits: held,
            taskCredits: [credits],
        }, options, deviceOnly ? DEVICE_WAIT_MS : undefined);
    }

    /** The user stops their own job, within their daily limit of canceled videos. */
    async cancel(jobId: string, userId: string): Promise<JobRow | undefined> {
        return this.stop(jobId, userId, { maxVideoCancelsPerDay: this.deps.config.maxVideoCancelsPerDay });
    }

    /** Stops a job, whoever decided it (staff, or the account is going away), and tells its providers, best effort: they bill us for what they finish. */
    async stop(jobId: string, userId: string, limits: { maxVideoCancelsPerDay?: number } = {}): Promise<JobRow | undefined> {
        const { store, catalog, events } = this.deps;
        const result = await store.cancelJobWithTasks(jobId, userId, limits);
        if (!result) return undefined;
        events.publish(userId, result.job.id);
        for (const task of result.canceledTasks) {
            if (!task.handle) continue;
            const adapter = catalog.adapter(task.provider);
            if (adapter?.cancel) void adapter.cancel(task.handle).catch(() => undefined);
        }
        return result.job;
    }

    private async precheck(user: UserRow, credits: number, apiKeyId?: string) {
        const check = await this.deps.store.canQueueJob(user.id, { credits, maxActiveJobs: this.deps.config.maxActiveJobsPerUser, apiKeyId });
        if (!check.ok) throw new ApiError(HOLD_REFUSED[check.reason]);
    }

    /** Holds the credits and saves the job and its tasks, then wakes the runner. */
    private async queue(user: UserRow, job: Omit<NewJob, "userId" | "deadlineAt" | "maxActiveJobs" | "apiKeyId" | "productionId" | "idempotencyKey" | "storyTake">, { apiKeyId, productionId, idempotencyKey, storyTake }: JobOptions, deadlineMs = DEADLINE_MS[job.kind]) {
        const { store, config, now } = this.deps;
        const result = await store.createJob({
            ...job,
            userId: user.id,
            deadlineAt: now() + deadlineMs,
            maxActiveJobs: config.maxActiveJobsPerUser,
            apiKeyId,
            productionId,
            idempotencyKey,
            storyTake,
        });
        if (!result.ok) throw new ApiError(HOLD_REFUSED[result.reason]);
        if (result.existing) return { job: sameRequest(result.job, job.request), takeId: result.takeId, existing: true };
        this.deps.events.publish(user.id, result.job.id);
        this.deps.wake();
        return { job: result.job, takeId: result.takeId, existing: false };
    }

    /** Every referenced asset must be the user's own image. */
    private async checkInputAssets(user: UserRow, request: GenerationRequest) {
        if (request.kind === "audio") return;
        const ids = requestAssetIds(request);
        if (!ids.length) return;
        const found = new Map((await this.deps.store.assetsByIds(user.id, ids)).map((asset) => [asset.id, asset]));
        const fields: Record<string, string[]> = {};
        const check = (field: string, id: string | undefined) => {
            if (!id) return;
            const asset = found.get(id);
            const issue = !asset ? "not_found" : asset.kind !== "image" ? "not_image" : null;
            if (issue && !fields[field]?.includes(issue)) (fields[field] ??= []).push(issue);
        };
        if (request.kind === "video") {
            check("firstFrameAssetId", request.firstFrameAssetId);
            check("lastFrameAssetId", request.lastFrameAssetId);
        }
        for (const id of request.referenceAssetIds) check("referenceAssetIds", id);
        if (Object.keys(fields).length) throw new ApiError("VALIDATION_FAILED", fields);
    }
}

/** A pass reads every running batch's story, so it isn't made on every step: a finished job advances its batch at once anyway. */
const BATCH_PASS_MS = 3000;

/**
 * Moves jobs forward: submits queued tasks (within each provider's concurrency limit), polls running
 * ones, copies finished outputs into storage, and settles credits. All state is in the database, so a
 * restarted API picks up where it stopped. Replaced by a durable job engine (Inngest or Trigger.dev)
 * once the Story pipeline needs fan-out and approval steps (PLAN.md §3).
 */
export class JobRunner {
    lastPassAt?: number;
    private timer?: NodeJS.Timeout;
    private intervalMs = 500;
    private idleDelayMs = 500;
    private stopped = false;
    private current: Promise<void> | null = null;
    private again = false;
    /** Non-render provider tasks currently executing in the background (submit / sync run / poll / download). */
    private readonly inFlight = new Map<string, Promise<void>>();
    /** Renders running on this server, by task id. */
    private readonly renders = new Map<string, { jobId: string; controller: AbortController; done: Promise<void> }>();
    private batchHook?: () => Promise<void>;
    private nextBatchPass = 0;

    constructor(private readonly deps: JobDeps & { moderator?: Moderator; fetch: FetchLike; log: Pick<Console, "info" | "error">; push?: Pick<PushService, "jobFinished" | "checkReceipts">; devices: Pick<DeviceRenderJobs, "watch"> }) {
        // A canceled render stops at once rather than at its next heartbeat. (Other servers' cancels arrive by heartbeat.)
        deps.events.subscribeAll((jobId) => {
            for (const [taskId, render] of this.renders) {
                if (render.jobId === jobId) void this.renderHeartbeat({ id: taskId, jobId }, render.controller);
            }
        });
    }

    start(intervalMs = 500) {
        this.stopped = false;
        this.intervalMs = intervalMs;
        this.idleDelayMs = intervalMs;
        this.schedule(0);
    }

    private schedule(delayMs: number) {
        if (this.stopped) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
            void this.pump().finally(() => {
                if (!this.stopped) this.schedule(this.idleDelayMs);
            });
        }, delayMs);
        this.timer.unref();
    }

    /** Registers a callback that advances server-side batches: when a job finishes here, and every BATCH_PASS_MS for the rest. */
    setBatchAdvancer(hook: () => Promise<void>) {
        this.batchHook = hook;
    }

    /** Stops polling and kills running renders; their tasks start over on the next server once their lease runs out. */
    stop() {
        this.stopped = true;
        clearTimeout(this.timer);
        for (const { controller } of this.renders.values()) controller.abort();
    }

    /** Resolves once the renders running on this server have ended. */
    async rendersDone(): Promise<void> {
        while (this.renders.size) await Promise.all([...this.renders.values()].map((render) => render.done));
    }

    /** Resolves once the active pass, all in-flight provider tasks, and all renders have finished. */
    async idle(): Promise<void> {
        while (this.current || this.inFlight.size || this.renders.size) {
            if (this.current) await this.current;
            if (this.inFlight.size) await Promise.all([...this.inFlight.values()]);
            if (this.renders.size) await this.rendersDone();
        }
    }

    wake() {
        this.idleDelayMs = this.intervalMs;
        if (!this.stopped) this.schedule(0);
        else void this.pump();
    }

    /** Background non-blocking pass: claims due tasks and dispatches them into inFlight without head-of-line blocking. */
    private pump(): Promise<void> {
        if (this.current) {
            this.again = true;
            return this.current;
        }
        this.current = (async () => {
            try {
                do {
                    this.again = false;
                    const dispatched = await this.step();
                    this.lastPassAt = this.deps.now();
                    this.idleDelayMs = dispatched > 0 || this.inFlight.size > 0 || this.renders.size > 0
                        ? this.intervalMs
                        : Math.min(2_000, this.idleDelayMs + this.intervalMs);
                } while (this.again && !this.stopped);
            } catch (error) {
                this.deps.log.error("[jobs] pass failed", error);
            } finally {
                this.current = null;
            }
        })();
        return this.current;
    }

    /** Runs one pass and awaits all tasks launched in that pass (deterministic for tests). */
    async tick(): Promise<void> {
        await this.pump();
        while (this.inFlight.size) await Promise.all([...this.inFlight.values()]);
    }

    private launch(taskId: string, run: () => Promise<void>) {
        if (this.inFlight.has(taskId)) return;
        const done = run().catch((error) => {
            this.deps.log.error(`[jobs] task ${taskId} crashed`, error);
        }).finally(() => {
            this.inFlight.delete(taskId);
        });
        this.inFlight.set(taskId, done);
    }

    private async step(): Promise<number> {
        const { store, catalog, now } = this.deps;
        let dispatched = 0;
        // Keys and provider order staff change in the admin portal reach this server's runner too (at most every few seconds).
        await catalog.refresh().catch((error) => this.deps.log.error("[jobs] could not reread the providers", error));
        if (this.batchHook && now() >= this.nextBatchPass) {
            this.nextBatchPass = now() + BATCH_PASS_MS;
            await this.batchHook().catch((error) => this.deps.log.error("[jobs] story batch step failed", error));
        }
        if (this.deps.push?.checkReceipts) void this.deps.push.checkReceipts(now()).catch(() => undefined);
        for (const job of await store.overdueJobs(now())) {
            const finished = await store.expireJob(job.id);
            if (finished) this.finished(finished);
            dispatched++;
        }
        const capacity = Math.max(0, 64 - this.inFlight.size);
        if (capacity === 0) return dispatched;
        const free = new Map<string, number>();
        const due = await store.dueTasks(now(), capacity);
        const claimedQueuedByProvider = new Map<string, number>();
        for (const task of due) {
            if (task.status === "queued" && task.provider !== RENDER_MODEL_ID) {
                claimedQueuedByProvider.set(task.provider, (claimedQueuedByProvider.get(task.provider) ?? 0) + 1);
            }
        }
        for (const task of due) {
            dispatched++;
            if (task.provider === RENDER_MODEL_ID) {
                await this.startRender(task);
                continue;
            }
            if (task.provider === BROWSER_RENDER_PROVIDER) {
                await this.deps.devices.watch(task);
                continue;
            }
            const adapter = catalog.adapter(task.provider);
            if (!adapter) {
                // Its key was removed (admin portal) or the provider left settings. A provider already working on the task
                // gets it back if a key returns before the job's deadline; one that hasn't started it is passed by.
                if (task.status === "submitted") {
                    await store.reschedule(task, now() + GONE_PROVIDER_RECHECK_MS);
                    continue;
                }
                const job = await store.getJob(task.jobId);
                if (job && await this.failOver(task, job, { code: "NOT_SET_UP", detail: `${task.provider} is not set up now` })) continue;
                await this.fail(task, "MODEL_UNAVAILABLE", `no adapter for ${task.provider}`);
                continue;
            }
            if (task.status === "submitted") {
                this.launch(task.id, () => this.poll(task, adapter));
                continue;
            }
            if (!free.has(task.provider)) {
                // submittedCount includes leased queued tasks (including the batch we just claimed), so subtract our own batch before handing slots out.
                const inFlightOther = Math.max(0, (await store.submittedCount(task.provider)) - (claimedQueuedByProvider.get(task.provider) ?? 0));
                free.set(task.provider, adapter.maxConcurrent - inFlightOther);
            }
            const slots = free.get(task.provider)!;
            if (slots <= 0) {
                await store.reschedule(task, now() + 1000);
                continue;
            }
            free.set(task.provider, slots - 1);
            this.launch(task.id, () => this.submit(task, adapter));
        }
        return dispatched;
    }

    private async submit(task: TaskRow, adapter: ProviderAdapter) {
        const { store, catalog, now } = this.deps;
        const job = await store.getJob(task.jobId);
        const model = job && catalog.get(job.modelId);
        if (!job || !model) return this.fail(task, "MODEL_UNAVAILABLE", "model removed from catalog");
        try {
            const providerTask = await this.providerTask(job, task, model);
            let result: { output: ProviderOutput } | { handle: ProviderHandle };
            try {
                result = adapter.run ? { output: await adapter.run(providerTask) } : { handle: await adapter.submit(providerTask) };
            } catch (error) {
                // The provider didn't take the task: another one may.
                const gateway = asGatewayError(error);
                if (movesToNextRoute(gateway, task.attempts + 1) && await this.failOver(task, job, gateway)) return;
                throw gateway;
            }
            if ("output" in result) return await this.storeOutput(task, result.output);
            await store.markSubmitted(task, result.handle, now() + adapter.pollIntervalMs);
            this.notify(job);
        } catch (error) {
            await this.handleError(task, error);
        }
    }

    private async poll(task: TaskRow, adapter: ProviderAdapter) {
        const { store, now } = this.deps;
        try {
            const result = await adapter.poll(task.handle ?? {});
            if (result.state === "pending") return store.reschedule(task, now() + adapter.pollIntervalMs);
            if (result.state === "failed") {
                // The provider gave up on the task (a failed task isn't charged): another one may make it.
                const job = movesToNextRoute(result.error, Infinity) ? await store.getJob(task.jobId) : undefined;
                if (job && await this.failOver(task, job, result.error)) return;
                return this.fail(task, apiCodeFor(result.error), result.error.detail || result.error.code);
            }
            await this.storeOutput(task, result.output);
        } catch (error) {
            await this.handleError(task, error);
        }
    }

    private async providerTask(job: JobRow, task: TaskRow, model: CatalogModel): Promise<GenerationTask> {
        const request = job.request;
        if (request.kind === "render") throw new GatewayError("INVALID_INPUT", "a render is not a provider task", { retryable: false });
        // The task stays with the provider it was queued for, even if settings have since changed the order.
        const route = this.deps.catalog.route(model.id, task.provider);
        const providerModel = route?.providerModel ?? model.providerModel;
        // Extra fields the model needs on this provider (CATALOG_MODELS route params).
        const params = route?.params ? { params: route.params } : {};
        if (request.kind === "audio") {
            return { kind: "audio", model: providerModel, text: request.text, voice: request.voice, language: request.language, idempotencyKey: task.id, ...params };
        }
        const assets = new Map((await this.deps.store.assetsByIds(job.userId, requestAssetIds(request))).map((asset) => [asset.id, asset]));
        const media = async (id: string): Promise<MediaInput> => {
            const asset = assets.get(id);
            if (!asset) throw new GatewayError("INVALID_INPUT", `input asset ${id} is gone`, { retryable: false });
            return this.mediaInput(asset);
        };
        const references = await Promise.all(request.referenceAssetIds.map(media));
        if (request.kind === "image") {
            const [width, height] = FLUX_SIZES[request.aspectRatio];
            // Each output of a seeded request gets its own seed, so a batch isn't four copies.
            const seed = request.seed === undefined ? undefined : request.seed + task.idx;
            return { kind: "image", model: providerModel, prompt: request.prompt, aspectRatio: request.aspectRatio, width, height, seed, references, endUserId: job.userId, idempotencyKey: task.id , ...params };
        }
        return {
            kind: "video",
            model: providerModel,
            idempotencyKey: task.id,
            prompt: request.prompt,
            durationSec: request.durationSec,
            resolution: request.resolution,
            aspectRatio: request.aspectRatio,
            firstFrame: request.firstFrameAssetId ? await media(request.firstFrameAssetId) : undefined,
            lastFrame: request.lastFrameAssetId ? await media(request.lastFrameAssetId) : undefined,
            references,
            generateAudio: request.generateAudio,
            ...params,
        };
    }

    /**
     * A URL the provider can download from: a presigned storage link (R2/S3), a signed API link when the API is
     * publicly reachable, or else the bytes inline.
     */
    private async mediaInput(asset: AssetRow): Promise<MediaInput> {
        const { config, blobs, now } = this.deps;
        if (blobs.presign) return { url: (await blobs.presign(asset.storageKey, { now: now(), ttlSec: 3600 })).url };
        if (config.providerMediaBaseUrl) {
            return { url: signFileUrl({ baseUrl: config.providerMediaBaseUrl, key: asset.storageKey, secret: config.mediaSigningSecret, now: now(), ttlSec: 3600 }).url };
        }
        const bytes = await blobs.read(asset.storageKey);
        if (!bytes) throw new GatewayError("INVALID_INPUT", `file for asset ${asset.id} is missing`, { retryable: false });
        return { url: toDataUri(bytes, asset.contentType) };
    }

    private async storeOutput(task: TaskRow, output: ProviderOutput) {
        const { store, blobs } = this.deps;
        const job = await store.getJob(task.jobId);
        if (!job || job.kind === "render") return;
        if (output.providerCostMicrousd !== undefined) await store.recordOutputCost(task, output.providerCostMicrousd);
        const { bytes, contentType } = await this.download(output, job.kind);
        const extension = CONTENT_TYPE_EXTENSIONS[contentType];
        const assetId = `a_${randomUUID()}`;
        const storageKey = `${job.userId}/${assetId}.${extension}`;
        // Videos are always measured (providers report the length asked for); audio when the provider gave no length.
        const measured = job.kind === "video" || (job.kind === "audio" && !output.durationSec) ? await this.measure(job, bytes, contentType, output.durationSec) : null;
        if (job.kind === "video") await this.moderateClip(job, bytes, EXTENSION_CONTENT_TYPES[extension], measured?.durationSec ?? output.durationSec);
        else if (job.kind === "image") await this.deps.moderator?.checkMedia?.(job.userId, bytes, EXTENSION_CONTENT_TYPES[extension], job.apiKeyId);
        await blobs.put(storageKey, bytes, EXTENSION_CONTENT_TYPES[extension]);
        const size = job.kind === "image" ? imageDimensions(bytes) : undefined;
        const thumbnailKey = await savePreview(this.deps, storageKey, bytes, contentType, AbortSignal.timeout(20_000));
        const stored = await store.completeTask(task, {
            id: assetId,
            userId: job.userId,
            kind: job.kind,
            contentType: EXTENSION_CONTENT_TYPES[extension],
            storageKey,
            thumbnailKey,
            bytes: bytes.length,
            width: size?.width ?? output.width ?? measured?.width,
            height: size?.height ?? output.height ?? measured?.height,
            durationSec: measured?.durationSec ?? output.durationSec,
            source: "generated",
            prompt: job.prompt,
            modelId: job.modelId,
            jobId: job.id,
            parentAssetIds: job.parentAssetIds,
            apiKeyId: job.apiKeyId,
            // The client keeps the result itself (the web app): temporary, out of the Library, removed if never fetched.
            expiresAt: this.expiresAt(job),
        });
        // Not stored (the job ended meanwhile, or its account was deleted): don't leave the file behind.
        if (!stored) {
            void blobs.delete(storageKey).catch(() => undefined);
            if (thumbnailKey) void blobs.delete(thumbnailKey).catch(() => undefined);
            return;
        }
        await this.finish(job);
    }

    /**
     * A video's real length, from the file (ffprobe through the renderer). Providers report the length they were
     * asked for, which renders, captions and render prices then rely on, so the file wins. Null when it can't be
     * measured (no FFmpeg, unreadable file): the provider's number is kept.
     */
    private async measure(job: JobRow, bytes: Uint8Array, contentType: string, reportedSec: number | undefined): Promise<Probe | null> {
        const { renderer, log } = this.deps;
        if (!renderer?.measure) return null;
        try {
            const measured = await renderer.measure(bytes, contentType, AbortSignal.timeout(30_000));
            if (measured && reportedSec !== undefined && Math.abs(measured.durationSec - reportedSec) > 0.5) {
                log.info(`[jobs] ${job.id}: ${job.modelId} reported ${reportedSec}s, the file is ${measured.durationSec}s`);
            }
            return measured;
        } catch (error) {
            log.error(`[jobs] could not measure the ${job.kind} of ${job.id}`, error);
            return null;
        }
    }

    /** Copies a provider output into memory. Provider URLs expire, so this happens as soon as it's ready. */
    private async download(output: ProviderOutput, kind: "image" | "video" | "audio"): Promise<{ bytes: Uint8Array; contentType: string }> {
        const fallbackType = output.contentType && CONTENT_TYPE_EXTENSIONS[output.contentType] ? output.contentType : { image: "image/png", video: "video/mp4", audio: "audio/mpeg" }[kind];
        if (output.url.startsWith("data:")) {
            const decoded = decodeDataUri(output.url);
            if (!decoded) throw new GatewayError("PROVIDER_FAILED", "malformed data URI output", { retryable: false });
            return { bytes: decoded.bytes, contentType: CONTENT_TYPE_EXTENSIONS[decoded.contentType] ? decoded.contentType : fallbackType };
        }
        const url = new URL(output.url);
        if (url.protocol !== "https:") throw new GatewayError("PROVIDER_FAILED", "output URL is not https", { retryable: false });
        let response: Response;
        try {
            response = await this.deps.fetch(url, { signal: AbortSignal.timeout(120_000) });
        } catch (error) {
            throw new GatewayError("PROVIDER_FAILED", `download: ${(error as Error).message}`, { retryable: true });
        }
        // 403/404 usually means the signed URL expired; polling again returns a fresh one.
        if (!response.ok) throw new GatewayError("PROVIDER_FAILED", `download HTTP ${response.status}`, { retryable: response.status >= 500 || response.status === 403 || response.status === 404 });
        if (Number(response.headers.get("content-length") ?? 0) > MAX_DOWNLOAD_BYTES) throw new GatewayError("PROVIDER_FAILED", "output too large", { retryable: false });
        const bytes = await readUpTo(response, MAX_DOWNLOAD_BYTES);
        if (!bytes) throw new GatewayError("PROVIDER_FAILED", "output too large", { retryable: false });
        const header = response.headers.get("content-type")?.split(";")[0].trim() ?? "";
        return { bytes, contentType: CONTENT_TYPE_EXTENSIONS[header] ? header : fallbackType };
    }

    // ── Renders ──────────────────────────────────────────────────────────────

    /**
     * Starts a due render task on this server, unless it already runs here. A task already "submitted" was
     * started by a server that stopped mid-render (its lease ran out): it starts over, a few times at most.
     * The render itself runs in the background, so the runner keeps polling other jobs meanwhile.
     */
    private async startRender(task: TaskRow) {
        const { store, renderer, now } = this.deps;
        if (this.renders.has(task.id)) return;
        if (!renderer) return this.fail(task, "MODEL_UNAVAILABLE", "renders need FFmpeg on the server");
        if (this.renders.size >= renderer.maxConcurrent) return store.reschedule(task, now() + 2000);
        if (task.status === "submitted") {
            if (task.attempts + 1 >= MAX_ATTEMPTS) return this.fail(task, "RENDER_FAILED", "the render kept stopping before it finished");
            await store.reschedule(task, now() + RENDER_LEASE_MS, { countAttempt: true });
        } else {
            await store.markSubmitted(task, { worker: "render" }, now() + RENDER_LEASE_MS);
        }
        const job = await store.getJob(task.jobId);
        if (!job || isFinishedStatus(job.status)) return;
        this.notify(job);

        const controller = new AbortController();
        const heartbeat = setInterval(() => void this.renderHeartbeat(task, controller), RENDER_HEARTBEAT_MS);
        heartbeat.unref();
        const done = this.render(job, task, renderer, controller.signal).finally(() => {
            clearInterval(heartbeat);
            this.renders.delete(task.id);
        });
        this.renders.set(task.id, { jobId: task.jobId, controller, done });
    }

    /** Keeps a running render's lease, and stops the render once its job was canceled or ran out of time. */
    private async renderHeartbeat(task: Pick<TaskRow, "id" | "jobId">, controller: AbortController) {
        if (controller.signal.aborted) return;
        try {
            const job = await this.deps.store.getJob(task.jobId);
            if (!job || isFinishedStatus(job.status)) return controller.abort();
            await this.deps.store.reschedule(task, this.deps.now() + RENDER_LEASE_MS);
        } catch (error) {
            this.deps.log.error(`[jobs] render heartbeat for ${task.id} failed`, error);
        }
    }

    /**
     * Media moderation of a clip a provider made, on stills like a render's: the moderation model has to read images, and
     * many that do refuse video. Only a server that can't take stills (no FFmpeg) sends the whole file. A clip no stills
     * can be read from fails rather than going unchecked.
     */
    private async moderateClip(job: JobRow, bytes: Uint8Array, contentType: string, durationSec: number | undefined) {
        const { moderator, renderer } = this.deps;
        if (!moderator || (!moderator.checkFrames && !moderator.checkMedia)) return;
        if (!renderer?.sampleFrames) return moderator.checkMedia?.(job.userId, bytes, contentType, job.apiKeyId);
        const asked = job.request.kind === "video" ? job.request.durationSec : 0;
        const frames = await renderer.sampleFrames(bytes, contentType, clipModerationFrameTimes(durationSec ?? asked), AbortSignal.timeout(60_000));
        if (!frames.length) throw new GatewayError("PROVIDER_FAILED", "no stills could be read from the clip to moderate it", { retryable: false });
        await this.checkStills(job, frames);
    }

    /** Checks a video's stills: in one request when the moderator can (checkFrames), else each still as an image. */
    private async checkStills(job: JobRow, frames: Uint8Array[]) {
        const { moderator } = this.deps;
        if (moderator?.checkFrames) return moderator.checkFrames(job.userId, frames, job.apiKeyId);
        for (const frame of frames) await moderator?.checkMedia?.(job.userId, frame, "image/jpeg", job.apiKeyId);
    }

    /**
     * Media moderation of a finished render, on stills taken across it (moderationFrameTimes) rather than the whole file.
     * Without stills to check, the render fails rather than going unchecked.
     */
    private async moderateRender(job: JobRow, video: RenderedVideo, renderer: Renderer, signal: AbortSignal) {
        const { moderator } = this.deps;
        if (!moderator || (!moderator.checkFrames && !moderator.checkMedia)) return;
        const frames = await renderer.sampleFrames?.(video.bytes, "video/mp4", moderationFrameTimes(video.durationSec), signal) ?? [];
        if (signal.aborted) return;
        if (!frames.length) throw new RenderError("no stills could be read from the finished video to moderate it");
        await this.checkStills(job, frames);
    }

    private async render(job: JobRow, task: TaskRow, renderer: Renderer, signal: AbortSignal) {
        const { store, blobs, now, log } = this.deps;
        try {
            const asked = renderRequestSchema.parse(job.request);
            // Without caption support (FFmpeg without libass) a story is still made, carried by its voice lines.
            const request = asked.captions.length && !renderer.captions && await store.storyTakeForJob(job.id) ? { ...asked, captions: [] } : asked;
            const assets = new Map((await store.assetsByIds(job.userId, renderAssetIds(request))).map((asset) => [asset.id, asset]));
            const started = Date.now();
            const video = await renderer.render({
                request,
                assets,
                read: async (asset) => {
                    const bytes = await blobs.read(asset.storageKey);
                    if (!bytes) throw new RenderError(`file for asset ${asset.id} is missing`);
                    return bytes;
                },
            }, signal);
            if (signal.aborted) return;
            const assetId = `a_${randomUUID()}`;
            const storageKey = `${job.userId}/${assetId}.mp4`;
            await this.moderateRender(job, video, renderer, signal);
            if (signal.aborted) return;
            await blobs.put(storageKey, video.bytes, "video/mp4");
            const thumbnailKey = await savePreview(this.deps, storageKey, video.bytes, "video/mp4", AbortSignal.timeout(20_000));
            const stored = await store.completeTask(task, {
                id: assetId,
                userId: job.userId,
                kind: "video",
                contentType: "video/mp4",
                storageKey,
                thumbnailKey,
                bytes: video.bytes.length,
                width: video.width,
                height: video.height,
                durationSec: video.durationSec,
                source: "generated",
                prompt: job.prompt || undefined,
                modelId: job.modelId,
                jobId: job.id,
                parentAssetIds: job.parentAssetIds,
                apiKeyId: job.apiKeyId,
            });
            if (!stored) {
                void blobs.delete(storageKey).catch(() => undefined);
                if (thumbnailKey) void blobs.delete(thumbnailKey).catch(() => undefined);
                return;
            }
            log.info(`[jobs] render ${job.id}: ${request.clips.length} clips, ${video.durationSec}s in ${((Date.now() - started) / 1000).toFixed(1)}s`);
            await this.finish(job);
        } catch (error) {
            if (signal.aborted) return;
            if (error instanceof ApiError) return this.fail(task, error.code, error.code);
            const failure = error instanceof RenderError ? error : new RenderError((error as Error)?.message ?? String(error), { retryable: true });
            // Due again after a pause; then startRender counts the attempt and starts over.
            if (failure.retryable && task.attempts + 1 < MAX_ATTEMPTS) return store.reschedule(task, now() + backoffMs(task.attempts));
            await this.fail(task, "RENDER_FAILED", failure.message);
        }
    }

    /** When a result the client keeps itself (`keep: false`) is deleted if the client never fetches it. */
    private expiresAt(job: JobRow): string | undefined {
        return "keep" in job.request && job.request.keep === false ? new Date(this.deps.now() + this.deps.config.temporaryFileTtlMs).toISOString() : undefined;
    }

    /**
     * Moves a task its provider can't serve to the first of its model's routes (catalog.servingRoutes) whose provider is set
     * up and hasn't had it, starting its attempts over there. Only before a provider took the task, or once it said the task
     * failed: one it is still working on, or whose output exists, stays where it is, so nothing is paid for twice (a submit
     * lost in the network may still have started one). Returns false when failover is off or no route is left; true once
     * the task moved, or ended meanwhile.
     */
    private async failOver(task: TaskRow, job: JobRow, error: { code: string; detail?: string }): Promise<boolean> {
        const { config, catalog, store, log } = this.deps;
        if (!config.providerFailover) return false;
        const tried = new Set([task.provider, ...(task.failovers ?? []).map((failover) => failover.provider)]);
        const next = catalog.servingRoutes(job.modelId).find((route) => !tried.has(route.provider));
        if (!next) return false;
        const moved = await store.failOverTask(task, task.provider, next.provider, { code: error.code, detail: error.detail });
        // Our key or balance there needs someone's attention; the rest passes by itself.
        const report = error.code === "PROVIDER_AUTH" || error.code === "PROVIDER_BALANCE" || error.code === "NOT_SET_UP" ? log.error : log.info;
        if (moved) report("[jobs] task moved to the next provider", { taskId: task.id, jobId: task.jobId, modelId: job.modelId, provider: task.provider, toProvider: next.provider, code: error.code });
        return true;
    }

    private async handleError(task: TaskRow, error: unknown) {
        if (error instanceof ApiError) return this.fail(task, error.code, error.code);
        const gateway = asGatewayError(error);
        if (gateway.retryable && task.attempts + 1 < MAX_ATTEMPTS) {
            await this.deps.store.reschedule(task, this.deps.now() + backoffMs(task.attempts), { countAttempt: true });
            return;
        }
        await this.fail(task, apiCodeFor(gateway), gateway.detail || gateway.code);
    }

    private async fail(task: TaskRow, code: ApiErrorCode, detail: string) {
        const log = code === "MODEL_UNAVAILABLE" || code === "RENDER_FAILED" ? this.deps.log.error : this.deps.log.info;
        log("[jobs] task failed", { taskId: task.id, jobId: task.jobId, code, provider: task.provider });
        await this.deps.store.failTask(task, code, detail);
        const job = await this.deps.store.getJob(task.jobId);
        if (job) await this.finish(job);
    }

    private async finish(job: JobRow) {
        const finished = await this.deps.store.finishIfDone(job.id);
        if (finished) this.finished(finished);
        else this.notify(job);
    }

    /** This server just finished the job: tell its listeners, advance dependent story batches, and notify phones if requested. */
    private finished(job: JobRow) {
        this.notify(job);
        if (this.batchHook) void this.batchHook().catch((error) => this.deps.log.error("[jobs] story batch advance failed", error));
        // A render meant for the user's web app was the agent's to follow, and a tap would find no video.
        if (job.provider !== BROWSER_RENDER_PROVIDER) void this.deps.push?.jobFinished(job);
    }

    private notify(job: JobRow) {
        this.deps.events.publish(job.userId, job.id);
    }
}
