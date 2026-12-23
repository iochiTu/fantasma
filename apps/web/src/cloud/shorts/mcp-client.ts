import {
    MCP_PATH, apiErrorSchema, type AspectRatio, type Asset, type CaptionCue, type CaptionStyle, type GenerationJob,
    type AudioCue, type FrameMode, type RenderPlace, type RenderResolution, type ShortDraft, type SpeechVoice, type StillMotion,
} from "@fantasmai/contracts";
import { t } from "@workbench/lib/i18n";
import { CloudApiError, cloudFetch } from "../api";

type JsonRpcToolResult = {
    content?: Array<{ type?: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
};

type JsonRpcResponse = {
    result?: JsonRpcToolResult;
    error?: { code?: number; message?: string };
};

let nextRpcId = 1;

function parseRpcPayload(raw: string, contentType: string): JsonRpcResponse {
    if (!contentType.includes("text/event-stream")) {
        return JSON.parse(raw) as JsonRpcResponse;
    }
    const lines = raw.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i]!;
        if (line.startsWith("data:")) {
            const payload = line.slice(5).trim();
            if (payload && payload !== "[DONE]") return JSON.parse(payload) as JsonRpcResponse;
        }
    }
    throw new Error("Empty MCP event stream response");
}

/**
 * Invokes a tool on Fantasmai's stateless Streamable HTTP MCP server (`POST /mcp`) using the user's
 * signed-in Cloud session. Throws `CloudApiError` for API/tool rejections.
 */
export async function callMcpTool<T>(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
    const response = await cloudFetch(MCP_PATH, {
        method: "POST",
        signal,
        headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
            jsonrpc: "2.0",
            id: nextRpcId++,
            method: "tools/call",
            params: { name, arguments: args },
        }),
    });

    const contentType = response.headers.get("content-type") ?? "";
    const text = await response.text();
    const rpc = parseRpcPayload(text, contentType);
    if (rpc.error) {
        throw new CloudApiError("INTERNAL", rpc.error.message || t("errors:INTERNAL"), response.status);
    }

    const result = rpc.result;
    const rawText = result?.content?.find((item) => item.type === "text")?.text ?? "";
    if (result?.isError) {
        const parsedError = rawText ? apiErrorSchema.safeParse(safeJson(rawText)) : undefined;
        if (parsedError?.success) {
            throw new CloudApiError(parsedError.data.error.code, parsedError.data.error.message);
        }
        throw new CloudApiError("INTERNAL", rawText || t("errors:INTERNAL"));
    }

    if (result?.structuredContent) return result.structuredContent as T;
    if (rawText) return JSON.parse(rawText) as T;
    throw new CloudApiError("INTERNAL", t("errors:INTERNAL"));
}

function safeJson(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

export function mcpDraftShort(
    input: {
        idea: string;
        targetSec?: number;
        aspectRatio?: AspectRatio;
        contentLocale?: string;
        videoModelId?: string;
        style?: string;
    },
    signal?: AbortSignal,
) {
    return callMcpTool<{ draft: ShortDraft; credits: number }>("draft_short", input, signal);
}

export function mcpGenerateVideo(
    input: {
        prompt: string;
        firstFrameAssetId?: string;
        referenceAssetIds?: string[];
        modelId?: string;
        durationSec?: number;
        resolution?: string;
        aspectRatio?: AspectRatio;
        generateAudio?: boolean;
        idempotencyKey?: string;
    },
    signal?: AbortSignal,
) {
    return callMcpTool<{ job: GenerationJob }>("generate_video", input, signal);
}

export function mcpGenerateImage(
    input: {
        prompt: string;
        referenceAssetIds?: string[];
        modelId?: string;
        aspectRatio?: AspectRatio;
        count?: number;
        idempotencyKey?: string;
    },
    signal?: AbortSignal,
) {
    return callMcpTool<{ job: GenerationJob }>("generate_image", input, signal);
}

export function mcpGenerateSpeech(
    input: {
        text: string;
        voice?: SpeechVoice;
        language?: string;
        modelId?: string;
        idempotencyKey?: string;
    },
    signal?: AbortSignal,
) {
    return callMcpTool<{ job: GenerationJob }>("generate_speech", input, signal);
}

export function mcpUploadAudio(input: { url?: string; data?: string }, signal?: AbortSignal) {
    return callMcpTool<{ asset: Asset }>("upload_audio", input, signal);
}

export function mcpRenderVideo(
    input: {
        clips: Array<{
            assetId: string;
            startSec?: number;
            endSec?: number;
            durationSec?: number;
            motion?: StillMotion;
            voiceAssetId?: string;
            sound?: boolean;
            crossfade?: boolean;
        }>;
        title?: string;
        aspectRatio?: AspectRatio;
        frameMode?: FrameMode;
        resolution?: RenderResolution;
        captions?: CaptionCue[];
        captionStyle?: CaptionStyle;
        watermark?: string;
        music?: { assetId: string; volume?: number; startSec?: number; atSec?: number; duck?: boolean };
        audioCues?: AudioCue[];
        clipAudio?: boolean;
        renderOn?: RenderPlace;
        idempotencyKey?: string;
    },
    signal?: AbortSignal,
) {
    return callMcpTool<{ job: GenerationJob }>("render_video", input, signal);
}

export function mcpGetGeneration(id: string, waitSeconds?: number, signal?: AbortSignal) {
    return callMcpTool<{ job: GenerationJob }>("get_generation", { id, ...(waitSeconds !== undefined ? { waitSeconds } : {}) }, signal);
}

export function mcpCancelGeneration(id: string, signal?: AbortSignal) {
    return callMcpTool<{ job: GenerationJob }>("cancel_generation", { id }, signal);
}
