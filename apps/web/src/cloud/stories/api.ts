import {
    assetResponseSchema, storyBatchResponseSchema, storyListResponseSchema, storyResponseSchema, storyTakeResponseSchema,
    type Asset, type ShotUpdateRequestInput, type StoryBatchRequestInput, type StoryClipRequestInput, type StoryKeyframeRequestInput,
    type StoryRenderRequestInput, type StoryUpdateRequestInput,
} from "@fantasmai/contracts";
import { useEffect, useState } from "react";
import { cloudJson } from "../api";

/** The `/v1/stories` routes the web uses (the phone has the same ones in `apps/mobile/src/api.ts`). */
const path = (id: string, rest = "") => `/v1/stories/${encodeURIComponent(id)}${rest}`;
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });

export const storiesApi = {
    list: () => cloudJson("/v1/stories?limit=100", storyListResponseSchema),
    get: (id: string) => cloudJson(path(id), storyResponseSchema),
    /** Changes name the version they were made on; STORY_CHANGED when another device changed the story first. */
    update: (id: string, body: StoryUpdateRequestInput) => cloudJson(path(id), storyResponseSchema, json("PATCH", body)),
    /** Picks a shot's keyframe or clip. */
    updateShot: (id: string, shotId: string, body: ShotUpdateRequestInput) => cloudJson(path(id, `/shots/${encodeURIComponent(shotId)}`), storyResponseSchema, json("PATCH", body)),
    /** Starts a shot's keyframe (charged); the story comes back with it running. RATE_LIMITED while too many jobs run. */
    keyframe: (id: string, shotId: string, body: StoryKeyframeRequestInput) => cloudJson(path(id, `/shots/${encodeURIComponent(shotId)}/keyframes`), storyTakeResponseSchema, json("POST", body)),
    /** Starts a shot's voice line, read in the story's voice. */
    voice: (id: string, shotId: string) => cloudJson(path(id, `/shots/${encodeURIComponent(shotId)}/voice`), storyTakeResponseSchema, json("POST", {})),
    /** Starts a shot's clip from its keyframe (or, for a "continue" shot, from the end of the clip before it). */
    clip: (id: string, shotId: string, body: StoryClipRequestInput) => cloudJson(path(id, `/shots/${encodeURIComponent(shotId)}/clip`), storyTakeResponseSchema, json("POST", body)),
    /** Starts a server-driven background batch (keyframes, voice lines, or clips) that survives closing the tab. */
    startBatch: (id: string, body: StoryBatchRequestInput) => cloudJson(path(id, "/batches"), storyBatchResponseSchema, json("POST", body)),
    /** Cancels a running server-side story batch so no further shots are queued. */
    cancelBatch: (id: string, batchId: string) => cloudJson(path(id, `/batches/${encodeURIComponent(batchId)}/cancel`), storyBatchResponseSchema, { method: "POST" }),
    animatic: (id: string) => cloudJson(path(id, "/animatic"), storyTakeResponseSchema, json("POST", {})),
    render: (id: string, body: StoryRenderRequestInput) => cloudJson(path(id, "/render"), storyTakeResponseSchema, json("POST", body)),
    /** Uploads a file (music for the render) as the user's asset. */
    upload: (file: Blob) => cloudJson("/v1/assets", assetResponseSchema, { method: "POST", body: file, headers: { "Content-Type": file.type || "application/octet-stream" } }),
};

// ── Assets: a story names files by id; their links are signed and expire, so they're fetched (and refetched) here ──

const REFRESH_BEFORE_MS = 60_000;
const assets = new Map<string, Promise<Asset>>();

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

/** The asset behind an id, or undefined while it loads (or without an id). */
export function useAsset(id: string | undefined): Asset | undefined {
    const [asset, setAsset] = useState<Asset>();
    useEffect(() => {
        setAsset(undefined);
        if (!id) return;
        let live = true;
        loadAsset(id).then((next) => { if (live) setAsset(next); }, () => undefined);
        return () => { live = false; };
    }, [id]);
    return asset?.id === id ? asset : undefined;
}
