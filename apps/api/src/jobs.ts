import { randomUUID } from "node:crypto";
import { estimateCredits, generationRequestSchema, requestAssetIds, requestIssues, type ApiErrorCode, type GenerationRequest } from "@fantasmai/contracts";
import { FLUX_SIZES, GatewayError, type FetchLike, type GenerationTask, type MediaInput, type ProviderAdapter, type ProviderOutput } from "@fantasmai/model-gateway";
import { CONTENT_TYPE_EXTENSIONS, EXTENSION_CONTENT_TYPES, signFileUrl, type BlobStore } from "./blobs";
import type { Catalog, CatalogModel } from "./catalog";
import type { ApiConfig } from "./config";
import { ApiError } from "./errors";
import type { JobEvents } from "./events";
import { decodeDataUri, imageDimensions, toDataUri } from "./media";
import type { AssetRow, JobRow, Store, TaskRow, UserRow } from "./store";

/** Checks prompts before any credits are held. */
export interface Moderator {
    checkPrompt(prompt: string): Promise<{ allowed: boolean }>;
}

/** Stand-in until prompt moderation lands (PLAN.md §9, Phase 1). Providers still moderate on their side. */
export const allowAllModerator: Moderator = { checkPrompt: async () => ({ allowed: true }) };

/** After this long a job is failed and its credits returned, whatever the provider says. */
const DEADLINE_MS = { image: 10 * 60_000, video: 30 * 60_000 };
/** Errors a task may hit (submit, poll or download) before it fails for good. */
const MAX_ATTEMPTS = 5;
const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;

const backoffMs = (attempts: number) => Math.min(60_000, 2000 * 2 ** attempts);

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
function sameRequest(job: JobRow, request: GenerationRequest): JobRow {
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
};

/** Accepts generation requests: validate, moderate, price, hold credits, queue. */
export class JobService {
    constructor(private readonly deps: JobDeps & { moderator: Moderator; wake: () => void }) {}

    /**
     * apiKeyId: the key the request came with, which is charged and capped. idempotencyKey: a retry with the
     * same key and the same request returns the job the first call made; with a different request it fails.
     */
    async create(user: UserRow, input: unknown, { apiKeyId, idempotencyKey }: { apiKeyId?: string; idempotencyKey?: string } = {}): Promise<{ job: JobRow; existing: boolean }> {
        const { store, catalog, moderator, config, now } = this.deps;
        const request = generationRequestSchema.parse(input);
        if (idempotencyKey) {
            const earlier = await store.jobByIdempotencyKey(user.id, idempotencyKey);
            if (earlier) return { job: sameRequest(earlier, request), existing: true };
        }
        const model = catalog.get(request.modelId);
        if (!model?.enabled || model.kind !== request.kind) throw new ApiError("MODEL_UNAVAILABLE");

        const issues = requestIssues(model, request);
        if (Object.keys(issues).length) throw new ApiError("VALIDATION_FAILED", issues);
        await this.checkInputAssets(user, request);

        if (!(await moderator.checkPrompt(request.prompt)).allowed) throw new ApiError("MODERATION_BLOCKED");

        const credits = estimateCredits(model, request);
        if (credits === null) throw new ApiError("MODEL_UNAVAILABLE");
        const outputs = request.kind === "image" ? request.count : 1;
        const result = await store.createJob({
            userId: user.id,
            kind: request.kind,
            modelId: model.id,
            provider: model.provider,
            prompt: request.prompt,
            request,
            parentAssetIds: requestAssetIds(request),
            heldCredits: credits,
            taskCredits: Array.from({ length: outputs }, () => credits / outputs),
            deadlineAt: now() + DEADLINE_MS[request.kind],
            maxActiveJobs: config.maxActiveJobsPerUser,
            apiKeyId,
            idempotencyKey,
        });
        if (!result.ok) throw new ApiError(result.reason === "insufficient_credits" ? "INSUFFICIENT_CREDITS" : result.reason === "key_limit" ? "API_KEY_LIMIT_REACHED" : "RATE_LIMITED");
        if (result.existing) return { job: sameRequest(result.job, request), existing: true };
        this.deps.events.publish(user.id, result.job.id);
        this.deps.wake();
        return { job: result.job, existing: false };
    }

    /** Every referenced asset must be the user's own image. */
    private async checkInputAssets(user: UserRow, request: GenerationRequest) {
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

/**
 * Moves jobs forward: submits queued tasks (within each provider's concurrency limit), polls running
 * ones, copies finished outputs into storage, and settles credits. All state is in the database, so a
 * restarted API picks up where it stopped. Replaced by a durable job engine (Inngest or Trigger.dev)
 * once the Story pipeline needs fan-out and approval steps (PLAN.md §3).
 */
export class JobRunner {
    private timer?: NodeJS.Timeout;
    private current: Promise<void> | null = null;
    private again = false;

    constructor(private readonly deps: JobDeps & { fetch: FetchLike; log: Pick<Console, "info" | "error"> }) {}

    start(intervalMs = 500) {
        this.timer = setInterval(() => void this.tick(), intervalMs);
        this.timer.unref();
        void this.tick();
    }

    stop() {
        clearInterval(this.timer);
    }

    wake() {
        void this.tick();
    }

    /** Runs one pass; if a pass is already running, it runs again afterwards and this resolves then. */
    tick(): Promise<void> {
        if (this.current) {
            this.again = true;
            return this.current;
        }
        this.current = (async () => {
            try {
                do {
                    this.again = false;
                    await this.step();
                } while (this.again);
            } catch (error) {
                this.deps.log.error("[jobs] pass failed", error);
            } finally {
                this.current = null;
            }
        })();
        return this.current;
    }

    private async step() {
        const { store, catalog, now } = this.deps;
        for (const job of await store.overdueJobs(now())) {
            const finished = await store.expireJob(job.id);
            if (finished) this.notify(finished);
        }
        const free = new Map<string, number>();
        const work: Promise<void>[] = [];
        for (const task of await store.dueTasks(now(), 64)) {
            const adapter = catalog.adapter(task.provider);
            if (!adapter) {
                await this.fail(task, "MODEL_UNAVAILABLE", `no adapter for ${task.provider}`);
                continue;
            }
            if (task.status === "submitted") {
                work.push(this.poll(task, adapter));
                continue;
            }
            if (!free.has(task.provider)) free.set(task.provider, adapter.maxConcurrent - await store.submittedCount(task.provider));
            const slots = free.get(task.provider)!;
            if (slots <= 0) {
                await store.reschedule(task, now() + 1000);
                continue;
            }
            free.set(task.provider, slots - 1);
            work.push(this.submit(task, adapter));
        }
        await Promise.all(work);
    }

    private async submit(task: TaskRow, adapter: ProviderAdapter) {
        const { store, catalog, now } = this.deps;
        const job = await store.getJob(task.jobId);
        const model = job && catalog.get(job.modelId);
        if (!job || !model) return this.fail(task, "MODEL_UNAVAILABLE", "model removed from catalog");
        try {
            const handle = await adapter.submit(await this.providerTask(job, task, model));
            await store.markSubmitted(task, handle, now() + adapter.pollIntervalMs);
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
            if (result.state === "failed") return this.fail(task, apiCodeFor(result.error), result.error.detail || result.error.code);
            await this.storeOutput(task, result.output);
        } catch (error) {
            await this.handleError(task, error);
        }
    }

    private async providerTask(job: JobRow, task: TaskRow, model: CatalogModel): Promise<GenerationTask> {
        const request = job.request;
        const assets = new Map((await this.deps.store.assetsByIds(job.userId, requestAssetIds(request))).map((asset) => [asset.id, asset]));
        const media = async (id: string): Promise<MediaInput> => {
            const asset = assets.get(id);
            if (!asset) throw new GatewayError("INVALID_INPUT", `input asset ${id} is gone`, { retryable: false });
            return this.mediaInput(asset);
        };
        const references = await Promise.all(request.referenceAssetIds.map(media));
        // The task stays with the provider it was queued for, even if settings have since changed the order.
        const providerModel = this.deps.catalog.providerModel(model.id, task.provider) ?? model.providerModel;
        if (request.kind === "image") {
            const [width, height] = FLUX_SIZES[request.aspectRatio];
            // Each output of a seeded request gets its own seed, so a batch isn't four copies.
            const seed = request.seed === undefined ? undefined : request.seed + task.idx;
            return { kind: "image", model: providerModel, prompt: request.prompt, aspectRatio: request.aspectRatio, width, height, seed, references, endUserId: job.userId, idempotencyKey: task.id };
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
        if (!job) return;
        const { bytes, contentType } = await this.download(output, job.kind);
        const extension = CONTENT_TYPE_EXTENSIONS[contentType];
        const assetId = `a_${randomUUID()}`;
        const storageKey = `${job.userId}/${assetId}.${extension}`;
        await blobs.put(storageKey, bytes, EXTENSION_CONTENT_TYPES[extension]);
        const size = job.kind === "image" ? imageDimensions(bytes) : undefined;
        const stored = await store.completeTask(task, {
            id: assetId,
            userId: job.userId,
            kind: job.kind,
            contentType: EXTENSION_CONTENT_TYPES[extension],
            storageKey,
            bytes: bytes.length,
            width: size?.width ?? output.width,
            height: size?.height ?? output.height,
            durationSec: output.durationSec,
            source: "generated",
            prompt: job.prompt,
            modelId: job.modelId,
            jobId: job.id,
            parentAssetIds: job.parentAssetIds,
        });
        if (stored) await this.finish(job);
    }

    /** Copies a provider output into memory. Provider URLs expire, so this happens as soon as it's ready. */
    private async download(output: ProviderOutput, kind: "image" | "video"): Promise<{ bytes: Uint8Array; contentType: string }> {
        const fallbackType = output.contentType && CONTENT_TYPE_EXTENSIONS[output.contentType] ? output.contentType : kind === "image" ? "image/png" : "video/mp4";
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
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length > MAX_DOWNLOAD_BYTES) throw new GatewayError("PROVIDER_FAILED", "output too large", { retryable: false });
        const header = response.headers.get("content-type")?.split(";")[0].trim() ?? "";
        return { bytes, contentType: CONTENT_TYPE_EXTENSIONS[header] ? header : fallbackType };
    }

    private async handleError(task: TaskRow, error: unknown) {
        const gateway = error instanceof GatewayError ? error : new GatewayError("PROVIDER_FAILED", (error as Error)?.message ?? String(error), { retryable: true });
        if (gateway.retryable && task.attempts + 1 < MAX_ATTEMPTS) {
            await this.deps.store.reschedule(task, this.deps.now() + backoffMs(task.attempts), { countAttempt: true });
            return;
        }
        await this.fail(task, apiCodeFor(gateway), gateway.detail || gateway.code);
    }

    private async fail(task: TaskRow, code: ApiErrorCode, detail: string) {
        const log = code === "MODEL_UNAVAILABLE" ? this.deps.log.error : this.deps.log.info;
        log(`[jobs] task ${task.id} of ${task.jobId} failed: ${code} (${detail})`);
        await this.deps.store.failTask(task, code, detail);
        const job = await this.deps.store.getJob(task.jobId);
        if (job) await this.finish(job);
    }

    private async finish(job: JobRow) {
        this.notify((await this.deps.store.finishIfDone(job.id)) ?? job);
    }

    private notify(job: JobRow) {
        this.deps.events.publish(job.userId, job.id);
    }
}
