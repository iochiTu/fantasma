import {
    RENDER_MODEL_ID, assetListSchema, deviceRenderClaimResponseSchema, generationJobResponseSchema, isFinishedStatus, type DeviceRenderClaimResponse, type DeviceRenderRelease, type RenderResolution,
} from "@fantasmai/contracts";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { t } from "@workbench/lib/i18n";
import { flushAssetWrites, useAssetStore } from "@workbench/stores/use-asset-store";
import { refreshActiveJobs } from "../active-jobs";
import { CloudApiError, cloudFetch, cloudJson } from "../api";
import { cloudConfig } from "../config";
import { refreshCredits } from "../credits";
import { readEventStream } from "../sse";
import { findFile, saveFile } from "../stories/files";
import { copyFile, downloadAsset } from "../stories/import";
import { BrowserRenderUnsupportedError, acquireWakeLock, renderInBrowser } from "../stories/render";
import { AgentFiles } from "./files";
import { AgentRenderer, type ActiveAgentRender, type AgentRenderHost } from "./renderer";
import {
    activeAgentRender, agentRenderResolution, readAgentFilesProgress, renderDeviceId, setActiveAgentRender, watchAgentRenderSetting, writeAgentFilesProgress,
} from "./state";

/** One tab of this browser listens and renders; the others wait for its lock and take over when it closes. */
const LOCK = "fantasmai-agent-renders";
/** The server pings every 20 s. A stream silent for longer is dead (the computer slept, or a proxy dropped it). */
const SILENCE_MS = 70_000;
const RETRY_MS = { first: 1_000, most: 60_000 };
/** How often to look for agents' new files besides when a job ends: another API server's jobs send no event here. */
const FILES_MS = 5 * 60_000;

/** Renders for the user's agents, and copies the files they make, while this page is open and the setting is on (Agents & API). */
export function startAgentRenders(userId: string) {
    let listening: AbortController | undefined;
    watchAgentRenderSetting(userId, (on) => {
        listening?.abort();
        listening = on ? new AbortController() : undefined;
        if (listening) void listen(userId, listening.signal).catch((error: unknown) => console.warn("[agents] rendering here stopped", error));
    });
    window.addEventListener("pagehide", releaseOnClose);
}

async function listen(userId: string, signal: AbortSignal) {
    const resolution = await agentRenderResolution();
    if (!resolution || signal.aborted || !navigator.locks) return;
    const deviceId = renderDeviceId();
    await navigator.locks.request(LOCK, { signal }, async () => {
        const renderer = new AgentRenderer(renderHost(deviceId));
        await followOffers(deviceId, resolution, renderer, agentFiles(userId, signal), signal);
        await renderer.close();
    }).catch((error: unknown) => { if (!signal.aborted) throw error; });
}

/** Keeps the event stream open, which is also what tells the server that this browser can render. */
async function followOffers(deviceId: string, resolution: RenderResolution, renderer: AgentRenderer, files: AgentFiles, signal: AbortSignal) {
    let wait = RETRY_MS.first;
    while (!signal.aborted) {
        const connection = new AbortController();
        const disconnect = () => connection.abort();
        signal.addEventListener("abort", disconnect, { once: true });
        let silence = setTimeout(disconnect, SILENCE_MS);
        // Looked for on every connection too: some may have been made while this browser was away.
        let filesAt = -Infinity;
        const checkFiles = () => {
            filesAt = performance.now();
            void files.check();
        };
        try {
            const query = new URLSearchParams({ renderDevice: deviceId, renderMax: resolution });
            await readEventStream(await cloudFetch(`/v1/events?${query}`, { signal: connection.signal }), ({ event, data }) => {
                clearTimeout(silence);
                silence = setTimeout(disconnect, SILENCE_MS);
                wait = RETRY_MS.first;
                if (performance.now() - filesAt >= FILES_MS) checkFiles();
                if (event !== "job") return;
                const parsed = generationJobResponseSchema.safeParse(JSON.parse(data));
                if (!parsed.success) return;
                const { job } = parsed.data;
                renderer.offer(job);
                if (isFinishedStatus(job.status) && job.results.some((asset) => asset.agentMade)) checkFiles();
            });
        } catch (error) {
            if (!connection.signal.aborted) console.warn("[agents] the event stream closed", error);
        } finally {
            clearTimeout(silence);
            signal.removeEventListener("abort", disconnect);
        }
        if (signal.aborted) return;
        await pause(wait);
        wait = Math.min(wait * 2, RETRY_MS.most);
    }
}

/** Copies the files agents make to the Library, marked as theirs. */
function agentFiles(userId: string, signal: AbortSignal): AgentFiles {
    return new AgentFiles({
        page: (cursor) => {
            const query = new URLSearchParams({ agentMade: "true", hideIntermediates: "true", limit: "100", ...(cursor ? { cursor } : {}) });
            return cloudJson(`/v1/assets?${query}`, assetListSchema, { signal });
        },
        copy: async (asset) => {
            const { quota, usage } = await navigator.storage?.estimate?.().catch(() => undefined) ?? {};
            if (quota !== undefined && usage !== undefined && quota - usage < asset.bytes) throw new DOMException("No room for the file", "QuotaExceededError");
            return copyFile(asset, signal, t("workbench:cloud.agents.render.source"));
        },
        isGone: (error) => error instanceof CloudApiError && error.code === "NOT_FOUND",
        isFull: (error) => error instanceof DOMException && error.name === "QuotaExceededError",
        read: () => readAgentFilesProgress(userId),
        write: (progress) => writeAgentFilesProgress(userId, progress),
        full: () => { toast.warning(t("workbench:cloud.agents.render.full"), { ...workbenchMessageOptions.warning, duration: 20_000 }); },
    }, signal);
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const devicePath = (jobId: string, action: string) => `/v1/renders/device/${encodeURIComponent(jobId)}/${action}`;
const post = (body: Record<string, unknown>): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function renderHost(deviceId: string): AgentRenderHost {
    return {
        claim: async (jobId) => {
            const claim = await cloudJson(devicePath(jobId, "claim"), deviceRenderClaimResponseSchema, post({ deviceId }));
            await rememberToken();
            void refreshActiveJobs();
            void refreshCredits();
            return claim;
        },
        progress: async (jobId) => {
            await cloudFetch(devicePath(jobId, "progress"), post({ deviceId }));
            await rememberToken();
        },
        finish: async (jobId) => { await cloudFetch(devicePath(jobId, "finish"), post({ deviceId })); },
        release: async (jobId, reason: DeviceRenderRelease["reason"]) => { await cloudFetch(devicePath(jobId, "release"), post({ deviceId, reason })); },
        isGone: (error) => error instanceof CloudApiError && error.code === "NOT_FOUND",
        isUnsupported: (error) => error instanceof BrowserRenderUnsupportedError,
        render,
        findSaved: (jobId) => findFile((metadata) => metadata.serverJobId === jobId),
        save: (claim, { blob, width, height, durationSec, discard }) => saveFile(blob, {
            kind: "video", width, height, durationSec, title: title(claim), source: t("workbench:cloud.agents.render.source"),
            metadata: { serverJobId: claim.job.id, modelId: RENDER_MODEL_ID, renderedIn: "browser" },
        }).finally(discard),
        discard: async (assetId) => {
            useAssetStore.getState().removeAsset(assetId);
            await flushAssetWrites();
        },
        changed: (active) => {
            setActiveAgentRender(active);
            guardUnload(active);
            if (active) return;
            void refreshActiveJobs();
            void refreshCredits();
        },
        done: (claim) => {
            toast.success(t("workbench:cloud.agents.render.done", { title: title(claim) }), {
                ...workbenchMessageOptions.success, duration: 10_000,
                action: { label: t("workbench:cloud.agents.render.open"), onClick: () => void import("../../router").then(({ router }) => router.navigate("/assets")) },
            });
        },
        now: Date.now,
        pause,
    };
}

const title = ({ request }: DeviceRenderClaimResponse) => request.title?.trim() || t("workbench:cloud.agents.render.untitled");

/** Renders from the claim's files, each downloaded once and kept until the video is done. They aren't saved to the Library. */
async function render(claim: DeviceRenderClaimResponse, { signal, onProgress }: { signal: AbortSignal; onProgress: (progress: number) => void }) {
    const assets = new Map(claim.assets.map((asset) => [asset.id, asset]));
    const downloads = new Map<string, Promise<Blob>>();
    const releaseWakeLock = await acquireWakeLock(signal);
    try {
        const video = await renderInBrowser(claim.request, {
            signal,
            onProgress: ({ progress }) => onProgress(progress),
            files: {
                open: (assetId) => {
                    const asset = assets.get(assetId);
                    if (!asset) return Promise.reject(new Error(`[agents] the file ${assetId} is gone`));
                    const download = downloads.get(assetId) ?? downloadAsset(asset, signal);
                    downloads.set(assetId, download);
                    return download;
                },
                describe: (assetId) => {
                    const asset = assets.get(assetId);
                    if (!asset || asset.kind === "audio") return undefined;
                    return { kind: asset.kind, width: asset.width, height: asset.height, ...(asset.kind === "video" ? { durationSec: asset.durationSec } : {}) };
                },
            },
        });
        // Given up before it was saved.
        signal.addEventListener("abort", () => void video.discard(), { once: true });
        return video;
    } finally {
        releaseWakeLock();
    }
}

// ── Leaving the page ────────────────────────────────────────────────────────

const preventUnload = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    event.returnValue = "";
};

function guardUnload(active: ActiveAgentRender | undefined) {
    if (active) window.addEventListener("beforeunload", preventUnload);
    else window.removeEventListener("beforeunload", preventUnload);
}

/** The last token used, since a closing page can't wait for one. */
let token: string | undefined;

async function rememberToken() {
    const { accessToken } = await import("../auth");
    token = await accessToken().catch(() => token);
}

/** Closing the page gives the render back at once, so the agent doesn't wait for the claim to run out. */
function releaseOnClose() {
    const active = activeAgentRender();
    if (!active || active.saved || !token) return;
    const init = post({ deviceId: renderDeviceId(), reason: "closing" });
    void fetch(`${cloudConfig().apiUrl}${devicePath(active.jobId, "release")}`, {
        ...init, keepalive: true, headers: { ...init.headers, Authorization: `Bearer ${token}` },
    }).catch(() => undefined);
}
