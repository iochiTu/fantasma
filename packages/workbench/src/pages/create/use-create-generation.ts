import { ModelExecutionError, modelAssetUrl, type ModelAsset, type ModelTask, type ModelTaskTarget } from "@infinite-canvas/shared/model-http";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { notifyCreateSessionsChanged } from "@workbench/lib/create-sessions-events";
import { models } from "@workbench/services/api/models/runtime";
import { requestAudioGeneration } from "@workbench/services/api/audio";
import { requestEdit, requestGeneration } from "@workbench/services/api/image";
import { createVideoGenerationTask, isLocalVideoPending, isVideoTaskFailed, videoChannelFingerprint, waitForLocalVideo, waitForVideoGenerationTask } from "@workbench/services/api/video";
import type { ModelRequestOptions, VideoGenerationResult, VideoGenerationTask } from "@workbench/services/api/models/types";
import { storage } from "@workbench/services/storage/runtime";
import { hasUnverifiedVideoTask, submittingRecords, updateGenerationRecord } from "@workbench/services/generation-records";
import { registerMediaAsset } from "@workbench/stores/use-asset-store";
import { boolConfig, channelWrites, getModelConfigIssue, useConfigStore, type AiConfig } from "@workbench/stores/use-config-store";
import { clampVideoSeconds } from "@workbench/lib/media-size";
import { normalizeVideoResolutionValue, normalizeVideoSizeValue } from "@workbench/components/video-settings-panel";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { t } from "@workbench/lib/i18n";
import type { ReferenceImage } from "@workbench/types/image";
import { buildAudioLog, buildImageLog, buildVideoLog, serializeLog, type AudioLog, type CreateLog, type ImageLog, type VideoLog } from "@workbench/services/create/logs";
import { prepareImageResult } from "./image-result";
import { prepareVideoResult, saveVideoChange, type VideoChange, type VideoDelivery } from "./video-result";
import { prepareAudioResult, saveAudioChange } from "./audio-result";

type RecordsApi = {
    upsert: (log: CreateLog) => void;
    update: (id: string, updater: (log: CreateLog) => CreateLog) => void;
    remove: (ids: string[]) => void;
};

export type LogOptions = { prompt: string; sessionId: string; references: ReferenceImage[]; onStarted?: () => void; onLog?: (log: CreateLog) => void; overrides?: Partial<AiConfig> };
type ImageOutcome = { image: ImageLog["images"][number] } | { error: string };
const savingVideoResults = new Set<string>();
/** Running generations a session's Stop aborts. Shared, since a picture or voice line can outlive the page that started it. */
const stops = new Map<string, Set<AbortController>>();
/** With `mediaTasks`, the pictures and voice lines being made; `page` is the Create page that shows them as they finish. */
const runs = new Map<string, { page: AbortSignal; done: Promise<void> }>();

const tracked = () => models.tasks ?? models.mediaTasks;

function keepRun(id: string, page: AbortSignal, done: Promise<void>) {
    if (!models.mediaTasks) return done;
    const run = { page, done };
    runs.set(id, run);
    return done.finally(() => { if (runs.get(id) === run) runs.delete(id); });
}

/** Asks for, or waits again for, one task. `mayFinish()` tells whether it can still give a result after an error. */
function followTask(taskId: string, signal: AbortSignal, resumed: boolean, target?: ModelTaskTarget) {
    let open = resumed;
    const request: ModelRequestOptions = {
        taskId, signal, target,
        onTaskSubmission: () => { open = true; },
        onTerminal: () => { open = false; },
        // The record waits for it unless the user stops it.
        isBound: () => true,
    };
    return {
        request,
        wait: () => tracked()!.wait(taskId, { signal, target, isBound: () => true, onTerminalFailure: () => { open = false; } }),
        mayFinish: () => Boolean(models.mediaTasks) && open,
    };
}

/** The file of a task that finished just before it was stopped: it is paid for, so it is kept. */
function finishedAsset(task: ModelTask | void) {
    if (task?.status !== "completed" || !task.result || typeof task.result === "string") return undefined;
    return Array.isArray(task.result) ? task.result[0] : task.result;
}

function applyImageOutcome(log: ImageLog, slotId: string, outcome: ImageOutcome, durationMs: number): ImageLog {
    const slots = log.slots.map((slot) => slot.id === slotId ? ("error" in outcome ? { ...slot, error: outcome.error } : { id: slot.id }) : slot);
    const images = slots.flatMap((slot) => "image" in outcome && outcome.image.id === slot.id ? [outcome.image] : log.images.filter((image) => image.id === slot.id));
    const successCount = images.length, failCount = slots.filter((slot) => slot.error).length;
    return {
        ...log, slots, images, successCount, failCount, durationMs: Math.max(log.durationMs, durationMs),
        status: successCount + failCount < slots.length ? "pending" : successCount ? "success" : "failed",
    };
}

function buildVideoConfig(config: AiConfig, model: string): AiConfig {
    return {
        ...config, model, videoModel: model,
        size: normalizeVideoSizeValue(config.size),
        videoSeconds: normalizeVideoSeconds(config.videoSeconds),
        vquality: normalizeResolution(config.vquality),
        videoGenerateAudio: String(boolConfig(config.videoGenerateAudio, true)),
        videoWatermark: String(boolConfig(config.videoWatermark, false)),
        videoMode: config.videoMode === "reference" ? "reference" : "frames",
    };
}

function normalizeVideoSeconds(value: string) {
    if (String(value) === "-1") return "-1";
    return clampVideoSeconds(value);
}

function normalizeResolution(value: string) {
    return normalizeVideoResolutionValue(value);
}

export function useCreateGeneration(records: RecordsApi, pageSignal: { current: AbortController }, config: AiConfig) {
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const [runningSessions, setRunningSessions] = useState<Record<string, number>>({});
    const unconfirmed = useRef(new Map<string, VideoDelivery>());
    const generating = useRef(false);
    const activeVideoLogs = useRef(new Set<string>());

    // Stop: each running generation registers a controller under its session. Stop aborts them with "task-stop",
    // the reason model adapters treat as the user's Stop (and cancel the task where they can), unlike leaving the page.
    const trackStop = (sessionId: string) => {
        const controller = new AbortController();
        const set = stops.get(sessionId) ?? new Set<AbortController>();
        set.add(controller);
        stops.set(sessionId, set);
        return { controller, release: () => { set.delete(controller); if (!set.size && stops.get(sessionId) === set) stops.delete(sessionId); } };
    };
    const stop = useCallback((sessionId: string) => {
        for (const controller of stops.get(sessionId) ?? []) controller.abort(new DOMException("task-stop", "AbortError"));
    }, []);
    const cancelTask = (taskId: string, target?: ModelTaskTarget): Promise<ModelTask | void> | undefined => tracked()?.cancel(taskId, target).catch((error) => console.warn("[create] cancel task", error));

    const startSession =useCallback((sessionId: string) => setRunningSessions((value) => ({ ...value, [sessionId]: (value[sessionId] || 0) + 1 })), []);
    const finishSession = useCallback((sessionId: string) => setRunningSessions((value) => {
        const count = (value[sessionId] || 0) - 1;
        const next = { ...value };
        if (count > 0) next[sessionId] = count;
        else delete next[sessionId];
        return next;
    }), []);

    const readImageLog = async (id: string) => {
        const stored = await storage.imageRecords.getItem<ImageLog>(id);
        return stored ? { ...stored, kind: "image" as const } : null;
    };
    const readVideoLog = async (id: string) => {
        const stored = await storage.videoRecords.getItem<VideoLog>(id);
        return stored ? { ...stored, kind: "video" as const } : null;
    };
    const readAudioLog = async (id: string) => {
        const stored = await storage.audioRecords.getItem<AudioLog>(id);
        return stored ? { ...stored, kind: "audio" as const } : null;
    };
    const syncLog = async (log: CreateLog) => {
        const stored = log.kind === "image" ? await readImageLog(log.id) : log.kind === "video" ? await readVideoLog(log.id) : await readAudioLog(log.id);
        if (stored) records.upsert(stored);
        else records.remove([log.id]);
    };

    const runImageLog = (log: ImageLog, submit?: (slotId: string, options: ModelRequestOptions) => Promise<string>, onStarted?: () => void) =>
        keepRun(log.id, pageSignal.current.signal, makeImages(log, submit, onStarted));

    async function makeImages(log: ImageLog, submit: ((slotId: string, options: ModelRequestOptions) => Promise<string>) | undefined, onStarted?: () => void) {
        const signal = pageSignal.current.signal;
        const stopper = trackStop(log.sessionId || "");
        const stopped = stopper.controller.signal;
        startSession(log.sessionId || "");
        records.upsert(log);
        submittingRecords.add(log.id);
        try {
            try {
                await storage.imageRecords.setItem(log.id, serializeLog(log));
                notifyCreateSessionsChanged();
                onStarted?.();
            } catch {
                if (!signal.aborted) {
                    const error = t("workbench:create.gen.recordUnconfirmed");
                    records.update(log.id, (current) => current.kind === "image" ? { ...current, status: "failed", slots: current.slots.map((slot) => ({ ...slot, error: slot.error || error })) } : current);
                    toast.error(error, workbenchMessageOptions.error);
                }
                return;
            }
            await Promise.allSettled(log.slots.map(async (slot) => {
                if (slot.error || log.images.some((image) => image.id === slot.id)) return;
                const started = performance.now();
                let outcome: ImageOutcome;
                // Without the workspace's own tasks a request outlives the page and saves its result, so only Stop aborts it.
                const observation = models.tasks ? AbortSignal.any([signal, stopped]) : stopped;
                const task = followTask(slot.id, observation, !submit, { page: "image", recordId: log.id });
                try {
                    observation.throwIfAborted();
                    const url = submit
                        ? await submit(slot.id, log.tasks ? task.request : { signal: observation })
                        : modelAssetUrl(((await task.wait()).result as ModelAsset[])[0]);
                    outcome = { image: await prepareImageResult(slot.id, url, started, observation) };
                } catch (error) {
                    if (stopped.aborted) {
                        const file = log.tasks && finishedAsset(await cancelTask(slot.id, { page: "image", recordId: log.id }));
                        const image = file && await prepareImageResult(slot.id, modelAssetUrl(file), started).catch(() => undefined);
                        outcome = image ? { image } : { error: t("workbench:nodeStatus.canceled") };
                    } else {
                        if (log.tasks && signal.aborted) return;
                        const text = error instanceof ModelExecutionError ? error.message : t("workbench:create.gen.imageFailed");
                        if (log.tasks && (task.mayFinish() || error instanceof ModelExecutionError && error.code === "MODEL_UNAVAILABLE")) {
                            records.update(log.id, (current) => current.kind === "image" ? applyImageOutcome(current, slot.id, { error: text }, current.durationMs) : current);
                            return;
                        }
                        outcome = { error: text };
                    }
                }
                const durationMs = Date.now() - log.createdAt;
                try {
                    if (!await updateGenerationRecord<ImageLog>("image", log.id, log.generationId, (row) => applyImageOutcome(row, slot.id, outcome, durationMs))) {
                        records.remove([log.id]);
                        return;
                    }
                    await syncLog(log);
                    if ("image" in outcome) await registerMediaAsset({
                        kind: "image", storageKey: outcome.image.storageKey, url: outcome.image.dataUrl,
                        width: outcome.image.width, height: outcome.image.height, bytes: outcome.image.bytes, mimeType: outcome.image.mimeType,
                        title: log.title || t("workbench:create.untitled.image"), source: t("workbench:assetSources.create"), metadata: { source: "create-page", prompt: log.prompt, recordId: log.id },
                    }).catch((error) => console.error("[assets] register generated image", error));
                } catch (error) {
                    console.error("[create] save image result", error);
                    records.update(log.id, (current) => current.kind === "image" ? applyImageOutcome(current, slot.id, { error: t("workbench:create.gen.resultNotSaved") }, durationMs) : current);
                }
            }));
            if (signal.aborted || stopped.aborted) return;
            if (!models.tasks) {
                const stored = await readImageLog(log.id).catch(() => null);
                if (stored?.images.length) toast.success(t("workbench:create.gen.imageDone"), workbenchMessageOptions.success);
                else toast.error(t("workbench:create.gen.imageIncomplete"), workbenchMessageOptions.error);
            }
        } finally {
            stopper.release();
            submittingRecords.delete(log.id);
            finishSession(log.sessionId || "");
        }
    }

    async function generateImage(options: LogOptions) {
        const activeConfig = { ...config, ...options.overrides };
        const model = activeConfig.imageModel || activeConfig.model;
        if (getModelConfigIssue(activeConfig, model)) {
            openConfigDialog(true, "builtin:channels", model);
            return;
        }
        const count = Math.max(1, Math.min(10, Number(activeConfig.count) || 1));
        const log = buildImageLog(options.prompt, model, activeConfig, options.references, options.sessionId, count);
        options.onLog?.(log);
        if (tracked()) log.tasks = log.slots.map((slot) => ({ taskId: slot.id }));
        await runImageLog(log, async (_slotId, requestOptions) => {
            const requestConfig = { ...activeConfig, model, count: "1" };
            const images = log.references.length
                ? await requestEdit(requestConfig, options.prompt, log.references, requestOptions)
                : await requestGeneration(requestConfig, options.prompt, requestOptions);
            return images[0].dataUrl;
        }, options.onStarted);
    }

    async function pollVideoLog(log: VideoLog, justSubmitted = false, immediate?: VideoGenerationResult, stopped?: AbortSignal) {
        const page = pageSignal.current.signal;
        if ((!immediate && (page.aborted || !(log.taskId && models.tasks || log.task))) || activeVideoLogs.current.has(log.id) || savingVideoResults.has(log.id)) return false;
        if (hasUnverifiedVideoTask(log)) return false;
        const stopper = stopped ? undefined : trackStop(log.sessionId || "");
        stopped ??= stopper!.controller.signal;
        const signal = AbortSignal.any([page, stopped]);
        activeVideoLogs.current.add(log.id);
        startSession(log.sessionId || "");
        let received = false;
        try {
            let delivery: VideoDelivery;
            try {
                const result = immediate ?? (log.taskId
                    ? await waitForLocalVideo(log.taskId, { signal, resume: !justSubmitted, target: { page: "video", recordId: log.id } })
                    : await waitForVideoGenerationTask(async () => {
                        await channelWrites.flush();
                        const next = buildVideoConfig({ ...useConfigStore.getState().config, ...log.config }, log.task!.model);
                        if (await videoChannelFingerprint(next, log.task!.model, log.generationId) !== log.task!.channelFingerprint) throw new ModelExecutionError("MODEL_VIDEO_CONNECTION_CHANGED");
                        return next;
                    }, log.task!, { signal }));
                savingVideoResults.add(log.id);
                received = true;
                delivery = makeVideoDelivery(log, { status: "success", video: await prepareVideoResult(log.generationId, result, log.createdAt) });
            } catch (error) {
                if (stopped.aborted && !received) return await stopVideo(log);
                if (signal.aborted && !received) return false;
                const pending =Boolean(log.task && !isVideoTaskFailed(error)) || Boolean(log.taskId && (received || isLocalVideoPending(error)));
                const detail = error instanceof ModelExecutionError ? error.message : t("workbench:create.gen.videoFailed");
                delivery = makeVideoDelivery(log, pending ? { status: "waiting", error: detail } : { status: "failed", error: detail });
            }
            const persisted = await deliverVideo(log, delivery);
            if (!persisted) return false;
            const { change } = delivery;
            if (change.status === "success") {
                await registerMediaAsset({
                    kind: "video", storageKey: change.video.storageKey, url: change.video.url,
                    width: change.video.width, height: change.video.height, bytes: change.video.bytes, mimeType: change.video.mimeType,
                    title: log.title || t("workbench:create.untitled.video"), source: t("workbench:assetSources.create"), metadata: { source: "create-page", prompt: log.prompt, recordId: log.id },
                }).catch((error) => console.error("[assets] register generated video", error));
                toast.success(t("workbench:create.gen.videoDone"), workbenchMessageOptions.success);
            }
            else if (change.status !== "submitted") toast.error(change.error, workbenchMessageOptions.error);
            return true;
        } catch (error) {
            console.error("[create] save video result", error);
            toast.error(t("workbench:create.gen.videoRecordNotSaved"), workbenchMessageOptions.error);
            return false;
        } finally {
            stopper?.release();
            activeVideoLogs.current.delete(log.id);
            if (received) savingVideoResults.delete(log.id);
            if (!page.aborted) finishSession(log.sessionId || "");
        }
    }

    /** After Stop: cancels a local task (the cloud adapter cancels its own job on "task-stop") and records the video as canceled. */
    async function stopVideo(log: VideoLog) {
        if (log.taskId) await cancelTask(log.taskId, { page: "video", recordId: log.id });
        return deliverVideo(log, makeVideoDelivery(log, { status: "failed", error: t("workbench:nodeStatus.canceled") }));
    }

    async function deliverVideo(log: VideoLog, delivery: VideoDelivery) {
        try {
            const accepted = await saveVideoChange(delivery);
            unconfirmed.current.delete(log.id);
            await syncLog(log);
            return accepted;
        } catch (error) {
            console.error("[create] save video receipt", error);
            unconfirmed.current.set(log.id, delivery);
            records.update(log.id, (current) => current.kind === "video" ? { ...current, error: t("workbench:create.gen.videoRecordUnconfirmed") } : current);
            return false;
        }
    }

    async function generateVideo(options: LogOptions) {
        const activeConfig = { ...config, ...options.overrides };
        const model = activeConfig.videoModel || activeConfig.model;
        if (getModelConfigIssue(activeConfig, model)) {
            openConfigDialog(true, "builtin:channels", model);
            return;
        }
        if (generating.current) return;
        const requestConfig = buildVideoConfig({ ...activeConfig, size: activeConfig.videoSize }, model);
        const log = buildVideoLog(options.prompt, model, requestConfig, options.references, options.sessionId);
        options.onLog?.(log);
        generating.current = true;
        startSession(log.sessionId || "");
        const stopper = trackStop(log.sessionId || "");
        const stopped = stopper.controller.signal;
        // As with images, without tasks the submission outlives the page and only Stop aborts it.
        const signal = models.tasks ? AbortSignal.any([pageSignal.current.signal, stopped]) : stopped;
        const taskId = models.tasks ? log.id : undefined;
        log.taskId = taskId;
        records.upsert(log);
        submittingRecords.add(log.id);
        try {
            await storage.videoRecords.setItem(log.id, serializeLog(log));
            notifyCreateSessionsChanged();
            records.upsert(log);
            options.onStarted?.();
            const fingerprint = taskId ? undefined : await videoChannelFingerprint(requestConfig, requestConfig.model, log.generationId);
            let task: VideoGenerationTask;
            try {
                task = await createVideoGenerationTask(requestConfig, options.prompt, options.references, { signal, taskId, target: { page: "video", recordId: log.id } });
            } catch (error) {
                if (stopped.aborted) {
                    await stopVideo(log);
                    return;
                }
                if (signal.aborted) return;
                const pending = models.tasks && isLocalVideoPending(error);
                const detail = error instanceof ModelExecutionError ? error.message : t("workbench:create.gen.videoFailed");
                await deliverVideo(log, makeVideoDelivery(log, pending ? { status: "waiting", error: detail } : { status: "failed", error: detail }));
                toast.error(detail, workbenchMessageOptions.error);
                return;
            }
            if (!taskId && !task.result) {
                const remote = { id: task.id, model: task.model, scriptId: task.scriptId, script: task.script, channelFingerprint: fingerprint! };
                await deliverVideo(log, makeVideoDelivery(log, { status: "submitted", task: remote }));
                log.task = remote;
                records.update(log.id, (current) => current.kind === "video" ? { ...current, task: remote } : current);
            }
            if (!task.result) submittingRecords.delete(log.id);
            await pollVideoLog(log, true, task.result, stopped);
        } catch (error) {
            if (!pageSignal.current.signal.aborted) {
                console.error("[create] save video submission", error);
                records.update(log.id, (current) => current.kind === "video" ? { ...current, status: "failed", error: t("workbench:create.gen.recordUnconfirmedRetry") } : current);
                toast.error(t("workbench:create.gen.videoRecordNotSaved"), workbenchMessageOptions.error);
            }
        } finally {
            stopper.release();
            generating.current = false;
            submittingRecords.delete(log.id);
            finishSession(log.sessionId || "");
        }
    }

    async function generateAudio(options: LogOptions) {
        const activeConfig = { ...config, ...options.overrides };
        const model = activeConfig.audioModel || activeConfig.model;
        if (getModelConfigIssue(activeConfig, model)) {
            openConfigDialog(true, "builtin:channels", model);
            return;
        }
        if (generating.current) return;
        const log = buildAudioLog(options.prompt, model, activeConfig, options.sessionId);
        if (models.mediaTasks) log.taskId = log.id;
        options.onLog?.(log);
        generating.current = true;
        try {
            await runAudioLog(log, (requestOptions) => requestAudioGeneration({ ...activeConfig, model }, options.prompt, requestOptions), options.onStarted);
        } finally { generating.current = false; }
    }

    const runAudioLog = (log: AudioLog, submit?: (options: ModelRequestOptions) => Promise<Blob | string>, onStarted?: () => void) =>
        keepRun(log.id, pageSignal.current.signal, makeAudio(log, submit, onStarted));

    async function makeAudio(log: AudioLog, submit: ((options: ModelRequestOptions) => Promise<Blob | string>) | undefined, onStarted?: () => void) {
        const page = pageSignal.current.signal;
        startSession(log.sessionId || "");
        records.upsert(log);
        submittingRecords.add(log.id);
        const stopper = trackStop(log.sessionId || "");
        const stopped = stopper.controller.signal;
        // A voice line that can be picked up again is also finished when the user leaves the page, as pictures are.
        const signal = log.taskId ? stopped : AbortSignal.any([page, stopped]);
        const task = followTask(log.id, signal, !submit);
        const save = async (result: Blob | string) => {
            const audio = await prepareAudioResult(log.generationId, result);
            await saveAudioChange(log.id, log.generationId, Date.now() - log.createdAt, { status: "success", audio });
            await syncLog(log);
            await registerMediaAsset({
                kind: "audio", storageKey: audio.storageKey, url: audio.url,
                width: audio.width, height: audio.height, bytes: audio.bytes, mimeType: audio.mimeType,
                title: log.title || t("workbench:create.untitled.audio"), source: t("workbench:assetSources.create"), metadata: { source: "create-page", prompt: log.prompt, recordId: log.id },
            }).catch((error) => console.error("[assets] register generated audio", error));
        };
        try {
            if (submit) {
                await storage.audioRecords.setItem(log.id, serializeLog(log));
                notifyCreateSessionsChanged();
                onStarted?.();
            }
            await save(submit
                ? await submit(log.taskId ? task.request : { signal })
                : modelAssetUrl((await task.wait()).result as ModelAsset));
            if (!page.aborted && !stopped.aborted) toast.success(t("workbench:create.gen.audioDone"), workbenchMessageOptions.success);
        } catch (error) {
            if (signal.aborted && !stopped.aborted) return;
            const detail = stopped.aborted ? t("workbench:nodeStatus.canceled") : error instanceof ModelExecutionError ? error.message : t("workbench:create.gen.audioFailed");
            try {
                const file = stopped.aborted && log.taskId ? finishedAsset(await cancelTask(log.taskId)) : undefined;
                if (file) await save(modelAssetUrl(file));
                else if (!stopped.aborted && task.mayFinish()) records.update(log.id, (current) => current.kind === "audio" ? { ...current, error: detail } : current);
                else {
                    await saveAudioChange(log.id, log.generationId, Date.now() - log.createdAt, { status: "failed", error: detail });
                    await syncLog(log);
                }
            } catch (saveError) {
                console.error("[create] save audio result", saveError);
            }
            if (!page.aborted && !stopped.aborted) toast.error(detail, workbenchMessageOptions.error);
        } finally {
            stopper.release();
            submittingRecords.delete(log.id);
            finishSession(log.sessionId || "");
        }
    }

    /** Shows what a Create page the user has left is still making, and carries on with what it couldn't finish. */
    async function joinRun(log: ImageLog | AudioLog, done: Promise<void>) {
        const page = pageSignal.current.signal;
        startSession(log.sessionId || "");
        try {
            await done.catch(() => undefined);
            if (page.aborted) return;
            await syncLog(log);
            const stored = log.kind === "image" ? await readImageLog(log.id) : await readAudioLog(log.id);
            if (stored && !page.aborted) resume(stored);
        } catch (error) {
            console.error("[create] read result", error);
        } finally { finishSession(log.sessionId || ""); }
    }

    function resume(log: CreateLog) {
        const run = runs.get(log.id);
        if (run && log.kind !== "video" && log.status === "pending" && run.page.aborted) {
            void joinRun(log, run.done);
            return;
        }
        if (log.status !== "pending" || submittingRecords.has(log.id) || unconfirmed.current.has(log.id)) return;
        if (log.kind === "image") {
            if (!log.tasks?.length || !tracked()) return;
            void runImageLog(log, undefined);
            return;
        }
        if (log.kind === "audio") {
            if (log.taskId && models.mediaTasks) void runAudioLog(log);
            return;
        }
        if (!(log.taskId && models.tasks || log.task)) return;
        void pollVideoLog(log);
    }

    return {
        runningSessions,
        generateImage,
        generateVideo,
        generateAudio,
        resume,
        stop,
        waitVideoResult(log: VideoLog) { void pollVideoLog(log); },
    };
}

function makeVideoDelivery(log: VideoLog, change: VideoChange): VideoDelivery {
    return { id: log.id, generationId: log.generationId, durationMs: Date.now() - log.createdAt, change };
}

export type CreateGeneration = ReturnType<typeof useCreateGeneration>;
