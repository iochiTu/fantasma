import {
    RENDER_RESOLUTIONS, isFinishedStatus, renderAssetIds, renderRequestSchema, type DeviceRenderRelease, type RenderRequest, type RenderResolution,
} from "@fantasmai/contracts";
import { ApiError } from "./errors";
import type { JobEvents } from "./events";
import type { AssetRow, JobRow, Store, TaskRow } from "./store";

/** A tab counts as connected for this long after its event stream last pinged (every 20 s). */
export const DEVICE_FRESH_MS = 60_000;
/** Tabs not seen for this long are forgotten. */
const DEVICE_FORGET_MS = 10 * 60_000;
/** A claimed render goes back once its tab hasn't reported for this long: page timers run once a minute in a hidden tab. */
export const DEVICE_LEASE_MS = 3 * 60_000;
/** How long an `auto` render waits for a connected tab to claim it (an open stream doesn't prove the page is awake)... */
export const DEVICE_CLAIM_MS = 60_000;
/** ...or, while a tab is busy with another render, for its turn. */
export const DEVICE_BUSY_MS = 10 * 60_000;
/** How long a `device` render waits in all before it fails. */
export const DEVICE_WAIT_MS = 2 * 60 * 60_000;
/** Time a render gets once a tab claims it, or once the server takes it over. */
const RENDER_TIME_MS = 30 * 60_000;
/** A tab gets this long for one too large for the server: 20 minutes of video in 1080p took 4 minutes here, and an old laptop is many times slower. */
const LONG_RENDER_TIME_MS = 2 * 60 * 60_000;
/** Claims a `device` render may lose (a closed tab, a failed render) before it fails. */
export const DEVICE_MAX_LOSSES = 3;
const RECHECK_MS = 5_000;

type Deps = {
    store: Store;
    events: Pick<JobEvents, "publish">;
    now: () => number;
    log: Pick<Console, "info" | "error">;
    /** Starts the job runner, for a render handed to the server. */
    wake: () => void;
};

/**
 * Agents' renders made by the user's own open web app (AGENT_RENDER_PLAN.md). Such a render is an ordinary job with the
 * provider "browser": it waits (`queued`) until a tab claims it, runs (`running`) while that tab keeps reporting, and ends
 * with the video in the tab's Library instead of an asset here. The job runner calls `watch` when one is due, so a tab that
 * never answers or disappears costs the agent some time, not its video: an `auto` render goes to the server, a `device` one
 * waits for a tab again. All state is in the database, like the runner's own.
 */
export class DeviceRenderJobs {
    constructor(private readonly deps: Deps) {}

    /** A tab that renders for agents is connected (called when its stream opens and at every ping). */
    async connected(userId: string, deviceId: string, maxResolution: RenderResolution): Promise<void> {
        await this.deps.store.touchRenderDevice(userId, deviceId, maxResolution, DEVICE_FORGET_MS);
    }

    /** Whether the user has a tab connected that can render at this resolution. */
    async available(userId: string, resolution: RenderResolution): Promise<boolean> {
        const enough = RENDER_RESOLUTIONS.slice(RENDER_RESOLUTIONS.indexOf(resolution));
        return this.deps.store.hasRenderDevice(userId, enough, this.deps.now() - DEVICE_FRESH_MS);
    }

    async waiting(userId: string): Promise<JobRow[]> {
        return this.deps.store.waitingDeviceJobs(userId);
    }

    /** Gives a waiting render to a tab, with the files it needs. Refused (NOT_FOUND) when another tab or the server has it. */
    async claim(userId: string, jobId: string, deviceId: string): Promise<{ job: JobRow; request: RenderRequest; assets: AssetRow[]; leaseSec: number }> {
        const { store, now } = this.deps;
        // Only a tab may make the large ones, so they are among those that wait for one.
        const waiting = await store.getJob(jobId, userId), time = waiting && this.waitsForDevice(waiting) ? LONG_RENDER_TIME_MS : RENDER_TIME_MS;
        const job = await store.claimDeviceTask(jobId, userId, deviceId, { leaseUntil: now() + DEVICE_LEASE_MS, deadlineAt: now() + time });
        if (!job) throw new ApiError("NOT_FOUND");
        this.changed(job);
        const request = renderRequestSchema.parse(job.request);
        return { job, request, assets: await store.assetsByIds(userId, renderAssetIds(request)), leaseSec: DEVICE_LEASE_MS / 1000 };
    }

    /** The tab is still rendering. NOT_FOUND tells it to stop: the job was canceled, ran out of time, or went elsewhere. */
    async progress(userId: string, jobId: string, deviceId: string): Promise<void> {
        if (!(await this.deps.store.renewDeviceTask(jobId, userId, deviceId, this.deps.now() + DEVICE_LEASE_MS))) throw new ApiError("NOT_FOUND");
    }

    /** The tab saved the video: charges the render and ends the job. */
    async finish(userId: string, jobId: string, deviceId: string): Promise<JobRow> {
        const job = await this.deps.store.completeDeviceTask(jobId, userId, deviceId);
        if (!job) throw new ApiError("NOT_FOUND");
        this.changed(job);
        this.deps.log.info(`[jobs] render ${job.id}: made by the user's web app`);
        return job;
    }

    /** The tab gives the render back: it can't make it, or is closing. */
    async release(userId: string, jobId: string, deviceId: string, reason: DeviceRenderRelease["reason"]): Promise<void> {
        const { store } = this.deps;
        const job = await store.getJob(jobId, userId);
        const released = job && await this.takeBack(job, { device: deviceId, userId }, reason);
        if (!released) throw new ApiError("NOT_FOUND");
    }

    /** A device render is due: hand it on if no tab claimed it in time or its tab went quiet, else look again later. */
    async watch(task: TaskRow): Promise<void> {
        const { store, now } = this.deps;
        const job = await store.getJob(task.jobId);
        if (!job || isFinishedStatus(job.status)) return;
        if (task.status === "submitted") {
            await this.takeBack(job, { expiredBy: now() }, "no report from the web app");
            return;
        }
        if (!this.waitsForDevice(job)) {
            const waited = now() - Date.parse(job.createdAt);
            if (waited >= DEVICE_BUSY_MS || (waited >= DEVICE_CLAIM_MS && !(await store.deviceJobRunning(job.userId)))) {
                await this.toServer(job, { unclaimed: true }, "no web app claimed it");
                return;
            }
        }
        await store.waitForDevice(task.id, now() + RECHECK_MS);
    }

    /** Only a tab may make it (`renderOn: "device"`); otherwise the server steps in. */
    private waitsForDevice(job: JobRow): boolean {
        return "renderOn" in job.request && job.request.renderOn === "device";
    }

    private async takeBack(job: JobRow, when: { expiredBy: number } | { device: string; userId: string }, reason: string): Promise<boolean> {
        if (!this.waitsForDevice(job)) return this.toServer(job, when, reason);
        const { store, log } = this.deps;
        const waiting = await store.requeueDeviceTask(job.id, when, { place: "device" });
        if (!waiting) return false;
        const [task] = await store.tasksForJobs([job.id]);
        if (task && task.attempts >= DEVICE_MAX_LOSSES) {
            log.error("[jobs] task failed", { taskId: task.id, jobId: job.id, code: "RENDER_FAILED", provider: task.provider });
            await store.failTask(task, "RENDER_FAILED", `the web app lost it ${task.attempts} times: ${reason}`);
            this.changed(await store.finishIfDone(job.id) ?? waiting);
        } else this.changed(waiting);
        return true;
    }

    private async toServer(job: JobRow, when: { unclaimed: true } | { expiredBy: number } | { device: string; userId: string }, reason: string): Promise<boolean> {
        const moved = await this.deps.store.requeueDeviceTask(job.id, when, { place: "server", deadlineAt: this.deps.now() + RENDER_TIME_MS });
        if (!moved) return false;
        this.deps.log.info(`[jobs] render ${job.id}: to the server (${reason})`);
        this.changed(moved);
        this.deps.wake();
        return true;
    }

    private changed(job: JobRow) {
        this.deps.events.publish(job.userId, job.id);
    }
}
