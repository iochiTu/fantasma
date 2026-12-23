import {
    DEVICE_RENDER_UPLOAD_MAX_BYTES, apiErrorSchema, assetResponseSchema, renderAssetIds, renderRequestSchema,
    type Asset, type RenderRequestInput, type RenderResolution,
} from "@fantasmai/contracts";
import { createUploadTask, FileSystemUploadType } from "expo-file-system/legacy";
import { useSyncExternalStore } from "react";
import { ApiClientError, api, apiBaseUrl } from "../api";
import { accessToken } from "../auth";
import { i18n } from "../i18n";
import { queryClient, queryKeys } from "../queries";
import { addLocalRender, localRenderFile, markLocalRenderUploaded } from "./localRenders";
import { DeviceRenderError, renderOnDevice, type DeviceRenderProgress } from "./render";
import type { LocalRender, LocalRenderKind } from "./renderList";

/**
 * One render at a time on this phone (the engine runs one job): held on the server first, made here, then charged.
 * Kept outside the screens, so leaving a screen doesn't lose a render that is still running.
 */

export type DeviceRenderJob = {
    /** What it renders ("story:<id>:render", "short:<id>"), so the screen that started it can show its progress. */
    key: string;
    progress: DeviceRenderProgress;
};

let active: (DeviceRenderJob & { controller: AbortController }) | null = null;
const listeners = new Set<() => void>();
/** Read through a function, as TypeScript would otherwise keep a check's answer from before an await. */
const running = () => active;

function setActive(next: typeof active) {
    active = next;
    listeners.forEach((listener) => listener());
}

/** The render running on this phone, if any. */
export function useActiveDeviceRender(): DeviceRenderJob | null {
    return useSyncExternalStore(subscribe, running);
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

export function cancelActiveDeviceRender() {
    active?.controller.abort(new DeviceRenderError("canceled"));
}

export type DeviceRenderInput = {
    key: string;
    userId: string;
    kind: LocalRenderKind;
    /** A server story: its upload becomes the story's take. */
    storyId?: string;
    title: string;
    request: RenderRequestInput;
    durationSec: number;
    resolution: RenderResolution;
};

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The files' details (and fresh download links), a few at a time. */
async function loadAssets(ids: string[], signal: AbortSignal): Promise<Map<string, Asset>> {
    const assets = new Map<string, Asset>();
    let next = 0;
    const worker = async () => {
        while (next < ids.length) {
            const id = ids[next++];
            signal.throwIfAborted();
            const { asset } = await api.asset(id).catch(() => {
                throw new DeviceRenderError("download", `Missing file ${id}`);
            });
            assets.set(id, asset);
        }
    };
    await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker));
    return assets;
}

/** As the web does: a lost answer is asked again twice; the server charges a render once however often it's finished. */
async function finish(id: string, durationSec: number) {
    for (let attempt = 0; ; attempt++) {
        try {
            return (await api.finishDeviceRender(id, durationSec)).render;
        } catch (error) {
            const retryable = !(error instanceof ApiClientError) || error.code === "NETWORK" || error.status >= 500;
            if (!retryable || attempt >= 2) throw error;
            await pause(2_000);
        }
    }
}

/**
 * Renders on this phone: holds the credits, downloads the files, renders into the phone's renders folder, charges, and
 * adds the video to the account's list of renders on this phone. A failed or canceled render releases the hold.
 */
export async function startDeviceRender(input: DeviceRenderInput): Promise<LocalRender> {
    if (active) throw new DeviceRenderError("failed", "busy");
    const controller = new AbortController();
    const report = (progress: DeviceRenderProgress) => {
        const now = running();
        if (now?.controller === controller) setActive({ ...now, progress });
    };
    setActive({ key: input.key, progress: { phase: "downloading", progress: 0 }, controller });
    const request = renderRequestSchema.parse({ ...input.request, kind: "render", resolution: input.resolution });
    const ids = renderAssetIds(request);
    let holdId: string | undefined;
    try {
        const assets = await loadAssets(ids, controller.signal);
        controller.signal.throwIfAborted();
        const key = `phone-render-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        const { render } = await api.startDeviceRender({
            durationSec: input.durationSec, resolution: input.resolution, title: input.title.slice(0, 200),
            target: input.kind === "animatic" ? "animatic" : "render", client: "phone",
            ...(input.storyId ? { storyId: input.storyId } : {}), parentAssetIds: ids,
        }, key);
        holdId = render.id;
        void queryClient.invalidateQueries({ queryKey: queryKeys.me });
        const result = await renderOnDevice(render.id, request, assets, { signal: controller.signal, onProgress: report });
        const settled = await finish(render.id, result.durationSec);
        holdId = undefined;
        if (settled.status !== "succeeded") {
            try { result.file.delete(); } catch { /* already gone */ }
            throw new DeviceRenderError("failed", "the hold ran out");
        }
        const local: LocalRender = {
            id: render.id, kind: input.kind, ...(input.storyId ? { storyId: input.storyId } : {}),
            title: input.title, fileName: result.file.name, width: result.width, height: result.height, durationSec: result.durationSec,
            bytes: result.bytes, createdAt: new Date().toISOString(),
        };
        await addLocalRender(input.userId, local);
        return local;
    } catch (error) {
        if (holdId) void api.cancelDeviceRender(holdId).catch(() => undefined);
        throw error;
    } finally {
        if (running()?.controller === controller) setActive(null);
        void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    }
}

/**
 * Uploads a render made on this phone to the account's Library (it counts against the account's storage). A story's
 * render also becomes the story's take, so the user's other devices show it. Uploading again returns the same file.
 */
export async function uploadLocalRender(userId: string, render: LocalRender, onProgress: (share: number) => void): Promise<Asset> {
    if (render.bytes > DEVICE_RENDER_UPLOAD_MAX_BYTES) throw new ApiClientError("VALIDATION_FAILED", 413, { _: ["too_large"] });
    const token = await accessToken();
    if (!token) throw new ApiClientError("UNAUTHENTICATED", 401);
    const task = createUploadTask(`${apiBaseUrl()}/v1/renders/browser/${encodeURIComponent(render.id)}/file`, localRenderFile(render).uri, {
        httpMethod: "PUT",
        uploadType: FileSystemUploadType.BINARY_CONTENT,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "video/mp4", "Accept-Language": i18n.language },
    }, ({ totalBytesSent, totalBytesExpectedToSend }) => {
        if (totalBytesExpectedToSend > 0) onProgress(totalBytesSent / totalBytesExpectedToSend);
    });
    const response = await task.uploadAsync().catch(() => undefined);
    if (!response) throw new ApiClientError("NETWORK", 0);
    let json: unknown;
    try { json = JSON.parse(response.body); } catch { json = undefined; }
    if (response.status >= 300) {
        const parsed = apiErrorSchema.safeParse(json);
        throw new ApiClientError(parsed.success ? parsed.data.error.code : "INTERNAL", response.status, parsed.success ? parsed.data.error.fields : undefined);
    }
    const { asset } = assetResponseSchema.parse(json);
    await markLocalRenderUploaded(userId, render.id, asset.id);
    void queryClient.invalidateQueries({ queryKey: queryKeys.assets });
    void queryClient.invalidateQueries({ queryKey: queryKeys.storage });
    if (render.storyId) void queryClient.invalidateQueries({ queryKey: queryKeys.story(render.storyId) });
    return asset;
}
