import { isFinishedStatus, type GenerationJob, type ImageGenerationRequest, type SpeechGenerationRequest } from "@fantasmai/contracts";
import { ModelExecutionError, type ModelAsset, type ModelTask, type ModelTaskTarget } from "@infinite-canvas/shared/model-http";
import type { ModelAdapter, ModelRequestOptions } from "@workbench/services/api/models/types";
import { t } from "@workbench/lib/i18n";
import { CANVAS_JOBS_KEY } from "./local-data";
import { REFUSED } from "./shorts/paid-jobs";

/**
 * Pictures and voice lines being made for a canvas item or a Create record. They are paid for whether or not the page is
 * still open, so a reload has to find them again: a task id is saved with the item before anything is sent, and what belongs to
 * that id is noted here. The task id is also the request's Idempotency-Key, so even a reload before the server has
 * answered picks up the job it made instead of paying for another. (Videos have their own way: createVideoTask.)
 */
type Kept = {
    at: number;
    target?: ModelTaskTarget;
    /** What was asked for, until the job's id is known. */
    request?: ImageGenerationRequest | SpeechGenerationRequest;
    jobId?: string;
    /** The assistant's command it is made for (app-link/), whose key pays, also when it is asked for again after a reload. */
    commandId?: string;
    /** The results, once they are in this browser's storage. Kept, since undo can bring back an item that still waits for them. */
    saved?: ModelAsset[];
    kind: "image" | "audio";
};

/** As long as the server keeps a temporary result. */
const KEEP_MS = 7 * 24 * 60 * 60_000;
const MAX_KEPT = 200;
const POLL_MS = 2_000;
/** Reads that fail in a row (offline, a busy server) before the wait gives up; the item can still pick the job up later. */
const MAX_MISSES = 5;

/** Stands in for localStorage where there is none, or it is full. */
let memory: Record<string, Kept> = {};

function all(): Record<string, Kept> {
    try { return { ...memory, ...JSON.parse(localStorage.getItem(CANVAS_JOBS_KEY) ?? "null") as Record<string, Kept> | null }; }
    catch { return memory; }
}

function write(taskId: string, kept: Kept | undefined) {
    const { [taskId]: _previous, ...others } = all();
    const recent = Object.entries(others).filter(([, item]) => item.at > Date.now() - KEEP_MS).sort(([, a], [, b]) => b.at - a.at).slice(0, MAX_KEPT - 1);
    const next = Object.fromEntries(kept ? [[taskId, kept], ...recent] : recent);
    try {
        localStorage.setItem(CANVAS_JOBS_KEY, JSON.stringify(next));
        memory = {};
    } catch {
        memory = next;
        try { localStorage.removeItem(CANVAS_JOBS_KEY); } catch { /* there is none */ }
    }
}

const find = (taskId: string): Kept | undefined => all()[taskId];
const codeOf = (error: unknown) => (error as { code?: unknown } | undefined)?.code;
const statusOf = (error: unknown) => (error as { status?: number } | undefined)?.status;
/** Worth asking again in a moment. */
const mayPass = (error: unknown) => codeOf(error) === "NETWORK" || codeOf(error) === "RATE_LIMITED" || (statusOf(error) ?? 0) >= 500;

/** There is no result and never will be, so asking again is a new generation. After any other error the job may still finish. */
class JobEnded extends ModelExecutionError {}

/** The user's Stop button, as opposed to leaving the canvas. */
export const isStop = (signal: AbortSignal) => signal.reason instanceof DOMException && signal.reason.message === "task-stop";

const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const abort = () => { clearTimeout(id); reject(signal!.reason); };
    const id = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(); }, ms);
    signal?.addEventListener("abort", abort, { once: true });
});

/** One tab at a time: the server's copy is gone once the first has the files. */
function alone<T>(taskId: string, run: () => Promise<T>): Promise<T> {
    return typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request(`fantasmai-canvas-job:${taskId}`, run) as Promise<T> : run();
}

export type CanvasJobsServer = {
    /** Starts the job, or gives the one this key already started. */
    start(request: ImageGenerationRequest | SpeechGenerationRequest, idempotencyKey: string, options: { commandId?: string; signal?: AbortSignal }): Promise<GenerationJob>;
    /** The assistant's command an item is being made for, if it is. */
    commandOf?(target?: ModelTaskTarget): string | undefined;
    read(jobId: string, signal?: AbortSignal): Promise<GenerationJob>;
    cancel(jobId: string): Promise<GenerationJob>;
    /** Downloads the job's files into this browser's storage. */
    save(job: GenerationJob, signal?: AbortSignal): Promise<ModelAsset[]>;
    /** Deletes the server's copies. */
    discard(job: GenerationJob): void;
    /** Why a finished job has no result, in the user's language. */
    failure(job: GenerationJob): string;
    /** The balance and the running jobs changed. */
    changed(): void;
    /** Turns an error into one the canvas shows on the item. */
    fail(error: unknown, signal?: AbortSignal): never;
};

type CanvasJobs = NonNullable<ModelAdapter["mediaTasks"]> & {
    /** Makes what the canvas asked for and answers its files. `options.taskId` is the id the item keeps. */
    run(request: ImageGenerationRequest | SpeechGenerationRequest, options: ModelRequestOptions & { taskId: string }): Promise<ModelAsset[]>;
};

export function canvasJobs(server: CanvasJobsServer, pollMs = POLL_MS): CanvasJobs {
    const snapshot = (taskId: string, status: ModelTask["status"], kept: Partial<Kept> | undefined, more?: Partial<ModelTask>): ModelTask => ({
        taskId, status, action: kept?.kind ?? "image", revision: status, createdAt: kept?.at ?? 0, updatedAt: Date.now(), model: "", target: kept?.target, ...more,
    });
    const completed = (taskId: string, kept: Kept, files: ModelAsset[]) => snapshot(taskId, "completed", kept, { result: kept.kind === "audio" ? files[0] : files });

    async function begin(taskId: string, kept: Kept, signal?: AbortSignal): Promise<GenerationJob> {
        const job = await server.start(kept.request!, taskId, { commandId: kept.commandId, signal });
        write(taskId, { ...kept, request: undefined, jobId: job.id });
        server.changed();
        return job;
    }

    async function follow(jobId: string, signal?: AbortSignal, job?: GenerationJob): Promise<GenerationJob> {
        for (let misses = 0; !job || !isFinishedStatus(job.status);) {
            if (job || misses) await pause(pollMs, signal);
            try {
                job = await server.read(jobId, signal);
                misses = 0;
            } catch (error) {
                signal?.throwIfAborted();
                if (codeOf(error) === "NOT_FOUND") throw new JobEnded("MODEL_RESULT_MISSING");
                if (!mayPass(error) || ++misses > MAX_MISSES) throw error;
            }
        }
        server.changed();
        return job;
    }

    /** The finished job's files, saved here first and only then deleted on the server. */
    const collect = (taskId: string, job: GenerationJob, signal?: AbortSignal) => alone(taskId, async () => {
        const kept = find(taskId);
        if (kept?.saved) return kept.saved;
        if (!job.results.length) throw job.status === "succeeded" ? new JobEnded("MODEL_RESULT_MISSING") : new JobEnded("MODEL_FAILED", server.failure(job));
        signal?.throwIfAborted();
        const saved = await server.save(job, signal);
        if (kept) write(taskId, { ...kept, saved });
        server.discard(job);
        return saved;
    });

    /** The wait was aborted. Stop cancels through cancel(); an item that is gone has no use for the job; any other finds it again later. */
    function letGo(taskId: string, signal: AbortSignal, isBound?: () => boolean) {
        const jobId = find(taskId)?.jobId;
        if (!jobId || isStop(signal) || isBound?.()) return;
        server.cancel(jobId).then(() => server.changed(), (error) => console.warn("[cloud] cancel failed", error));
    }

    return {
        async run(request, { taskId, target, signal, beforeSubmit, onTaskSubmission, onTerminal, isBound }) {
            signal?.throwIfAborted();
            const kept: Kept = { at: Date.now(), target, request, kind: request.kind, commandId: server.commandOf?.(target) };
            try {
                // The item must hold the task id before anything is paid for.
                await beforeSubmit?.();
                write(taskId, kept);
                const starting = begin(taskId, kept, signal);
                // Stop waits for this, then cancels: whether there is a job to cancel is for cancel() to find out.
                const sent = () => snapshot(taskId, "running", kept);
                onTaskSubmission?.(starting.then(sent, sent));
                const started = await starting.catch((error) => {
                    // The server said no, so there is no job. Without its answer there may be one.
                    const status = statusOf(error);
                    if (status && status < 500) write(taskId, undefined);
                    throw error;
                });
                signal?.throwIfAborted();
                return await collect(taskId, await follow(started.id, signal, started), signal);
            } catch (error) {
                if (signal?.aborted) letGo(taskId, signal, isBound);
                else if (error instanceof JobEnded || !find(taskId)) onTerminal?.();
                throw error;
            }
        },
        async wait(taskId, { signal, target, isBound, onTerminalFailure } = {}) {
            const kept = find(taskId);
            try {
                signal?.throwIfAborted();
                if (!kept) throw new JobEnded("MODEL_FAILED", t("workbench:nodeStatus.interrupted"));
                if (kept.saved) return completed(taskId, kept, kept.saved);
                const started = kept.jobId ? undefined : await begin(taskId, kept, signal).catch((error) => {
                    if (!REFUSED.has(codeOf(error))) throw error;
                    write(taskId, undefined);
                    throw new JobEnded("MODEL_FAILED", (error as Error).message);
                });
                signal?.throwIfAborted();
                return completed(taskId, kept, await collect(taskId, await follow(kept.jobId ?? started!.id, signal, started), signal));
            } catch (error) {
                if (signal?.aborted) letGo(taskId, signal, isBound);
                else if (error instanceof JobEnded) onTerminalFailure?.(snapshot(taskId, "failed", { target, ...kept }, { code: error.code, message: error.message }));
                return server.fail(error, signal);
            }
        },
        async cancel(taskId, target, signal) {
            const kept = find(taskId);
            const canceled = snapshot(taskId, "cancelled", { target, ...kept });
            if (!kept) return canceled;
            if (kept.saved) return completed(taskId, kept, kept.saved);
            try {
                const jobId = kept.jobId ?? (await begin(taskId, kept)).id;
                const job = await server.cancel(jobId);
                server.changed();
                // It finished just before, and is paid for.
                return job.results.length || find(taskId)?.saved ? completed(taskId, kept, await collect(taskId, job, signal)) : canceled;
            } catch (error) {
                if (!REFUSED.has(codeOf(error))) return server.fail(error, signal);
                if (!kept.jobId) write(taskId, undefined);
                return canceled;
            }
        },
    };
}
