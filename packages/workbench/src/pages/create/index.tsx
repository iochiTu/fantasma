import { History, Plus } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { saveAs } from "file-saver";
import mime from "mime";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import type { CanvasAssetInput } from "@infinite-canvas/plugin-sdk";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import type { StoredOutputAudio, StoredOutputImage, StoredOutputVideo } from "@infinite-canvas/shared/sync-records";
import { GenerationWorkspaceSheet } from "@workbench/components/generation-history";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { ImagePreviewGroup } from "@workbench/components/ui/image-preview-group";
import { PromptSelectDialog } from "@workbench/components/prompts/prompt-select-dialog";
import { AssetPickerModal } from "@workbench/components/canvas/asset-picker-modal";
import { CanvasDialog } from "@workbench/components/canvas/canvas-dialog";
import { useGroupedImagePreview } from "@workbench/hooks/use-grouped-image-preview";
import { useReferenceImages } from "@workbench/hooks/use-reference-images";
import { useReferencePaste } from "@workbench/hooks/use-reference-paste";
import { useCreateGeneration } from "./use-create-generation";
import { isRuntimeOptionKey, type RuntimeOptions } from "./create-runtime-config";
import { GenerationRecordDeletion, readGenerationRecords } from "@workbench/services/generation-records";
import { storage } from "@workbench/services/storage/runtime";
import { readImageBlob } from "@workbench/services/image-storage";
import { readMediaBlob } from "@workbench/services/file-storage";
import { saveGeneratedAsset } from "@workbench/stores/use-asset-store";
import { findGroupModel, useConfigStore, useEffectiveConfig, type AiConfig } from "@workbench/stores/use-config-store";
import { nanoid } from "nanoid";
import { takeCreateDraft } from "@workbench/services/create/draft";
import type { ReferenceImage } from "@workbench/types/image";
import { createSessionId, createSessions, mergeSessions, sessionIdOf, sessionLogs, type AudioLog, type CreateKind, type CreateLog, type CreateMode, type ImageLog, type VideoLog } from "@workbench/services/create/logs";
import { agentSession, type CreateAgentItem } from "@workbench/services/create/agent-logs";
import { useCreateAgent } from "./use-create-agent";
import { CreateAgentConversation } from "./components/create-agent-conversation";
import { CreateComposer } from "./components/create-composer";
import { CreateEntry, type CreateEntryActions } from "./components/create-entry";
import { CreateHistory } from "./components/create-history";

const PRESET_PROMPTS = {
    agent: ["brand", "storyOutline"],
    image: ["cyberpunk", "festival"],
    video: ["productVideo"],
    audio: ["voiceover"],
} as const;

export default function CreatePage() {
    const { t } = useTranslation(["workbench", "common"]);
    const effectiveConfig = useEffectiveConfig();
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const [logs, setLogs] = useState<CreateLog[]>([]);
    const [activeSessionId, setActiveSessionId] = useState<string>(() => createSessionId());
    const [type, setType] = useState<CreateMode>("agent");
    const [prompt, setPrompt] = useState("");
    const [loaded, setLoaded] = useState(false);
    const [searchParams, setSearchParams] = useSearchParams();
    const sessionParam = searchParams.get("session");
    const promptParam = searchParams.get("prompt");
    const submittedDraft = useRef<string | null>(null);
    const appliedPrompt = useRef<string | null>(null);
    const [referenceFilesReady, setReferenceFilesReady] = useState(true);
    const [promptDialogOpen, setPromptDialogOpen] = useState(false);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [stopSessionId, setStopSessionId] = useState<string | null>(null);
    const feed = useRef<HTMLDivElement>(null);
    const touched = useRef(false);
    const pageSignal = useRef(new AbortController());
    const pageAbort = () => pageSignal.current.signal;
    const { references, setReferences, acceptReferences, addReferenceFiles, pasteReferenceImages, readReference } = useReferenceImages(undefined, { registerAssets: true });
    const { preview, open: openPreview } = useGroupedImagePreview();
    useReferencePaste((files) => void addReferenceFiles(files, pageAbort()), () => void pasteReferenceImages(pageAbort()));

    const upsert = useCallback((log: CreateLog) => setLogs((items) => [log, ...items.filter((item) => item.id !== log.id)]), []);
    const update = useCallback((id: string, updater: (log: CreateLog) => CreateLog) => setLogs((items) => items.map((item) => item.id === id ? updater(item) : item)), []);
    const remove = useCallback((ids: string[]) => setLogs((items) => items.filter((item) => !ids.includes(item.id))), []);
    const [runtimeOptions, setRuntimeOptions] = useState<RuntimeOptions>({});
    const generationConfig = useMemo(() => ({ ...effectiveConfig, ...runtimeOptions }), [effectiveConfig, runtimeOptions]);
    const updateCreateConfig = useCallback(<K extends Exclude<keyof AiConfig, "channels">>(key: K, value: AiConfig[K]) => {
        if (isRuntimeOptionKey(key)) setRuntimeOptions((current) => ({ ...current, [key]: value }));
        else updateConfig(key, value);
    }, [updateConfig]);
    const generation = useCreateGeneration({ upsert, update, remove }, pageSignal, generationConfig);
    const agent = useCreateAgent({ config: generationConfig, openConfigDialog });
    const agentThread = agent.threads.find((thread) => thread.id === activeSessionId);
    const sessions = useMemo(() => mergeSessions(createSessions(logs), agent.threads.map(agentSession)), [logs, agent.threads]);
    const entries = useMemo(() => sessionLogs(logs, activeSessionId), [logs, activeSessionId]);
    const agentRunning = agent.runningSession === activeSessionId;
    const contextWindow = findGroupModel(effectiveConfig, effectiveConfig.textModel)?.model?.agentSettings?.contextWindow;
    const running = Boolean(generation.runningSessions[activeSessionId]) || Boolean(agent.runningSession);
    // The Stop confirmation closes by itself once that session has nothing left running.
    const stopTarget = stopSessionId && generation.runningSessions[stopSessionId] ? stopSessionId : null;
    useEffect(() => { if (stopSessionId && !stopTarget) setStopSessionId(null); }, [stopSessionId, stopTarget]);

    const applySessionMode = useCallback((id: string) => {
        if (agent.threads.some((thread) => thread.id === id)) setType("agent");
        else {
            const target = sessionLogs(logs, id)[0];
            if (target) setType(target.kind);
        }
    }, [agent.threads, logs]);

    useLayoutEffect(() => {
        const controller = new AbortController();
        pageSignal.current = controller;
        return () => controller.abort();
    }, []);

    useEffect(() => {
        const pending = takeCreateDraft();
        if (!pending) return;
        if (pending.submit) submittedDraft.current = pending.prompt;
        setType(pending.type);
        setPrompt(pending.prompt);
        if (!pending.files.length) return;
        setReferenceFilesReady(false);
        void addReferenceFiles(pending.files, pageAbort()).finally(() => {
            if (!pageAbort().aborted) setReferenceFilesReady(true);
        });
        // 首页带入的参考图只消费一次。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (!loaded) return;
        for (const log of logs) generation.resume(log);
    }, [loaded]);

    useEffect(() => {
        feed.current?.scrollTo({ top: feed.current.scrollHeight, behavior: "smooth" });
    }, [entries.length, agentThread?.updatedAt]);

    useEffect(() => {
        const controller = new AbortController();
        void Promise.all([
            readGenerationRecords<ImageLog>("image", controller.signal),
            readGenerationRecords<VideoLog>("video", controller.signal),
            readGenerationRecords<AudioLog>("audio", controller.signal),
        ]).then(([images, videos, audios]) => {
            if (controller.signal.aborted) return;
            const merged: CreateLog[] = [
                ...images.map((log) => ({ ...log, kind: "image" as const })),
                ...videos.map((log) => ({ ...log, kind: "video" as const })),
                ...audios.map((log) => ({ ...log, kind: "audio" as const })),
            ];
            setLogs((current) => {
                const next = new Map<string, CreateLog>();
                for (const log of merged) next.set(log.id, log);
                for (const log of current) if (!next.has(log.id)) next.set(log.id, log);
                return [...next.values()];
            });
            setLoaded(true);
        }).catch((error) => {
            if (controller.signal.aborted) return;
            console.error("[create] read records", error);
            toast.error(t("create.loadFailed"), workbenchMessageOptions.error);
            setLoaded(true);
        });
        return () => controller.abort();
    }, []);

    useEffect(() => {
        if (!promptParam) { appliedPrompt.current = null; return; }
        if (appliedPrompt.current === promptParam) return;
        appliedPrompt.current = promptParam;
        if (searchParams.get("run")) submittedDraft.current = promptParam;
        setPrompt(promptParam);
        const requestedType = searchParams.get("type");
        if (requestedType === "agent" || requestedType === "image" || requestedType === "video" || requestedType === "audio") setType(requestedType);
        const next = new URLSearchParams(searchParams);
        next.delete("prompt");
        next.delete("type");
        next.delete("run");
        if (!next.has("session")) {
            touched.current = true;
            next.set("session", activeSessionId);
        }
        setSearchParams(next, { replace: true });
        // 首页提交的提示词只消费一次，避免刷新后覆盖当前输入。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [promptParam]);

    useEffect(() => {
        if (sessionParam || promptParam) return;
        if (searchParams.get("type") === "image") setType("image");
        const id = createSessionId();
        setActiveSessionId(id);
        setSearchParams({ session: id }, { replace: true });
        // 创作页没有指定对话时始终从空白对话开始，不自动打开最近记录。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sessionParam, promptParam]);

    useEffect(() => {
        if (!sessionParam || !loaded || !agent.ready || sessionParam === activeSessionId) return;
        touched.current = true;
        preview?.close();
        setActiveSessionId(sessionParam);
        applySessionMode(sessionParam);
        // 侧栏切换对话时只按地址中的会话加载，不重新挑选最近记录。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sessionParam, loaded, agent.ready, activeSessionId, applySessionMode]);

    const runGeneration = async (kind: CreateKind, text: string, onStarted?: () => void) => {
        touched.current = true;
        const options = { prompt: text, sessionId: activeSessionId, references: kind === "audio" ? [] : references, onStarted };
        if (kind === "image") await generation.generateImage(options);
        else if (kind === "video") await generation.generateVideo(options);
        else await generation.generateAudio(options);
    };

    const confirmAgentGeneration = async (item: Extract<CreateAgentItem, { role: "tool" }>, overrides: Partial<AiConfig>) => {
        if (!agentThread) return;
        const input = item.input && typeof item.input === "object" && "prompt" in item.input ? (item.input as { prompt?: unknown }).prompt : "";
        const text = typeof input === "string" ? input.trim() : "";
        if (!text) return;
        const kind = item.toolName === "generate_video" ? "video" : item.toolName === "generate_audio" ? "audio" : "image";
        touched.current = true;
        const patch = (updater: (current: Extract<CreateAgentItem, { role: "tool" }>) => Extract<CreateAgentItem, { role: "tool" }>) => agent.patchItem(agentThread.id, item.id, (current) => current.role === "tool" ? updater(current) : current);
        patch((current) => ({ ...current, status: "generating" }));
        let logId: string | undefined;
        const options = {
            prompt: text, sessionId: agentThread.id, references: item.references ?? [], overrides,
            onLog: (log: CreateLog) => { logId = log.id; patch((current) => ({ ...current, logId: log.id })); },
        };
        try {
            if (kind === "image") await generation.generateImage(options);
            else if (kind === "video") await generation.generateVideo(options);
            else await generation.generateAudio(options);
            if (!logId) {
                patch((current) => ({ ...current, status: "waiting" }));
                return;
            }
            const stored = pageSignal.current.signal.aborted ? null : kind === "image" ? await storage.imageRecords.getItem<ImageLog>(logId)
                : kind === "video" ? await storage.videoRecords.getItem<VideoLog>(logId)
                    : await storage.audioRecords.getItem<AudioLog>(logId);
            const image = kind === "image" ? (stored as ImageLog | null)?.images?.[0] : undefined;
            const imageLog = stored as ImageLog | null;
            const videoLog = stored as VideoLog | null;
            const audioLog = stored as AudioLog | null;
            const completed = kind === "image" ? Boolean(imageLog?.images.length) : kind === "video" ? Boolean(videoLog?.video) : Boolean(audioLog?.audio);
            const failureMessage = kind === "image"
                ? imageLog?.slots.flatMap((slot) => slot.error ? [slot.error] : [])[0]
                : kind === "video" ? videoLog?.error : audioLog?.error;
            const failed = kind === "image" ? imageLog?.status === "failed" || (Boolean(failureMessage) && !imageLog?.images.length) : videoLog?.status === "failed" || audioLog?.status === "failed";
            // 先把卡片状态落盘，再启动续跑；续跑会以当前会话为快照，晚到的状态更新会被旧快照覆盖。
            patch((current) => ({ ...current, status: "done" }));
            if (!pageSignal.current.signal.aborted && (completed || failed)) {
                const references = completed && image ? [{ id: image.id, name: t("create.resultFileName"), type: image.mimeType, storageKey: image.storageKey, ...(image.storageKey ? {} : { dataUrl: image.dataUrl }) }] : item.references ?? [];
                const note = completed
                    ? `The user confirmed this ${kind} generation and it finished; the result was saved to the creation history${image ? " and is attached as a reference image" : ""}. Continue with the next planned steps; if more generation is needed, create a new card for the user to confirm.`
                    : `The user confirmed this ${kind} generation, but it failed${failureMessage ? `: ${failureMessage}` : ""}. Explain why to the user in their language and suggest a concrete next step (adjust settings, switch models or retry). To retry, create a new card for the user to confirm; don't claim anything was generated.`;
                void agent.continueGeneration(agentThread.id, note, { references });
            }
        } catch (error) {
            console.error("[create-agent] confirm generation", error);
            patch((current) => ({ ...current, status: logId ? "done" : "failed" }));
        }
    };

    const rejectAgentGeneration = (item: Extract<CreateAgentItem, { role: "tool" }>) => {
        if (!agentThread) return;
        const patch = (updater: (current: Extract<CreateAgentItem, { role: "tool" }>) => Extract<CreateAgentItem, { role: "tool" }>) => agent.patchItem(agentThread.id, item.id, (current) => current.role === "tool" ? updater(current) : current);
        const note = "The user declined this generation card, so nothing was generated. Adjust the prompt, settings or approach to what the user wants; create a new card for them to confirm if needed, or ask them first.";
        // 先写入拒绝状态，避免续跑用旧快照把卡片覆盖回待确认。
        patch((current) => ({ ...current, status: "rejected" }));
        void agent.continueGeneration(agentThread.id, note, { references: item.references ?? [] });
    };

    // 发送成功后输入框整体清空；本次生成使用清空前的参考图。
    const clearComposer = () => {
        setPrompt("");
        setReferences([]);
    };

    const generate = () => {
        if (!prompt.trim() || running || !referenceFilesReady) return;
        submittedDraft.current = null;
        if (type === "agent") {
            touched.current = true;
            const text = prompt;
            const sent = references;
            clearComposer();
            void agent.send(activeSessionId, text, { references: sent });
            return;
        }
        void runGeneration(type, prompt, clearComposer);
    };

    useEffect(() => {
        if (!submittedDraft.current || !prompt) return;
        if (submittedDraft.current !== prompt) {
            submittedDraft.current = null;
            return;
        }
        if (!sessionParam || !loaded || !agent.ready || !referenceFilesReady) return;
        generate();
        // 只自动提交首页已确认的草稿，灵感库的草稿留给用户编辑。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sessionParam, loaded, agent.ready, prompt, referenceFilesReady]);

    const saveImage = async (log: ImageLog, image: StoredOutputImage) => {
        try {
            const saved = await saveGeneratedAsset({
                kind: "image", title: log.title || t("create.result"), coverUrl: "", source: t("assetSources.create"),
                data: { dataUrl: image.dataUrl, storageKey: image.storageKey, width: image.width, height: image.height, bytes: image.bytes, mimeType: image.mimeType },
                metadata: { source: "create-page", prompt: log.prompt },
            });
            if (saved) toast.success(t("create.assetSaved"), workbenchMessageOptions.success);
            else toast.error(t("create.assetChanged"), workbenchMessageOptions.error);
        } catch {
            toast.error(t("create.imageSaveFailed"), workbenchMessageOptions.error);
        }
    };

    const saveVideo = async (log: VideoLog, video: StoredOutputVideo) => {
        try {
            const saved = await saveGeneratedAsset({
                kind: "video", title: log.title || t("create.untitled.video"), coverUrl: "", source: t("assetSources.create"),
                data: { url: video.url, storageKey: video.storageKey, width: video.width, height: video.height, bytes: video.bytes, mimeType: video.mimeType },
                metadata: { source: "create-page", prompt: log.prompt },
            });
            if (saved) toast.success(t("create.assetSaved"), workbenchMessageOptions.success);
            else toast.error(t("create.assetChanged"), workbenchMessageOptions.error);
        } catch {
            toast.error(t("create.videoSaveFailed"), workbenchMessageOptions.error);
        }
    };

    const downloadImage = async (image: StoredOutputImage) => {
        const signal = pageAbort();
        try {
            const blob = await readImageBlob(image.storageKey, image.dataUrl, { signal });
            signal.throwIfAborted();
            saveAs(blob, `image-${image.id.slice(0, 8)}.png`);
        } catch {
            if (!signal.aborted) toast.error(t("create.imageDownloadFailed"), workbenchMessageOptions.error);
        }
    };

    const downloadAudio = async (audio: StoredOutputAudio) => {
        const signal = pageAbort();
        try {
            const blob = await readMediaBlob(audio.storageKey, audio.url, { signal });
            signal.throwIfAborted();
            const extension = mime.getExtension(blob.type || audio.mimeType) || "mp3";
            saveAs(blob, `audio-${audio.id.slice(0, 8)}.${extension}`);
        } catch {
            if (!signal.aborted) toast.error(t("create.audioDownloadFailed"), workbenchMessageOptions.error);
        }
    };

    const downloadVideo = async (video: StoredOutputVideo) => {
        const signal = pageAbort();
        try {
            const blob = await readMediaBlob(video.storageKey, video.url, { signal });
            signal.throwIfAborted();
            const extension = mime.getExtension(blob.type || video.mimeType);
            saveAs(blob, extension ? `video-${video.id.slice(0, 8)}.${extension}` : "video");
        } catch {
            if (!signal.aborted) toast.error(t("create.videoDownloadFailed"), workbenchMessageOptions.error);
        }
    };

    const addReference = async (image: StoredOutputImage) => {
        const accepted = await acceptReferences([{ id: nanoid(), name: t("create.resultFileName"), type: image.mimeType || "image/png", dataUrl: image.dataUrl, storageKey: image.storageKey }], pageAbort(), "append");
        if (accepted) toast.success(t("create.referenceAdded"), workbenchMessageOptions.success);
    };

    const insertPickedAsset = async (payload: CanvasAssetInput) => {
        if (payload.kind === "text") setPrompt(payload.content);
        else if (payload.kind === "image") await acceptReferences([{ id: nanoid(), name: payload.title, type: payload.mimeType, dataUrl: payload.url, storageKey: payload.storageKey }], pageAbort(), "append");
        else toast.warning(t("create.assetKindUnsupported"), workbenchMessageOptions.warning);
    };

    const reuse = async (log: CreateLog) => {
        setType(log.kind);
        setPrompt(log.prompt);
        await acceptReferences(log.references, pageAbort(), "replace");
    };

    const regenerate = async (log: CreateLog) => {
        if (running) return;
        touched.current = true;
        setType(log.kind);
        setPrompt(log.prompt);
        if (log.kind === "image") await generation.generateImage({ prompt: log.prompt, sessionId: activeSessionId, references: log.references });
        else if (log.kind === "video") await generation.generateVideo({ prompt: log.prompt, sessionId: activeSessionId, references: log.references });
        else await generation.generateAudio({ prompt: log.prompt, sessionId: activeSessionId, references: [] });
    };

    const createSession = () => {
        touched.current = true;
        preview?.close();
        const id = createSessionId();
        setActiveSessionId(id);
        setPrompt("");
        setReferences([]);
        setSearchParams({ session: id }, { replace: true });
    };

    const openSession = (id: string) => {
        touched.current = true;
        preview?.close();
        setActiveSessionId(id);
        applySessionMode(id);
        setSearchParams({ session: id }, { replace: true });
    };

    const deleteSession = async (id: string) => {
        const targets = logs.filter((log) => sessionIdOf(log) === id);
        try {
            for (const kind of ["image", "video", "audio"] as const) {
                const ids = targets.filter((log) => log.kind === kind).map((log) => log.id);
                if (ids.length) await new GenerationRecordDeletion(kind, ids).remove(pageAbort());
            }
            remove(targets.map((log) => log.id));
            await agent.remove(id);
            if (activeSessionId === id) createSession();
        } catch (error) {
            console.error("[create] delete session", error);
            toast.error(t("create.deleteFailed"), workbenchMessageOptions.error);
        }
    };

    const actions: CreateEntryActions = {
        signal: pageSignal.current.signal,
        onPreviewImage: (image, images = [image]) => {
            // 预览覆盖当前会话的全部生成图片，单张结果也能继续看上一张或下一张。
            const sessionImages = sessionLogs(logs, activeSessionId).flatMap((log) => log.kind === "image" ? log.images : []);
            const list = sessionImages.length ? sessionImages : images.length ? images : [image];
            const index = Math.max(0, list.findIndex((item) => item.id === image.id));
            void openPreview(list.map((item, order) => ({ id: `result:${item.id}`, alt: t("create.resultAlt", { index: order + 1 }), storageKey: item.storageKey, url: item.dataUrl, signal: pageAbort() })), index);
        },
        onPreviewReference: (reference, references = [reference]) => {
            const list = references.length ? references : [reference];
            const index = Math.max(0, list.findIndex((item) => item.id === reference.id));
            void openPreview(list.map((item, order) => ({ id: `log-reference:${item.id}`, alt: t("create.referenceAlt", { index: order + 1 }), storageKey: item.storageKey, url: item.url || item.dataUrl, signal: pageAbort() })), index);
        },
        onAddReference: addReference,
        onSaveImage: saveImage,
        onDownloadImage: downloadImage,
        onSaveVideo: saveVideo,
        onDownloadVideo: downloadVideo,
        onDownloadAudio: downloadAudio,
        onReuse: (log) => void reuse(log),
        onRegenerate: (log) => void regenerate(log),
        onWaitVideo: (log) => generation.waitVideoResult(log),
    };

    const session = sessions.find((item) => item.id === activeSessionId);
    const blank = !agentThread && !entries.length;
    const composerProps = {
        type,
        onTypeChange: (mode: CreateMode) => {
            submittedDraft.current = null;
            setType(mode);
        },
        prompt,
        onPromptChange: (value: string) => {
            submittedDraft.current = null;
            setPrompt(value);
        },
        references,
        running,
        config: generationConfig,
        updateConfig: updateCreateConfig,
        onGenerate: generate,
        onAddFiles: (files: File[]) => void addReferenceFiles(files, pageAbort()),
        onRemoveReference: (id: string) => setReferences((items) => items.filter((item) => item.id !== id)),
        onPreviewReference: (item: ReferenceImage, items: ReferenceImage[] = references) => {
            const list = items.length ? items : [item];
            const index = Math.max(0, list.findIndex((reference) => reference.id === item.id));
            void openPreview(list.map((reference, order) => ({
                id: `reference:${reference.id}`,
                alt: t("create.referenceAlt", { index: order + 1 }),
                storageKey: reference.storageKey,
                url: reference.url || reference.dataUrl,
                signal: pageAbort(),
                read: (signal: AbortSignal) => readReference(reference, signal),
            })), index);
        },
        onOpenPrompts: () => setPromptDialogOpen(true),
        onOpenAssets: () => setAssetPickerOpen(true),
        openConfigDialog,
        onStop: agentRunning ? agent.stop : generation.runningSessions[activeSessionId] ? () => setStopSessionId(activeSessionId) : undefined,
    };
    const composer = <CreateComposer {...composerProps} />;

    return (
        <main className="flex h-full min-w-0 overflow-hidden bg-background text-foreground">
            <section className="relative flex min-h-0 min-w-0 flex-1 flex-col studio-surface">
                {blank ? <div className="relative flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-3 py-10 sm:px-6">
                    <Button type="button" variant="ghost" size="sm" className="absolute right-4 top-2" onClick={() => setHistoryOpen(true)}><History data-icon="inline-start" />{t("create.history")}</Button>
                    <h1 className="mt-auto pt-6 text-balance text-center font-serif text-3xl tracking-tight sm:text-5xl">{t("common:studio.question")}</h1>
                    <div className="mt-6 w-full max-w-[1000px]"><CreateComposer {...composerProps} inline /></div>
                    <div className="mb-auto mt-5 flex w-full max-w-[1000px] flex-wrap items-center justify-center gap-2">
                        {PRESET_PROMPTS[type].map((preset) => (
                            <button key={preset} disabled={!!prompt.trim()} type="button" title={t("create.presetTitle")} aria-label={t("create.presetAria", { prompt: t(`create.presets.${preset}`) })} onClick={() => setPrompt(t(`create.presets.${preset}`))}
                                className="rounded-xl border border-border/70 bg-card px-4 py-2 text-left text-sm disabled:invisible text-muted-foreground shadow-sm transition-colors hover:border-foreground/20 hover:text-foreground">
                                {t(`create.presets.${preset}`)}
                            </button>
                        ))}
                    </div>
                </div> : <>
                    <div ref={feed} className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-3 py-5 sm:px-6 lg:px-10 lg:pt-10">
                        <div className="mx-auto w-full max-w-[1000px]">
                            <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
                                <h2 className="min-w-0 truncate text-xl sm:text-[26px] font-semibold tracking-[-0.03em]">{session?.title || t("create.untitledSession")}</h2>
                                <div className="flex shrink-0 items-center gap-2">
                                    <Button variant="outline" size="sm" onClick={createSession}><Plus data-icon="inline-start" />{t("create.newSession")}</Button>
                                    <Button variant="outline" size="sm" onClick={() => setHistoryOpen(true)}><History data-icon="inline-start" />{t("create.history")}</Button>
                                </div>
                            </div>
                            {agentThread ? (
                                <CreateAgentConversation thread={agentThread} logs={entries} actions={actions} running={agentRunning} agentMode={type === "agent"} compacting={agent.compacting} contextWindow={contextWindow} config={generationConfig} onConfirmGeneration={confirmAgentGeneration} onRejectGeneration={rejectAgentGeneration} />
                            ) : (
                                <div className="flex flex-col gap-10">
                                    {entries.map((log) => <CreateEntry key={log.id} log={log} actions={actions} />)}
                                </div>
                            )}
                        </div>
                    </div>
                    {composer}
                </>}
            </section>
            <GenerationWorkspaceSheet title={t("create.history")} open={historyOpen} onOpenChange={setHistoryOpen} height="min(736px, 100dvh)">
                <CreateHistory sessions={sessions} activeId={activeSessionId} onSelect={(id) => { openSession(id); setHistoryOpen(false); }} onCreate={() => { createSession(); setHistoryOpen(false); }} onDelete={(id) => void deleteSession(id)} className="border-r-0 p-0" />
            </GenerationWorkspaceSheet>
            <PromptSelectDialog open={promptDialogOpen} onOpenChange={setPromptDialogOpen} onSelect={setPrompt} />
            <AssetPickerModal open={assetPickerOpen} parentSignal={pageSignal.current.signal} onInsert={insertPickedAsset} onClose={() => setAssetPickerOpen(false)} />
            {stopTarget && <CanvasDialog title={t("canvasLibrary.stopTitle")} description={t("canvasLibrary.stopDescription")} open onClose={() => setStopSessionId(null)}>
                <footer className="mt-3 flex justify-end gap-2">
                    <Button type="button" variant="outline" size="sm" data-cancel onClick={() => setStopSessionId(null)}>{t("canvasLibrary.keepGenerating")}</Button>
                    <Button type="button" variant="destructive" size="sm" onClick={() => { generation.stop(stopTarget); setStopSessionId(null); }}>{t("nodePrompt.stop")}</Button>
                </footer>
            </CanvasDialog>}
            {preview ? <ImagePreviewGroup items={preview.items} current={preview.index} open onChange={preview.select} onOpenChange={(open) => { if (!open) preview.close(); }} /> : null}
        </main>
    );
}

