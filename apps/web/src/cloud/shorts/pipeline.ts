import {
    FALLBACK_CLIP_SECONDS, SERVER_RENDER_LIMITS, browserRenderSettleResponseSchema, browserRenderStartResponseSchema,
    IDEMPOTENCY_HEADER, estimateCredits, generationJobResponseSchema, generationRequestSchema, isFinishedStatus, parseShortDraft, renderRequestSchema, renderSize, requestIssues,
    renderTimeline, sheetPrompt, shortDraftPrompt, shortTimelineCaptions, snapDuration, storyImageModel, storySpeechModel, storyVideoModel, styleBibleSchema,
    type AspectRatio, type AudioCue, type FrameMode, type GenerationJob, type ModelCatalogEntry, type RenderResolution,
} from "@fantasmai/contracts";
import type { CanvasAssetInput } from "@infinite-canvas/plugin-sdk";
import { t } from "@workbench/lib/i18n";
import { imageSizePresets } from "@workbench/lib/media-size";
import { requestAudioGeneration } from "@workbench/services/api/audio";
import { models } from "@workbench/services/api/models/runtime";
import { createVideoGenerationTask, resolveGeneratedVideo, waitForVideoGenerationTask } from "@workbench/services/api/video";
import { readMediaBlob } from "@workbench/services/file-storage";
import { readImageBlob } from "@workbench/services/image-storage";
import { useAssetStore, type Asset } from "@workbench/stores/use-asset-store";
import { callScriptsReady } from "@workbench/stores/use-call-script-store";
import { channelWrites, resolveModelRequestConfig, useConfigStore } from "@workbench/stores/use-config-store";
import { refreshActiveJobs } from "../active-jobs";
import { CloudApiError, cloudJson } from "../api";
import { payingCommand, payingHeaders } from "../app-link/commands";
import { catalogEntries } from "../channels";
import { cloudEnabled } from "../config";
import { refreshCredits } from "../credits";
import { isOwnKeyMode } from "../mode";
import { discard, uploadTemporary, uploadableImage } from "../models";
import { lastFrame, localReferenceImage, readFile, saveFile, videoFrameAt } from "../stories/files";
import { fileDurationSec, libraryAsset, whenFilesLoaded } from "../stories/local-store";
import { ownKeySpeechVoice, pickOwnKeyModel } from "../stories/own-key";
import { BrowserRenderUnsupportedError, acquireWakeLock, checkBrowserRenderSupport, renderInBrowser } from "../stories/render";
import { OUTRO_ASSET_ID, OUTRO_DURATION_SEC, defaultOutroTitle, renderOutroCardBlob } from "./branding";
import { isLocalModel } from "../this-computer/models";
import { preferredLocalEntry } from "../this-computer/offer";
import { localEntries, localEntryNamed } from "../this-computer/state";
import { clipSoundPlays, keepOwnScenes, shotSpeaksNatively, voiceReads } from "./footage";
import { shortRenderCredits } from "./render-price";
import {
    mcpCancelGeneration, mcpDraftShort, mcpGenerateImage, mcpGenerateSpeech, mcpGenerateVideo, mcpGetGeneration,
    mcpRenderVideo, mcpUploadAudio,
} from "./mcp-client";
import { jobCanceler, runPaidJob } from "./paid-jobs";
import { resolveStyleHint, scriptProblem, shotCharacters, shotSeconds, shotVisualPrompt, shotVoiceId, voiceForShot, type ScriptProblem } from "./script";
import { recordShotMedia } from "./shot-takes";
import {
    newShortShot, patchShortProject, readShortProject, type ShortCharacter, type ShortProject, type ShortProjectShot, type ShortRenderRecord,
} from "./store";

const WAIT_SEC = 25;
const MAX_UPLOAD_AUDIO_BYTES = 20 * 1024 * 1024;
const RENDER_PHASE_KEYS = {
    preparing: "workbench:cloud.stories.render.phasePreparing",
    audio: "workbench:cloud.stories.render.phaseAudio",
    rendering: "workbench:cloud.stories.render.phaseRendering",
    finalizing: "workbench:cloud.stories.render.phaseFinalizing",
} as const;

export type PipelinePhase = "idle" | "script" | "visuals" | "voiceover" | "render" | "done" | "failed" | "canceled";

export type PipelineProgress = {
    phase: PipelinePhase;
    stepLabel: string;
    detail?: string;
    progress: number;
    mcpTool?: string;
    error?: string;
};

export function isShortsOwnKey(): boolean {
    return !cloudEnabled || isOwnKeyMode();
}

export function scriptProblemMessage(problem: ScriptProblem): string {
    if (problem.key === "shotEmpty") return t("workbench:cloud.shorts.errors.shotEmpty", { number: problem.number });
    if (problem.key === "tooLong") return t("workbench:cloud.shorts.errors.tooLong", { max: problem.max });
    return t("workbench:cloud.shorts.errors.noShots");
}

type VisualSettings = Pick<ShortProject, "id" | "aspectRatio" | "resolution" | "voiceoverEnabled" | "imageModelId" | "videoModelId" | "animationModelId">;

/** Keep the model shown in Settings, the estimate and the submitted request in sync. */
export function cloudShortModels(project: Pick<ShortProject, "imageModelId" | "videoModelId" | "animationModelId" | "speechModelId">) {
    const catalog = catalogEntries().filter((entry) => entry.enabled);
    // The models on the user's own computer are at the end, so none is taken unless the user picked it or starts with it.
    const offered = [...catalog, ...localEntries()], localVideo = preferredLocalEntry("video");
    const videoModels = offered.filter((entry) => entry.capabilities.includes("text_to_video"));
    const animationModels = offered.filter((entry) => entry.capabilities.includes("image_to_video_first"));
    const imageModels = offered.filter((entry) => entry.capabilities.includes("text_to_image"));
    const speechModels = catalog.filter((entry) => entry.capabilities.includes("text_to_speech"));
    const video = storyVideoModel(catalog);
    const image = storyImageModel(catalog);
    return {
        videoModels, animationModels, imageModels, speechModels,
        video: videoModels.find((m) => m.id === project.videoModelId)
            ?? localVideo
            ?? (video?.capabilities.includes("text_to_video") ? video : undefined)
            ?? videoModels.find((m) => m.tier === "fast") ?? videoModels[0],
        animation: animationModels.find((m) => m.id === project.animationModelId) ?? (localVideo?.capabilities.includes("image_to_video_first") ? localVideo : video),
        image: imageModels.find((m) => m.id === project.imageModelId)
            ?? preferredLocalEntry("image")
            ?? (image?.capabilities.includes("text_to_image") ? image : undefined)
            ?? imageModels.find((m) => m.tier === "fast") ?? imageModels[0],
        speech: speechModels.find((m) => m.id === project.speechModelId) ?? storySpeechModel(catalog),
    };
}

function requireModel(model?: ModelCatalogEntry) {
    if (!model) throw new CloudApiError("MODEL_UNAVAILABLE", t("errors:MODEL_UNAVAILABLE"), 503);
    return model;
}

function pickVideoDuration(model: ModelCatalogEntry, desired: number): number {
    return snapDuration(desired, model.durationsSec?.length ? model.durationsSec : FALLBACK_CLIP_SECONDS);
}

function pickVideoResolution(model: ModelCatalogEntry, preferred: RenderResolution): string {
    const resolutions = model.resolutions ?? [];
    if (!resolutions.length) return preferred;
    // The one that suits this computer.
    if (isLocalModel(model.id)) return resolutions[0]!;
    if (resolutions.includes(preferred)) return preferred;
    if (preferred === "720p" && resolutions.includes("768p")) return "768p";
    return resolutions[0]!;
}

function pickAspectRatio(model: ModelCatalogEntry, preferred: AspectRatio): AspectRatio {
    if (!model.aspectRatios?.length || model.aspectRatios.includes(preferred)) return preferred;
    return model.aspectRatios[0]!;
}

export function shotContinuesPrev(project: ShortProject, shot: ShortProjectShot): boolean {
    const index = project.shots.findIndex((item) => item.id === shot.id);
    return Boolean(shot.continueFromPrev && shot.visualKind === "video" && !shot.approvedFrame && index > 0);
}

export type VisualAction = "generate" | "still" | "animate";

function visualInput(project: ShortProject, shot: ShortProjectShot, action: VisualAction, overrideFirstFrame?: string) {
    // A locked frame (or continued previous frame) already contains the scene. Video models take either frames or references.
    const firstFrame = action === "animate" ? shot.approvedFrame?.assetId : overrideFirstFrame;
    const { refs, direction } = firstFrame ? { refs: [], direction: "" } : shotCharacters(project, shot);
    const kind: ShortProjectShot["visualKind"] = action === "still" ? "image" : firstFrame ? "video" : shot.visualKind;
    const speaking = kind === "video" && shotSpeaksNatively(shot);
    const speakingDirection = speaking ? `Speaking directly on camera with natural synchronized lip movement saying: "${shot.caption.trim()}"` : "";
    const prompt = [shotVisualPrompt(project, shot), direction, firstFrame && shot.camera?.trim(), speakingDirection].filter(Boolean).join("\n");
    return { kind, prompt, firstFrame, refs, speaking };
}

function cloudVisual(project: ShortProject, shot: ShortProjectShot, action: VisualAction, models: ReturnType<typeof cloudShortModels>, overrideFirstFrame?: string) {
    const { kind, prompt, firstFrame, refs, speaking } = visualInput(project, shot, action, overrideFirstFrame);
    const model = kind === "image" ? models.image : firstFrame ? models.animation : models.video;
    if (!model) return null;
    const base = { modelId: model.id, prompt, aspectRatio: pickAspectRatio(model, project.aspectRatio), referenceAssetIds: refs };
    const request = kind === "image" ? { ...base, kind, count: 1 } as const : {
        ...base, kind, firstFrameAssetId: firstFrame,
        durationSec: pickVideoDuration(model, shot.durationSec),
        resolution: pickVideoResolution(model, project.resolution),
        generateAudio: !project.voiceoverEnabled || speaking,
    } as const;
    return { model, request };
}

export function visualCredits(project: ShortProject, shot: ShortProjectShot, action: VisualAction, models: ReturnType<typeof cloudShortModels>) {
    const overrideFirstFrame = action === "generate" && shotContinuesPrev(project, shot) ? "prev" : undefined;
    const plan = cloudVisual(project, shot, action, models, overrideFirstFrame);
    if (!plan || requestIssues(plan.model, plan.request).referenceAssetIds) return null;
    if (plan.request.referenceAssetIds.length && !generationRequestSchema.safeParse(plan.request).success) return null;
    return estimateCredits(plan.model, plan.request);
}

/** Check the whole selection before the first paid visual, including references on later shots. */
export async function checkShotReferences(project: ShortProject, shots: ShortProjectShot[], action: VisualAction) {
    if (!project.cast?.length || action === "animate") return;
    await whenFilesLoaded();
    const models = isShortsOwnKey() ? null : cloudShortModels(project);
    for (const shot of shots) {
        if (action === "generate" && shotContinuesPrev(project, shot)) continue;
        const { refs } = shotCharacters(project, shot);
        if (!refs.length) continue;
        const number = project.shots.findIndex((item) => item.id === shot.id) + 1;
        if (refs.some((id) => libraryAsset(id)?.kind !== "image")) {
            throw new Error(t("workbench:cloud.shorts.cast.missing", { number }));
        }
        if (!models) continue;
        const plan = cloudVisual(project, shot, action, models);
        if (!plan || requestIssues(plan.model, plan.request).referenceAssetIds) {
            throw new Error(t("workbench:cloud.shorts.cast.unsupported", { number }));
        }
        const result = generationRequestSchema.safeParse(plan.request);
        if (!result.success) throw new Error(t("workbench:cloud.shorts.cast.invalid", { number }));
    }
}

export function needsSpeech(project: ShortProject, shot: ShortProjectShot) {
    const id = shotVoiceId(shot, project);
    return voiceReads(project, shot) && Boolean(shot.caption.trim()) && (!id || (useAssetStore.getState().hydrated && !libraryAsset(id)));
}

export function lineCredits(project: ShortProject, shot: ShortProjectShot, model?: ModelCatalogEntry) {
    if (!needsSpeech(project, shot)) return 0;
    return model ? estimateCredits(model, {
        kind: "audio", modelId: model.id, text: shot.caption.trim(), voice: voiceForShot(project, shot).voice,
    }) : null;
}

function stillSeconds(shot: ShortProjectShot, voiced: boolean) {
    return Math.min(60, Math.max(1, shot.durationSec, voiced && shot.voiceAtSec === undefined && shot.voiceDurationSec ? Math.ceil(shot.voiceDurationSec + 0.4) : 0));
}

export function plannedSeconds(project: ShortProject) {
    const model = !isShortsOwnKey() && cloudShortModels(project).video;
    const hasOutro = Boolean(project.branding?.outroEnabled && project.shots.length > 0);
    const clips = project.shots.map((shot) => ({ crossfade: shot.crossfade ?? project.crossfadeEnabled }));
    const durations = project.shots.map((shot) => {
        const voice = voiceReads(project, shot) && shotVoiceId(shot, project);
        if (shot.visualKind === "image") return stillSeconds(shot, Boolean(voice && libraryAsset(voice)));
        if (shot.localAssetId) return shotSeconds(shot, fileDurationSec(libraryAsset(shot.localAssetId)));
        return model ? pickVideoDuration(model, shot.durationSec) : snapDuration(shot.durationSec, FALLBACK_CLIP_SECONDS);
    });
    if (hasOutro) {
        clips.push({ crossfade: true });
        durations.push(OUTRO_DURATION_SEC);
    }
    return renderTimeline(clips, durations).durationSec;
}

export function estimateShortCredits(project: ShortProject) {
    if (isShortsOwnKey() || !project.shots.length) return null;
    const models = cloudShortModels(project);
    let visuals = 0;
    let voices = 0;
    for (const shot of project.shots) {
        if (!shot.localAssetId && project.visualSource !== "library") {
            const cost = visualCredits(project, shot, "generate", models);
            if (cost === null) return null;
            visuals += cost;
        }
        const cost = lineCredits(project, shot, models.speech);
        if (cost === null) return null;
        voices += cost;
    }
    // The server's price when this browser can't render it (render-price.ts).
    const render = shortRenderCredits(plannedSeconds(project), project.aspectRatio, project.resolution);
    return { total: visuals + voices + render, visuals, voices, render };
}

export function problemMessage(error: unknown, fallback: string): string {
    if (error instanceof CloudApiError) return error.message;
    if (error instanceof BrowserRenderUnsupportedError) return t("workbench:cloud.stories.render.unsupportedBrowser");
    if (error instanceof Error && error.message) return error.message;
    return fallback;
}

function isAbortError(error: unknown, signal: AbortSignal): boolean {
    return signal.aborted || (error instanceof DOMException && error.name === "AbortError") || (error instanceof Error && error.name === "AbortError");
}

const cancelCloudJob = jobCanceler(mcpCancelGeneration, () => {
    void refreshCredits();
    void refreshActiveJobs();
});

/** Starts a paid job through the MCP tool, or, when it is made for an assistant, as a generation that its key pays for. */
async function startJob<Args extends { idempotencyKey?: string }>(kind: "image" | "video" | "audio", { idempotencyKey, ...input }: Args, signal: AbortSignal, tool: (input: Args) => Promise<{ job: GenerationJob }>): Promise<GenerationJob> {
    if (!payingCommand(signal)) return (await tool({ ...input, idempotencyKey } as Args)).job;
    const { job } = await cloudJson("/v1/generations", generationJobResponseSchema, {
        method: "POST", body: JSON.stringify({ kind, ...input, keep: false }),
        headers: { "Content-Type": "application/json", ...(idempotencyKey ? { [IDEMPOTENCY_HEADER]: idempotencyKey } : {}), ...payingHeaders(signal) },
    });
    return job;
}

async function waitCloudJob(jobId: string, signal: AbortSignal): Promise<GenerationJob> {
    for (;;) {
        let job: GenerationJob;
        try {
            signal.throwIfAborted();
            ({ job } = await mcpGetGeneration(jobId, WAIT_SEC, signal));
        } catch (error) {
            if (isAbortError(error, signal)) cancelCloudJob(jobId);
            throw error;
        }
        if (isFinishedStatus(job.status)) {
            void refreshCredits();
            void refreshActiveJobs();
            return job;
        }
    }
}

/** A finished job's file, or its error. */
function resultOf({ job, saved }: Awaited<ReturnType<typeof runPaidJob>>, kind: "image" | "video" | "audio", failed: "PROVIDER_FAILED" | "RENDER_FAILED" = "PROVIDER_FAILED") {
    const result = job.status === "succeeded" ? job.results.find((asset) => asset.kind === kind) : undefined;
    if (result) return result;
    saved();
    const code = job.errorCode ?? failed;
    throw new CloudApiError(code, t(`errors:${code}`));
}

/** What an assistant's work makes is temporary on the server: once it is saved here, that copy goes. */
const savedOnce = ({ job, saved }: Awaited<ReturnType<typeof runPaidJob>>, signal: AbortSignal) => () => {
    saved();
    if (payingCommand(signal)) discard(job.results.map(({ id }) => id));
};

async function fetchBlob(url: string, signal: AbortSignal): Promise<Blob> {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new CloudApiError("PROVIDER_FAILED", t("errors:PROVIDER_FAILED"), response.status);
    return response.blob();
}

function blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const result = typeof reader.result === "string" ? reader.result : "";
            const comma = result.indexOf(",");
            resolve(comma >= 0 ? result.slice(comma + 1) : result);
        };
        reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
        reader.readAsDataURL(blob);
    });
}

async function requireProject(projectId: string): Promise<ShortProject> {
    const project = await readShortProject(projectId);
    if (!project) throw new CloudApiError("NOT_FOUND", t("errors:NOT_FOUND"), 404);
    return project;
}

function updateShotInProject(project: ShortProject, shotId: string, patch: Partial<ShortProjectShot>, prompt?: string): ShortProject {
    return {
        ...project,
        shots: project.shots.map((shot) => (shot.id === shotId ? recordShotMedia(shot, { ...shot, ...patch }, prompt) : shot)),
    };
}

export async function draftProjectScript(
    projectId: string,
    { signal, onProgress }: { signal: AbortSignal; onProgress?: (state: PipelineProgress) => void },
): Promise<ShortProject> {
    const project = await requireProject(projectId);
    const idea = project.topic.trim();
    if (!idea) throw new Error(t("workbench:cloud.shorts.errors.topicRequired"));

    const ownKey = isShortsOwnKey();
    onProgress?.({
        phase: "script",
        stepLabel: t("workbench:cloud.shorts.steps.script"),
        detail: idea,
        progress: 0.08,
        mcpTool: ownKey ? undefined : "draft_short",
    });

    const style = resolveStyleHint(project);
    let draft;
    if (ownKey) {
        await Promise.all([callScriptsReady, channelWrites.flush()]);
        const config = useConfigStore.getState().config;
        const modelValue = pickOwnKeyModel(config, "text", project.textModelId);
        if (!modelValue) throw new CloudApiError("MODEL_UNAVAILABLE", t("errors:MODEL_UNAVAILABLE"), 503);
        const call = resolveModelRequestConfig(config, modelValue);
        const prompt = shortDraftPrompt(
            { idea, targetSec: project.targetSec, aspectRatio: project.aspectRatio, contentLocale: project.contentLocale, style },
            FALLBACK_CLIP_SECONDS,
        );
        const reply = await models.generateText({ call, messages: [{ role: "user", content: prompt }] }, { signal, onEvent: () => {} });
        const parsed = parseShortDraft(reply, FALLBACK_CLIP_SECONDS);
        if (!parsed) throw new CloudApiError("PROVIDER_FAILED", t("errors:PROVIDER_FAILED"), 502);
        draft = parsed;
    } else {
        const videoModel = project.visualSource === "ai-video" ? cloudShortModels(project).video : undefined;
        const res = await mcpDraftShort({
            idea,
            targetSec: project.targetSec,
            aspectRatio: project.aspectRatio,
            contentLocale: project.contentLocale,
            // The server doesn't know a model on the user's own computer.
            ...(videoModel && !isLocalModel(videoModel.id) ? { videoModelId: videoModel.id } : {}),
            ...(style ? { style } : {}),
        }, signal);
        draft = res.draft;
        if (res.credits) void refreshCredits();
    }

    const visualKind: "video" | "image" = project.visualSource === "ai-image" ? "image" : "video";
    const updated = await patchShortProject(projectId, (current) => ({
        ...current,
        title: draft.title || current.title,
        shots: keepOwnScenes(current.shots, draft.shots.map((shot) => newShortShot(visualKind, shot.durationSec, { prompt: shot.prompt, caption: shot.caption }))),
    }));
    if (!updated) throw new CloudApiError("NOT_FOUND", t("errors:NOT_FOUND"), 404);
    return updated;
}

async function videoBlob(result: Awaited<ReturnType<typeof waitForVideoGenerationTask>>, signal: AbortSignal) {
    const resolved = await resolveGeneratedVideo(result, signal);
    return "external" in resolved
        ? readMediaBlob(undefined, resolved.external.url, { signal })
        : resolved.input instanceof Blob ? resolved.input : readMediaBlob(undefined, resolved.input, { signal });
}

/**
 * `saved` in the answer: call it once the result is stored, so asking again makes a new one (runPaidJob).
 * `target`: the shot or character it is for. `madeFrom`: where a frame cut out for this try came from, which has a new id each time.
 */
async function runVisual(
    project: VisualSettings,
    visual: {
        target: string; kind: "image" | "video"; prompt: string; refs: string[]; firstFrame?: string; durationSec?: number; speaking?: boolean;
        madeFrom?: { id: string; source: string };
    },
    plan: ReturnType<typeof cloudVisual>,
    signal: AbortSignal,
    onJob?: (jobId: string) => Promise<unknown>,
) {
    const { kind, prompt, firstFrame, refs, speaking } = visual;
    let blob: Blob;
    let width: number | undefined;
    let height: number | undefined;
    let durationSec = kind === "video" ? visual.durationSec : undefined;
    let serverAssetId: string | undefined;
    let saved = () => {};

    // The user's own keys, or, in either mode, a model on their own computer.
    if (isShortsOwnKey() || isLocalModel(plan?.model.id)) {
        await Promise.all([callScriptsReady, channelWrites.flush()]);
        const config = useConfigStore.getState().config;
        if (kind === "image") {
            const modelValue = pickOwnKeyModel(config, "image", plan?.model.id ?? project.imageModelId);
            if (!modelValue) throw new CloudApiError("MODEL_UNAVAILABLE", t("errors:MODEL_UNAVAILABLE"), 503);
            const call = resolveModelRequestConfig(config, modelValue);
            const size = imageSizePresets["1k"][project.aspectRatio] ?? "1024x1024";
            const images = refs.map((id) => {
                const { storageKey, dataUrl } = localReferenceImage(id);
                return { storageKey, url: dataUrl };
            });
            const results = await models.generateImages({ call, prompt, images, options: { size, ratio: project.aspectRatio, resolution: "1K", count: 1 } }, { signal });
            if (!results[0]) throw new CloudApiError("PROVIDER_FAILED", t("errors:PROVIDER_FAILED"), 502);
            blob = await readImageBlob(undefined, results[0], { signal });
        } else {
            const modelValue = pickOwnKeyModel(config, "video", plan?.model.id ?? (firstFrame ? project.animationModelId : project.videoModelId));
            if (!modelValue) throw new CloudApiError("MODEL_UNAVAILABLE", t("errors:MODEL_UNAVAILABLE"), 503);
            resolveModelRequestConfig(config, modelValue);
            const here = localEntryNamed(modelValue);
            const videoConfig = {
                ...config,
                model: modelValue,
                videoModel: modelValue,
                size: project.aspectRatio,
                videoSeconds: String(here ? pickVideoDuration(here, visual.durationSec!) : snapDuration(visual.durationSec!, FALLBACK_CLIP_SECONDS)),
                vquality: here ? pickVideoResolution(here, project.resolution) : project.resolution,
                videoGenerateAudio: (!project.voiceoverEnabled || speaking) ? "true" : "false",
                videoMode: refs.length ? "reference" : "frames",
            };
            if (firstFrame) await whenFilesLoaded();
            const images = (firstFrame ? [firstFrame] : refs).map(localReferenceImage);
            const task = await createVideoGenerationTask(videoConfig, prompt, images, { signal });
            const result = await waitForVideoGenerationTask(videoConfig, task, { signal });
            blob = await videoBlob(result, signal);
        }
    } else {
        if (!plan) throw new CloudApiError("MODEL_UNAVAILABLE", t("errors:MODEL_UNAVAILABLE"), 503);
        const { request } = plan;
        const source = (id?: string) => (id && id === visual.madeFrom?.id ? visual.madeFrom.source : id);
        const paid = await runPaidJob({
            request: [project.id, visual.target, { ...request, prompt, referenceAssetIds: refs.map(source), firstFrameAssetId: source(firstFrame) }],
            prepare: async () => {
                const referenceAssetIds: string[] = [];
                for (const id of refs) {
                    signal.throwIfAborted();
                    referenceAssetIds.push(await uploadTemporary(await uploadableImage(await readFile(id, signal))));
                }
                return {
                    prompt, modelId: request.modelId, aspectRatio: request.aspectRatio,
                    ...(refs.length ? { referenceAssetIds } : {}),
                    ...(request.kind === "image" ? { count: request.count } : {
                        firstFrameAssetId: firstFrame ? await uploadTemporary(await uploadableImage(await readFile(firstFrame, signal))) : undefined,
                        durationSec: request.durationSec,
                        resolution: request.resolution,
                        generateAudio: request.generateAudio,
                    }),
                };
            },
            start: (input) => startJob(request.kind, input, signal, request.kind === "image" ? mcpGenerateImage : mcpGenerateVideo),
            wait: async (job) => {
                void refreshCredits();
                void refreshActiveJobs();
                await onJob?.(job.id);
                return waitCloudJob(job.id, signal);
            },
            cancel: cancelCloudJob,
            signal,
        });
        const result = resultOf(paid, kind);
        saved = savedOnce(paid, signal);
        blob = await fetchBlob(result.url, signal);
        width = result.width;
        height = result.height;
        durationSec = result.durationSec ?? durationSec;
        serverAssetId = payingCommand(signal) ? undefined : result.id;
    }
    return { blob, width, height, durationSec, serverAssetId, saved };
}

/** Names a frame by the clip and moment it was cut from (the end when left out). */
const frameSource = (videoId: string, atSec?: number) => `${videoId}@${atSec ?? "end"}`;

/** A continuation is an editable shot. The source clip, including its out point, stays intact. */
export async function extendShortClip(project: ShortProject, source: ShortProjectShot, prompt: string, seconds: number, signal: AbortSignal) {
    const frame = await lastFrame(source.localAssetId!, source.clipTrim?.endSec);
    signal.throwIfAborted();
    const title = project.title || t("workbench:cloud.shorts.defaultTitle");
    const frameId = await saveFile(frame, { kind: "image", title, metadata: { shortId: project.id, continuedFrom: source.localAssetId, endSec: source.clipTrim?.endSec } });
    signal.throwIfAborted();
    const shot = newShortShot("video", seconds, {
        prompt, crossfade: false, approvedFrame: { assetId: frameId, durationSec: seconds },
    });
    const plan = isShortsOwnKey() ? null : cloudVisual(project, shot, "animate", cloudShortModels(project));
    const result = await runVisual(project, {
        ...visualInput(project, shot, "animate"), durationSec: seconds, target: `${source.id}:extend`,
        madeFrom: { id: frameId, source: frameSource(source.localAssetId!, source.clipTrim?.endSec) },
    }, plan, signal);
    signal.throwIfAborted();
    const id = await saveFile(result.blob, {
        kind: "video", title, width: result.width, height: result.height,
        metadata: { shortId: project.id, shotId: shot.id, continuedFrom: source.localAssetId },
    });
    result.saved();
    return recordShotMedia(shot, {
        ...shot, localAssetId: id, serverAssetId: result.serverAssetId, visualStatus: "done",
        durationSec: fileDurationSec(libraryAsset(id)) ?? result.durationSec ?? seconds,
    }, prompt);
}

export async function lipSyncShortClip(project: ShortProject, shot: ShortProjectShot, model: string, signal: AbortSignal) {
    await Promise.all([callScriptsReady, channelWrites.flush(), whenFilesLoaded()]);
    const config = { ...useConfigStore.getState().config, model, videoModel: model };
    if (!isShortsOwnKey() || resolveModelRequestConfig(config, model).scriptId !== "vidu-video") {
        throw new Error(t("errors:MODEL_UNAVAILABLE"));
    }
    const media = (id: string | undefined, kind: "audio" | "video") => {
        const asset = id && libraryAsset(id);
        if (!asset || asset.kind !== kind) throw new Error(t("workbench:cloud.shorts.errors.assetUnavailable"));
        return { id: asset.id, name: asset.title || asset.id, type: asset.data.mimeType || "", storageKey: asset.data.storageKey, url: asset.data.url };
    };
    const task = await createVideoGenerationTask(config, shot.caption, [], {
        signal, operation: "lip-sync", videos: [media(shot.localAssetId, "video")], audios: [media(shotVoiceId(shot, project), "audio")],
    });
    const blob = await videoBlob(await waitForVideoGenerationTask(config, task, { signal }), signal);
    signal.throwIfAborted();
    const id = await saveFile(blob, {
        kind: "video", title: project.title || t("workbench:cloud.shorts.defaultTitle"),
        metadata: { shortId: project.id, shotId: shot.id, syncedFrom: shot.localAssetId },
    });
    return recordShotMedia(shot, {
        ...shot, localAssetId: id, serverAssetId: undefined, visualStatus: "done", visualError: undefined, visualJobId: undefined,
        durationSec: fileDurationSec(libraryAsset(id)) ?? shot.durationSec, voiceAtSec: undefined, voiceMuted: false,
    }, shot.caption);
}

export type SelectiveEditMode = "swap" | "add" | "remove" | "restyle";
export type SelectiveEditRegion = { x: number; y: number; width: number; height: number };

const EDIT_MODE_INSTRUCTIONS: Record<SelectiveEditMode, string> = {
    swap: "Replace the specified element in reference image 1 while preserving camera angle, composition, lighting, and all untouched areas.",
    add: "Insert the requested element naturally into reference image 1, matching perspective, shadows, lighting, and scene depth while keeping everything else unchanged.",
    remove: "Cleanly remove the specified element from reference image 1 and reconstruct the background seamlessly without altering untouched areas.",
    restyle: "Restyle the specified area or visual treatment of reference image 1 while keeping the subject pose, framing, and core composition intact.",
};

function describeRegion(region: SelectiveEditRegion): string {
    const cx = region.x + region.width / 2;
    const cy = region.y + region.height / 2;
    const horizontal = cx < 0.33 ? "left" : cx > 0.67 ? "right" : "center";
    const vertical = cy < 0.33 ? "top" : cy > 0.67 ? "bottom" : "middle";
    const pct = (value: number) => `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;
    return `Focus edits inside the ${vertical}-${horizontal} region (x: ${pct(region.x)}–${pct(region.x + region.width)}, y: ${pct(region.y)}–${pct(region.y + region.height)}). Keep everything outside that region unchanged.`;
}

export function selectiveEditPrompt({ mode, instruction, region, references }: {
    mode: SelectiveEditMode;
    instruction: string;
    region?: SelectiveEditRegion;
    references: ShortCharacter[];
}): string {
    const lines = [
        "Edit reference image 1 (the original shot frame).",
        EDIT_MODE_INSTRUCTIONS[mode],
    ];
    if (region && region.width > 0.02 && region.height > 0.02) {
        lines.push(describeRegion(region));
    }
    const clean = instruction.trim();
    if (clean) lines.push(`Instruction: ${clean}`);
    if (references.length) {
        const refIds: string[] = [];
        lines.push("Match any added or swapped elements to these reference images:");
        for (const member of references) {
            const numbers = member.refAssetIds.map((assetId) => {
                const index = refIds.indexOf(assetId);
                return index === -1 ? refIds.push(assetId) + 1 : index + 2;
            });
            const look = member.description ? ` — ${member.description}` : "";
            lines.push(`${member.kind ?? "character"} ${member.name} (reference images ${numbers.join(", ")})${look}`);
        }
    }
    return lines.join("\n");
}

export function planSelectiveEdit(
    project: ShortProject,
    shot: ShortProjectShot,
    input: { mode: SelectiveEditMode; instruction: string; region?: SelectiveEditRegion; elementIds: string[] },
) {
    const references = input.mode === "remove"
        ? []
        : (project.cast ?? []).filter((member) => input.elementIds.includes(member.id) && member.refAssetIds.length > 0);
    const elementRefs = [...new Set(references.flatMap((member) => member.refAssetIds))].filter((id) => id !== shot.localAssetId);
    const prompt = selectiveEditPrompt({ mode: input.mode, instruction: input.instruction, region: input.region, references });
    const ownKey = isShortsOwnKey();
    const model = ownKey ? undefined : cloudShortModels(project).image;
    const ownModelId = ownKey ? pickOwnKeyModel(useConfigStore.getState().config, "image", project.imageModelId) : undefined;
    const referenceAssetIds = [shot.localAssetId || "frame", ...elementRefs];
    const request = model ? {
        kind: "image" as const,
        modelId: model.id,
        prompt,
        aspectRatio: pickAspectRatio(model, project.aspectRatio),
        referenceAssetIds,
        count: 1,
    } : undefined;
    const unsupported = Boolean(
        model && request && (requestIssues(model, request).referenceAssetIds || !generationRequestSchema.safeParse(request).success),
    );
    const cost = model && request && !unsupported ? estimateCredits(model, request) : null;
    return {
        model,
        ownModelId,
        cost,
        unsupported,
        totalRefs: referenceAssetIds.length,
        prompt,
        elementRefs,
        references,
    };
}

export async function editShortVisual(
    project: ShortProject,
    shot: ShortProjectShot,
    input: { mode: SelectiveEditMode; instruction: string; region?: SelectiveEditRegion; elementIds: string[]; frameAtSec?: number },
    signal: AbortSignal,
) {
    await whenFilesLoaded();
    signal.throwIfAborted();
    const plan = planSelectiveEdit(project, shot, input);
    if (!shot.localAssetId || !libraryAsset(shot.localAssetId)) {
        throw new Error(t("workbench:cloud.shorts.errors.assetUnavailable"));
    }
    if (plan.elementRefs.some((id) => libraryAsset(id)?.kind !== "image")) {
        throw new Error(t("workbench:cloud.shorts.errors.assetUnavailable"));
    }
    if (plan.unsupported) {
        throw new Error(t("workbench:cloud.shorts.edit.unsupported"));
    }
    const title = project.title || t("workbench:cloud.shorts.defaultTitle");
    let sourceFrameId = shot.localAssetId;
    const frameAtSec = input.frameAtSec ?? shot.clipTrim?.startSec ?? 0;
    if (shot.visualKind === "video") {
        const frame = await videoFrameAt(shot.localAssetId, frameAtSec);
        signal.throwIfAborted();
        sourceFrameId = await saveFile(frame, {
            kind: "image",
            title,
            source: t("workbench:cloud.shorts.source"),
            metadata: { shortId: project.id, shotId: shot.id, extractedFrom: shot.localAssetId },
        });
        signal.throwIfAborted();
    }
    const refs = [sourceFrameId, ...plan.elementRefs];
    const cloudPlan = plan.model ? {
        model: plan.model,
        request: {
            kind: "image" as const,
            modelId: plan.model.id,
            prompt: plan.prompt,
            aspectRatio: pickAspectRatio(plan.model, project.aspectRatio),
            referenceAssetIds: refs,
            count: 1 as const,
        },
    } : null;
    const result = await runVisual(project, {
        kind: "image", prompt: plan.prompt, refs, target: `${shot.id}:edit`,
        ...(shot.visualKind === "video" ? { madeFrom: { id: sourceFrameId, source: frameSource(shot.localAssetId, frameAtSec) } } : {}),
    }, cloudPlan, signal);
    signal.throwIfAborted();
    const assetId = await saveFile(result.blob, {
        kind: "image",
        title,
        source: t("workbench:cloud.shorts.source"),
        width: result.width,
        height: result.height,
        metadata: { shortId: project.id, shotId: shot.id, editedFrom: shot.localAssetId, editMode: input.mode },
    });
    result.saved();
    return { assetId, serverAssetId: result.serverAssetId, width: result.width, height: result.height, prompt: plan.prompt, sourceFrameId };
}

export async function animateEditedShortFrame(
    project: ShortProject,
    shot: ShortProjectShot,
    edited: { assetId: string; serverAssetId?: string },
    camera: string,
    seconds: number,
    signal: AbortSignal,
) {
    const tempShot: ShortProjectShot = {
        ...shot,
        camera,
        durationSec: seconds,
        approvedFrame: { assetId: edited.assetId, serverAssetId: edited.serverAssetId, durationSec: seconds },
    };
    const visual = visualInput(project, tempShot, "animate");
    const plan = isShortsOwnKey() ? null : cloudVisual(project, tempShot, "animate", cloudShortModels(project));
    const result = await runVisual(project, { ...visual, durationSec: seconds, target: `${shot.id}:edit` }, plan, signal);
    signal.throwIfAborted();
    const assetId = await saveFile(result.blob, {
        kind: "video",
        title: project.title || t("workbench:cloud.shorts.defaultTitle"),
        source: t("workbench:cloud.shorts.source"),
        width: result.width,
        height: result.height,
        durationSec: result.durationSec,
        metadata: { shortId: project.id, shotId: shot.id, animatedFromEdit: edited.assetId },
    });
    result.saved();
    return {
        assetId,
        serverAssetId: result.serverAssetId,
        durationSec: fileDurationSec(libraryAsset(assetId)) ?? result.durationSec ?? seconds,
        prompt: visual.prompt,
    };
}

export function planCharacterSheet(project: ShortProject, member: ShortCharacter) {
    const style = styleBibleSchema.parse({ preset: project.stylePreset === "custom" ? "" : project.stylePreset });
    const refs = member.refAssetIds;
    const prompt = sheetPrompt({ style }, "character", member, {
        withRefs: refs.length > 0, note: project.stylePreset === "custom" ? project.customStyle : undefined,
    });
    const settings: ShortProject = { ...project, aspectRatio: "16:9" };
    const ownKey = isShortsOwnKey();
    const model = ownKey ? undefined : requireModel(cloudShortModels(project).image);
    const request = {
        kind: "image" as const, modelId: model?.id ?? "", prompt, aspectRatio: settings.aspectRatio,
        referenceAssetIds: refs, count: 1 as const,
    };
    if (model && (Object.keys(requestIssues(model, request)).length || !generationRequestSchema.safeParse(request).success)) {
        throw new Error(t("workbench:cloud.shorts.sheet.unsupported"));
    }
    return {
        model: model?.displayName,
        cost: model ? estimateCredits(model, request) : null,
        async generate(signal: AbortSignal) {
            await whenFilesLoaded();
            signal.throwIfAborted();
            if (refs.some((id) => libraryAsset(id)?.kind !== "image")) throw new Error(t("workbench:cloud.shorts.errors.assetUnavailable"));
            const result = await runVisual(settings, { kind: "image", prompt, refs, target: member.id }, model ? { model, request } : null, signal);
            signal.throwIfAborted();
            const assetId = await saveFile(result.blob, {
                kind: "image", width: result.width, height: result.height,
                title: `${member.name} · ${t("workbench:cloud.stories.files.character")}`,
                source: t("workbench:cloud.shorts.source"),
                metadata: { shortId: project.id, characterId: member.id },
            });
            result.saved();
            return assetId;
        },
    };
}

/** A picture or a silent video from words alone, for something that isn't a Short. */
export type PictureOrder = { kind: "image" | "video"; prompt: string; aspectRatio: AspectRatio; resolution: RenderResolution; durationSec: number };

function picturePlan({ kind, prompt, aspectRatio, resolution, durationSec }: PictureOrder): ReturnType<typeof cloudVisual> {
    const { image, video } = cloudShortModels({}), model = kind === "image" ? image : video;
    if (!model) return null;
    const base = { modelId: model.id, prompt, aspectRatio: pickAspectRatio(model, aspectRatio), referenceAssetIds: [] };
    return { model, request: kind === "image" ? { ...base, kind, count: 1 } : { ...base, kind, firstFrameAssetId: undefined, durationSec: pickVideoDuration(model, durationSec), resolution: pickVideoResolution(model, resolution), generateAudio: false } };
}

/** Null when no model can make it. In own-key mode nothing is charged here. */
export function pictureCredits(order: PictureOrder): number | null {
    if (isShortsOwnKey()) return pickOwnKeyModel(useConfigStore.getState().config, order.kind) ? 0 : null;
    const plan = picturePlan(order);
    return plan && estimateCredits(plan.model, plan.request);
}

/** Asking again for the same `target` of the same `owner` picks up a job whose answer was lost. Call `saved` once the file is stored. */
export const makePicture = (owner: string, target: string, order: PictureOrder, signal: AbortSignal) => runVisual(
    { id: owner, aspectRatio: order.aspectRatio, resolution: order.resolution, voiceoverEnabled: true },
    { target, kind: order.kind, prompt: order.prompt, refs: [], durationSec: order.durationSec }, isShortsOwnKey() ? null : picturePlan(order), signal,
);

export async function generateShotVisual(
    projectId: string,
    shotId: string,
    { signal, onProgress, progressAt = 0.3, action = "generate" }: {
        signal: AbortSignal; onProgress?: (state: PipelineProgress) => void; progressAt?: number; action?: VisualAction;
    },
): Promise<ShortProject> {
    const project = await requireProject(projectId);
    const shotIndex = project.shots.findIndex((item) => item.id === shotId);
    const shot = shotIndex >= 0 ? project.shots[shotIndex] : undefined;
    if (!shot) throw new CloudApiError("NOT_FOUND", t("errors:NOT_FOUND"), 404);
    if (action === "still" && shot.localAssetId) return project;
    if ((action === "animate" && !shot.approvedFrame?.assetId) || (action !== "animate" && shot.approvedFrame)) {
        throw new Error(t("errors:VALIDATION_FAILED"));
    }

    let overrideFirstFrame: string | undefined;
    let madeFrom: { id: string; source: string } | undefined;
    if (action === "generate" && shotContinuesPrev(project, shot)) {
        const prevShot = project.shots[shotIndex - 1];
        if (prevShot?.localAssetId) {
            await whenFilesLoaded();
            signal.throwIfAborted();
            const prevAsset = libraryAsset(prevShot.localAssetId);
            if (prevAsset?.kind === "video") {
                const frameBlob = await lastFrame(prevShot.localAssetId, prevShot.clipTrim?.endSec);
                signal.throwIfAborted();
                overrideFirstFrame = await saveFile(frameBlob, {
                    kind: "image",
                    title: project.title || t("workbench:cloud.shorts.defaultTitle"),
                    source: t("workbench:cloud.shorts.source"),
                    metadata: { shortId: projectId, continuedFrom: prevShot.localAssetId },
                });
                madeFrom = { id: overrideFirstFrame, source: frameSource(prevShot.localAssetId, prevShot.clipTrim?.endSec) };
            } else if (prevAsset?.kind === "image") {
                overrideFirstFrame = prevShot.localAssetId;
            }
        }
    }

    const { kind, prompt, firstFrame, refs, speaking } = visualInput(project, shot, action, overrideFirstFrame);
    if (!prompt) throw new Error(t("workbench:cloud.shorts.errors.promptRequired"));

    const ownKey = isShortsOwnKey(), models = ownKey ? null : cloudShortModels(project);
    const here = isLocalModel((kind === "image" ? models?.image : firstFrame ? models?.animation : models?.video)?.id);
    const mcpTool = kind === "image" ? "generate_image" : "generate_video";
    onProgress?.({
        phase: "visuals",
        stepLabel: t("workbench:cloud.shorts.steps.visuals"),
        detail: prompt,
        progress: progressAt,
        mcpTool: ownKey || here ? undefined : mcpTool,
    });

    await patchShortProject(projectId, (current) => updateShotInProject(current, shotId, { visualStatus: "running", visualError: undefined }));

    try {
        const plan = models && cloudVisual(project, shot, action, models, overrideFirstFrame);
        const { blob, width, height, durationSec, serverAssetId, saved } = await runVisual(
            project, { target: shotId, kind, prompt, refs, firstFrame, durationSec: shot.durationSec, speaking, madeFrom }, plan, signal,
            (visualJobId) => patchShortProject(projectId, (current) => updateShotInProject(current, shotId, { visualJobId })),
        );
        const assetId = await saveFile(blob, {
            kind,
            title: `${(project.title || project.topic || t("workbench:cloud.shorts.defaultTitle")).slice(0, 48)} · ${kind}`,
            source: t("workbench:cloud.shorts.source"),
            width,
            height,
            durationSec,
            metadata: { shortId: projectId, shotId },
        });
        const realDuration = kind === "video" ? fileDurationSec(libraryAsset(assetId)) ?? durationSec : undefined;
        const updated = await patchShortProject(projectId, (current) => updateShotInProject(current, shotId, {
            visualKind: kind,
            localAssetId: assetId,
            serverAssetId,
            ...(realDuration ? { durationSec: Math.round(realDuration * 10) / 10 } : {}),
            visualStatus: "done",
            visualError: undefined,
            visualJobId: undefined,
        }, prompt));
        saved();
        return updated ?? project;
    } catch (error) {
        const canceled = isAbortError(error, signal);
        await patchShortProject(projectId, (current) => {
            const existing = current.shots.find((item) => item.id === shotId);
            return updateShotInProject(current, shotId, {
                visualStatus: canceled ? (existing?.localAssetId ? "done" : "idle") : "failed",
                visualError: canceled ? undefined : problemMessage(error, t("errors:PROVIDER_FAILED")),
                visualJobId: undefined,
            });
        }).catch(() => undefined);
        throw error;
    }
}

export async function generateShotVoice(
    projectId: string,
    shotId: string,
    { signal, onProgress, progressAt = 0.55 }: { signal: AbortSignal; onProgress?: (state: PipelineProgress) => void; progressAt?: number },
): Promise<ShortProject> {
    const project = await requireProject(projectId);
    const shot = project.shots.find((item) => item.id === shotId);
    if (!shot) throw new CloudApiError("NOT_FOUND", t("errors:NOT_FOUND"), 404);
    const text = shot.caption.trim();
    if (!text) return project;
    const voiceUsed = voiceForShot(project, shot);

    const ownKey = isShortsOwnKey();
    onProgress?.({
        phase: "voiceover",
        stepLabel: t("workbench:cloud.shorts.steps.voiceover"),
        detail: text,
        progress: progressAt,
        mcpTool: ownKey ? undefined : "generate_speech",
    });

    await patchShortProject(projectId, (current) => updateShotInProject(current, shotId, { voiceStatus: "running", voiceError: undefined }));

    try {
        let blob: Blob;
        let durationSec: number | undefined;
        let serverAssetId: string | undefined;
        let saved = () => {};

        if (ownKey) {
            await Promise.all([callScriptsReady, channelWrites.flush()]);
            const config = useConfigStore.getState().config;
            const modelValue = pickOwnKeyModel(config, "audio", project.speechModelId);
            if (!modelValue) throw new CloudApiError("MODEL_UNAVAILABLE", t("errors:MODEL_UNAVAILABLE"), 503);
            resolveModelRequestConfig(config, modelValue);
            const audioConfig = {
                ...config,
                model: modelValue,
                audioModel: modelValue,
                audioVoice: ownKeySpeechVoice(voiceUsed.voice),
                audioFormat: config.audioFormat || "mp3",
            };
            const result = await requestAudioGeneration(audioConfig, text, { signal });
            blob = result instanceof Blob ? result : await readMediaBlob(undefined, result, { signal });
        } else {
            const model = requireModel(cloudShortModels(project).speech);
            const line = { text, voice: voiceUsed.voice, language: voiceUsed.language, modelId: model.id };
            const paid = await runPaidJob({
                request: [projectId, `${shotId}:voice`, line],
                prepare: async () => line,
                start: (input) => startJob("audio", input, signal, mcpGenerateSpeech),
                wait: async (job) => {
                    void refreshCredits();
                    void refreshActiveJobs();
                    await patchShortProject(projectId, (current) => updateShotInProject(current, shotId, { voiceJobId: job.id }));
                    return waitCloudJob(job.id, signal);
                },
                cancel: cancelCloudJob,
                signal,
            });
            const result = resultOf(paid, "audio");
            saved = savedOnce(paid, signal);
            blob = await fetchBlob(result.url, signal);
            durationSec = result.durationSec;
            serverAssetId = payingCommand(signal) ? undefined : result.id;
        }

        const assetId = await saveFile(blob, {
            kind: "audio",
            title: `${(project.title || project.topic || t("workbench:cloud.shorts.defaultTitle")).slice(0, 48)} · ${t("workbench:cloud.shorts.voiceLabel")}`,
            source: t("workbench:cloud.shorts.source"),
            durationSec,
            metadata: { shortId: projectId, shotId },
        });
        const realDuration = fileDurationSec(libraryAsset(assetId)) ?? durationSec;
        const updated = await patchShortProject(projectId, (current) => updateShotInProject(current, shotId, {
            voiceLocalAssetId: assetId,
            voiceServerAssetId: serverAssetId,
            voiceDurationSec: realDuration ? Math.round(realDuration * 100) / 100 : undefined,
            voiceText: text,
            voiceUsed,
            voiceStatus: "done",
            voiceError: undefined,
            voiceJobId: undefined,
        }));
        saved();
        return updated ?? project;
    } catch (error) {
        const canceled = isAbortError(error, signal);
        await patchShortProject(projectId, (current) => {
            const existing = current.shots.find((item) => item.id === shotId);
            return updateShotInProject(current, shotId, {
                voiceStatus: canceled ? (existing?.voiceLocalAssetId ? "done" : "idle") : "failed",
                voiceError: canceled ? undefined : problemMessage(error, t("errors:PROVIDER_FAILED")),
                voiceJobId: undefined,
            });
        }).catch(() => undefined);
        throw error;
    }
}

export async function finishBrowserHold(holdId: string, durationSec: number) {
    const path = `/v1/renders/browser/${encodeURIComponent(holdId)}/finish`;
    for (let attempt = 0; ; attempt++) {
        try {
            return await cloudJson(path, browserRenderSettleResponseSchema, {
                method: "POST",
                body: JSON.stringify({ durationSec }),
                headers: { "Content-Type": "application/json" },
            });
        } catch (error) {
            const retryable = error instanceof CloudApiError
                ? error.code === "NETWORK" || (error.status !== undefined && error.status >= 500)
                : true;
            if (!retryable || attempt >= 2) throw error;
            await new Promise((resolve) => setTimeout(resolve, 2000));
        }
    }
}

export async function cancelBrowserHold(holdId: string) {
    await cloudJson(`/v1/renders/browser/${encodeURIComponent(holdId)}/cancel`, browserRenderSettleResponseSchema, {
        method: "POST",
    }).catch(() => undefined);
}

export function resolvePickedAsset(payload: CanvasAssetInput): Asset | undefined {
    const assets = useAssetStore.getState().assets;
    return assets.find((asset) => {
        if (asset.kind !== payload.kind) return false;
        if (asset.kind === "text") return payload.kind === "text" && asset.data.content === payload.content;
        if (payload.kind !== "text" && payload.storageKey && asset.data.storageKey === payload.storageKey) return true;
        if (asset.kind === "image" && payload.kind === "image") return Boolean(payload.url && asset.data.dataUrl === payload.url);
        if ((asset.kind === "video" || asset.kind === "audio") && (payload.kind === "video" || payload.kind === "audio")) {
            return Boolean(payload.url && asset.data.url === payload.url);
        }
        return false;
    });
}

export async function saveUploadedShortAsset(
    file: File,
    allowedKinds: readonly ("image" | "video" | "audio")[],
    source = t("workbench:cloud.shorts.source"),
): Promise<{ assetId: string; kind: "image" | "video" | "audio"; durationSec?: number }> {
    const kind = file.type.startsWith("image/") ? "image"
        : file.type.startsWith("video/") ? "video"
            : file.type.startsWith("audio/") ? "audio"
                : undefined;
    if (!kind || !allowedKinds.includes(kind)) {
        throw new Error(t("workbench:cloud.shorts.errors.unsupportedFileType"));
    }
    if (kind === "video") {
        const { canDecodeVideo } = await import("@fantasmai/story-render");
        if (!await canDecodeVideo(file)) throw new Error(t("workbench:cloud.shorts.footage.unreadable", { name: file.name }));
    }
    const assetId = await saveFile(file, {
        kind,
        title: file.name || t(`workbench:assetSources.untitled.${kind}`),
        source,
    });
    const durationSec = kind === "video" || kind === "audio" ? fileDurationSec(libraryAsset(assetId)) : undefined;
    return { assetId, kind, durationSec };
}

/** The local preview and export use the same shot order, narration lengths and transition overlaps. */
export function shortPlayback(project: ShortProject) {
    const readyShots = project.shots.filter((shot) => shot.localAssetId);
    if (readyShots.some((shot) => !libraryAsset(shot.localAssetId!))) return null;

    const captionInput: Parameters<typeof shortTimelineCaptions>[0][number][] = [];
    const audioCues: AudioCue[] = [];
    const voices = new Map<string, string>();
    const clipAudio = !project.voiceoverEnabled || readyShots.some((shot) => clipSoundPlays(project, shot));
    const clips = readyShots.map((shot, index) => {
        const asset = libraryAsset(shot.localAssetId!)!;
        const isImage = asset.kind === "image";
        const voice = voiceReads(project, shot) ? shotVoiceId(shot, project) : undefined;
        const voiceId = voice && libraryAsset(voice) ? voice : undefined;
        const durationSec = isImage
            ? stillSeconds(shot, Boolean(voiceId))
            : shotSeconds(shot, fileDurationSec(asset));
        const sound = clipSoundPlays(project, shot);
        const crossfade = index > 0 && (shot.crossfade ?? project.crossfadeEnabled);
        if (voiceId) {
            voices.set(shot.id, voiceId);
            if (shot.voiceAtSec !== undefined) audioCues.push({ assetId: voiceId, atSec: shot.voiceAtSec, volume: 1 });
        }
        captionInput.push({ durationSec, caption: shot.subtitle ?? shot.caption, crossfade, captionAtSec: shot.captionAtSec, captionSec: shot.captionSec });
        return {
            assetId: shot.localAssetId!,
            ...(isImage ? { durationSec, motion: shot.motion } : shot.clipTrim),
            ...(voiceId && shot.voiceAtSec === undefined ? { voiceAssetId: voiceId } : {}),
            ...(!isImage && sound !== clipAudio ? { sound } : {}),
            ...(crossfade ? { crossfade } : {}),
        };
    });

    const timeline = renderTimeline(clips, captionInput.map((item) => item.durationSec));
    for (const { assetId, atSec, volume } of project.effects ?? []) {
        audioCues.push({ assetId, atSec, volume });
    }
    const captions = project.captionsEnabled ? shortTimelineCaptions(captionInput) : [];
    return { readyShots, clips, clipAudio, captions, audioCues, voices, timeline };
}

export async function renderProjectVideo(
    projectId: string,
    { signal, onProgress, aspectRatio: overrideAspect, resolution: overrideResolution, frameMode = "fit", progressRange }: {
        signal: AbortSignal;
        onProgress?: (state: PipelineProgress) => void;
        aspectRatio?: AspectRatio;
        resolution?: RenderResolution;
        frameMode?: FrameMode;
        progressRange?: [number, number];
    },
): Promise<{ project: ShortProject; record: ShortRenderRecord }> {
    const project = await requireProject(projectId);
    const aspectRatio = overrideAspect ?? project.aspectRatio;
    const resolution = overrideResolution ?? project.resolution;
    const [pStart, pEnd] = progressRange ?? [0.72, 0.98];
    const pSpan = pEnd - pStart;
    const ownKey = isShortsOwnKey();
    await whenFilesLoaded();
    const playback = shortPlayback(project);
    if (!playback) throw new Error(t("workbench:cloud.shorts.errors.assetUnavailable"));
    const { readyShots, clips, captions, timeline } = playback;
    if (!readyShots.length) throw new Error(t("workbench:cloud.shorts.errors.noVisuals"));
    const watermark = project.branding?.watermark?.trim() || undefined;
    const hasOutro = Boolean(project.branding?.outroEnabled && clips.length < SERVER_RENDER_LIMITS.clips);
    const outroText = hasOutro
        ? { title: project.branding?.outroTitle?.trim() || defaultOutroTitle(project), subtitle: project.branding?.outroSubtitle?.trim() || watermark }
        : undefined;
    const outro = outroText && await renderOutroCardBlob({ aspectRatio, resolution, ...outroText });
    const renderClipsList = outro
        ? [...clips, { assetId: OUTRO_ASSET_ID, durationSec: OUTRO_DURATION_SEC, motion: "none" as const, crossfade: true }]
        : clips;
    const finalTimeline = outro
        ? renderTimeline(renderClipsList, [...timeline.seconds, OUTRO_DURATION_SEC])
        : timeline;
    const audioCues = playback.audioCues.filter((cue) => cue.atSec < finalTimeline.durationSec && cue.volume > 0);
    if (audioCues.some((cue) => !libraryAsset(cue.assetId))) throw new Error(t("workbench:cloud.shorts.errors.assetUnavailable"));
    if (finalTimeline.durationSec > SERVER_RENDER_LIMITS.maxDurationSec) {
        throw new Error(t("workbench:cloud.shorts.errors.tooLong", { max: SERVER_RENDER_LIMITS.maxDurationSec }));
    }
    const totalSec = Math.max(0.5, finalTimeline.durationSec);
    const hasBgm = Boolean(project.bgm?.volume && (project.bgm.atSec ?? 0) < finalTimeline.durationSec && libraryAsset(project.bgm.assetId));
    const baseTitle = project.title.trim() || project.topic.trim() || t("workbench:cloud.shorts.defaultTitle");
    const title = (aspectRatio !== project.aspectRatio ? `${baseTitle} (${aspectRatio})` : baseTitle).slice(0, 200);
    const request = renderRequestSchema.parse({
        kind: "render",
        title,
        aspectRatio,
        frameMode,
        resolution,
        clips: renderClipsList,
        audioCues,
        clipAudio: playback.clipAudio,
        captions,
        ...(project.captionsEnabled ? { captionStyle: project.captionStyle } : {}),
        ...(watermark ? { watermark } : {}),
        ...(hasBgm && project.bgm ? { music: { assetId: project.bgm.assetId, volume: project.bgm.volume, startSec: project.bgm.startSec ?? 0, atSec: project.bgm.atSec, duck: project.bgm.duck } } : {}),
    });

    const browserSupported = await checkBrowserRenderSupport(renderSize(aspectRatio, resolution));
    if (browserSupported) {
        onProgress?.({
            phase: "render",
            stepLabel: t("workbench:cloud.shorts.steps.render"),
            detail: `${aspectRatio} · ${t("workbench:cloud.stories.render.phasePreparing")}`,
            progress: pStart,
        });

        let holdId: string | undefined;
        if (!ownKey) {
            const { render } = await cloudJson("/v1/renders/browser", browserRenderStartResponseSchema, {
                method: "POST",
                headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID(), ...payingHeaders(signal) },
                body: JSON.stringify({
                    durationSec: totalSec,
                    resolution,
                    title,
                    target: "render",
                    client: "web",
                }),
            });
            holdId = render.id;
            void refreshCredits();
        }

        const releaseWakeLock = await acquireWakeLock(signal);
        try {
            const result = await renderInBrowser(request, {
                signal,
                onProgress: (state) => {
                    onProgress?.({
                        phase: "render",
                        stepLabel: t("workbench:cloud.shorts.steps.render"),
                        detail: `${aspectRatio} · ${t(RENDER_PHASE_KEYS[state.phase])}`,
                        progress: pStart + state.progress * pSpan,
                    });
                },
                ...(outro ? {
                    files: {
                        open: (assetId, sig) => (assetId === OUTRO_ASSET_ID ? Promise.resolve(outro.blob) : readFile(assetId, sig)),
                        describe: (assetId) => {
                            if (assetId === OUTRO_ASSET_ID) return { kind: "image", width: outro.width, height: outro.height };
                            const meta = libraryAsset(assetId);
                            if (!meta) return undefined;
                            if (meta.kind === "image") return { kind: "image", width: meta.data.width, height: meta.data.height };
                            if (meta.kind === "video") return { kind: "video", width: meta.data.width, height: meta.data.height, durationSec: fileDurationSec(meta) };
                            return undefined;
                        },
                    },
                } : {}),
            });
            const assetId = await saveFile(result.blob, {
                kind: "video",
                title,
                source: t("workbench:cloud.shorts.source"),
                width: result.width,
                height: result.height,
                durationSec: result.durationSec,
                metadata: { shortId: projectId, aspectRatio, frameMode },
            }).finally(result.discard);
            if (holdId) {
                await finishBrowserHold(holdId, result.durationSec);
                void refreshCredits();
            }
            const record: ShortRenderRecord = {
                id: `ren_${crypto.randomUUID()}`,
                assetId,
                durationSec: result.durationSec,
                width: result.width,
                height: result.height,
                resolution,
                aspectRatio,
                frameMode,
                locale: project.contentLocale,
                createdAt: new Date().toISOString(),
                via: "browser",
            };
            const updated = await patchShortProject(projectId, (current) => ({
                ...current,
                renders: [record, ...current.renders],
            }));
            return { project: updated ?? project, record };
        } catch (error) {
            if (holdId) {
                await cancelBrowserHold(holdId);
                void refreshCredits();
            }
            throw error;
        } finally {
            releaseWakeLock();
        }
    }

    // Browser cannot encode H.264/AAC here: fall back to Cloud MCP server render when server assets are available.
    const allHaveServerVisuals = readyShots.every((shot) => Boolean(shot.serverAssetId));
    const allHaveServerVoices = readyShots.every((shot, index) => !clips[index]!.voiceAssetId || Boolean(shot.voiceServerAssetId));
    if (ownKey || !allHaveServerVisuals || !allHaveServerVoices) {
        throw new BrowserRenderUnsupportedError();
    }

    onProgress?.({
        phase: "render",
        stepLabel: t("workbench:cloud.shorts.steps.render"),
        detail: `${aspectRatio} · ${t("workbench:cloud.shorts.renderingOnServer")}`,
        progress: pStart + pSpan * 0.25,
        mcpTool: "render_video",
    });

    const serverAudio = new Map<string, string>();
    for (const shot of readyShots) {
        if (shot.voiceLocalAssetId && shot.voiceServerAssetId) serverAudio.set(shot.voiceLocalAssetId, shot.voiceServerAssetId);
    }
    async function uploadAudio(id: string) {
        const existing = serverAudio.get(id);
        if (existing) return existing;
        const audio = await readFile(id, signal);
        if (audio.size > MAX_UPLOAD_AUDIO_BYTES) throw new Error(t("workbench:cloud.shorts.errors.audioTooLarge"));
        const uploaded = await mcpUploadAudio({ data: `data:${audio.type || "audio/mpeg"};base64,${await blobToBase64(audio)}` }, signal);
        serverAudio.set(id, uploaded.asset.id);
        return uploaded.asset.id;
    }
    const paid = await runPaidJob({
        request: [projectId, "render", request, outroText],
        prepare: async () => {
            const serverMusicAssetId = request.music && await uploadAudio(request.music.assetId);
            const serverCues: AudioCue[] = [];
            for (const cue of audioCues) serverCues.push({ ...cue, assetId: await uploadAudio(cue.assetId) });

            const serverClips = clips.map((clip, index) => ({
                ...clip,
                assetId: readyShots[index]!.serverAssetId!,
                voiceAssetId: clip.voiceAssetId ? readyShots[index]!.voiceServerAssetId : undefined,
            }));
            if (outro) {
                const serverOutroId = await uploadTemporary(await uploadableImage(outro.blob));
                serverClips.push({ assetId: serverOutroId, durationSec: OUTRO_DURATION_SEC, motion: "none" as const, crossfade: true, voiceAssetId: undefined });
            }
            return {
                clips: serverClips,
                audioCues: serverCues,
                title,
                aspectRatio,
                frameMode,
                resolution,
                captions,
                ...(project.captionsEnabled ? { captionStyle: project.captionStyle } : {}),
                ...(watermark ? { watermark } : {}),
                ...(serverMusicAssetId && request.music ? { music: { ...request.music, assetId: serverMusicAssetId } } : {}),
                clipAudio: playback.clipAudio,
                renderOn: "server" as const,
            };
        },
        start: async (input) => (await mcpRenderVideo(input)).job,
        wait: (job) => {
            void refreshCredits();
            void refreshActiveJobs();
            return waitCloudJob(job.id, signal);
        },
        cancel: cancelCloudJob,
        signal,
    });
    const result = resultOf(paid, "video", "RENDER_FAILED");
    const blob = await fetchBlob(result.url, signal);
    const assetId = await saveFile(blob, {
        kind: "video",
        title,
        source: t("workbench:cloud.shorts.source"),
        width: result.width,
        height: result.height,
        durationSec: result.durationSec,
        metadata: { shortId: projectId, jobId: paid.job.id, aspectRatio, frameMode },
    });
    const size = renderSize(aspectRatio, resolution);
    const record: ShortRenderRecord = {
        id: `ren_${crypto.randomUUID()}`,
        assetId,
        durationSec: result.durationSec ?? totalSec,
        width: result.width ?? size.width,
        height: result.height ?? size.height,
        resolution,
        aspectRatio,
        frameMode,
        locale: project.contentLocale,
        createdAt: new Date().toISOString(),
        via: "mcp-server",
    };
    const updated = await patchShortProject(projectId, (current) => ({
        ...current,
        renders: [record, ...current.renders],
    }));
    paid.saved();
    return { project: updated ?? project, record };
}

export async function renderProjectAspects(
    projectId: string,
    { aspects, resolution, frameMode, signal, onProgress }: {
        aspects: AspectRatio[];
        resolution: RenderResolution;
        frameMode: FrameMode;
        signal: AbortSignal;
        onProgress?: (state: PipelineProgress) => void;
    },
): Promise<{ project: ShortProject; records: ShortRenderRecord[] }> {
    const uniqueAspects = [...new Set(aspects)];
    if (!uniqueAspects.length) throw new Error(t("workbench:cloud.shorts.export.selectOne"));
    let latest = await requireProject(projectId);
    const records: ShortRenderRecord[] = [];
    for (const [index, aspectRatio] of uniqueAspects.entries()) {
        signal.throwIfAborted();
        const range: [number, number] = [index / uniqueAspects.length, (index + 1) / uniqueAspects.length];
        const result = await renderProjectVideo(projectId, {
            signal,
            onProgress,
            aspectRatio,
            resolution,
            frameMode,
            progressRange: range,
        });
        latest = result.project;
        records.push(result.record);
    }
    return { project: latest, records };
}

export async function runFullShortPipeline(
    projectId: string,
    { signal, onProgress }: { signal: AbortSignal; onProgress: (state: PipelineProgress) => void },
): Promise<ShortProject> {
    let project = await requireProject(projectId);
    const problem = scriptProblem(project);
    if (problem) throw new Error(scriptProblemMessage(problem));
    if (!project.shots.length) {
        project = await draftProjectScript(projectId, { signal, onProgress });
    }

    await whenFilesLoaded();
    if (project.shots.some((shot) => shot.localAssetId && !libraryAsset(shot.localAssetId))) {
        throw new Error(t("workbench:cloud.shorts.errors.assetUnavailable"));
    }
    if (project.visualSource !== "library") {
        const missingVisuals = project.shots.filter((shot) => !shot.localAssetId);
        await checkShotReferences(project, missingVisuals, "generate");
        for (const [index, shot] of missingVisuals.entries()) {
            signal.throwIfAborted();
            const progressAt = 0.18 + (index / Math.max(1, missingVisuals.length)) * 0.34;
            project = await generateShotVisual(projectId, shot.id, { signal, onProgress, progressAt });
        }
    } else if (!project.shots.some((shot) => shot.localAssetId && libraryAsset(shot.localAssetId))) {
        throw new Error(t("workbench:cloud.shorts.errors.noVisuals"));
    }

    if (project.voiceoverEnabled) {
        const missingVoices = project.shots.filter((shot) => needsSpeech(project, shot));
        for (const [index, shot] of missingVoices.entries()) {
            signal.throwIfAborted();
            const progressAt = 0.54 + (index / Math.max(1, missingVoices.length)) * 0.16;
            project = await generateShotVoice(projectId, shot.id, { signal, onProgress, progressAt });
        }
    }

    signal.throwIfAborted();
    const { project: rendered } = await renderProjectVideo(projectId, { signal, onProgress });
    onProgress({
        phase: "done",
        stepLabel: t("workbench:cloud.shorts.steps.done"),
        progress: 1,
    });
    return rendered;
}
