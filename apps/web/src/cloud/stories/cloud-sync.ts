import {
    STORY_LIMITS, assetSchema, newStoryId, storyListResponseSchema, storyResponseSchema, storyShots, storyVoice,
    type CharacterInput, type LocationInput, type SceneInput, type StoryRecord, type StorySummary,
} from "@fantasmai/contracts";
import { t } from "@workbench/lib/i18n";
import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { CloudApiError, cloudJson } from "../api";
import { uploadableImage } from "../models";
import { plannedSeconds } from "../shorts/pipeline";
import {
    makeShortProject, newShortShot, patchShortProject, readShortProjects, saveShortProject,
    type ShortCharacter, type ShortProject, type ShortProjectShot, type StylePresetId,
} from "../shorts/store";
import { readFile } from "./files";
import { copyFile } from "./import";
import { localFromServer, type LocalStory } from "./local-model";
import { changeStory, libraryAsset, putStory, readStory, whenFilesLoaded } from "./local-store";

const uploadResponseSchema = z.object({ asset: assetSchema });
const uploadedAssetIds = new Map<string, string>();
const SHORT_STYLES = new Set<StylePresetId>(["cinematic", "energetic", "documentary", "minimal", "anime", "custom"]);

function clampNumber(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

function clampText(value: string | undefined, max: number): string {
    return (value ?? "").trim().slice(0, max);
}

/** Uploads a Workbench Library image or audio file once to Cloud storage and returns its server asset id. */
export async function uploadAssetToCloud(localAssetId: string, signal?: AbortSignal): Promise<string | undefined> {
    await whenFilesLoaded();
    const asset = libraryAsset(localAssetId);
    if (!asset || asset.kind === "text") return undefined;
    const knownServerId = asset.metadata?.serverAssetId;
    if (typeof knownServerId === "string" && knownServerId) return knownServerId;
    const cached = uploadedAssetIds.get(localAssetId);
    if (cached) return cached;

    const raw = await readFile(localAssetId, signal).catch(() => undefined);
    if (!raw) return undefined;
    const blob = asset.kind === "image" ? await uploadableImage(raw) : raw;
    const contentType = blob.type || asset.data.mimeType || "application/octet-stream";
    const { asset: serverAsset } = await cloudJson("/v1/assets", uploadResponseSchema, {
        method: "POST",
        body: blob,
        headers: { "Content-Type": contentType },
        signal,
    });
    uploadedAssetIds.set(localAssetId, serverAsset.id);
    return serverAsset.id;
}

/** A photo from the user's device, put in the account as it is given (the box's "Add photos"). */
export async function uploadPhoto(file: Blob): Promise<string> {
    const blob = await uploadableImage(file);
    return (await cloudJson("/v1/assets", uploadResponseSchema, { method: "POST", body: blob, headers: { "Content-Type": blob.type || "application/octet-stream" } })).asset.id;
}

async function uploadImagesToCloud(localIds: readonly string[], signal?: AbortSignal): Promise<string[]> {
    const out: string[] = [];
    for (const id of localIds) {
        if (out.length >= STORY_LIMITS.maxRefAssets) break;
        const serverId = await uploadAssetToCloud(id, signal);
        if (serverId) out.push(serverId);
    }
    return out;
}

async function upsertCloudStory({
    cloudId,
    createBody,
    updateBody,
    cast,
    locations,
    scenes,
    signal,
}: {
    cloudId?: string;
    createBody: Record<string, unknown>;
    updateBody: Record<string, unknown>;
    cast: CharacterInput[];
    locations: LocationInput[];
    scenes: SceneInput[];
    signal?: AbortSignal;
}): Promise<StoryRecord> {
    const headers = { "Content-Type": "application/json" };
    let record: StoryRecord | undefined;

    if (cloudId) {
        try {
            const { story: existing } = await cloudJson(`/v1/stories/${encodeURIComponent(cloudId)}`, storyResponseSchema, { signal });
            const { story: updated } = await cloudJson(`/v1/stories/${encodeURIComponent(cloudId)}`, storyResponseSchema, {
                method: "PATCH",
                headers,
                body: JSON.stringify({ version: existing.version, ...updateBody }),
                signal,
            });
            record = updated;
        } catch (error) {
            if (!(error instanceof CloudApiError && error.status === 404)) throw error;
        }
    }

    if (!record) {
        const { story: created } = await cloudJson("/v1/stories", storyResponseSchema, {
            method: "POST",
            headers,
            body: JSON.stringify(createBody),
            signal,
        });
        record = created;
    }

    if (cast.length || locations.length || scenes.length) {
        const { story: withScript } = await cloudJson(`/v1/stories/${encodeURIComponent(record.id)}/script`, storyResponseSchema, {
            method: "PUT",
            headers,
            body: JSON.stringify({ version: record.version, cast, locations, scenes }),
            signal,
        });
        record = withScript;
    }

    return record;
}

/** Pushes a local browser story (and its reference/music assets) to Cloud `/v1/stories` so Mobile and MCP agents see it. */
export async function syncStoryToCloud(
    localStoryId: string,
    { signal }: { signal?: AbortSignal } = {},
): Promise<{ cloudStoryId: string; syncedAt: string }> {
    await whenFilesLoaded();
    const doc = await readStory(localStoryId);
    if (!doc) throw new CloudApiError("NOT_FOUND", t("errors:NOT_FOUND"), 404);

    const styleRefIds = await uploadImagesToCloud(doc.style.refAssetIds, signal);
    const musicAssetId = doc.style.musicAssetId ? await uploadAssetToCloud(doc.style.musicAssetId, signal) : undefined;
    const [logoAssetId] = doc.style.logoAssetId ? await uploadImagesToCloud([doc.style.logoAssetId], signal) : [];
    const cast: CharacterInput[] = [];
    for (const member of doc.cast.slice(0, STORY_LIMITS.maxCast)) {
        const name = clampText(member.name, 60);
        if (!name) continue;
        cast.push({
            id: member.id,
            name,
            description: clampText(member.description, 1000),
            ...(member.voiceId ? { voiceId: member.voiceId } : {}),
            refAssetIds: await uploadImagesToCloud(member.refAssetIds, signal),
            locked: member.locked,
        });
    }
    const locations: LocationInput[] = [];
    for (const place of doc.locations.slice(0, STORY_LIMITS.maxLocations)) {
        const name = clampText(place.name, 60);
        if (!name) continue;
        locations.push({
            id: place.id,
            name,
            description: clampText(place.description, 1000),
            refAssetIds: await uploadImagesToCloud(place.refAssetIds, signal),
            locked: place.locked,
        });
    }

    const fallbackTitle = clampText(doc.title, STORY_LIMITS.titleChars);
    const idea = clampText(doc.idea, STORY_LIMITS.ideaChars) || fallbackTitle || t("workbench:cloud.stories.title");
    const targetSec = Math.round(clampNumber(doc.targetSec || 60, STORY_LIMITS.minTargetSec, STORY_LIMITS.maxTargetSec));
    const stylePayload = {
        preset: doc.style.preset || "cinematic",
        palette: doc.style.palette,
        lighting: doc.style.lighting,
        lens: doc.style.lens,
        negative: doc.style.negative,
        refAssetIds: styleRefIds,
        ...(doc.style.voice ? { voice: doc.style.voice } : {}),
        ...(musicAssetId ? { musicAssetId } : {}),
        ...(doc.style.musicVolume !== undefined ? { musicVolume: doc.style.musicVolume } : {}),
        ...(doc.style.captions !== undefined ? { captions: doc.style.captions } : {}),
        ...(doc.style.watermark ? { watermark: doc.style.watermark } : {}),
        ...(logoAssetId ? { logoAssetId } : {}),
    };

    const scenes: SceneInput[] = doc.scenes.slice(0, STORY_LIMITS.maxScenes).map((scene, sceneIdx) => ({
        id: scene.id,
        title: clampText(scene.title, STORY_LIMITS.titleChars) || t("story:scene.label", { number: sceneIdx + 1 }),
        summary: clampText(scene.summary, 2000),
        ...(scene.targetSec ? { targetSec: clampNumber(scene.targetSec, 1, STORY_LIMITS.maxTargetSec) } : {}),
        ...(scene.locationId ? { locationId: scene.locationId } : {}),
        shots: scene.shots.slice(0, STORY_LIMITS.maxShotsPerScene).map((shot) => ({
            id: shot.id,
            description: clampText(shot.description, 1000) || clampText(shot.voiceover || shot.dialogue, 1000) || idea,
            camera: clampText(shot.camera, 200),
            durationSec: clampNumber(shot.durationSec || 5, 0.5, 30),
            characterIds: shot.characterIds.slice(0, STORY_LIMITS.maxCast),
            ...(shot.dialogue !== undefined ? { dialogue: clampText(shot.dialogue, 1000) } : {}),
            ...(shot.voiceover !== undefined ? { voiceover: clampText(shot.voiceover, 1000) } : {}),
            transition: shot.transition,
        })),
    }));

    const synced = await upsertCloudStory({
        cloudId: doc.importedFrom,
        createBody: {
            idea,
            ...(fallbackTitle ? { title: fallbackTitle } : {}),
            format: doc.format,
            aspect: doc.aspect,
            targetSec,
            contentLocale: doc.contentLocale || "en",
            style: stylePayload,
        },
        updateBody: {
            title: fallbackTitle,
            idea,
            logline: clampText(doc.logline, STORY_LIMITS.loglineChars),
            step: doc.step,
            aspect: doc.aspect,
            targetSec,
            contentLocale: doc.contentLocale || "en",
            style: stylePayload,
        },
        cast,
        locations,
        scenes,
        signal,
    });

    const syncedAt = new Date().toISOString();
    await changeStory(localStoryId, (current) => ({
        ...current,
        importedFrom: synced.id,
        cloudSyncedAt: syncedAt,
    }));
    return { cloudStoryId: synced.id, syncedAt };
}

/** Pulls a Cloud story into this browser (updating `localStoryId` in place when linked, or creating a linked copy). */
export async function pullStoryFromCloud(
    serverId: string,
    localStoryId?: string,
    { signal, onProgress }: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<{ id: string; skipped: number }> {
    await whenFilesLoaded();
    const { story } = await cloudJson(`/v1/stories/${encodeURIComponent(serverId)}`, storyResponseSchema, { signal });
    const existing = localStoryId ? await readStory(localStoryId) : undefined;
    const ids = [...new Set([
        ...story.style.refAssetIds,
        ...(story.style.musicAssetId ? [story.style.musicAssetId] : []),
        ...(story.style.logoAssetId ? [story.style.logoAssetId] : []),
        ...story.cast.flatMap((member) => member.refAssetIds),
        ...story.locations.flatMap((place) => place.refAssetIds),
        ...storyShots(story).flatMap((shot) => [shot.keyframeAssetId, shot.voiceAssetId, shot.clipAssetId]),
        ...[story.animatic, story.render].map((take) => (take?.status === "succeeded" ? take.assetId : undefined)),
    ].filter((id): id is string => Boolean(id)))];

    const files = new Map<string, string>();
    let skipped = 0;
    onProgress?.(0, ids.length);
    for (const [index, assetId] of ids.entries()) {
        signal?.throwIfAborted();
        try {
            const asset = story.assets?.[assetId]
                ?? (await cloudJson(`/v1/assets/${encodeURIComponent(assetId)}`, z.object({ asset: assetSchema }), { signal })).asset;
            files.set(assetId, await copyFile(asset, signal));
        } catch (error) {
            signal?.throwIfAborted();
            console.warn("[cloud-sync] file copy failed", assetId, error);
            skipped += 1;
        }
        onProgress?.(index + 1, ids.length);
    }

    const now = new Date().toISOString();
    const doc: LocalStory = {
        ...localFromServer(story, files, { id: existing?.id ?? newStoryId("st"), now }),
        projectId: existing?.projectId ?? null,
        cloudSyncedAt: now,
    };
    await putStory(doc);
    return { id: doc.id, skipped };
}

/** Syncs a Web Easy/Pro ShortProject to Cloud `/v1/stories` (format "short") so Mobile and MCP agents see it. */
export async function syncShortToCloud(
    project: ShortProject,
    { signal }: { signal?: AbortSignal } = {},
): Promise<{ cloudStoryId: string; syncedAt: string }> {
    const musicAssetId = project.bgm?.assetId ? await uploadAssetToCloud(project.bgm.assetId, signal) : undefined;
    const cast: CharacterInput[] = [];
    for (const member of (project.cast ?? []).slice(0, STORY_LIMITS.maxCast)) {
        const name = clampText(member.name, 60);
        if (!name) continue;
        cast.push({
            id: member.id,
            name,
            description: clampText(member.description, 1000),
            ...(member.voiceProfile?.voice ? { voiceId: member.voiceProfile.voice } : {}),
            refAssetIds: await uploadImagesToCloud(member.refAssetIds, signal),
        });
    }

    const title = clampText(project.title, STORY_LIMITS.titleChars);
    const idea = clampText(project.topic, STORY_LIMITS.ideaChars) || title || t("workbench:cloud.shorts.defaultTitle");
    const targetSec = Math.round(clampNumber(plannedSeconds(project) || project.targetSec || 30, STORY_LIMITS.minTargetSec, STORY_LIMITS.maxTargetSec));
    const stylePayload = {
        preset: project.stylePreset || "cinematic",
        palette: clampText(project.customStyle, 300),
        lighting: "",
        lens: "",
        negative: "",
        refAssetIds: [],
        voice: project.voice,
        ...(musicAssetId ? { musicAssetId } : {}),
        ...(project.bgm ? { musicVolume: project.bgm.volume } : {}),
        captions: project.captionsEnabled,
    };

    const scenes: SceneInput[] = project.shots.length ? [{
        title: title || t("workbench:cloud.shorts.defaultTitle"),
        summary: clampText(project.topic, 2000),
        shots: project.shots.slice(0, STORY_LIMITS.maxShotsPerScene).map((shot, idx) => ({
            description: clampText(shot.prompt, 1000) || clampText(shot.caption, 1000) || `${idea} (${idx + 1})`,
            camera: clampText(shot.camera, 200),
            durationSec: clampNumber(shot.durationSec || 5, 1, 30),
            characterIds: [],
            ...(shot.caption.trim() ? { voiceover: clampText(shot.caption, 1000) } : {}),
            transition: (shot.crossfade ?? project.crossfadeEnabled) ? "crossfade" as const : "cut" as const,
        })),
    }] : [];

    const synced = await upsertCloudStory({
        cloudId: project.cloudStoryId,
        createBody: {
            idea,
            ...(title ? { title } : {}),
            format: "short",
            aspect: project.aspectRatio,
            targetSec,
            contentLocale: project.contentLocale || "en",
            style: stylePayload,
        },
        updateBody: {
            title,
            idea,
            aspect: project.aspectRatio,
            targetSec,
            contentLocale: project.contentLocale || "en",
            style: stylePayload,
        },
        cast,
        locations: [],
        scenes,
        signal,
    });

    const syncedAt = new Date().toISOString();
    await patchShortProject(project.id, (current) => ({
        ...current,
        cloudStoryId: synced.id,
        cloudSyncedAt: syncedAt,
    }));
    return { cloudStoryId: synced.id, syncedAt };
}

/** Imports a Cloud story (from Mobile or Codex/Claude MCP) directly into Easy/Pro Shorts Studio. */
export async function importCloudStoryAsShort(
    serverId: string,
    { signal, openExisting }: { signal?: AbortSignal; openExisting?: boolean } = {},
): Promise<{ id: string }> {
    const existingList = await readShortProjects();
    const existing = existingList.find((item) => item.cloudStoryId === serverId);
    if (existing && openExisting) return { id: existing.id };
    const { story } = await cloudJson(`/v1/stories/${encodeURIComponent(serverId)}`, storyResponseSchema, { signal });

    const downloadAssetId = async (assetId: string | undefined): Promise<string | undefined> => {
        if (!assetId) return undefined;
        try {
            const asset = story.assets?.[assetId]
                ?? (await cloudJson(`/v1/assets/${encodeURIComponent(assetId)}`, z.object({ asset: assetSchema }), { signal })).asset;
            return await copyFile(asset, signal);
        } catch (error) {
            signal?.throwIfAborted();
            console.warn("[cloud-sync] short asset download failed", assetId, error);
            return undefined;
        }
    };

    const cast: ShortCharacter[] = [];
    for (const member of story.cast) {
        const refAssetIds: string[] = [];
        for (const refId of member.refAssetIds) {
            const localRef = await downloadAssetId(refId);
            if (localRef) refAssetIds.push(localRef);
        }
        cast.push({
            id: member.id,
            kind: "character",
            name: member.name,
            description: member.description,
            refAssetIds,
            allShots: false,
            ...(member.voiceId ? { voiceProfile: { name: member.name, voice: member.voiceId as ShortProject["voice"], language: story.contentLocale } } : {}),
        });
    }

    const shots: ShortProjectShot[] = [];
    for (const shot of storyShots(story)) {
        const clipLocalId = await downloadAssetId(shot.clipAssetId);
        const keyframeLocalId = clipLocalId ? undefined : await downloadAssetId(shot.keyframeAssetId);
        const localAssetId = clipLocalId ?? keyframeLocalId;
        const voiceLocalAssetId = await downloadAssetId(shot.voiceAssetId);
        const line = (shot.voiceover || shot.dialogue || "").trim();
        shots.push(newShortShot(clipLocalId || !keyframeLocalId ? "video" : "image", shot.durationSec, {
            prompt: shot.description,
            caption: line,
            camera: shot.camera || undefined,
            crossfade: shot.transition === "crossfade",
            ...(localAssetId ? { localAssetId, serverAssetId: clipLocalId ? shot.clipAssetId : shot.keyframeAssetId, visualStatus: "done" } : {}),
            ...(voiceLocalAssetId ? { voiceLocalAssetId, voiceServerAssetId: shot.voiceAssetId, voiceText: line, voiceDurationSec: shot.voiceSec, voiceStatus: "done" } : {}),
        }));
    }

    const musicLocalId = await downloadAssetId(story.style.musicAssetId);
    const base = existing ?? makeShortProject(story.contentLocale);
    const preset = SHORT_STYLES.has(story.style.preset as StylePresetId) ? (story.style.preset as StylePresetId) : "cinematic";
    const now = new Date().toISOString();
    const project: ShortProject = {
        ...base,
        title: story.title || base.title,
        topic: story.idea || base.topic,
        stylePreset: preset,
        contentLocale: story.contentLocale || base.contentLocale,
        targetSec: story.targetSec,
        aspectRatio: story.aspect,
        voice: storyVoice(story),
        captionsEnabled: story.style.captions ?? true,
        ...(musicLocalId ? { bgm: { assetId: musicLocalId, title: t("workbench:cloud.stories.music.label"), volume: story.style.musicVolume ?? 0.25, duck: true } } : {}),
        cast,
        shots,
        cloudStoryId: story.id,
        cloudSyncedAt: now,
    };

    const saved = await saveShortProject(project);
    return { id: saved.id };
}

/** Reactive list of the account's Cloud stories (Mobile & AI Agents) for Cloud-mode Home, Stories, and Shorts. */
export function useCloudStories(enabled: boolean) {
    const [stories, setStories] = useState<StorySummary[] | undefined>(undefined);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<unknown>(undefined);

    const reload = useCallback(async () => {
        if (!enabled) return;
        setLoading(true);
        setError(undefined);
        try {
            const res = await cloudJson("/v1/stories?limit=50", storyListResponseSchema);
            setStories(res.stories);
        } catch (err) {
            setError(err);
        } finally {
            setLoading(false);
        }
    }, [enabled]);

    useEffect(() => {
        if (!enabled) {
            setStories(undefined);
            return;
        }
        void reload();
        const onFocus = () => { void reload(); };
        window.addEventListener("focus", onFocus);
        return () => window.removeEventListener("focus", onFocus);
    }, [enabled, reload]);

    return { stories, loading, error, reload };
}
