import type { GenerationJob } from "@fantasmai/contracts";
import { SHORTS_REQUESTS_KEY } from "../local-data";

/**
 * A paid request whose answer gets lost (the connection drops, the tab closes) may well have started its job. What was
 * sent is noted here before it goes out and kept until its result is safe, so asking for the same thing again sends the
 * very same request with the same Idempotency-Key: the server answers with the job it already made, and nothing is paid
 * twice. The request is kept whole because a retry would upload its pictures again, under new ids.
 */
type Sent = { key: string; args: object; at: number };

/** Older ones are forgotten: their uploads are temporary too. */
const KEEP_MS = 24 * 60 * 60 * 1000;
const MAX_KEPT = 40;
/** Answers that mean this request has no job. Any other (offline, signed out, too many requests) leaves that open. */
export const REFUSED = new Set<unknown>(["VALIDATION_FAILED", "NOT_FOUND", "INSUFFICIENT_CREDITS", "MODEL_UNAVAILABLE", "MODERATION_BLOCKED", "IDEMPOTENCY_KEY_REUSED"]);

/** Stands in for localStorage where there is none, or it is full. */
let memory: Record<string, Sent> = {};

function read(): Record<string, Sent> {
    try {
        const saved = JSON.parse(localStorage.getItem(SHORTS_REQUESTS_KEY) ?? "null") as Record<string, Sent> | null;
        return { ...memory, ...saved };
    } catch {
        return memory;
    }
}

function write(id: string, sent: Sent | undefined) {
    const { [id]: _previous, ...others } = read();
    const kept = Object.entries(others).filter(([, item]) => item.at > Date.now() - KEEP_MS).sort(([, a], [, b]) => b.at - a.at).slice(0, MAX_KEPT - 1);
    const next = Object.fromEntries(sent ? [[id, sent], ...kept] : kept);
    try {
        localStorage.setItem(SHORTS_REQUESTS_KEY, JSON.stringify(next));
        memory = {};
    } catch {
        memory = next;
        try { localStorage.removeItem(SHORTS_REQUESTS_KEY); } catch { /* there is none */ }
    }
}

function sentBefore(id: string): Sent | undefined {
    const sent = read()[id];
    return sent && sent.at > Date.now() - KEEP_MS ? sent : undefined;
}

/**
 * Stops a job on the server, then has the page catch up: the credits it held come back with the cancel, not before.
 * A cancel whose answer is lost may have worked too, so the page asks either way.
 */
export function jobCanceler(cancel: (jobId: string) => Promise<unknown>, refresh: () => void) {
    return (jobId: string) => void cancel(jobId).catch(() => undefined).then(refresh);
}

/** The job once it has started. A Stop doesn't wait for that: the job is canceled as soon as its id is known. */
function startedUnlessStopped(starting: Promise<GenerationJob>, signal: AbortSignal, cancel: (jobId: string) => void): Promise<GenerationJob> {
    return new Promise((resolve, reject) => {
        const stop = () => {
            reject(signal.reason);
            starting.then((job) => cancel(job.id), () => undefined);
        };
        if (signal.aborted) return stop();
        signal.addEventListener("abort", stop, { once: true });
        starting.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
    });
}

/**
 * Runs a paid job to its end, picking up the one an earlier try of the same request started. Call `saved` once its
 * result is stored here (or there is none to store); until then, asking again gives the same job.
 */
export async function runPaidJob<Args extends object>({ request, prepare, start, wait, cancel, signal }: {
    /** What is asked for, the same on every try: this browser's file ids, not those of the uploads. */
    request: unknown;
    /** Uploads what the request needs and gives what to send. Skipped when an earlier try is picked up. */
    prepare: () => Promise<Args>;
    start: (args: Args & { idempotencyKey: string }) => Promise<GenerationJob>;
    /** Follows the job until it finishes, or cancels it when stopped. */
    wait: (job: GenerationJob) => Promise<GenerationJob>;
    cancel: (jobId: string) => void;
    signal: AbortSignal;
}): Promise<{ job: GenerationJob; saved: () => void }> {
    const id = JSON.stringify(request);
    const saved = () => write(id, undefined);
    for (;;) {
        const earlier = sentBefore(id);
        const sent = earlier ?? { key: crypto.randomUUID(), args: await prepare(), at: Date.now() };
        signal.throwIfAborted();
        if (!earlier) write(id, sent);
        let started: GenerationJob;
        try {
            started = await startedUnlessStopped(start({ ...sent.args as Args, idempotencyKey: sent.key }), signal, cancel);
        } catch (error) {
            if (REFUSED.has((error as { code?: unknown } | undefined)?.code)) saved();
            throw error;
        }
        const job = await wait(started);
        if (job.status === "succeeded") return { job, saved };
        saved();
        // An earlier try that failed or was stopped, and so wasn't charged, isn't the answer to asking again.
        if (!earlier) return { job, saved };
    }
}
