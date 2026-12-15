import { useSyncExternalStore } from "react";
import {
    RENDER_MODEL_ID, STORY_LIMITS, animaticPlan, browserRenderSettleResponseSchema, browserRenderStartResponseSchema,
    clipPrompt, generationJobResponseSchema, isFinishedStatus, keyframePrompt, keyframeRefs, newStoryId, renderAssetIds,
    renderRequestSchema, renderSize, sheetPrompt, shotClipSeconds, shotVoice, shotVoiceLine, storyAnimaticRequestSchema,
    storyAspectFor, storyClipRequestSchema, storyClipResolution, storyImageModel, storyKeyframeRequestSchema,
    storyRenderPlan, storyRenderRequestSchema, storySheetRequestSchema, storyShots, storySpeechModel, storyVideoModel,
    type GenerationJob, type GenerationRequestInput, type ModelCatalogEntry, type RenderRequest, type Shot, type StoryRecord,
} from "@fantasmai/contracts";
import { t } from "@workbench/lib/i18n";
import { CloudApiError, cloudJson } from "../api";
import { refreshActiveJobs } from "../active-jobs";
import { catalogEntries, catalogEntry } from "../channels";
import { refreshCredits } from "../credits";
import { discard, uploadTemporary, uploadableImage } from "../models";
import { findFile, lastFrame, readFile, saveFile } from "./files";
import { addTake, applyShotUpdate, deriveStory, updateTake, type LocalStory, type LocalTake, type TakeTarget } from "./local-model";
import { changeStory, readStory, storyFiles, whenFilesLoaded } from "./local-store";
import {
    BrowserRenderCanceledError, BrowserRenderUnsupportedError, acquireWakeLock, checkBrowserRenderSupport,
    renderInBrowser, type BrowserRenderPhase,
} from "./render";

/**
 * Takes of a story kept in this browser: each is an ordinary generation (or render) on the server, built here the way
 * the server builds a stored story's (the prompt builders in contracts), from inputs uploaded as temporary files. Its
 * result is saved to the Library and the server's copy deleted. A take started before the page closed is picked up
 * when the story is opened again (followTakes); the server keeps an unfetched result for a week.
 */

export type TakeStart = { story: StoryRecord; takeId: string; jobId: string };

/** How long one read of a running job waits on the server for it to finish (GET /v1/generations/:id?wait=). */
const WAIT_SEC = 25;
const RETRY_MS = 10_000;

const refused = (code: "NOT_FOUND" | "VALIDATION_FAILED" | "MODEL_UNAVAILABLE", status = code === "NOT_FOUND" ? 404 : code === "VALIDATION_FAILED" ? 422 : 503) =>
    new CloudApiError(code, t(`errors:${code}`), status);

async function current(storyId: string): Promise<StoryRecord> {
    await whenFilesLoaded();
    const doc = await readStory(storyId);
    if (!doc) throw refused("NOT_FOUND");
    return deriveStory(doc, storyFiles());
}

function shotIn(story: StoryRecord, shotId: string) {
    const scene = story.scenes.find((entry) => entry.shots.some((shot) => shot.id === shotId));
    const shot = scene?.shots.find((entry) => entry.id === shotId);
    if (!scene || !shot) throw refused("NOT_FOUND");
    return { scene, shot };
}

/** Local files going into a job, as temporary server files (each content once a day). Images are converted if need be. */
async function upload(ids: string[], kind: "image" | "media" = "image"): Promise<Map<string, string>> {
    const uploaded = new Map<string, string>();
    for (const id of ids) {
        if (uploaded.has(id)) continue;
        const blob = await readFile(id);
        uploaded.set(id, await uploadTemporary(kind === "image" ? await uploadableImage(blob) : blob));
    }
    return uploaded;
}

function imageModel(modelId: string | undefined): ModelCatalogEntry {
    const model = catalogEntry(modelId ?? storyImageModel([...catalogEntries()])?.id ?? "");
    if (!model?.enabled || !model.capabilities.some((capability) => capability === "text_to_image" || capability === "image_edit_multi_ref")) throw refused("MODEL_UNAVAILABLE");
    return model;
}

async function submit(request: GenerationRequestInput): Promise<GenerationJob> {
    const { job } = await cloudJson("/v1/generations", generationJobResponseSchema, {
        method: "POST", body: JSON.stringify({ ...request, keep: false }), headers: { "Content-Type": "application/json" },
    });
    return job;
}

/** Records the started job as a take, follows it, and answers the story with it running. */
async function record(storyId: string, job: GenerationJob, take: Omit<LocalTake, "id" | "status" | "credits" | "jobId" | "createdAt">): Promise<TakeStart> {
    void refreshCredits();
    void refreshActiveJobs();
    const local: LocalTake = { ...take, id: newStoryId("tk"), status: job.status, credits: job.heldCredits, jobId: job.id, createdAt: new Date().toISOString() };
    const doc = await changeStory(storyId, (story) => addTake(story, local));
    // The story was deleted meanwhile: the job still runs, and its file still lands in the Library when it is followed.
    if (!doc) throw refused("NOT_FOUND");
    void follow(storyId, local.id);
    return { story: deriveStory(doc, storyFiles()), takeId: local.id, jobId: job.id };
}

// ── Starting takes (the server's StoryService.generate*, for a story kept here) ──

export async function generateSheet(storyId: string, input: unknown): Promise<TakeStart> {
    const request = storySheetRequestSchema.parse(input);
    const story = await current(storyId);
    const item = (request.target === "character" ? story.cast : story.locations).find((entry) => entry.id === request.targetId);
    if (!item) throw refused("NOT_FOUND");
    if (item.locked) throw refused("VALIDATION_FAILED");
    const model = imageModel(request.modelId);
    const refs = [...new Set([...item.refAssetIds, ...story.style.refAssetIds])].slice(0, model.maxReferenceImages ?? STORY_LIMITS.maxRefAssets);
    const uploaded = await upload(refs);
    const prompt = sheetPrompt(story, request.target, item, { note: request.note, withRefs: refs.length > 0 });
    const job = await submit({
        kind: "image", modelId: model.id, prompt, referenceAssetIds: refs.map((id) => uploaded.get(id)!),
        // A character's three views sit side by side; a place is framed like the story.
        aspectRatio: storyAspectFor(model, request.target === "character" ? "16:9" : story.aspect), count: 1,
    });
    return record(storyId, job, { target: request.target, targetId: item.id, kind: "image", modelId: model.id, prompt });
}

export async function generateKeyframe(storyId: string, shotId: string, input: unknown): Promise<TakeStart> {
    const request = storyKeyframeRequestSchema.parse(input);
    const story = await current(storyId);
    const { scene, shot } = shotIn(story, shotId);
    const model = imageModel(request.modelId);
    const refs = keyframeRefs(story, scene, shot, model.maxReferenceImages ?? STORY_LIMITS.maxRefAssets);
    const uploaded = await upload(refs);
    const prompt = keyframePrompt(story, scene, shot, { note: request.note, withRefs: refs.length > 0 });
    const job = await submit({
        kind: "image", modelId: model.id, prompt, referenceAssetIds: refs.map((id) => uploaded.get(id)!), aspectRatio: storyAspectFor(model, story.aspect), count: 1,
    });
    return record(storyId, job, { target: "shot", targetId: shot.id, kind: "image", modelId: model.id, prompt });
}

export async function generateVoiceLine(storyId: string, shotId: string): Promise<TakeStart> {
    const story = await current(storyId);
    const { shot } = shotIn(story, shotId);
    const text = shotVoiceLine(shot);
    if (!text) throw refused("VALIDATION_FAILED");
    const model = catalogEntry(storySpeechModel([...catalogEntries()])?.id ?? "");
    if (!model?.enabled || !model.capabilities.includes("text_to_speech")) throw refused("MODEL_UNAVAILABLE");
    const voice = shotVoice(story, shot);
    const job = await submit({ kind: "audio", modelId: model.id, text, voice, language: story.contentLocale });
    return record(storyId, job, { target: "voice", targetId: shot.id, kind: "audio", modelId: model.id, prompt: text, voice });
}

export async function generateClip(storyId: string, shotId: string, input: unknown): Promise<TakeStart> {
    const request = storyClipRequestSchema.parse(input);
    let story = await current(storyId);
    let { scene, shot } = shotIn(story, shotId);
    const model = catalogEntry(request.modelId ?? storyVideoModel([...catalogEntries()])?.id ?? "");
    if (!model?.enabled || !model.capabilities.includes("image_to_video_first")) throw refused("MODEL_UNAVAILABLE");
    const continued = await continueFrame(storyId, story, shot);
    if (continued) ({ story, scene, shot } = continued);
    const firstFrame = continued?.frame ?? shot.keyframeAssetId;
    if (!firstFrame) throw refused("VALIDATION_FAILED");
    const uploaded = await upload([firstFrame]);
    const prompt = clipPrompt(story, scene, shot, { note: request.note });
    const job = await submit({
        kind: "video", modelId: model.id, prompt, firstFrameAssetId: uploaded.get(firstFrame)!, aspectRatio: storyAspectFor(model, story.aspect),
        durationSec: shotClipSeconds(model, shot), resolution: storyClipResolution(model), generateAudio: false,
    });
    return record(storyId, job, { target: "clip", targetId: shot.id, kind: "video", modelId: model.id, prompt, firstFrame });
}

/**
 * A "continue" shot starts where the clip before it ends: that clip's last frame (read here once per clip and kept in
 * the Library) becomes the shot's keyframe. Null when the shot doesn't continue, the shot before has no clip, or the
 * frame can't be read (it then starts from its own keyframe, as on the server).
 */
async function continueFrame(storyId: string, story: StoryRecord, shot: Shot) {
    if (shot.transition !== "continue") return null;
    const shots = storyShots(story);
    const previous = shots[shots.findIndex((entry) => entry.id === shot.id) - 1];
    const clip = previous?.clipAssetId;
    if (!clip) return null;
    let frame = await findFile((metadata) => metadata.lastFrameOf === clip);
    if (!frame) {
        try {
            frame = await saveFile(await lastFrame(clip), { kind: "image", title: fileTitle(story, "shot"), metadata: { lastFrameOf: clip, story: storyId } });
        } catch (error) {
            console.warn("[stories] the clip before couldn't be read for its last frame", error);
            return null;
        }
    }
    if (frame === shot.keyframeAssetId) return { story, ...shotIn(story, shot.id), frame };
    const files = storyFiles();
    const doc = await changeStory(storyId, (saved) => applyShotUpdate(saved, shot.id, { keyframeAssetId: frame }, files, new Date().toISOString()));
    if (!doc) throw refused("NOT_FOUND");
    const next = deriveStory(doc, files);
    return { story: next, ...shotIn(next, shot.id), frame };
}

// ── The animatic and the render, rendered directly in this browser ──────────

export type ActiveBrowserRender = {
    takeId: string;
    phase: BrowserRenderPhase;
    progress: number;
    cancel: () => void;
};

const activeRenders = new Map<string, ActiveBrowserRender>();
const renderListeners = new Set<() => void>();
let unloadGuarded = false;

const preventUnload = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    event.returnValue = "";
};

function syncUnloadGuard() {
    if (typeof window === "undefined") return;
    if (activeRenders.size > 0 && !unloadGuarded) {
        window.addEventListener("beforeunload", preventUnload);
        unloadGuarded = true;
    } else if (activeRenders.size === 0 && unloadGuarded) {
        window.removeEventListener("beforeunload", preventUnload);
        unloadGuarded = false;
    }
}

function setActiveRender(key: string, entry: ActiveBrowserRender | undefined) {
    if (entry) activeRenders.set(key, entry);
    else activeRenders.delete(key);
    syncUnloadGuard();
    for (const listener of renderListeners) listener();
}

function updateActiveRender(key: string, phase: BrowserRenderPhase, progress: number) {
    const entry = activeRenders.get(key);
    if (!entry) return;
    if (entry.phase === phase && Math.abs(entry.progress - progress) < 0.005 && progress < 1) return;
    setActiveRender(key, { ...entry, phase, progress });
}

/** Live phase, progress and cancel handle for an in-browser animatic or final render in this tab. */
export function useActiveRender(storyId: string, target: "animatic" | "render"): ActiveBrowserRender | undefined {
    const key = `${storyId}:${target}`;
    return useSyncExternalStore(
        (listener) => {
            renderListeners.add(listener);
            return () => { renderListeners.delete(listener); };
        },
        () => activeRenders.get(key),
        () => undefined,
    );
}

async function finishBrowserRender(holdId: string, durationSec: number) {
    const path = `/v1/renders/browser/${encodeURIComponent(holdId)}/finish`;
    for (let attempt = 0; ; attempt++) {
        try {
            const { render } = await cloudJson(path, browserRenderSettleResponseSchema, {
                method: "POST",
                body: JSON.stringify({ durationSec }),
                headers: { "Content-Type": "application/json" },
            });
            return render;
        } catch (error) {
            const retryable = error instanceof CloudApiError
                ? (error.code === "NETWORK" || (error.status !== undefined && error.status >= 500))
                : true;
            if (!retryable || attempt >= 2) throw error;
            await pause(2_000);
        }
    }
}

async function cancelBrowserRenderHold(holdId: string): Promise<void> {
    await cloudJson(`/v1/renders/browser/${encodeURIComponent(holdId)}/cancel`, browserRenderSettleResponseSchema, {
        method: "POST",
    }).catch(() => undefined);
}

const renderLockName = (takeId: string) => `fantasmai-browser-render:${takeId}`;

async function startBrowserRender(storyId: string, target: "animatic" | "render", resolution: "720p" | "1080p"): Promise<TakeStart> {
    const renderKey = `${storyId}:${target}`;
    if (activeRenders.has(renderKey)) throw refused("VALIDATION_FAILED");

    const story = await current(storyId);
    const plan = target === "animatic" ? animaticPlan(story, resolution) : storyRenderPlan(story, resolution);
    if (!plan) throw refused("VALIDATION_FAILED");
    const request: RenderRequest = renderRequestSchema.parse(plan.request);

    const size = renderSize(request.aspectRatio ?? story.aspect, request.resolution);
    if (!(await checkBrowserRenderSupport(size))) {
        throw new BrowserRenderUnsupportedError(t("workbench:cloud.stories.render.unsupportedBrowser"));
    }
    if (activeRenders.has(renderKey)) throw refused("VALIDATION_FAILED");

    const { render: held } = await cloudJson("/v1/renders/browser", browserRenderStartResponseSchema, {
        method: "POST",
        body: JSON.stringify({ durationSec: plan.durationSec, resolution: request.resolution, title: request.title, target }),
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
    });
    void refreshCredits();

    const takeId = newStoryId("tk");
    const controller = new AbortController();
    setActiveRender(renderKey, { takeId, phase: "preparing", progress: 0, cancel: () => controller.abort() });

    let lockReady!: () => void;
    const lockAcquired = new Promise<void>((resolve) => { lockReady = resolve; });
    let decideRun!: (proceed: boolean) => void;
    const readyToRun = new Promise<boolean>((resolve) => { decideRun = resolve; });

    const runWithLock = async (task: () => Promise<void>) => {
        if (typeof navigator !== "undefined" && navigator.locks) {
            await navigator.locks.request(renderLockName(takeId), task);
        } else {
            await task();
        }
    };

    void runWithLock(async () => {
        lockReady();
        let releaseWakeLock = () => {};
        try {
            if (!(await readyToRun)) {
                await cancelBrowserRenderHold(held.id);
                void refreshCredits();
                return;
            }
            releaseWakeLock = await acquireWakeLock(controller.signal);
            const result = await renderInBrowser(request, {
                signal: controller.signal,
                onProgress: ({ phase, progress }) => updateActiveRender(renderKey, phase, progress),
            });
            const latest = await readStory(storyId);
            const assetId = await saveFile(result.blob, {
                kind: "video",
                title: fileTitle(latest ?? story, target),
                durationSec: result.durationSec,
                metadata: { story: storyId, target, modelId: RENDER_MODEL_ID, parentAssetIds: renderAssetIds(request), renderedIn: "browser" },
            });
            const settled = await finishBrowserRender(held.id, result.durationSec);
            if (settled.status !== "succeeded") {
                await settle(storyId, takeId, { status: "canceled", credits: 0, holdId: undefined }).catch(() => undefined);
                void refreshCredits();
                return;
            }
            await settle(storyId, takeId, {
                status: "succeeded",
                assetId,
                credits: settled.chargedCredits,
                durationSec: result.durationSec,
                holdId: undefined,
            }, settled.chargedCredits);
            void refreshCredits();
        } catch (error) {
            const canceled = controller.signal.aborted
                || error instanceof BrowserRenderCanceledError
                || (error instanceof DOMException && error.name === "AbortError");
            if (!canceled) console.warn("[stories] browser render failed", takeId, error);
            await cancelBrowserRenderHold(held.id);
            await settle(storyId, takeId, { status: canceled ? "canceled" : "failed", credits: 0, holdId: undefined }).catch(() => undefined);
            void refreshCredits();
        } finally {
            releaseWakeLock();
            if (activeRenders.get(renderKey)?.takeId === takeId) setActiveRender(renderKey, undefined);
        }
    });

    await lockAcquired;
    const local: LocalTake = {
        id: takeId,
        target,
        targetId: storyId,
        kind: "video",
        modelId: RENDER_MODEL_ID,
        prompt: request.title,
        status: "running",
        credits: held.credits,
        holdId: held.id,
        createdAt: new Date().toISOString(),
    };
    let doc: LocalStory | undefined;
    try {
        doc = await changeStory(storyId, (saved) => addTake(saved, local));
    } catch (error) {
        if (activeRenders.get(renderKey)?.takeId === takeId) setActiveRender(renderKey, undefined);
        decideRun(false);
        throw error;
    }
    if (!doc) {
        if (activeRenders.get(renderKey)?.takeId === takeId) setActiveRender(renderKey, undefined);
        decideRun(false);
        throw refused("NOT_FOUND");
    }
    decideRun(true);
    return { story: deriveStory(doc, storyFiles()), takeId, jobId: held.id };
}

export const renderAnimatic = (storyId: string, input: unknown) => startBrowserRender(storyId, "animatic", storyAnimaticRequestSchema.parse(input).resolution);
export const renderStory = (storyId: string, input: unknown) => startBrowserRender(storyId, "render", storyRenderRequestSchema.parse(input).resolution);

// ── Following takes until their files are here ──────────────────────────────

const following = new Set<string>();
const running = (take: Pick<LocalTake, "status">) => take.status === "queued" || take.status === "running";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Follows every take of the story still being made that this page isn't following yet (started before it opened, say). */
export function followTakes(story: LocalStory) {
    for (const take of story.takes) {
        if (!running(take) || following.has(take.id)) continue;
        if (take.jobId) {
            void follow(story.id, take.id);
        } else if (take.target === "animatic" || take.target === "render") {
            const active = activeRenders.get(`${story.id}:${take.target}`);
            if (active?.takeId !== take.id) void cleanupOrphanedRender(story.id, take);
        }
    }
}

async function cleanupOrphanedRender(storyId: string, take: LocalTake) {
    if (following.has(take.id)) return;
    following.add(take.id);
    try {
        const cleanup = async () => {
            if (take.holdId) await cancelBrowserRenderHold(take.holdId);
            await settle(storyId, take.id, { status: "canceled", credits: 0, holdId: undefined }).catch(() => undefined);
            void refreshCredits();
        };
        if (typeof navigator !== "undefined" && navigator.locks) {
            await navigator.locks.request(renderLockName(take.id), { ifAvailable: true }, async (lock) => {
                if (lock) await cleanup();
            });
        } else {
            await cleanup();
        }
    } catch (error) {
        console.warn("[stories] cleanup of interrupted browser render failed", take.id, error);
    } finally {
        following.delete(take.id);
    }
}

/** One tab follows a take (a Web Lock per take); another takes over if that tab closes. */
async function follow(storyId: string, takeId: string) {
    if (following.has(takeId)) return;
    following.add(takeId);
    try {
        const watch = () => watchTake(storyId, takeId);
        if (typeof navigator !== "undefined" && navigator.locks) await navigator.locks.request(`fantasmai-story-take:${takeId}`, watch);
        else await watch();
    } catch (error) {
        console.warn("[stories] following a take stopped", takeId, error);
    } finally {
        following.delete(takeId);
    }
}

async function watchTake(storyId: string, takeId: string): Promise<void> {
    for (;;) {
        const take = (await readStory(storyId))?.takes.find((item) => item.id === takeId);
        if (!take?.jobId || !running(take)) return;
        let job: GenerationJob;
        try {
            ({ job } = await cloudJson(`/v1/generations/${encodeURIComponent(take.jobId)}?wait=${WAIT_SEC}`, generationJobResponseSchema));
        } catch (error) {
            if (error instanceof CloudApiError && error.code === "NOT_FOUND") return void await settle(storyId, takeId, { status: "failed", errorCode: "NOT_FOUND", credits: 0, jobId: undefined });
            await pause(RETRY_MS);
            continue;
        }
        if (!isFinishedStatus(job.status)) {
            if (job.status !== take.status) await changeStory(storyId, (story) => updateTake(story, takeId, { status: job.status }));
            continue;
        }
        try {
            return await complete(storyId, take, job);
        } catch (error) {
            // Most likely the download: the server keeps the file for days, so it is tried again.
            console.warn("[stories] a finished take couldn't be saved yet", takeId, error);
            await pause(RETRY_MS);
        }
    }
}

async function settle(storyId: string, takeId: string, change: Partial<LocalTake>, charged?: number) {
    await changeStory(storyId, (story) => updateTake(story, takeId, change, { charged }));
}

async function complete(storyId: string, take: LocalTake, job: GenerationJob) {
    void refreshCredits();
    void refreshActiveJobs();
    const charged = job.chargedCredits ?? 0;
    const result = job.status === "succeeded" ? job.results.find((asset) => asset.kind === take.kind) : undefined;
    if (!result) {
        await settle(storyId, take.id, { status: job.status === "succeeded" ? "failed" : job.status, errorCode: job.errorCode ?? (job.status === "succeeded" ? "PROVIDER_FAILED" : undefined), credits: charged, jobId: undefined }, charged);
        discard(job.results.map((asset) => asset.id));
        return;
    }
    const response = await fetch(result.url);
    if (!response.ok) throw new Error(`[stories] result download failed: ${response.status}`);
    const blob = await response.blob();
    const story = await readStory(storyId);
    const assetId = await saveFile(blob, {
        kind: take.kind, title: fileTitle(story, take.target), durationSec: result.durationSec, metadata: { story: storyId, job: job.id },
    });
    await settle(storyId, take.id, { status: "succeeded", assetId, credits: charged, jobId: undefined, ...(result.durationSec ? { durationSec: result.durationSec } : {}) }, charged);
    discard(job.results.map((asset) => asset.id));
}

/** "<story> · Keyframe", as the file is named in the Library. */
function fileTitle(story: Pick<StoryRecord, "title" | "idea"> | undefined, target: TakeTarget): string {
    const name = story ? [...(story.title || story.idea)].slice(0, 60).join("") : "";
    const what = t(`workbench:cloud.stories.files.${target}`);
    return name ? `${name} · ${what}` : what;
}
