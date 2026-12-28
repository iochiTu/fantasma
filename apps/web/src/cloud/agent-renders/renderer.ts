import { isFinishedStatus, type DeviceRenderClaimResponse, type DeviceRenderRelease, type GenerationJob } from "@fantasmai/contracts";

/**
 * Makes the renders the user's agents ask for, one at a time (AGENT_RENDER_PLAN.md): claims a waiting one, renders it, saves
 * the video to the Library and reports it done, which is when the server charges for it. The server may take a render away
 * at any time (canceled, or no report for a few minutes); a video it no longer wants is dropped.
 *
 * Pure: what it needs of the browser and the API comes in as `AgentRenderHost` (index.ts), so tests can play both.
 */

/** Well inside the server's 3-minute claim, though timers in a hidden tab may run only once a minute. */
const REPORT_MS = 30_000;
/** A render without progress for this long is stuck (the longest wait measured is about 10 s) and is given back. */
const STALL_MS = 5 * 60_000;
const FINISH_RETRY_MS = 5_000;
const FINISH_ATTEMPTS = 20;

export type ActiveAgentRender = { jobId: string; /** 0..1 */ progress: number; /** The video exists and only has to be reported. */ saved: boolean };

export type RenderedVideo = { blob: Blob; width: number; height: number; durationSec: number; discard?(): Promise<void> };

export type AgentRenderHost = {
    claim(jobId: string): Promise<DeviceRenderClaimResponse>;
    progress(jobId: string): Promise<void>;
    finish(jobId: string): Promise<void>;
    release(jobId: string, reason: DeviceRenderRelease["reason"]): Promise<void>;
    /** Whether the API answered that the render is no longer this browser's. */
    isGone(error: unknown): boolean;
    isUnsupported(error: unknown): boolean;
    render(claim: DeviceRenderClaimResponse, options: { signal: AbortSignal; onProgress: (progress: number) => void }): Promise<RenderedVideo>;
    /** The video of this job, if an earlier try already saved it (the page closed before reporting it). */
    findSaved(jobId: string): Promise<string | undefined>;
    save(claim: DeviceRenderClaimResponse, video: RenderedVideo): Promise<string>;
    discard(assetId: string): Promise<void>;
    /** The render being made, for the top bar; undefined when there is none. */
    changed(active: ActiveAgentRender | undefined): void;
    done(claim: DeviceRenderClaimResponse): void;
    now(): number;
    pause(ms: number): Promise<void>;
};

export class AgentRenderer {
    private readonly waiting = new Set<string>();
    private active: (ActiveAgentRender & { controller: AbortController }) | undefined;
    private running: Promise<void> | undefined;
    private closed = false;

    constructor(private readonly host: AgentRenderHost) {}

    /** A job the server told about: makes it if it waits for a web app, stops making it if it was canceled or went elsewhere. */
    offer(job: GenerationJob): void {
        if (job.kind !== "render") return;
        const here = job.render?.on === "device";
        if (this.active?.jobId === job.id) {
            if (!here || (isFinishedStatus(job.status) && job.status !== "succeeded")) this.active.controller.abort();
            return;
        }
        if (!here || job.status !== "queued") {
            this.waiting.delete(job.id);
            return;
        }
        if (this.closed) return;
        this.waiting.add(job.id);
        this.running ??= this.run().finally(() => { this.running = undefined; });
    }

    /** Takes no more renders; resolves once the one being made is finished. */
    async close(): Promise<void> {
        this.closed = true;
        this.waiting.clear();
        await this.running;
    }

    private async run() {
        // The set is read again after each render: more may have come in, and others may have gone.
        for (let [next] = this.waiting; next !== undefined; [next] = this.waiting) {
            this.waiting.delete(next);
            await this.make(next).catch((error: unknown) => console.warn("[agents] render failed", next, error));
        }
    }

    private async make(jobId: string) {
        const { host } = this;
        const controller = new AbortController();
        const { signal } = controller;
        // Set before the claim is answered: the same render may be offered again, or canceled, meanwhile.
        this.active = { jobId, progress: 0, saved: false, controller };
        let claim: DeviceRenderClaimResponse;
        try {
            claim = await host.claim(jobId);
        } catch (error) {
            // Another browser or the server has it. If the API just couldn't be reached, it offers the render again.
            if (!host.isGone(error)) console.warn("[agents] a render couldn't be claimed", jobId, error);
            this.active = undefined;
            return;
        }
        this.update({});

        let reportedAt = host.now();
        let movedAt = reportedAt;
        let giveUp!: (error: Error) => void;
        const stuck = new Promise<never>((_resolve, reject) => { giveUp = reject; });
        stuck.catch(() => undefined);
        const report = () => {
            reportedAt = host.now();
            if (!this.active?.saved && reportedAt - movedAt >= STALL_MS) return giveUp(new Error("the render made no progress"));
            host.progress(jobId).catch((error: unknown) => { if (host.isGone(error)) controller.abort(); });
        };
        const timer = setInterval(report, REPORT_MS);
        try {
            signal.throwIfAborted();
            let assetId = await host.findSaved(jobId);
            if (!assetId) {
                const video = await Promise.race([stuck, host.render(claim, {
                    signal,
                    onProgress: (progress) => {
                        if (signal.aborted) return;
                        movedAt = host.now();
                        this.update({ progress });
                        // The renderer's messages still arrive when a hidden tab's timers are held back.
                        if (host.now() - reportedAt >= REPORT_MS) report();
                    },
                })]);
                signal.throwIfAborted();
                const saving = host.save(claim, video);
                assetId = await Promise.race([stuck, saving]).catch((error: unknown) => {
                    void saving.then((late) => host.discard(late), () => undefined);
                    throw error;
                });
            }
            this.update({ progress: 1, saved: true });
            await this.finish(claim, assetId);
        } catch (error) {
            if (signal.aborted) return;
            controller.abort();
            console.warn("[agents] a render couldn't be made here", jobId, error);
            await host.release(jobId, host.isUnsupported(error) ? "unsupported" : "failed").catch(() => undefined);
        } finally {
            clearInterval(timer);
            this.active = undefined;
            host.changed(undefined);
        }
    }

    /** Reports the saved video. Without an answer the video stays: only a clear refusal means it isn't the user's to keep. */
    private async finish(claim: DeviceRenderClaimResponse, assetId: string) {
        const { host } = this;
        for (let attempt = 1; ; attempt++) {
            try {
                await host.finish(claim.job.id);
                host.done(claim);
                return;
            } catch (error) {
                if (host.isGone(error)) return host.discard(assetId);
                if (attempt >= FINISH_ATTEMPTS) {
                    console.warn("[agents] a finished render couldn't be reported", claim.job.id, error);
                    return;
                }
                await host.pause(FINISH_RETRY_MS);
            }
        }
    }

    private update(change: Partial<ActiveAgentRender>) {
        if (!this.active) return;
        Object.assign(this.active, change);
        const { jobId, progress, saved } = this.active;
        this.host.changed({ jobId, progress, saved });
    }
}
