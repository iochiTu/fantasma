import { defaultConfig, resolveModelForCapability, type AiConfig } from "@workbench/stores/use-config-store";
import { PluginError } from "@infinite-canvas/shared/plugins";
import { ModelExecutionError } from "@infinite-canvas/shared/model-http";
import { t } from "@workbench/lib/i18n";

import { canvasMediaReferences } from "@workbench/lib/canvas/canvas-node-factory";
import { hasNodeMedia } from "@workbench/lib/media-source";
import type { CanvasNodeGenerationMode } from "@workbench/components/canvas/canvas-node-prompt-panel";
import type { ImageAngleParams, ReadonlyCanvasNode } from "@infinite-canvas/plugin-sdk";
import type { ReferenceImage } from "@workbench/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@workbench/types/media";
import { CanvasNodeType, isCanvasTaskBinding, isWebVideoTaskOwner, type CanvasMediaReference, type CanvasNodeData } from "@infinite-canvas/shared/canvas/schema/canvas";

export function imageExtension(dataUrl: string) {
    return dataUrl.match(/^data:image[/]([^;]+)/)?.[1] || dataUrl.match(/image[/]([^;]+)/)?.[1] || "png";
}

export function audioExtension(mimeType?: string) {
    if (mimeType?.includes("wav")) return "wav";
    if (mimeType?.includes("opus")) return "opus";
    if (mimeType?.includes("aac")) return "aac";
    if (mimeType?.includes("flac")) return "flac";
    if (mimeType?.includes("pcm")) return "pcm";
    return "mp3";
}

export function generationReferences(context: { referenceImages: ReferenceImage[]; referenceVideos: ReferenceVideo[]; referenceAudios: ReferenceAudio[] }) {
    return [
        ...canvasMediaReferences("image", context.referenceImages),
        ...canvasMediaReferences("video", context.referenceVideos),
        ...canvasMediaReferences("audio", context.referenceAudios),
    ];
}

export function resolveMetadataReferences(references: readonly CanvasMediaReference[]) {
    const images: ReferenceImage[] = [], videos: ReferenceVideo[] = [], audios: ReferenceAudio[] = [];
    for (const [index, reference] of references.entries()) {
        const id = String(index);
        const source = "storageKey" in reference ? { storageKey: reference.storageKey } : { url: reference.url };
        if (reference.kind === "image") images.push({ id, name: `reference-${id}.png`, type: "image/png", ...source });
        else if (reference.kind === "video") videos.push({ id, name: `reference-${id}.mp4`, type: "video/mp4", ...source });
        else audios.push({ id, name: `reference-${id}.mp3`, type: "audio/mpeg", ...source });
    }
    return { images, videos, audios };
}

export function getGenerationCount(count: string) {
    return Math.max(1, Math.min(15, Math.floor(Math.abs(Number(count)) || 1)));
}

export function buildGenerationConfig(config: AiConfig, node: ReadonlyCanvasNode | undefined, mode: CanvasNodeGenerationMode): AiConfig {
    return {
        ...config,
        model: resolveModelForCapability(config, node?.metadata?.model, mode),
        reasoningEffort: node?.metadata?.reasoningEffort || config.reasoningEffort || defaultConfig.reasoningEffort,
        quality: node?.metadata?.quality || config.quality || defaultConfig.quality,
        size: node?.metadata?.size || (mode === "video" ? config.videoSize : config.size) || defaultConfig.size,
        background: node?.metadata?.background ?? config.background ?? defaultConfig.background,
        videoSeconds: node?.metadata?.seconds || config.videoSeconds || defaultConfig.videoSeconds,
        vquality: node?.metadata?.vquality || config.vquality || defaultConfig.vquality,
        videoGenerateAudio: node?.metadata?.generateAudio || config.videoGenerateAudio || defaultConfig.videoGenerateAudio,
        videoWatermark: node?.metadata?.watermark || config.videoWatermark || defaultConfig.videoWatermark,
        videoMode: node?.metadata?.videoMode || config.videoMode || defaultConfig.videoMode,
        audioVoice: node?.metadata?.audioVoice || config.audioVoice || defaultConfig.audioVoice,
        audioFormat: node?.metadata?.audioFormat || config.audioFormat || defaultConfig.audioFormat,
        audioSpeed: node?.metadata?.audioSpeed || config.audioSpeed || defaultConfig.audioSpeed,
        audioInstructions: node?.metadata?.audioInstructions || config.audioInstructions || defaultConfig.audioInstructions,
        count: String(node?.metadata?.count || (mode === "image" ? config.canvasImageCount || config.count : config.count) || defaultConfig.count),
    };
}

export function hasResumableVideoTask(projectId: string, node: ReadonlyCanvasNode, localMode: boolean) {
    const task = node.metadata?.webVideoTask;
    return !localMode && !!task && !task.paused && isWebVideoTaskOwner(projectId, node, task);
}

export function resetWebVideoSubmission(node: CanvasNodeData): CanvasNodeData {
    if (!node.metadata?.webVideoSubmissionId) return node;
    const metadata = { ...node.metadata };
    delete metadata.webVideoSubmissionId;
    if (node.type === CanvasNodeType.Video && !metadata.webVideoTask) {
        metadata.status = "error";
        metadata.errorDetails = t("workbench:nodeStatus.videoTaskMissing");
    }
    return { ...node, metadata };
}

export function resetInterruptedGeneration(nodes: CanvasNodeData[], projectId: string, localMode: boolean, keepTasks = localMode) {
    const current = nodes.map((original) => {
        const node = resetWebVideoSubmission(original);
        const tasks = node.metadata?.tasks;
        if (!tasks?.length) return node;
        const owned = tasks.filter((task) => keepTasks && isCanvasTaskBinding(projectId, node, task));
        return owned.length === tasks.length ? node : { ...node, metadata: { ...node.metadata, tasks: owned } };
    });
    const activeNodes = new Set<string>();
    for (const node of current) {
        for (const binding of node.metadata?.tasks ?? []) {
            activeNodes.add(node.id);
            activeNodes.add(binding.sourceId);
        }
        const task = node.metadata?.webVideoTask;
        if (task && hasResumableVideoTask(projectId, node, localMode)) {
            activeNodes.add(node.id);
            activeNodes.add(task.sourceId);
        }
    }
    return current.map<CanvasNodeData>((node) => {
        if (node.metadata?.status !== "loading") return node;
        if (activeNodes.has(node.id)) {
            // Images of a set that hadn't been asked for yet have no task to wait for.
            const waiting = new Set(node.metadata.tasks?.map((task) => task.slotId));
            if (localMode || !waiting.size || !node.metadata.images?.some((image) => image.status === "loading" && !waiting.has(image.id))) return node;
            return { ...node, metadata: { ...node.metadata, images: node.metadata.images.map((image) => image.status === "loading" && !waiting.has(image.id) ? { ...image, status: "error" as const, errorDetails: t("workbench:nodeStatus.interrupted") } : image) } };
        }
        const hasResult = (node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Audio) && hasNodeMedia(node);
        return {
            ...node, metadata: {
                ...node.metadata,
                status: hasResult ? "success" : "error",
                errorDetails: hasResult ? undefined : t("workbench:nodeStatus.interrupted"),
                images: node.metadata.images?.map((image) => (image.status === "loading" ? { ...image, status: "error" as const, errorDetails: t("workbench:nodeStatus.interrupted") } : image)),
                texts: node.metadata.texts?.map((text) => (text.status === "loading" ? { ...text, status: "error" as const, errorDetails: t("workbench:nodeStatus.interrupted") } : text)),
            },
        };
    });
}

export function isGenerationCanceled(error: unknown) {
    if (error instanceof ModelExecutionError && error.code === "MODEL_TASK_CANCELLED") return true;
    if (error instanceof PluginError && ["PLUGIN_PROJECT_CHANGED", "PLUGIN_SCOPE_CLOSED", "PLUGIN_INACTIVE"].includes(error.code)) return true;
    return error instanceof Error && (error.name === "AbortError" || error.name === "CanceledError");
}

/** 未经历过 AI 生成的原始导入/上传图片节点。 */
export function isStandaloneImportedImage(node: ReadonlyCanvasNode) {
    return node.type === CanvasNodeType.Image &&
        hasNodeMedia(node) &&
        !node.metadata?.generationType &&
        !node.metadata?.images?.length;
}

export function isAudioFile(file: File) {
    return file.type.startsWith("audio/") || /\.(mp3|wav)$/i.test(file.name);
}

export function buildAngleLabel(params: ImageAngleParams) {
    const horizontal = params.horizontalAngle === 0 ? t("workbench:angleLabel.front") : params.horizontalAngle > 0 ? t("workbench:angleLabel.right", { degrees: params.horizontalAngle }) : t("workbench:angleLabel.left", { degrees: Math.abs(params.horizontalAngle) });
    const pitch = params.pitchAngle === 0 ? t("workbench:angleLabel.level") : params.pitchAngle > 0 ? t("workbench:angleLabel.down", { degrees: params.pitchAngle }) : t("workbench:angleLabel.up", { degrees: Math.abs(params.pitchAngle) });
    return t("workbench:angleLabel.summary", { horizontal, pitch, distance: params.cameraDistance.toFixed(1), lens: params.wideAngle ? t("workbench:imageEdit.angle.wide") : t("workbench:imageEdit.angle.standard") });
}

/** The camera move described for the model, in English. */
function describeAngleForModel(params: ImageAngleParams) {
    const horizontal = params.horizontalAngle === 0 ? "front view" : `rotated ${Math.abs(params.horizontalAngle)} degrees to the ${params.horizontalAngle > 0 ? "right" : "left"}`;
    const pitch = params.pitchAngle === 0 ? "eye-level view" : `looking ${params.pitchAngle > 0 ? "down" : "up"} ${Math.abs(params.pitchAngle)} degrees`;
    return `${horizontal}, ${pitch}, camera distance ${params.cameraDistance.toFixed(1)}, ${params.wideAngle ? "wide-angle" : "standard"} lens`;
}

export function buildAnglePrompt(params: ImageAngleParams) {
    return `Regenerate the same subject from the reference image at a new viewpoint. Keep the subject, colors, materials and visual style consistent; do not just apply a perspective warp. New view: ${describeAngleForModel(params)}.`;
}
