import { randomBytes } from "node:crypto";
import { UserError } from "./library";

export type LocalJob = {
    id: string;
    kind: "download" | "render" | "transcript" | "study" | "clip" | "picture";
    title: string;
    status: "queued" | "running" | "succeeded" | "failed" | "canceled";
    /** 0..1 */
    progress: number;
    result?: Record<string, unknown>;
    error?: string;
};

type Entry = { job: LocalJob; controller: AbortController; done: Promise<void> };
const KEEP = 100;

/** Work that outlasts one tool call. Renders and transcripts run one at a time (each uses the whole computer); downloads side by side. */
export class LocalJobs {
    private readonly entries = new Map<string, Entry>();
    private renders: Promise<void> = Promise.resolve();

    start(kind: LocalJob["kind"], title: string, work: (signal: AbortSignal, onProgress: (progress: number) => void) => Promise<Record<string, unknown>>): LocalJob {
        const job: LocalJob = { id: `l_${randomBytes(5).toString("hex")}`, kind, title, status: "queued", progress: 0 };
        const controller = new AbortController();
        const run = async () => {
            if (controller.signal.aborted) return;
            job.status = "running";
            try {
                job.result = await work(controller.signal, (progress) => { job.progress = Math.max(job.progress, Math.min(0.99, Math.round(progress * 100) / 100)); });
                job.status = "succeeded";
                job.progress = 1;
            } catch (error) {
                if (controller.signal.aborted) { job.status = "canceled"; return; }
                job.status = "failed";
                job.error = error instanceof UserError ? error.message : `Something went wrong: ${error instanceof Error ? error.message : String(error)}`;
                if (!(error instanceof UserError)) console.error("[fantasmai] job failed", error);
            }
        };
        const done = kind !== "download" ? (this.renders = this.renders.then(run)) : run();
        this.entries.set(job.id, { job, controller, done });
        for (const [id, entry] of this.entries) {
            if (this.entries.size <= KEEP) break;
            if (entry.job.status !== "queued" && entry.job.status !== "running") this.entries.delete(id);
        }
        return job;
    }

    /** Work nobody follows that also wants the computer to itself: in line with the renders, but no job of its own. */
    quietly<Result>(work: () => Promise<Result>): Promise<Result> {
        const done = this.renders.then(work);
        this.renders = done.then(() => undefined, () => undefined);
        return done;
    }

    private entry(id: string): Entry {
        const entry = this.entries.get(id);
        if (!entry) throw new UserError(`There is no local job "${id}". Local jobs are forgotten when this server restarts; finished files are in list_local_media.`);
        return entry;
    }

    /** The job, after waiting up to `waitSeconds` for it to finish. */
    async get(id: string, waitSeconds = 0): Promise<LocalJob> {
        const { job, done } = this.entry(id);
        if (waitSeconds > 0) {
            let timer: NodeJS.Timeout | undefined;
            await Promise.race([done, new Promise((resolve) => { timer = setTimeout(resolve, waitSeconds * 1000); })]);
            clearTimeout(timer);
        }
        return job;
    }

    /** The job once it has ended, however long that takes. */
    async finished(id: string): Promise<LocalJob> {
        const { job, done } = this.entry(id);
        await done;
        return job;
    }

    async cancel(id: string): Promise<LocalJob> {
        const { job, controller, done } = this.entry(id);
        if (job.status === "queued" || job.status === "running") {
            const waiting = job.status === "queued";
            controller.abort(new UserError("Canceled"));
            if (waiting) job.status = "canceled";
            else await done;
        }
        return job;
    }

    stopAll() {
        for (const { controller } of this.entries.values()) controller.abort(new UserError("Canceled"));
    }
}
