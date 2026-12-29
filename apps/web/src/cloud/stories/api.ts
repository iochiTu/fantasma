import {
    FALLBACK_CLIP_SECONDS, buildOutlineDraft, newStoryId, parseScript, parseShots, scriptPrompt, shotUpdateRequestSchema, shotsPrompt,
    storyCreateRequestSchema, storyDraftContextSchema, storyOutlineDraftResponseSchema, storyScriptRequestSchema, storyShotsDraftResponseSchema,
    storyUpdateRequestSchema,
    type ShotUpdateRequestInput, type StoryClipRequestInput, type StoryCreateRequestInput, type StoryDraftContextInput, type StoryKeyframeRequestInput,
    type StoryRecord, type StoryRenderRequestInput, type StoryScriptRequestInput, type StorySheetRequestInput, type StorySummary, type StoryUpdateRequestInput,
} from "@fantasmai/contracts";
import { ZodError } from "zod";
import { i18n, t } from "@workbench/lib/i18n";
import { models } from "@workbench/services/api/models/runtime";
import { callScriptsReady } from "@workbench/stores/use-call-script-store";
import { channelWrites, resolveModelRequestConfig, useConfigStore } from "@workbench/stores/use-config-store";
import { CloudApiError, cloudJson } from "../api";
import { refreshCredits } from "../credits";
import { isOwnKeyMode } from "../mode";
import { isLocalModel } from "../this-computer/models";
import { loadFile, saveFile, useFile, type StoryFile } from "./files";
import {
    LocalStoryError, applyOutline, applyScript, applyShotUpdate, applyShots, applyUpdate, createStory, deriveStory, summarize, type LocalStory, type StoryFiles,
} from "./local-model";
import { changeStory, deleteStory, putStory, readStories, readStory, storyFiles, whenFilesLoaded } from "./local-store";
import { pickOwnKeyModel } from "./own-key";
import { generateClip, generateKeyframe, generateSheet, generateVoiceLine, renderAnimatic, renderStory } from "./takes";

/**
 * The web's stories, kept in this browser (local-store.ts) with the same shape and rules as the API's `/v1/stories`
 * routes the phone uses, so the screens read and change them the same way. The server only drafts (the text model)
 * and makes takes (generations and renders); nothing else about a story leaves the browser.
 */

const STATUS: Record<LocalStoryError["code"], number> = { NOT_FOUND: 404, STORY_CHANGED: 409, VALIDATION_FAILED: 422 };

/** Refusals read like the API's: a CloudApiError with its code and the translated message. */
function apiError(error: unknown): unknown {
    if (error instanceof LocalStoryError) return new CloudApiError(error.code, t(`errors:${error.code}`), STATUS[error.code]);
    if (error instanceof ZodError) return new CloudApiError("VALIDATION_FAILED", t("errors:VALIDATION_FAILED"), 422);
    return error;
}

const local = <A extends unknown[], R>(run: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
    try { return await run(...args); } catch (error) { throw apiError(error); }
};

async function stored(id: string): Promise<LocalStory> {
    await whenFilesLoaded();
    const doc = await readStory(id);
    if (!doc) throw new LocalStoryError("NOT_FOUND");
    return doc;
}

/** One change to a story, refused with STORY_CHANGED when it isn't at `version` any more (another tab changed it). */
async function edit(id: string, version: number, change: (doc: LocalStory, files: StoryFiles, now: string) => LocalStory): Promise<{ story: StoryRecord }> {
    await whenFilesLoaded();
    const files = storyFiles();
    const doc = await changeStory(id, (current) => {
        if (current.version !== version) throw new LocalStoryError("STORY_CHANGED");
        return change(current, files, new Date().toISOString());
    });
    if (!doc) throw new LocalStoryError("NOT_FOUND");
    return { story: deriveStory(doc, files) };
}

/** What the drafting routes read of a story: no file ids leave the browser. */
function draftContext(doc: LocalStory): StoryDraftContextInput {
    const story = deriveStory(doc, storyFiles());
    const { refAssetIds: _refs, musicAssetId: _music, logoAssetId: _logo, ...style } = story.style;
    return {
        title: story.title, idea: story.idea, logline: story.logline, aspect: story.aspect, targetSec: story.targetSec, contentLocale: story.contentLocale, style,
        cast: story.cast.map(({ id, name, description }) => ({ id, name, description })),
        locations: story.locations.map(({ id, name, description }) => ({ id, name, description })),
        scenes: story.scenes.map(({ id, order, title, summary, targetSec, locationId }) => ({ id, order, title, summary, targetSec, locationId })),
    };
}

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });

async function resolveOwnKeyTextCall(requestedModelId?: string) {
    await Promise.all([callScriptsReady, channelWrites.flush()]);
    const config = useConfigStore.getState().config;
    const modelValue = pickOwnKeyModel(config, "text", requestedModelId);
    if (!modelValue) throw new CloudApiError("MODEL_UNAVAILABLE", t("errors:MODEL_UNAVAILABLE"), 503);
    return resolveModelRequestConfig(config, modelValue);
}

export const storiesApi = {
    list: local(async (): Promise<{ stories: StorySummary[] }> => {
        await whenFilesLoaded();
        const files = storyFiles();
        const stories = (await readStories()).map((doc) => summarize(doc, files));
        return { stories: stories.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0)) };
    }),
    get: local(async (id: string) => ({ story: deriveStory(await stored(id), storyFiles()) })),
    create: local(async (body: StoryCreateRequestInput) => {
        const request = storyCreateRequestSchema.parse(body);
        await whenFilesLoaded();
        const files = storyFiles();
        const prev = request.previousStoryId ? await stored(request.previousStoryId) : undefined;
        const style = prev
            ? {
                preset: body.style?.preset ?? prev.style.preset,
                palette: body.style?.palette ?? prev.style.palette,
                lighting: body.style?.lighting ?? prev.style.lighting,
                lens: body.style?.lens ?? prev.style.lens,
                negative: body.style?.negative ?? prev.style.negative,
                refAssetIds: body.style?.refAssetIds ?? prev.style.refAssetIds,
                voice: body.style?.voice ?? prev.style.voice,
                musicAssetId: body.style?.musicAssetId ?? prev.style.musicAssetId,
                musicVolume: body.style?.musicVolume ?? prev.style.musicVolume,
                captions: body.style?.captions ?? prev.style.captions,
                watermark: body.style?.watermark ?? prev.style.watermark,
                logoAssetId: body.style?.logoAssetId ?? prev.style.logoAssetId,
            }
            : request.style;
        if (style.refAssetIds.some((id) => !files.has(id, "image"))) throw new LocalStoryError("VALIDATION_FAILED", { "style.refAssetIds": ["not_found"] });
        const doc = {
            ...createStory({
                ...request,
                format: body.format ?? prev?.format ?? request.format,
                aspect: body.aspect ?? prev?.aspect ?? request.aspect,
                style,
            }, { now: new Date().toISOString(), locale: i18n.language }),
            ...(prev ? { cast: prev.cast.map((member) => ({ ...member })), locations: prev.locations.map((place) => ({ ...place })) } : {}),
        };
        await putStory(doc);
        return { story: deriveStory(doc, files) };
    }),
    /** Deletes the story; its files stay in the Library. */
    delete: local(async (id: string) => {
        if (!(await deleteStory(id))) throw new LocalStoryError("NOT_FOUND");
    }),
    /** Changes name the version they were made on; STORY_CHANGED when another tab changed the story first. */
    update: local((id: string, body: StoryUpdateRequestInput) => {
        const request = storyUpdateRequestSchema.parse(body);
        return edit(id, request.version, (doc, files, now) => applyUpdate(doc, request, files, now));
    }),
    /** Replaces the script (scenes and shots, optionally cast and locations) in one versioned change. */
    saveScript: local((id: string, body: StoryScriptRequestInput) => {
        const request = storyScriptRequestSchema.parse(body);
        return edit(id, request.version, (doc, files, now) => applyScript(doc, request, files, now));
    }),
    /** Has the text model draft the outline (logline, cast, locations, scenes); charged by tokens in Cloud mode. */
    draftScript: local(async (id: string, version: number, textModelId?: string) => {
        const doc = await stored(id);
        if (doc.version !== version) throw new LocalStoryError("STORY_CHANGED");
        if (isOwnKeyMode()) {
            const call = await resolveOwnKeyTextCall(textModelId);
            const context = storyDraftContextSchema.parse(draftContext(doc));
            const reply = await models.generateText({ call, messages: [{ role: "user", content: scriptPrompt(context) }] }, { onEvent: () => {} });
            const parsed = parseScript(reply, context.targetSec);
            if (!parsed) throw new CloudApiError("PROVIDER_FAILED", t("errors:PROVIDER_FAILED"), 502);
            const draft = buildOutlineDraft(context, parsed, 0);
            const { story } = await edit(id, version, (current, _files, now) => applyOutline(current, draft, now));
            return { story, credits: 0 };
        }
        const draft = await cloudJson("/v1/stories/drafts/script", storyOutlineDraftResponseSchema, post({ story: draftContext(doc) }));
        if (draft.credits) void refreshCredits();
        const { story } = await edit(id, version, (current, _files, now) => applyOutline(current, draft, now));
        return { story, credits: draft.credits };
    }),
    /** Has the text model draft one scene's shots. */
    draftSceneShots: local(async (id: string, sceneId: string, body: { version: number; note?: string; videoModelId?: string; textModelId?: string }) => {
        const doc = await stored(id);
        if (doc.version !== body.version) throw new LocalStoryError("STORY_CHANGED");
        if (isOwnKeyMode()) {
            const context = storyDraftContextSchema.parse(draftContext(doc));
            const scene = context.scenes.find((item) => item.id === sceneId);
            if (!scene) throw new LocalStoryError("NOT_FOUND");
            const call = await resolveOwnKeyTextCall(body.textModelId);
            const reply = await models.generateText(
                { call, messages: [{ role: "user", content: shotsPrompt(context, scene, FALLBACK_CLIP_SECONDS, body.note) }] },
                { onEvent: () => {} },
            );
            const parsed = parseShots(reply, FALLBACK_CLIP_SECONDS, context.cast);
            if (!parsed) throw new CloudApiError("PROVIDER_FAILED", t("errors:PROVIDER_FAILED"), 502);
            const shots = parsed.map((shot) => ({ ...shot, id: newStoryId("sh") }));
            const { story } = await edit(id, body.version, (current, _files, now) => applyShots(current, sceneId, shots, now));
            return { story, credits: 0 };
        }
        const draft = await cloudJson("/v1/stories/drafts/shots", storyShotsDraftResponseSchema, post({
            story: draftContext(doc), sceneId, ...(body.note ? { note: body.note } : {}), // The server doesn't know a model on the user's own computer.
            ...(body.videoModelId && !isLocalModel(body.videoModelId) ? { videoModelId: body.videoModelId } : {}),
        }));
        if (draft.credits) void refreshCredits();
        const { story } = await edit(id, body.version, (current, _files, now) => applyShots(current, sceneId, draft.shots, now));
        return { story, credits: draft.credits };
    }),
    /** Starts a reference sheet for a character or location. */
    generateSheet: local((id: string, body: StorySheetRequestInput) => generateSheet(id, body)),
    /** Picks a shot's keyframe or clip, or changes its transition, trim or whether it is left out. */
    updateShot: local((id: string, shotId: string, body: ShotUpdateRequestInput) => {
        const request = shotUpdateRequestSchema.parse(body);
        return edit(id, request.version, (doc, files, now) => applyShotUpdate(doc, shotId, request, files, now));
    }),
    /** Starts a shot's keyframe (charged); the story comes back with it running. */
    keyframe: local((id: string, shotId: string, body: StoryKeyframeRequestInput) => generateKeyframe(id, shotId, body)),
    /** Starts a shot's voice line, read in the speaker's or story's voice. */
    voice: local((id: string, shotId: string, modelId?: string) => generateVoiceLine(id, shotId, modelId)),
    /** Starts a shot's clip from its keyframe (or, for a "continue" shot, from the end of the clip before it). */
    clip: local((id: string, shotId: string, body: StoryClipRequestInput) => generateClip(id, shotId, body)),
    animatic: local((id: string) => renderAnimatic(id, {})),
    render: local((id: string, body: StoryRenderRequestInput) => renderStory(id, body)),
    /** Saves a file the user picked (a reference image, or music) to the Library, for the story to name. */
    upload: local(async (file: File | Blob) => {
        const kind = file.type.startsWith("audio/") ? "audio" : file.type.startsWith("image/") ? "image" : undefined;
        if (!kind) throw new LocalStoryError("VALIDATION_FAILED", { file: ["unsupported_type"] });
        const title = file instanceof File && file.name ? file.name : t(`workbench:assetSources.untitled.${kind}`);
        return { asset: { id: await saveFile(file, { kind, title }) } };
    }),
};

// The screens name files by id; these read them from the Library.
export type { StoryFile };
export const loadAsset = loadFile;
export const useAsset = useFile;
