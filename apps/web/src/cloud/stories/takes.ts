import { useSyncExternalStore } from "react";
import {
    FALLBACK_CLIP_SECONDS, RENDER_MODEL_ID, STORY_LIMITS, animaticPlan, browserRenderSettleResponseSchema, browserRenderStartResponseSchema,
    clipPrompt, generationJobResponseSchema, isFinishedStatus, keyframePrompt, keyframeRefs, newStoryId, renderAssetIds,
    renderRequestSchema, renderSize, sheetPrompt, shotClipSeconds, shotVoice, shotVoiceLine, snapDuration, storyAnimaticRequestSchema,
    storyAspectFor, storyClipRequestSchema, storyClipResolution, storyImageModel, storyKeyframeRequestSchema,
    storyRenderPlan, storyRenderRequestSchema, storySheetRequestSchema, storyShots, storySpeechModel, storyVideoModel,
    type GenerationJob, type GenerationRequestInput, type ModelCatalogEntry, type RenderRequest, type Shot, type StoryRecord,
} from "@fantasmai/contracts";
import type { ModelMediaInput } from "@infinite-canvas/shared/model-http";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { t } from "@workbench/lib/i18n";
import { imageSizePresets } from "@workbench/lib/media-size";
import { requestAudioGeneration } from "@workbench/services/api/audio";
import { models } from "@workbench/services/api/models/runtime";
import type { VideoGenerationResult } from "@workbench/services/api/models/types";
import { createVideoGenerationTask, resolveGeneratedVideo, waitForVideoGenerationTask } from "@workbench/services/api/video";
import { readMediaBlob } from "@workbench/services/file-storage";
import { readImageBlob } from "@workbench/services/image-storage";
import { callScriptsReady } from "@workbench/stores/use-call-script-store";
import { channelWrites, resolveModelRequestConfig, useConfigStore } from "@workbench/stores/use-config-store";
import { CloudApiError, cloudJson } from "../api";
import { refreshActiveJobs } from "../active-jobs";
import { payingHeaders } from "../app-link/commands";
import { catalogEntries, catalogEntry } from "../channels";
import { refreshCredits } from "../credits";
import { isOwnKeyMode } from "../mode";
import { discard, uploadTemporary, uploadableImage } from "../models";
import { isLocalModel } from "../this-computer/models";
import { localEntryNamed } from "../this-computer/state";
import { findFile, lastFrame, localReferenceImage, readFile, saveFile } from "./files";
import { addTake, applyShotUpdate, deriveStory, updateTake, type LocalStory, type LocalTake, type TakeTarget } from "./local-model";
import { changeStory, fileDurationSec, libraryAsset, readStory, storyFiles, whenFilesLoaded } from "./local-store";
import { ownKeySpeechVoice, pickOwnKeyModel } from "./own-key";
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

/** Local images going into a job, as temporary server files (each content once a day), converted if need be. */
async function upload(ids: string[]): Promise<Map<string, string>> {
    const uploaded = new Map<string, string>();
    for (const id of ids) {
        if (uploaded.has(id)) continue;
        const blob = await readFile(id);
        uploaded.set(id, await uploadTemporary(await uploadableImage(blob)));
    }
    return uploaded;
}

function imageModel(modelId: string | undefined): ModelCatalogEntry {
    const model = catalogEntry(modelId ?? storyImageModel([...catalogEntries()])?.id ?? "");
    if (!model?.enabled || !model.capabilities.some((capability) => capability === "text_to_image" || capability === "image_edit_multi_ref")) throw refused("MODEL_UNAVAILABLE");
    return model;
}

async function submit(request: GenerationRequestInput, signal: AbortSignal | undefined): Promise<GenerationJob> {
    const { job } = await cloudJson("/v1/generations", generationJobResponseSchema, {
        method: "POST", body: JSON.stringify({ ...request, keep: false }), headers: { "Content-Type": "application/json", ...payingHeaders(signal) },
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

// ── Own-key takes (run directly via workbench channel scripts & browser adapters) ──

/** Not a job on our server: the user's own keys, or, in either mode, a model on their own computer. */
const isOwnTake = (modelId: string | undefined) => isOwnKeyMode() || isLocalModel(modelId);
const mostRefs = (modelValue: string) => localEntryNamed(modelValue)?.maxReferenceImages ?? STORY_LIMITS.maxRefAssets;

const activeLocalTakes = new Set<string>();
const localTakeLockName = (takeId: string) => `fantasmai-story-local-take:${takeId}`;

function localMediaInput(assetId: string): ModelMediaInput {
    const asset = libraryAsset(assetId);
    if (!asset || asset.kind !== "image") throw refused("NOT_FOUND");
    return { storageKey: asset.data.storageKey, url: asset.data.dataUrl };
}

async function resultImageToBlob(source: string): Promise<Blob> {
    return readImageBlob(undefined, source);
}

async function resultAudioToBlob(source: Blob | string): Promise<Blob> {
    return source instanceof Blob ? source : readMediaBlob(undefined, source);
}

async function resultVideoToBlob(result: VideoGenerationResult): Promise<Blob> {
    const resolved = await resolveGeneratedVideo(result);
    if ("external" in resolved) return readMediaBlob(undefined, resolved.external.url);
    return resolved.input instanceof Blob ? resolved.input : readMediaBlob(undefined, resolved.input);
}

async function runOwnKeyTake(
    storyId: string,
    take: Omit<LocalTake, "id" | "status" | "credits" | "jobId" | "createdAt">,
    execute: () => Promise<Blob>,
): Promise<TakeStart> {
    const takeId = newStoryId("tk");
    activeLocalTakes.add(takeId);

    let lockReady!: () => void;
    const lockAcquired = new Promise<void>((resolve) => { lockReady = resolve; });
    let decideRun!: (proceed: boolean) => void;
    const readyToRun = new Promise<boolean>((resolve) => { decideRun = resolve; });

    const runWithLock = async (task: () => Promise<void>) => {
        if (typeof navigator !== "undefined" && navigator.locks) {
            await navigator.locks.request(localTakeLockName(takeId), task);
        } else {
            await task();
        }
    };

    void runWithLock(async () => {
        lockReady();
        try {
            if (!(await readyToRun)) return;
            const blob = await execute();
            const latest = await readStory(storyId);
            const assetId = await saveFile(blob, {
                kind: take.kind,
                title: fileTitle(latest, take.target),
                metadata: { story: storyId, target: take.target, modelId: take.modelId },
            });
            const durationSec = fileDurationSec(libraryAsset(assetId));
            await settle(storyId, takeId, {
                status: "succeeded",
                assetId,
                credits: 0,
                ...(durationSec ? { durationSec } : {}),
            });
        } catch (error) {
            console.warn("[stories] own-key take failed", takeId, error);
            const message = error instanceof Error && error.message ? error.message : t("errors:PROVIDER_FAILED");
            toast.error(message, workbenchMessageOptions.error);
            await settle(storyId, takeId, { status: "failed", errorCode: "PROVIDER_FAILED", credits: 0 }).catch(() => undefined);
        } finally {
            activeLocalTakes.delete(takeId);
        }
    });

    await lockAcquired;
    const local: LocalTake = { ...take, id: takeId, status: "running", credits: 0, createdAt: new Date().toISOString() };
    let doc: LocalStory | undefined;
    try {
        doc = await changeStory(storyId, (saved) => addTake(saved, local));
    } catch (error) {
        activeLocalTakes.delete(takeId);
        decideRun(false);
        throw error;
    }
    if (!doc) {
        activeLocalTakes.delete(takeId);
        decideRun(false);
        throw refused("NOT_FOUND");
    }
    decideRun(true);
    return { story: deriveStory(doc, storyFiles()), takeId, jobId: takeId };
}

// ── Starting takes (the server's StoryService.generate*, for a story kept here) ──

export async function generateSheet(storyId: string, input: unknown): Promise<TakeStart> {
    const request = storySheetRequestSchema.parse(input);
    const story = await current(storyId);
    const item = (request.target === "character" ? story.cast : story.locations).find((entry) => entry.id === request.targetId);
    if (!item) throw refused("NOT_FOUND");
    if (item.locked) throw refused("VALIDATION_FAILED");
    if (isOwnTake(request.modelId)) {
        await Promise.all([callScriptsReady, channelWrites.flush()]);
        const config = useConfigStore.getState().config;
        const modelValue = pickOwnKeyModel(config, "image", request.modelId);
        if (!modelValue) throw refused("MODEL_UNAVAILABLE");
        const call = resolveModelRequestConfig(config, modelValue);
        const refs = [...new Set([...item.refAssetIds, ...story.style.refAssetIds])].slice(0, mostRefs(modelValue));
        const images = refs.map(localMediaInput);
        const prompt = sheetPrompt(story, request.target, item, { note: request.note, withRefs: refs.length > 0 });
        // A character's three views sit side by side; a place is framed like the story.
        const aspect = request.target === "character" ? "16:9" : story.aspect;
        const size = imageSizePresets["1k"][aspect] ?? "1024x1024";
        return runOwnKeyTake(
            storyId,
            { target: request.target, targetId: item.id, kind: "image", modelId: modelValue, prompt },
            async () => {
                const results = await models.generateImages({ call, prompt, images, options: { size, ratio: aspect, resolution: "1K", count: 1 } });
                if (!results[0]) throw new Error(t("errors:PROVIDER_FAILED"));
                return resultImageToBlob(results[0]);
            },
        );
    }
    const model = imageModel(request.modelId);
    const refs = [...new Set([...item.refAssetIds, ...story.style.refAssetIds])].slice(0, model.maxReferenceImages ?? STORY_LIMITS.maxRefAssets);
    const uploaded = await upload(refs);
    const prompt = sheetPrompt(story, request.target, item, { note: request.note, withRefs: refs.length > 0 });
    const job = await submit({
        kind: "image", modelId: model.id, prompt, referenceAssetIds: refs.map((id) => uploaded.get(id)!),
        // A character's three views sit side by side; a place is framed like the story.
        aspectRatio: storyAspectFor(model, request.target === "character" ? "16:9" : story.aspect), count: 1,
    }, undefined);
    return record(storyId, job, { target: request.target, targetId: item.id, kind: "image", modelId: model.id, prompt });
}

/** `payer`: a signal that names who pays (app-link/commands.ts), for an assistant's work. It stops nothing. */
export async function generateKeyframe(storyId: string, shotId: string, input: unknown, payer?: AbortSignal): Promise<TakeStart> {
    const request = storyKeyframeRequestSchema.parse(input);
    const story = await current(storyId);
    const { scene, shot } = shotIn(story, shotId);
    if (isOwnTake(request.modelId)) {
        await Promise.all([callScriptsReady, channelWrites.flush()]);
        const config = useConfigStore.getState().config;
        const modelValue = pickOwnKeyModel(config, "image", request.modelId);
        if (!modelValue) throw refused("MODEL_UNAVAILABLE");
        const call = resolveModelRequestConfig(config, modelValue);
        const refs = keyframeRefs(story, scene, shot, mostRefs(modelValue));
        const images = refs.map(localMediaInput);
        const prompt = keyframePrompt(story, scene, shot, { note: request.note, withRefs: refs.length > 0 });
        const size = imageSizePresets["1k"][story.aspect] ?? "1024x1024";
        return runOwnKeyTake(
            storyId,
            { target: "shot", targetId: shot.id, kind: "image", modelId: modelValue, prompt },
            async () => {
                const results = await models.generateImages({ call, prompt, images, options: { size, ratio: story.aspect, resolution: "1K", count: 1 } });
                if (!results[0]) throw new Error(t("errors:PROVIDER_FAILED"));
                return resultImageToBlob(results[0]);
            },
        );
    }
    const model = imageModel(request.modelId);
    const refs = keyframeRefs(story, scene, shot, model.maxReferenceImages ?? STORY_LIMITS.maxRefAssets);
    const uploaded = await upload(refs);
    const prompt = keyframePrompt(story, scene, shot, { note: request.note, withRefs: refs.length > 0 });
    const job = await submit({
        kind: "image", modelId: model.id, prompt, referenceAssetIds: refs.map((id) => uploaded.get(id)!), aspectRatio: storyAspectFor(model, story.aspect), count: 1,
    }, payer);
    return record(storyId, job, { target: "shot", targetId: shot.id, kind: "image", modelId: model.id, prompt });
}

export async function generateVoiceLine(storyId: string, shotId: string, modelId?: string, payer?: AbortSignal): Promise<TakeStart> {
    const story = await current(storyId);
    const { shot } = shotIn(story, shotId);
    const text = shotVoiceLine(shot);
    if (!text) throw refused("VALIDATION_FAILED");
    const voice = shotVoice(story, shot);
    if (isOwnKeyMode()) {
        await Promise.all([callScriptsReady, channelWrites.flush()]);
        const config = useConfigStore.getState().config;
        const modelValue = pickOwnKeyModel(config, "audio", modelId);
        if (!modelValue) throw refused("MODEL_UNAVAILABLE");
        resolveModelRequestConfig(config, modelValue);
        const audioConfig = {
            ...config,
            model: modelValue,
            audioModel: modelValue,
            audioVoice: ownKeySpeechVoice(voice),
            audioFormat: config.audioFormat || "mp3",
        };
        return runOwnKeyTake(
            storyId,
            { target: "voice", targetId: shot.id, kind: "audio", modelId: modelValue, prompt: text, voice },
            async () => resultAudioToBlob(await requestAudioGeneration(audioConfig, text)),
        );
    }
    const model = catalogEntry(storySpeechModel([...catalogEntries()])?.id ?? "");
    if (!model?.enabled || !model.capabilities.includes("text_to_speech")) throw refused("MODEL_UNAVAILABLE");
    const job = await submit({ kind: "audio", modelId: model.id, text, voice, language: story.contentLocale }, payer);
    return record(storyId, job, { target: "voice", targetId: shot.id, kind: "audio", modelId: model.id, prompt: text, voice });
}

export async function generateClip(storyId: string, shotId: string, input: unknown, payer?: AbortSignal): Promise<TakeStart> {
    const request = storyClipRequestSchema.parse(input);
    let story = await current(storyId);
    let { scene, shot } = shotIn(story, shotId);
    if (isOwnTake(request.modelId)) {
        await Promise.all([callScriptsReady, channelWrites.flush()]);
        const config = useConfigStore.getState().config;
        const modelValue = pickOwnKeyModel(config, "video", request.modelId);
        if (!modelValue) throw refused("MODEL_UNAVAILABLE");
        resolveModelRequestConfig(config, modelValue);
        const continued = await continueFrame(storyId, story, shot);
        if (continued) ({ story, scene, shot } = continued);
        const firstFrame = continued?.frame ?? shot.keyframeAssetId;
        if (!firstFrame) throw refused("VALIDATION_FAILED");
        const refImage = localReferenceImage(firstFrame);
        const prompt = clipPrompt(story, scene, shot, { note: request.note });
        const here = localEntryNamed(modelValue), seconds = snapDuration(shot.durationSec, here?.durationsSec ?? FALLBACK_CLIP_SECONDS);
        const videoConfig = {
            ...config,
            model: modelValue,
            videoModel: modelValue,
            size: story.aspect,
            videoSeconds: String(seconds),
            vquality: here ? storyClipResolution(here) : "720p",
            videoGenerateAudio: "false",
            videoMode: "frames",
        };
        return runOwnKeyTake(
            storyId,
            { target: "clip", targetId: shot.id, kind: "video", modelId: modelValue, prompt, firstFrame },
            async () => {
                const task = await createVideoGenerationTask(videoConfig, prompt, [refImage]);
                const result = await waitForVideoGenerationTask(videoConfig, task);
                return resultVideoToBlob(result);
            },
        );
    }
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
    }, payer);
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

async function startBrowserRender(storyId: string, target: "animatic" | "render", resolution: "720p" | "1080p", payer?: AbortSignal): Promise<TakeStart> {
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

    const ownKey = isOwnKeyMode();
    const held = ownKey
        ? undefined
        : (await cloudJson("/v1/renders/browser", browserRenderStartResponseSchema, {
            method: "POST",
            body: JSON.stringify({ durationSec: plan.durationSec, resolution: request.resolution, title: request.title, target, client: "web" }),
            headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID(), ...payingHeaders(payer) },
        })).render;
    if (held) void refreshCredits();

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
                if (held) {
                    await cancelBrowserRenderHold(held.id);
                    void refreshCredits();
                }
                return;
            }
            releaseWakeLock = await acquireWakeLock(controller.signal);
            const result = await renderInBrowser(request, {
                signal: controller.signal,
                onProgress: ({ phase, progress }) => updateActiveRender(renderKey, phase, progress),
            });
            const latest = await readStory(storyId);
            const { blob, width, height, durationSec } = result;
            const assetId = await saveFile(blob, {
                kind: "video", width, height, durationSec, title: fileTitle(latest ?? story, target),
                metadata: { story: storyId, target, modelId: RENDER_MODEL_ID, parentAssetIds: renderAssetIds(request), renderedIn: "browser" },
            }).finally(result.discard);
            if (!held) {
                await settle(storyId, takeId, {
                    status: "succeeded",
                    assetId,
                    credits: 0,
                    durationSec: result.durationSec,
                    holdId: undefined,
                });
                return;
            }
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
            if (held) await cancelBrowserRenderHold(held.id);
            await settle(storyId, takeId, { status: canceled ? "canceled" : "failed", credits: 0, holdId: undefined }).catch(() => undefined);
            if (held) void refreshCredits();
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
        credits: held?.credits ?? 0,
        ...(held ? { holdId: held.id } : {}),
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
    return { story: deriveStory(doc, storyFiles()), takeId, jobId: held?.id ?? takeId };
}

export const renderAnimatic = (storyId: string, input: unknown) => startBrowserRender(storyId, "animatic", storyAnimaticRequestSchema.parse(input).resolution);
export const renderStory = (storyId: string, input: unknown, payer?: AbortSignal) => startBrowserRender(storyId, "render", storyRenderRequestSchema.parse(input).resolution, payer);
/** Stops a render of this story made in this tab. */
export const stopRender = (storyId: string) => activeRenders.get(`${storyId}:render`)?.cancel();

// ── Following takes until their files are here ──────────────────────────────

const following = new Set<string>();
const running = (take: Pick<LocalTake, "status">) => take.status === "queued" || take.status === "running";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Follows every take of the story still being made that this page isn't following yet (started before it opened, say). */
export function followTakes(story: LocalStory) {
    const ownKey = isOwnKeyMode();
    for (const take of story.takes) {
        if (!running(take) || following.has(take.id)) continue;
        if (take.jobId) {
            if (!ownKey) void follow(story.id, take.id);
        } else if (take.target === "animatic" || take.target === "render") {
            if (take.holdId && ownKey) continue;
            const active = activeRenders.get(`${story.id}:${take.target}`);
            if (active?.takeId !== take.id) void cleanupOrphanedRender(story.id, take);
        } else if (!activeLocalTakes.has(take.id)) {
            void cleanupOrphanedLocalTake(story.id, take);
        }
    }
}

async function cleanupOrphanedLocalTake(storyId: string, take: LocalTake) {
    if (following.has(take.id)) return;
    following.add(take.id);
    try {
        const cleanup = async () => {
            await settle(storyId, take.id, { status: "failed", errorCode: "PROVIDER_FAILED", credits: 0 }).catch(() => undefined);
        };
        if (typeof navigator !== "undefined" && navigator.locks) {
            await navigator.locks.request(localTakeLockName(take.id), { ifAvailable: true }, async (lock) => {
                if (lock) await cleanup();
            });
        } else {
            await cleanup();
        }
    } catch (error) {
        console.warn("[stories] cleanup of interrupted own-key take failed", take.id, error);
    } finally {
        following.delete(take.id);
    }
}

async function cleanupOrphanedRender(storyId: string, take: LocalTake) {
    if (following.has(take.id)) return;
    following.add(take.id);
    try {
        const cleanup = async () => {
            const hasCloudHold = Boolean(take.holdId && !isOwnKeyMode());
            if (hasCloudHold && take.holdId) await cancelBrowserRenderHold(take.holdId);
            await settle(storyId, take.id, { status: "canceled", credits: 0, holdId: undefined }).catch(() => undefined);
            if (hasCloudHold) void refreshCredits();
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
