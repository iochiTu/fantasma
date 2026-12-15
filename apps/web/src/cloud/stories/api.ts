import {
    assetResponseSchema, storyBatchResponseSchema, storyDraftResponseSchema, storyListResponseSchema, storyResponseSchema, storyTakeResponseSchema,
    type Asset, type ShotUpdateRequestInput, type StoryBatchRequestInput, type StoryClipRequestInput, type StoryCreateRequestInput,
    type StoryKeyframeRequestInput, type StoryRenderRequestInput, type StoryScriptRequestInput, type StorySheetRequestInput, type StoryUpdateRequestInput,
} from "@fantasmai/contracts";
import { useEffect, useState } from "react";
import { cloudFetch, cloudJson } from "../api";

/** The `/v1/stories` routes the web uses (the phone has the same ones in `apps/mobile/src/api.ts`). */
const path = (id: string, rest = "") => `/v1/stories/${encodeURIComponent(id)}${rest}`;
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });

export const storiesApi = {
    list: () => cloudJson("/v1/stories?limit=100", storyListResponseSchema),
    get: (id: string) => cloudJson(path(id), storyResponseSchema),
    create: (body: StoryCreateRequestInput) => cloudJson("/v1/stories", storyResponseSchema, json("POST", body)),
    delete: async (id: string) => { await cloudFetch(path(id), { method: "DELETE" }); },
    /** Changes name the version they were made on; STORY_CHANGED when another device changed the story first. */
    update: (id: string, body: StoryUpdateRequestInput) => cloudJson(path(id), storyResponseSchema, json("PATCH", body)),
    /** Replaces the script (scenes and shots, optionally cast and locations) in one versioned write. */
    saveScript: (id: string, body: StoryScriptRequestInput) => cloudJson(path(id, "/script"), storyResponseSchema, json("PUT", body)),
    /** Asks the text model to draft the outline (logline, cast, locations, scenes). */
    draftScript: (id: string, version: number) => cloudJson(path(id, "/script/draft"), storyDraftResponseSchema, json("POST", { version })),
    /** Asks the text model to draft one scene's shots. */
    draftSceneShots: (id: string, sceneId: string, body: { version: number; note?: string; videoModelId?: string }) =>
        cloudJson(path(id, `/scenes/${encodeURIComponent(sceneId)}/shots/draft`), storyDraftResponseSchema, json("POST", body)),
    /** Starts a reference sheet for a character or location. */
    generateSheet: (id: string, body: StorySheetRequestInput) => cloudJson(path(id, "/sheets"), storyTakeResponseSchema, json("POST", body)),
    /** Picks a shot's keyframe or clip, or updates transition/trim/hidden. */
    updateShot: (id: string, shotId: string, body: ShotUpdateRequestInput) => cloudJson(path(id, `/shots/${encodeURIComponent(shotId)}`), storyResponseSchema, json("PATCH", body)),
    /** Starts a shot's keyframe (charged); the story comes back with it running. */
    keyframe: (id: string, shotId: string, body: StoryKeyframeRequestInput) => cloudJson(path(id, `/shots/${encodeURIComponent(shotId)}/keyframes`), storyTakeResponseSchema, json("POST", body)),
    /** Starts a shot's voice line, read in the speaker's or story's voice. */
    voice: (id: string, shotId: string) => cloudJson(path(id, `/shots/${encodeURIComponent(shotId)}/voice`), storyTakeResponseSchema, json("POST", {})),
    /** Starts a shot's clip from its keyframe (or, for a "continue" shot, from the end of the clip before it). */
    clip: (id: string, shotId: string, body: StoryClipRequestInput) => cloudJson(path(id, `/shots/${encodeURIComponent(shotId)}/clip`), storyTakeResponseSchema, json("POST", body)),
    /** Starts a server-driven background batch (keyframes, voice lines, or clips) that survives closing the tab. */
    startBatch: (id: string, body: StoryBatchRequestInput) => cloudJson(path(id, "/batches"), storyBatchResponseSchema, json("POST", body)),
    /** Cancels a running server-side story batch so no further shots are queued. */
    cancelBatch: (id: string, batchId: string) => cloudJson(path(id, `/batches/${encodeURIComponent(batchId)}/cancel`), storyBatchResponseSchema, { method: "POST" }),
    animatic: (id: string) => cloudJson(path(id, "/animatic"), storyTakeResponseSchema, json("POST", {})),
    render: (id: string, body: StoryRenderRequestInput) => cloudJson(path(id, "/render"), storyTakeResponseSchema, json("POST", body)),
    /** Uploads a file (reference image or music) as the user's asset. */
    upload: (file: Blob) => cloudJson("/v1/assets", assetResponseSchema, { method: "POST", body: file, headers: { "Content-Type": file.type || "application/octet-stream" } }),
};

// ── Assets: a story names files by id; their links are signed and expire, so they're fetched (and refetched) here ──

const REFRESH_BEFORE_MS = 60_000;
const assets = new Map<string, Promise<Asset>>();

/** Populates the asset cache from embedded story asset maps so UI cards avoid N+1 fetches. */
export function primeAssets(records: Record<string, Asset> | undefined) {
    if (!records) return;
    for (const [id, asset] of Object.entries(records)) {
        assets.set(id, Promise.resolve(asset));
    }
}

/** An asset with a link that is still good for at least a minute. */
export function loadAsset(id: string): Promise<Asset> {
    const cached = assets.get(id);
    if (cached) return cached.then((asset) => Date.parse(asset.urlExpiresAt) - Date.now() > REFRESH_BEFORE_MS ? asset : refetch(id));
    return refetch(id);
}

function refetch(id: string): Promise<Asset> {
    const request = cloudJson(`/v1/assets/${encodeURIComponent(id)}`, assetResponseSchema).then(({ asset }) => asset);
    request.catch(() => { if (assets.get(id) === request) assets.delete(id); });
    assets.set(id, request);
    return request;
}

/** The asset behind an id, refreshed automatically before its signed URL expires. */
export function useAsset(id: string | undefined): Asset | undefined {
    const [asset, setAsset] = useState<Asset>();
    useEffect(() => {
        setAsset(undefined);
        if (!id) return;
        let live = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const load = () => {
            void loadAsset(id).then((next) => {
                if (!live) return;
                setAsset(next);
                const delay = Date.parse(next.urlExpiresAt) - Date.now() - REFRESH_BEFORE_MS;
                if (Number.isFinite(delay)) {
                    timer = setTimeout(load, Math.max(5_000, delay));
                }
            }, () => undefined);
        };
        load();
        return () => {
            live = false;
            if (timer) clearTimeout(timer);
        };
    }, [id]);
    return asset?.id === id ? asset : undefined;
}
