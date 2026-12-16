import {
    FALLBACK_CLIP_SECONDS, RENDER_LIMITS, browserRenderSettleResponseSchema, browserRenderStartResponseSchema,
    estimateCredits, isFinishedStatus, parseShortDraft, renderCredits, renderRequestSchema, renderSize,
    renderTimeline, shortDraftPrompt, shortTimelineCaptions, snapDuration, storyImageModel, storySpeechModel, storyVideoModel,
    type AspectRatio, type GenerationJob, type ModelCatalogEntry, type RenderResolution,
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
import { catalogEntries, catalogEntry } from "../channels";
import { cloudEnabled } from "../config";
import { refreshCredits } from "../credits";
import { isOwnKeyMode } from "../mode";
import { readFile, saveFile } from "../stories/files";
import { fileDurationSec, libraryAsset } from "../stories/local-store";
import { ownKeySpeechVoice, pickOwnKeyModel } from "../stories/own-key";
import { BrowserRenderUnsupportedError, acquireWakeLock, checkBrowserRenderSupport, renderInBrowser } from "../stories/render";
import {
    mcpCancelGeneration, mcpDraftShort, mcpGenerateImage, mcpGenerateSpeech, mcpGenerateVideo, mcpGetGeneration,
    mcpRenderVideo, mcpUploadAudio,
} from "./mcp-client";
import {
    newShortShot, patchShortProject, readShortProject, type ShortProject, type ShortProjectShot, type ShortRenderRecord, type StylePresetId,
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

export const STYLE_PRESET_PROMPTS: Record<Exclude<StylePresetId, "custom">, string> = {
    cinematic: "cinematic film photography, rich lighting, natural depth of field, smooth camera motion",
    energetic: "fast-paced vibrant social media reel, bold framing, dynamic movement, crisp high contrast",
    documentary: "realistic documentary footage, authentic textures, natural light, grounded storytelling",
    minimal: "clean minimalist aesthetic, soft diffused light, calm composition, modern editorial look",
    anime: "stylized Japanese anime visuals, expressive lighting, vivid palette, clean line art",
};

export function isShortsOwnKey(): boolean {
    return !cloudEnabled || isOwnKeyMode();
}

export function resolveStyleHint(project: Pick<ShortProject, "stylePreset" | "customStyle">): string | undefined {
    if (project.stylePreset === "custom") return project.customStyle.trim() || undefined;
    return STYLE_PRESET_PROMPTS[project.stylePreset];
}

export function cloudShortModels() {
    const catalog = catalogEntries().filter((entry) => entry.enabled);
    const videoModels = catalog.filter((entry) => entry.capabilities.includes("text_to_video"));
    const imageModels = catalog.filter((entry) => entry.capabilities.includes("text_to_image"));
    const speechModels = catalog.filter((entry) => entry.capabilities.includes("text_to_speech"));
    return { catalog, videoModels, imageModels, speechModels };
}

function pickCloudVideoModel(project: Pick<ShortProject, "videoModelId">): ModelCatalogEntry {
    const { catalog, videoModels } = cloudShortModels();
    const explicit = project.videoModelId ? catalogEntry(project.videoModelId) : undefined;
    if (explicit?.capabilities.includes("text_to_video")) return explicit;
    const preferred = storyVideoModel(catalog);
    const model = (preferred?.capabilities.includes("text_to_video") ? preferred : undefined)
        ?? videoModels.find((entry) => entry.tier === "fast")
        ?? videoModels[0];
    if (!model) throw new CloudApiError("MODEL_UNAVAILABLE", t("errors:MODEL_UNAVAILABLE"), 503);
    return model;
}

function pickCloudImageModel(project: Pick<ShortProject, "imageModelId">): ModelCatalogEntry {
    const { catalog, imageModels } = cloudShortModels();
    const explicit = project.imageModelId ? catalogEntry(project.imageModelId) : undefined;
    if (explicit?.capabilities.includes("text_to_image")) return explicit;
    const preferred = storyImageModel(catalog);
    const model = (preferred?.capabilities.includes("text_to_image") ? preferred : undefined)
        ?? imageModels.find((entry) => entry.tier === "fast")
        ?? imageModels[0];
    if (!model) throw new CloudApiError("MODEL_UNAVAILABLE", t("errors:MODEL_UNAVAILABLE"), 503);
    return model;
}

function pickCloudSpeechModel(project: Pick<ShortProject, "speechModelId">): ModelCatalogEntry {
    const { catalog, speechModels } = cloudShortModels();
    const explicit = project.speechModelId ? catalogEntry(project.speechModelId) : undefined;
    if (explicit?.capabilities.includes("text_to_speech")) return explicit;
    const preferred = storySpeechModel(catalog) ?? speechModels[0];
    if (!preferred) throw new CloudApiError("MODEL_UNAVAILABLE", t("errors:MODEL_UNAVAILABLE"), 503);
    return preferred;
}

function pickVideoDuration(model: ModelCatalogEntry, desired: number): number {
    return snapDuration(desired, model.durationsSec?.length ? model.durationsSec : FALLBACK_CLIP_SECONDS);
}

function pickVideoResolution(model: ModelCatalogEntry, preferred: RenderResolution): string {
    const resolutions = model.resolutions ?? [];
    if (!resolutions.length) return preferred;
    if (resolutions.includes(preferred)) return preferred;
    if (preferred === "720p" && resolutions.includes("768p")) return "768p";
    return resolutions[0]!;
}

function pickAspectRatio(model: ModelCatalogEntry, preferred: AspectRatio): AspectRatio {
    if (!model.aspectRatios?.length || model.aspectRatios.includes(preferred)) return preferred;
    return model.aspectRatios[0]!;
}

export function estimateShortCredits(project: ShortProject): {
    total: number;
    visuals: number;
    voices: number;
    render: number;
} | null {
    if (isShortsOwnKey()) return null;
    const { videoModels, imageModels, speechModels } = cloudShortModels();
    const videoModel = videoModels.find((entry) => entry.id === project.videoModelId) ?? videoModels.find((entry) => entry.tier === "fast") ?? videoModels[0];
    const imageModel = imageModels.find((entry) => entry.id === project.imageModelId) ?? imageModels.find((entry) => entry.tier === "fast") ?? imageModels[0];
    const speechModel = speechModels.find((entry) => entry.id === project.speechModelId) ?? speechModels[0];

    let visuals = 0;
    let voices = 0;
    let durationSum = 0;
    for (const shot of project.shots) {
        durationSum += shot.durationSec;
        if (!shot.localAssetId && project.visualSource !== "library") {
            if (shot.visualKind === "image" && imageModel) {
                visuals += estimateCredits(imageModel, {
                    kind: "image",
                    modelId: imageModel.id,
                    prompt: "-",
                    aspectRatio: pickAspectRatio(imageModel, project.aspectRatio),
                    count: 1,
                    referenceAssetIds: [],
                }) ?? 0;
            } else if (shot.visualKind === "video" && videoModel) {
                visuals += estimateCredits(videoModel, {
                    kind: "video",
                    modelId: videoModel.id,
                    prompt: "-",
                    durationSec: pickVideoDuration(videoModel, shot.durationSec),
                    resolution: pickVideoResolution(videoModel, project.resolution),
                    aspectRatio: pickAspectRatio(videoModel, project.aspectRatio),
                    referenceAssetIds: [],
                    generateAudio: !project.voiceoverEnabled,
                }) ?? 0;
            }
        }
        if (project.voiceoverEnabled && shot.caption.trim() && !shot.voiceLocalAssetId && speechModel) {
            voices += estimateCredits(speechModel, {
                kind: "audio",
                modelId: speechModel.id,
                text: shot.caption.trim(),
                voice: project.voice,
            }) ?? 0;
        }
    }
    const render = renderCredits(Math.max(1, durationSum || project.targetSec));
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

async function waitCloudJob(jobId: string, signal: AbortSignal): Promise<GenerationJob> {
    for (;;) {
        signal.throwIfAborted();
        let job: GenerationJob;
        try {
            ({ job } = await mcpGetGeneration(jobId, WAIT_SEC, signal));
        } catch (error) {
            if (isAbortError(error, signal)) {
                void mcpCancelGeneration(jobId).catch(() => undefined);
            }
            throw error;
        }
        if (isFinishedStatus(job.status)) {
            void refreshCredits();
            void refreshActiveJobs();
            return job;
        }
    }
}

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

function updateShotInProject(project: ShortProject, shotId: string, patch: Partial<ShortProjectShot>): ShortProject {
    return {
        ...project,
        shots: project.shots.map((shot) => (shot.id === shotId ? { ...shot, ...patch } : shot)),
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
        const videoModel = project.visualSource === "ai-video" ? cloudShortModels().videoModels.find((m) => m.id === project.videoModelId) ?? cloudShortModels().videoModels[0] : undefined;
        const res = await mcpDraftShort({
            idea,
            targetSec: project.targetSec,
            aspectRatio: project.aspectRatio,
            contentLocale: project.contentLocale,
            ...(videoModel ? { videoModelId: videoModel.id } : {}),
            ...(style ? { style } : {}),
        }, signal);
        draft = res.draft;
        if (res.credits) void refreshCredits();
    }

    const visualKind: "video" | "image" = project.visualSource === "ai-image" ? "image" : "video";
    const updated = await patchShortProject(projectId, (current) => ({
        ...current,
        title: draft.title || current.title,
        shots: draft.shots.map((shot) => newShortShot(visualKind, shot.durationSec, { prompt: shot.prompt, caption: shot.caption })),
    }));
    if (!updated) throw new CloudApiError("NOT_FOUND", t("errors:NOT_FOUND"), 404);
    return updated;
}

export async function generateShotVisual(
    projectId: string,
    shotId: string,
    { signal, onProgress, progressAt = 0.3 }: { signal: AbortSignal; onProgress?: (state: PipelineProgress) => void; progressAt?: number },
): Promise<ShortProject> {
    const project = await requireProject(projectId);
    const shot = project.shots.find((item) => item.id === shotId);
    if (!shot) throw new CloudApiError("NOT_FOUND", t("errors:NOT_FOUND"), 404);
    const prompt = shot.prompt.trim();
    if (!prompt) throw new Error(t("workbench:cloud.shorts.errors.promptRequired"));

    const ownKey = isShortsOwnKey();
    const kind = shot.visualKind;
    const mcpTool = kind === "image" ? "generate_image" : "generate_video";
    onProgress?.({
        phase: "visuals",
        stepLabel: t("workbench:cloud.shorts.steps.visuals"),
        detail: prompt,
        progress: progressAt,
        mcpTool: ownKey ? undefined : mcpTool,
    });

    await patchShortProject(projectId, (current) => updateShotInProject(current, shotId, { visualStatus: "running", visualError: undefined }));

    try {
        let blob: Blob;
        let width: number | undefined;
        let height: number | undefined;
        let durationSec: number | undefined = kind === "video" ? shot.durationSec : undefined;
        let serverAssetId: string | undefined;

        if (ownKey) {
            await Promise.all([callScriptsReady, channelWrites.flush()]);
            const config = useConfigStore.getState().config;
            if (kind === "image") {
                const modelValue = pickOwnKeyModel(config, "image", project.imageModelId);
                if (!modelValue) throw new CloudApiError("MODEL_UNAVAILABLE", t("errors:MODEL_UNAVAILABLE"), 503);
                const call = resolveModelRequestConfig(config, modelValue);
                const size = imageSizePresets["1k"][project.aspectRatio] ?? "1024x1024";
                const results = await models.generateImages({ call, prompt, images: [], options: { size, ratio: project.aspectRatio, resolution: "1K", count: 1 } }, { signal });
                if (!results[0]) throw new CloudApiError("PROVIDER_FAILED", t("errors:PROVIDER_FAILED"), 502);
                blob = await readImageBlob(undefined, results[0], { signal });
            } else {
                const modelValue = pickOwnKeyModel(config, "video", project.videoModelId);
                if (!modelValue) throw new CloudApiError("MODEL_UNAVAILABLE", t("errors:MODEL_UNAVAILABLE"), 503);
                resolveModelRequestConfig(config, modelValue);
                const videoConfig = {
                    ...config,
                    model: modelValue,
                    videoModel: modelValue,
                    size: project.aspectRatio,
                    videoSeconds: String(snapDuration(shot.durationSec, FALLBACK_CLIP_SECONDS)),
                    vquality: project.resolution,
                    videoGenerateAudio: project.voiceoverEnabled ? "false" : "true",
                    videoMode: "frames",
                };
                const task = await createVideoGenerationTask(videoConfig, prompt, [], { signal });
                const result = await waitForVideoGenerationTask(videoConfig, task, { signal });
                const resolved = await resolveGeneratedVideo(result, signal);
                blob = "external" in resolved
                    ? await readMediaBlob(undefined, resolved.external.url, { signal })
                    : resolved.input instanceof Blob ? resolved.input : await readMediaBlob(undefined, resolved.input, { signal });
            }
        } else {
            const key = crypto.randomUUID();
            const started = kind === "image"
                ? await (() => {
                    const model = pickCloudImageModel(project);
                    return mcpGenerateImage({
                        prompt,
                        modelId: model.id,
                        aspectRatio: pickAspectRatio(model, project.aspectRatio),
                        count: 1,
                        idempotencyKey: key,
                    }, signal);
                })()
                : await (() => {
                    const model = pickCloudVideoModel(project);
                    return mcpGenerateVideo({
                        prompt,
                        modelId: model.id,
                        durationSec: pickVideoDuration(model, shot.durationSec),
                        resolution: pickVideoResolution(model, project.resolution),
                        aspectRatio: pickAspectRatio(model, project.aspectRatio),
                        generateAudio: !project.voiceoverEnabled,
                        idempotencyKey: key,
                    }, signal);
                })();

            void refreshCredits();
            void refreshActiveJobs();
            await patchShortProject(projectId, (current) => updateShotInProject(current, shotId, { visualJobId: started.job.id }));
            const finished = await waitCloudJob(started.job.id, signal);
            const result = finished.status === "succeeded" ? finished.results.find((asset) => asset.kind === kind) : undefined;
            if (!result) throw new CloudApiError(finished.errorCode ?? "PROVIDER_FAILED", t(`errors:${finished.errorCode ?? "PROVIDER_FAILED"}`));
            blob = await fetchBlob(result.url, signal);
            width = result.width;
            height = result.height;
            durationSec = result.durationSec ?? durationSec;
            serverAssetId = result.id;
        }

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
            localAssetId: assetId,
            ...(serverAssetId ? { serverAssetId } : {}),
            ...(realDuration ? { durationSec: Math.round(realDuration * 10) / 10 } : {}),
            visualStatus: "done",
            visualError: undefined,
            visualJobId: undefined,
        }));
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
                audioVoice: ownKeySpeechVoice(project.voice),
                audioFormat: config.audioFormat || "mp3",
            };
            const result = await requestAudioGeneration(audioConfig, text, { signal });
            blob = result instanceof Blob ? result : await readMediaBlob(undefined, result, { signal });
        } else {
            const model = pickCloudSpeechModel(project);
            const started = await mcpGenerateSpeech({
                text,
                voice: project.voice,
                language: project.contentLocale,
                modelId: model.id,
                idempotencyKey: crypto.randomUUID(),
            }, signal);
            void refreshCredits();
            void refreshActiveJobs();
            await patchShortProject(projectId, (current) => updateShotInProject(current, shotId, { voiceJobId: started.job.id }));
            const finished = await waitCloudJob(started.job.id, signal);
            const result = finished.status === "succeeded" ? finished.results.find((asset) => asset.kind === "audio") : undefined;
            if (!result) throw new CloudApiError(finished.errorCode ?? "PROVIDER_FAILED", t(`errors:${finished.errorCode ?? "PROVIDER_FAILED"}`));
            blob = await fetchBlob(result.url, signal);
            durationSec = result.durationSec;
            serverAssetId = result.id;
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
            ...(serverAssetId ? { voiceServerAssetId: serverAssetId } : {}),
            ...(realDuration ? { voiceDurationSec: Math.round(realDuration * 100) / 100 } : {}),
            voiceStatus: "done",
            voiceError: undefined,
            voiceJobId: undefined,
        }));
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

async function finishBrowserHold(holdId: string, durationSec: number) {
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

async function cancelBrowserHold(holdId: string) {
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
): Promise<{ assetId: string; kind: "image" | "video" | "audio"; durationSec?: number }> {
    const kind = file.type.startsWith("image/") ? "image"
        : file.type.startsWith("video/") ? "video"
            : file.type.startsWith("audio/") ? "audio"
                : undefined;
    if (!kind || !allowedKinds.includes(kind)) {
        throw new Error(t("workbench:cloud.shorts.errors.unsupportedFileType"));
    }
    const assetId = await saveFile(file, {
        kind,
        title: file.name || t(`workbench:assetSources.untitled.${kind}`),
        source: t("workbench:cloud.shorts.source"),
    });
    const durationSec = kind === "video" || kind === "audio" ? fileDurationSec(libraryAsset(assetId)) : undefined;
    return { assetId, kind, durationSec };
}

export async function renderProjectVideo(
    projectId: string,
    { signal, onProgress }: { signal: AbortSignal; onProgress?: (state: PipelineProgress) => void },
): Promise<{ project: ShortProject; record: ShortRenderRecord }> {
    const project = await requireProject(projectId);
    const ownKey = isShortsOwnKey();
    const readyShots = project.shots.filter((shot) => shot.localAssetId && libraryAsset(shot.localAssetId));
    if (!readyShots.length) throw new Error(t("workbench:cloud.shorts.errors.noVisuals"));

    const captionInput: Array<{ durationSec: number; caption: string; crossfade?: boolean }> = [];
    const clips = readyShots.map((shot, index) => {
        const asset = libraryAsset(shot.localAssetId!)!;
        const isImage = asset.kind === "image";
        const voiceId = project.voiceoverEnabled && shot.voiceLocalAssetId && libraryAsset(shot.voiceLocalAssetId) ? shot.voiceLocalAssetId : undefined;
        const durationSec = isImage
            ? Math.min(60, Math.max(1, shot.durationSec, voiceId && shot.voiceDurationSec ? Math.ceil(shot.voiceDurationSec + 0.4) : 0))
            : (fileDurationSec(asset) ?? shot.durationSec);
        const crossfade = index > 0 && project.crossfadeEnabled ? true : undefined;
        captionInput.push({ durationSec, caption: shot.caption, crossfade });
        return isImage
            ? { assetId: shot.localAssetId!, durationSec, motion: shot.motion, ...(voiceId ? { voiceAssetId: voiceId } : {}), ...(crossfade ? { crossfade } : {}) }
            : { assetId: shot.localAssetId!, ...(voiceId ? { voiceAssetId: voiceId } : {}), ...(crossfade ? { crossfade } : {}) };
    });

    const captions = project.captionsEnabled ? shortTimelineCaptions(captionInput) : [];
    const timeline = renderTimeline(clips, captionInput.map((item) => item.durationSec));
    if (timeline.durationSec > RENDER_LIMITS.maxDurationSec) {
        throw new Error(t("workbench:cloud.shorts.errors.tooLong", { max: RENDER_LIMITS.maxDurationSec }));
    }
    const totalSec = Math.max(0.5, timeline.durationSec);
    const hasBgm = Boolean(project.bgm && libraryAsset(project.bgm.assetId));
    const title = (project.title.trim() || project.topic.trim() || t("workbench:cloud.shorts.defaultTitle")).slice(0, 200);
    const request = renderRequestSchema.parse({
        kind: "render",
        title,
        aspectRatio: project.aspectRatio,
        resolution: project.resolution,
        clips,
        clipAudio: !project.voiceoverEnabled,
        captions,
        ...(project.captionsEnabled ? { captionStyle: project.captionStyle } : {}),
        ...(hasBgm && project.bgm ? { music: { assetId: project.bgm.assetId, volume: project.bgm.volume, startSec: 0, duck: project.bgm.duck } } : {}),
    });

    const browserSupported = await checkBrowserRenderSupport(renderSize(project.aspectRatio, project.resolution));
    if (browserSupported) {
        onProgress?.({
            phase: "render",
            stepLabel: t("workbench:cloud.shorts.steps.render"),
            detail: t("workbench:cloud.stories.render.phasePreparing"),
            progress: 0.72,
        });

        let holdId: string | undefined;
        if (!ownKey) {
            const { render } = await cloudJson("/v1/renders/browser", browserRenderStartResponseSchema, {
                method: "POST",
                headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
                body: JSON.stringify({
                    durationSec: totalSec,
                    resolution: project.resolution,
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
                        detail: t(RENDER_PHASE_KEYS[state.phase]),
                        progress: 0.72 + state.progress * 0.26,
                    });
                },
            });
            const assetId = await saveFile(result.blob, {
                kind: "video",
                title,
                source: t("workbench:cloud.shorts.source"),
                width: result.width,
                height: result.height,
                durationSec: result.durationSec,
                metadata: { shortId: projectId },
            });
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
                resolution: project.resolution,
                aspectRatio: project.aspectRatio,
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
    const allHaveServerVoices = readyShots.every((shot) => !project.voiceoverEnabled || !shot.voiceLocalAssetId || Boolean(shot.voiceServerAssetId));
    if (ownKey || !allHaveServerVisuals || !allHaveServerVoices) {
        throw new BrowserRenderUnsupportedError();
    }

    onProgress?.({
        phase: "render",
        stepLabel: t("workbench:cloud.shorts.steps.render"),
        detail: t("workbench:cloud.shorts.renderingOnServer"),
        progress: 0.78,
        mcpTool: "render_video",
    });

    let serverMusicAssetId: string | undefined;
    if (hasBgm && project.bgm) {
        const bgmBlob = await readFile(project.bgm.assetId, signal);
        if (bgmBlob.size > MAX_UPLOAD_AUDIO_BYTES) throw new Error(t("workbench:cloud.shorts.errors.bgmTooLarge"));
        const uploaded = await mcpUploadAudio({ data: `data:${bgmBlob.type || "audio/mpeg"};base64,${await blobToBase64(bgmBlob)}` }, signal);
        serverMusicAssetId = uploaded.asset.id;
    }

    const serverClips = readyShots.map((shot, index) => {
        const clip = clips[index]!;
        const voiceAssetId = project.voiceoverEnabled ? shot.voiceServerAssetId : undefined;
        return {
            assetId: shot.serverAssetId!,
            ...("durationSec" in clip ? { durationSec: clip.durationSec, motion: clip.motion } : {}),
            ...(voiceAssetId ? { voiceAssetId } : {}),
            ...(clip.crossfade ? { crossfade: true } : {}),
        };
    });

    const started = await mcpRenderVideo({
        clips: serverClips,
        title,
        aspectRatio: project.aspectRatio,
        resolution: project.resolution,
        captions,
        ...(project.captionsEnabled ? { captionStyle: project.captionStyle } : {}),
        ...(serverMusicAssetId && project.bgm ? { music: { assetId: serverMusicAssetId, volume: project.bgm.volume, startSec: 0, duck: project.bgm.duck } } : {}),
        clipAudio: !project.voiceoverEnabled,
        renderOn: "server",
        idempotencyKey: crypto.randomUUID(),
    }, signal);
    void refreshCredits();
    void refreshActiveJobs();

    const finished = await waitCloudJob(started.job.id, signal);
    const result = finished.status === "succeeded" ? finished.results.find((asset) => asset.kind === "video") : undefined;
    if (!result) throw new CloudApiError(finished.errorCode ?? "RENDER_FAILED", t(`errors:${finished.errorCode ?? "RENDER_FAILED"}`));
    const blob = await fetchBlob(result.url, signal);
    const assetId = await saveFile(blob, {
        kind: "video",
        title,
        source: t("workbench:cloud.shorts.source"),
        width: result.width,
        height: result.height,
        durationSec: result.durationSec,
        metadata: { shortId: projectId, jobId: finished.id },
    });
    const size = renderSize(project.aspectRatio, project.resolution);
    const record: ShortRenderRecord = {
        id: `ren_${crypto.randomUUID()}`,
        assetId,
        durationSec: result.durationSec ?? totalSec,
        width: result.width ?? size.width,
        height: result.height ?? size.height,
        resolution: project.resolution,
        aspectRatio: project.aspectRatio,
        createdAt: new Date().toISOString(),
        via: "mcp-server",
    };
    const updated = await patchShortProject(projectId, (current) => ({
        ...current,
        renders: [record, ...current.renders],
    }));
    return { project: updated ?? project, record };
}

export async function runFullShortPipeline(
    projectId: string,
    { signal, onProgress }: { signal: AbortSignal; onProgress: (state: PipelineProgress) => void },
): Promise<ShortProject> {
    let project = await requireProject(projectId);
    if (!project.shots.length) {
        project = await draftProjectScript(projectId, { signal, onProgress });
    }

    if (project.visualSource !== "library") {
        const missingVisuals = project.shots.filter((shot) => !shot.localAssetId || !libraryAsset(shot.localAssetId));
        for (const [index, shot] of missingVisuals.entries()) {
            signal.throwIfAborted();
            const progressAt = 0.18 + (index / Math.max(1, missingVisuals.length)) * 0.34;
            project = await generateShotVisual(projectId, shot.id, { signal, onProgress, progressAt });
        }
    } else if (!project.shots.some((shot) => shot.localAssetId && libraryAsset(shot.localAssetId))) {
        throw new Error(t("workbench:cloud.shorts.errors.noVisuals"));
    }

    if (project.voiceoverEnabled) {
        const missingVoices = project.shots.filter((shot) => shot.caption.trim() && (!shot.voiceLocalAssetId || !libraryAsset(shot.voiceLocalAssetId)));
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
