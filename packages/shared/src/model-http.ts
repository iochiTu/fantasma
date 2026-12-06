import { z } from "zod";
import type { VideoTaskIdentity } from "./model-execution.js";
import type { ModelCallUpstream } from "./model-calls.js";
import { sharedText } from "./messages.js";

export const modelErrorMessages = {
    MODEL_LIST_AUTH: "Couldn't get the model list. Check the group's key and access permissions.",
    MODEL_LIST_LIMITED: "Too many model list requests, or the quota ran out. Please try again later.",
    MODEL_LIST_CONNECTION: "Couldn't reach the model service. Check the channel address and your network, then try again.",
    MODEL_PROXY: "This request used the local proxy, but it couldn't connect. Start the local proxy, or turn off proxy mode under Local proxy in settings, then try again.",
    MODEL_LIST_FAILED: "The model list can't be loaded right now. Check the channel address and list format, then try again.",
    MODEL_CONFIG_MISSING: "The selected model's setup is no longer available. Check the channel, key and call method, then try again.",
    MODEL_REFERENCE_MISSING: "The reference media can't be read. Choose it again and try again.",
    MODEL_FAILED: "This generation didn't finish. Check the model setup or try again later.",
    MODEL_AUTH: "Authentication failed. Check the API key, plan permissions or model permissions.",
    MODEL_INVALID_KEY: "Invalid token. Check that the API key is correct.",
    MODEL_LIMITED: "The request was rate limited or the quota ran out. Please try again later.",
    MODEL_NOT_FOUND: "The endpoint doesn't exist (404). Check the base URL and the selected model.",
    MODEL_BAD_GATEWAY: "Gateway error (502). The service is temporarily unavailable; please try again later.",
    MODEL_BUSY: "The service is busy (503). Please try again later.",
    MODEL_TIMEOUT: "The request timed out because the service didn't respond. Try again later or switch channels.",
    MODEL_NETWORK: "Network Error",
    MODEL_TASK_INTERRUPTED: "The local app stopped before the result was confirmed. Check existing results before deciding whether to generate again.",
    MODEL_TASK_CANCELLED: "Stopped waiting for this generation.",
    MODEL_TASK_PAUSED: "The video result isn't available yet. You can check again later.",
    MODEL_TASK_CONFLICT: "This generation doesn't match the current content. Go back to the original canvas or the generation history to check it.",
    MODEL_VIDEO_CONNECTION_CHANGED: "The video task's connection changed. Restore the original channel address and credentials, then check the original task.",
    MODEL_VIDEO_CONNECTION_UNVERIFIED: "The connection this video task originally used can't be verified. Find the task ID in the node info and check the result on the original channel.",
    MODEL_LOCAL_VIDEO_CONNECTION_UNVERIFIED: "The connection this video task originally used can't be verified. Check the generation history on the channel you submitted it to, by submission time and content.",
    MODEL_VIDEO_RECEIPT_UNSAVED: "The video task was submitted, but saving it couldn't be confirmed. Click “Get task status” to try again.",
    MODEL_TASK_FAILED: "Video generation didn't finish. Adjust the content or reference media and try again.",
    MODEL_TASK_MISSING: "This generation task can't be found. Make sure the workspace you submitted it from is open.",
    MODEL_UNAVAILABLE: "Couldn't connect to the local app. Open the address it showed at startup again and try again.",
    MODEL_RESULT_MISSING: "The generation result couldn't be read. Check the task later or review the model setup.",
    SCRIPT_STORAGE_REQUIRED: "This reference media needs a public link. Fill in the upload details under Object storage in settings, or use a public link instead.",
    SCRIPT_STORAGE_PUBLIC_URL_REQUIRED: "Enter a publicly reachable address under Object storage; local or intranet addresses can't be used for generation.",
    SCRIPT_STORAGE_UPLOAD_FAILED: "Uploading the reference media failed. Check the object storage address, keys, write permission and CORS settings, then try again.",
    SCRIPT_VIDEO_REFERENCES_UNSUPPORTED: "This call method doesn't support this combination of reference media. Adjust the media as the script describes, or switch call methods.",
    SCRIPT_IMAGE_REQUIRED: "Connect a reference image and try again.",
    SCRIPT_IMAGE_AUDIO_REQUIRED: "This call method needs one image and one audio clip. Adjust the reference media and try again.",
    SCRIPT_AUDIO_RESULT_MISSING: "The response has no playable audio. Make sure the selected model supports audio generation.",
    SCRIPT_REFERENCE_URL_REQUIRED: "This call method needs public links for video reference media. Replace the local files and try again.",
    SCRIPT_REFERENCE_READ_FAILED: "The reference media can't be read. Upload it again, or turn on the local proxy in settings and try again.",
    SCRIPT_IMAGE_SIZE_REQUIRED: "This call method needs an image size. Choose a resolution and aspect ratio, then try again.",
    SCRIPT_ENTRY_REQUIRED: "The script must define main(params). Use the starting template to fill it in.",
    SCRIPT_NOT_IMPLEMENTED: "The script has no call code yet. Finish editing it and try again.",
    SCRIPT_TEXT_INCOMPLETE: "The text wasn't generated completely. Ask for shorter content and try again.",
} as const;
export type ModelErrorCode = keyof typeof modelErrorMessages;

/** The message for a model error code, in the user's language when the host provides translations. */
export function modelErrorMessage(code: ModelErrorCode): string {
    return sharedText(`errors.${code}`, modelErrorMessages[code]);
}

/** detail 为模型服务返回的错误说明，有则直接展示，否则展示错误码文案。 */
export class ModelExecutionError extends Error {
    constructor(public code: ModelErrorCode, public detail?: string) { super(detail ?? modelErrorMessage(code)); }
}

export type ModelMediaInput = { url?: string; storageKey?: string };
export const modelResourceSchema = z.object({ collection: z.enum(["images", "media"]), key: z.string() });
export type ModelResource = z.infer<typeof modelResourceSchema>;
export type ModelAsset = ModelResource & { mimeType: string };
export type ModelStreamEvent<T> = { type: "text"; text: string } | { type: "result"; result: T } | { type: "upstream"; upstream: ModelCallUpstream[] } | { type: "error"; code: ModelErrorCode; message?: string };

export function modelAssetUrl(asset: ModelAsset) {
    return `/api/assets/${asset.collection}/${encodeURIComponent(asset.key)}`;
}

export const modelCallSchema = z.object({
    groupId: z.string(), model: z.string(), scriptId: z.string(), script: z.string(), systemPrompt: z.string(),
    reasoningEffort: z.enum(["auto", "low", "medium", "high", "xhigh"]),
}).strict();
const sourceSchema = z.union([modelResourceSchema, z.object({ url: z.string().url() })]);
export const localModelRequestSchema = z.object({
    action: z.enum(["image", "audio", "text", "video", "video-query"]),
    call: modelCallSchema,
    prompt: z.string().optional(),
    images: z.array(sourceSchema).optional(),
    videos: z.array(sourceSchema).optional(),
    audios: z.array(sourceSchema).optional(),
    messages: z.array(z.object({ role: z.enum(["system", "user", "assistant"]), content: z.union([z.string(), z.array(z.union([z.object({ type: z.literal("text"), text: z.string() }), z.object({ type: z.literal("image_url"), image_url: sourceSchema })]))]) })).optional(),
    options: z.record(z.unknown()).optional(),
}).strict();
export type LocalModelRequest = z.infer<typeof localModelRequestSchema>;
export type ModelSource = z.infer<typeof sourceSchema>;

export const pluginTaskTargetSchema = z.object({ page: z.literal("plugin"), pluginId: z.string().min(1), packageName: z.string().min(1), projectId: z.string().min(1).optional(), workId: z.string().min(1).optional() }).strict();
export type PluginTaskTarget = z.infer<typeof pluginTaskTargetSchema>;
export function samePluginTaskTarget(first: PluginTaskTarget, second: PluginTaskTarget) {
    return first.pluginId === second.pluginId && first.packageName === second.packageName && first.projectId === second.projectId && first.workId === second.workId;
}
export const remoteVideoIdentitySchema = z.object({ id: z.string().min(1), model: z.string().min(1), scriptId: z.string().min(1), script: z.string().min(1) }).strict();
export const videoChannelFingerprintSchema = z.string().regex(/^[a-f0-9]{64}$/);
const pluginVideoResult = z.object({
    storageKey: z.string().min(1).optional(), url: z.string().url().regex(/^https?:\/\//i).optional(), mimeType: z.string().min(1),
    width: z.number().optional(), height: z.number().optional(), durationMs: z.number().optional(),
}).strict().refine((value) => (value.storageKey !== undefined) !== (value.url !== undefined));
const pluginVideoReceiptSchema = z.object({
    id: z.string().regex(/^[a-f0-9]{64}$/), target: pluginTaskTargetSchema,
    state: z.discriminatedUnion("status", [
        z.object({ status: z.literal("pending"), task: remoteVideoIdentitySchema, channelFingerprint: videoChannelFingerprintSchema }).strict(),
        z.object({ status: z.literal("failed") }).strict(),
        z.object({ status: z.literal("completed"), result: pluginVideoResult }).strict(),
    ]),
}).strict();
export type WebPluginVideoReceipt = z.infer<typeof pluginVideoReceiptSchema>;

export function storedPluginVideoReceipt(value: unknown, id: string, target: PluginTaskTarget) {
    const saved = pluginVideoReceiptSchema.safeParse(value);
    if (!saved.success || saved.data.id !== id || !samePluginTaskTarget(saved.data.target, target)) throw new ModelExecutionError("MODEL_TASK_CONFLICT");
    return saved.data;
}

/** 另一笔查询已发表终态时直接返回它；只允许原远端身份首次完成。 */
export function finishPluginVideoReceipt(value: unknown, next: WebPluginVideoReceipt, previous: VideoTaskIdentity) {
    const saved = storedPluginVideoReceipt(value, next.id, next.target);
    if (next.state.status === "pending") throw new ModelExecutionError("MODEL_TASK_CONFLICT");
    if (saved.state.status !== "pending") return saved;
    const task = saved.state.task;
    if (task.id !== previous.id || task.model !== previous.model || task.scriptId !== previous.scriptId || task.script !== previous.script) throw new ModelExecutionError("MODEL_TASK_CONFLICT");
    return next;
}
export const modelTaskTargetSchema = z.discriminatedUnion("page", [
    z.object({ page: z.literal("canvas"), projectId: z.string(), nodeId: z.string(), slotId: z.string().optional() }).strict(),
    z.object({ page: z.enum(["image", "video"]), recordId: z.string() }).strict(),
    pluginTaskTargetSchema,
]);
export type ModelTaskTarget = z.infer<typeof modelTaskTargetSchema>;
export const taskSubmissionSchema = z.object({ taskId: z.string().min(1), target: modelTaskTargetSchema.optional(), request: localModelRequestSchema }).strict();

/** 工作区 task 集合的公开快照。第三方标识、调用脚本和渠道配置仅在服务内使用。 */
export type ModelTask = {
    taskId: string;
    action: Exclude<LocalModelRequest["action"], "video-query">;
    status: "running" | "completed" | "failed" | "interrupted" | "cancelled" | "paused";
    revision: string;
    createdAt: number;
    updatedAt: number;
    model: string;
    target?: ModelTaskTarget;
    text?: string;
    result?: ModelAsset[] | ModelAsset | string;
    code?: ModelErrorCode;
    message?: string;
    /** 提交阶段实际发给模型服务的请求，供调用统计排查。 */
    upstream?: ModelCallUpstream[];
};

export function assertModelTaskTarget(task: ModelTask, taskId: string, expected?: ModelTaskTarget): void {
    const actual = task.target;
    if (task.taskId !== taskId) throw new ModelExecutionError("MODEL_TASK_CONFLICT");
    if (!expected) return;
    if (expected.page === "plugin") {
        if (actual?.page === "plugin" && samePluginTaskTarget(actual, expected)) return;
    } else if (expected.page === "canvas") {
        if (actual?.page === "canvas" && actual.projectId === expected.projectId && actual.nodeId === expected.nodeId && actual.slotId === expected.slotId) return;
    } else if (actual?.page === expected.page && actual.recordId === expected.recordId) return;
    throw new ModelExecutionError("MODEL_TASK_CONFLICT");
}
