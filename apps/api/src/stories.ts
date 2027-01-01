import {
    FALLBACK_CLIP_SECONDS, MIN_TRIM_SEC, STORY_LIMITS, animaticPlan, buildOutlineDraft, clippableShots, continuesFrom, parseScript, parseShots,
    sceneCountFor, sceneShotsDraftRequestSchema, scriptPrompt, shotClipCredits, shotClipRunning, shotClipSeconds, shotCountFor, shotNeedsKeyframe, shotNeedsVoice,
    shotUpdateRequestSchema, shotVoice, shotVoiceLine, shotsPrompt, snapDuration, speechCredits, storyAnimaticRequestSchema, storyBatchRequestSchema,
    storyClipRequestSchema, storyClipResolution, storyCreateRequestSchema, storyKeyframeRequestSchema, storyImageModel,
    storyRenderPlan, storyRenderRequestSchema, useStoryClipRequestSchema, storySpeechModel, storyVideoModel, storyScriptDraftRequestSchema, storyScriptRequestSchema,
    storySheetRequestSchema, storyUpdateRequestSchema, takeIsRunning, textCredits, storyOutlineDraftRequestSchema, storyShotsDraftRequestSchema,
    type ScriptDraft, type ShotsDraft, type StoryDraftContext, type StoryOutlineDraft, type StoryShotsDraft, type WriterRequest,
    clipPrompt, cutText, hasPicture, keyframeTake, newStoryId, pictureToWaitFor, resolveCast, resolveLocations, resolveScript, sheetPrompt, storyAspectFor as aspectFor,
    type LocationFields, type LocationInput,
    storyShots, type RenderPlace, type Scene, type Shot, type StoryBatch, type StoryRecord, type StoryRenderPlan, type StorySummary,
} from "@fantasmai/contracts";
import { chatUsage } from "@fantasmai/model-gateway";
import { isClosingCard } from "./brand";
import type { Catalog } from "./catalog";
import { ApiError } from "./errors";
import type { FormatService } from "./formats";
import type { JobService, Moderator } from "./jobs";
import { missingShots, shotNeedsClip } from "./story-view";
import type { PushService } from "./push";
import { CAMERAS } from "./shorts";
import { storyBatchToContract, type SceneWrite, type ShotWrite, type Store, type StoryBatchRow, type StoryWrite, type UserRow } from "./store";
import type { TextService } from "./text";

/** The text model that writes scripts: the better one, since a weak script wastes a whole story's worth of clips. */
const DRAFT_MODEL = "text-quality";

export { parseScript, parseShots, sceneCountFor, scriptPrompt, shotCountFor, shotsPrompt, type ScriptDraft, type ShotsDraft };

type StoryDeps = { store: Store; catalog: Catalog; text: TextService; moderator: Moderator; jobs: JobService; push?: Pick<PushService, "storyBatchFinished">; formats?: Pick<FormatService, "refuseOthersVideo">; log?: Pick<Console, "info" | "error"> };
type Options = { locale: string; apiKeyId?: string; idempotencyKey?: string; /** Told what a draft was charged, also when its answer couldn't be used. */ charged?: (credits: number) => void; /** The production it is made for (productions.ts), whose limit it counts towards. */ productionId?: string };

const newId = newStoryId;
const cut = cutText;

/** What drafting reads from a story: a stored one, or one a client keeps and sends (`storyDraftContextSchema`). */
type DraftSource = StoryDraftContext;
type DraftScene = DraftSource["scenes"][number];

/** Development without a text provider: an outline made from the idea itself, so the rest of the flow can be tried. */
export function mockScript(story: DraftSource): ScriptDraft {
    const count = sceneCountFor(story.targetSec);
    const idea = story.idea.replace(/\s+/g, " ").trim();
    // Two places (one for a single scene), so moving between backgrounds can be tried too.
    const places = story.locations.length ? story.locations.map((location) => location.name) : count > 1 ? ["Mock place 1", "Mock place 2"] : ["Mock place 1"];
    return {
        title: cut(idea, 60),
        logline: cut(idea, STORY_LIMITS.loglineChars),
        cast: [{ name: "Mock hero", description: "Mock character description" }],
        locations: places.map((name) => ({ name, description: `Mock description of ${name}` })),
        scenes: Array.from({ length: count }, (_, index) => ({
            title: `Scene ${index + 1}`, summary: cut(`Mock scene ${index + 1}: ${idea}`, 2000), targetSec: Math.round(story.targetSec / count),
            location: places[Math.min(places.length - 1, Math.floor(index * places.length / count))],
        })),
    };
}

export function mockShots(story: DraftSource, scene: DraftScene, durations: number[]): ShotsDraft {
    const seconds = scene.targetSec ?? story.targetSec / Math.max(1, story.scenes.length);
    const count = shotCountFor(seconds);
    return Array.from({ length: count }, (_, index) => ({
        description: cut(`${CAMERAS[index % CAMERAS.length]}: ${scene.summary || scene.title}`, 1000),
        camera: CAMERAS[index % CAMERAS.length],
        durationSec: snapDuration(seconds / count, durations),
        characterIds: story.cast.slice(0, 1).map((character) => character.id),
        voiceover: `Mock voiceover ${index + 1}`,
        transition: "cut" as const,
    }));
}

/** Long-form stories: the server keeps them, and a text model drafts the script and each scene's shots. */
export class StoryService {
    constructor(private readonly deps: StoryDeps) {}

    async list(userId: string, limit: number, cursor?: { createdAt: string; id: string }, search?: string): Promise<StorySummary[]> {
        return this.deps.store.listStories(userId, limit, cursor, search);
    }

    async get(userId: string, storyId: string): Promise<StoryRecord> {
        const story = await this.deps.store.getStory(userId, storyId);
        if (!story) throw new ApiError("NOT_FOUND");
        return story;
    }

    async create(user: UserRow, input: unknown, { locale }: Options): Promise<StoryRecord> {
        const request = storyCreateRequestSchema.parse(input);
        const raw = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
        const rawStyle = raw.style && typeof raw.style === "object" ? (raw.style as Record<string, unknown>) : {};
        const prev = request.previousStoryId ? await this.get(user.id, request.previousStoryId) : undefined;
        const style = prev
            ? {
                preset: rawStyle.preset !== undefined ? request.style.preset : prev.style.preset,
                palette: rawStyle.palette !== undefined ? request.style.palette : prev.style.palette,
                lighting: rawStyle.lighting !== undefined ? request.style.lighting : prev.style.lighting,
                lens: rawStyle.lens !== undefined ? request.style.lens : prev.style.lens,
                negative: rawStyle.negative !== undefined ? request.style.negative : prev.style.negative,
                refAssetIds: rawStyle.refAssetIds !== undefined ? request.style.refAssetIds : prev.style.refAssetIds,
                voice: rawStyle.voice !== undefined ? request.style.voice : prev.style.voice,
                musicAssetId: rawStyle.musicAssetId !== undefined ? request.style.musicAssetId : prev.style.musicAssetId,
                musicVolume: rawStyle.musicVolume !== undefined ? request.style.musicVolume : prev.style.musicVolume,
                captions: rawStyle.captions !== undefined ? request.style.captions : prev.style.captions,
                captionStyle: rawStyle.captionStyle !== undefined ? request.style.captionStyle : prev.style.captionStyle,
                watermark: rawStyle.watermark !== undefined ? request.style.watermark : prev.style.watermark,
                logoAssetId: rawStyle.logoAssetId !== undefined ? request.style.logoAssetId : prev.style.logoAssetId,
            }
            : request.style;
        await this.checkImages(user.id, style.refAssetIds, "style.refAssetIds");
        await this.checkStyleFiles(user.id, style);
        const cast = prev ? prev.cast.map(({ takes: _takes, ...member }) => member) : [];
        const locations = prev ? prev.locations.map(({ takes: _takes, ...place }) => place) : [];
        return this.deps.store.createStory(user.id, {
            projectId: request.projectId ?? null,
            title: request.title ?? "",
            idea: request.idea,
            format: raw.format !== undefined ? request.format : (prev?.format ?? request.format),
            aspect: raw.aspect !== undefined ? request.aspect : (prev?.aspect ?? request.aspect),
            targetSec: request.targetSec,
            contentLocale: request.contentLocale ?? prev?.contentLocale ?? locale,
            logline: "",
            step: "idea",
            style,
            cast,
            locations,
        });
    }

    async update(user: UserRow, storyId: string, input: unknown): Promise<StoryRecord> {
        const { version, cast, locations, ...fields } = storyUpdateRequestSchema.parse(input);
        const story = await this.current(user.id, storyId, version);
        if (fields.style) await this.checkImages(user.id, fields.style.refAssetIds, "style.refAssetIds");
        await this.checkStyleFiles(user.id, fields.style);
        for (const [index, character] of (cast ?? []).entries()) await this.checkImages(user.id, character.refAssetIds, `cast.${index}.refAssetIds`);
        await this.checkLocationImages(user.id, locations);
        return this.write({
            userId: user.id, storyId, version,
            fields: { ...fields, ...(cast ? { cast: resolveCast(story.cast, cast) } : {}), ...(locations ? { locations: resolveLocations(story.locations, locations).locations } : {}) },
        });
    }

    /** Replaces the whole script with the client's edited one (and the cast and locations, when it sends them). */
    async putScript(user: UserRow, storyId: string, input: unknown): Promise<StoryRecord> {
        const { version, scenes, cast, locations: locationInput } = storyScriptRequestSchema.parse(input);
        const story = await this.current(user.id, storyId, version);
        for (const [index, character] of (cast ?? []).entries()) await this.checkImages(user.id, character.refAssetIds, `cast.${index}.refAssetIds`);
        await this.checkLocationImages(user.id, locationInput);
        const fields = cast ? { cast: resolveCast(story.cast, cast) } : {};
        if (!locationInput) return this.write({ userId: user.id, storyId, version, fields, scenes: resolveScript(story, scenes) });
        const { locations, ids } = resolveLocations(story.locations, locationInput);
        return this.write({ userId: user.id, storyId, version, fields: { ...fields, locations }, scenes: resolveScript(story, scenes, locations, ids) });
    }

    /**
     * Starts a reference sheet for a character or a location: an image job (charged like any other) from its look, its
     * reference images and the story's style, recorded atomically as one of its takes. Reads the saved story; doesn't change it.
     */
    async generateSheet(user: UserRow, storyId: string, input: unknown, { apiKeyId, idempotencyKey, productionId }: Options): Promise<{ story: StoryRecord; takeId: string; jobId: string }> {
        const { jobs } = this.deps;
        const request = storySheetRequestSchema.parse(input);
        const story = await this.get(user.id, storyId);
        const item = (request.target === "character" ? story.cast : story.locations).find((entry) => entry.id === request.targetId);
        if (!item) throw new ApiError("NOT_FOUND");
        if (item.locked) throw new ApiError("VALIDATION_FAILED", { targetId: ["locked"] });
        const model = this.imageModel(request.modelId);
        const refs = [...new Set([...item.refAssetIds, ...story.style.refAssetIds])].slice(0, model.maxReferenceImages ?? STORY_LIMITS.maxRefAssets);
        const { job, takeId } = await jobs.create(user, {
            kind: "image", modelId: model.id, prompt: sheetPrompt(story, request.target, item, { note: request.note, withRefs: refs.length > 0 }),
            // A character's three views sit side by side; a place is framed like the story.
            referenceAssetIds: refs, aspectRatio: aspectFor(model, request.target === "character" ? "16:9" : story.aspect), count: 1,
        }, { apiKeyId, idempotencyKey, productionId, storyTake: { storyId, target: request.target, targetId: item.id } });
        return { story: await this.get(user.id, storyId), takeId: takeId!, jobId: job.id };
    }

    /**
     * Starts a shot's keyframe: an image job (charged like any other) from the shot, its scene's place, the reference
     * images of its characters and place, its scene's main picture and the story's style (`keyframeTake`), recorded atomically
     * as one of the shot's takes. `outdated`: shots whose picture is to be drawn again, so nothing follows the one they have.
     */
    async generateKeyframe(user: UserRow, storyId: string, shotId: string, input: unknown, { apiKeyId, idempotencyKey, productionId, outdated = [] }: Options & { outdated?: string[] }): Promise<{ story: StoryRecord; takeId: string; jobId: string }> {
        const request = storyKeyframeRequestSchema.parse(input);
        const story = await this.get(user.id, storyId);
        const scene = story.scenes.find((entry) => entry.shots.some((shot) => shot.id === shotId));
        const shot = scene?.shots.find((entry) => entry.id === shotId);
        if (!scene || !shot) throw new ApiError("NOT_FOUND");
        const model = this.imageModel(request.modelId);
        // A video's closing card, always its last shot, is words on a color: no shot may look like it.
        const last = storyShots(story).at(-1)!;
        const [lastPicture] = last.keyframeAssetId && scene.shots.some((entry) => entry.id === last.id) ? await this.deps.store.assetsByIds(user.id, [last.keyframeAssetId]) : [];
        const { prompt, refs } = keyframeTake(story, scene, shot, {
            maxRefs: model.maxReferenceImages ?? STORY_LIMITS.maxRefAssets, note: request.note, outdated: isClosingCard(lastPicture) ? [...outdated, last.id] : outdated,
        });
        const { job, takeId } = await this.deps.jobs.create(user, {
            kind: "image", modelId: model.id, prompt, referenceAssetIds: refs, aspectRatio: aspectFor(model, story.aspect), count: 1,
        }, { apiKeyId, idempotencyKey, productionId, storyTake: { storyId, target: "shot", targetId: shot.id } });
        return { story: await this.get(user.id, storyId), takeId: takeId!, jobId: job.id };
    }

    /**
     * Starts a shot's voice line: its voiceover and dialogue (shotVoiceLine) read aloud in the story's voice and content
     * language, a speech job (charged per character) recorded atomically as one of the shot's voice takes.
     */
    async generateVoiceLine(user: UserRow, storyId: string, shotId: string, { apiKeyId, idempotencyKey, productionId }: Options): Promise<{ story: StoryRecord; takeId: string; jobId: string }> {
        const { catalog, jobs } = this.deps;
        const story = await this.get(user.id, storyId);
        const shot = story.scenes.flatMap((scene) => scene.shots).find((entry) => entry.id === shotId);
        if (!shot) throw new ApiError("NOT_FOUND");
        const text = shotVoiceLine(shot);
        if (!text) throw new ApiError("VALIDATION_FAILED", { shotId: ["no_line"] });
        const model = catalog.get(storySpeechModel(catalog.publicEntries())?.id ?? "");
        if (!model?.enabled || model.kind !== "audio") throw new ApiError("MODEL_UNAVAILABLE");
        const { job, takeId } = await jobs.create(user, { kind: "audio", modelId: model.id, text, voice: shotVoice(story, shot), language: story.contentLocale }, {
            apiKeyId, idempotencyKey, productionId, storyTake: { storyId, target: "voice", targetId: shot.id },
        });
        return { story: await this.get(user.id, storyId), takeId: takeId!, jobId: job.id };
    }

    /**
     * Starts a shot's clip: a video job (charged like any other) that animates the shot from its keyframe, following its
     * description and camera, at the shot's length snapped to the model's, recorded atomically as one of the shot's clip takes.
     */
    async generateClip(user: UserRow, storyId: string, shotId: string, input: unknown, { apiKeyId, idempotencyKey, productionId }: Options): Promise<{ story: StoryRecord; takeId: string; jobId: string; notContinued?: true }> {
        const { catalog, jobs } = this.deps;
        const request = storyClipRequestSchema.parse(input);
        const story = await this.get(user.id, storyId);
        const scene = story.scenes.find((entry) => entry.shots.some((shot) => shot.id === shotId));
        const shot = scene?.shots.find((entry) => entry.id === shotId);
        if (!scene || !shot) throw new ApiError("NOT_FOUND");
        const model = catalog.get(request.modelId ?? storyVideoModel(catalog.publicEntries())?.id ?? "");
        if (!model?.enabled || model.kind !== "video" || !model.capabilities.includes("image_to_video_first")) throw new ApiError("MODEL_UNAVAILABLE");
        const continued = await this.continueFrame(user, story, shot);
        const firstFrame = continued ?? shot.keyframeAssetId;
        if (!firstFrame) throw new ApiError("VALIDATION_FAILED", { shotId: ["no_keyframe"] });
        const { job, takeId } = await jobs.create(user, {
            kind: "video", modelId: model.id, prompt: clipPrompt(story, scene, shot, { note: request.note }), firstFrameAssetId: firstFrame,
            aspectRatio: aspectFor(model, story.aspect), durationSec: shotClipSeconds(model, shot), resolution: storyClipResolution(model), generateAudio: false,
        }, { apiKeyId, idempotencyKey, productionId, storyTake: { storyId, target: "clip", targetId: shot.id } });
        return { story: await this.get(user.id, storyId), takeId: takeId!, jobId: job.id, ...(shot.transition === "continue" && !continued ? { notContinued: true as const } : {}) };
    }

    /**
     * Starts a server-driven background batch (missing keyframes, voice lines, or clips — including `continue` chaining).
     * Clients submit once and can safely close or lock their screen while the server paces jobs and sends a push on finish.
     */
    async startBatch(user: UserRow, storyId: string, input: unknown, { apiKeyId }: Options): Promise<{ story: StoryRecord; batch: StoryBatch }> {
        const request = storyBatchRequestSchema.parse(input);
        const { shotIds } = await this.planBatch(user, storyId, input);
        const batch = await this.deps.store.createStoryBatch({
            storyId, userId: user.id, kind: request.kind, modelId: request.modelId, shotIds, notify: request.notify, apiKeyId,
        });
        await this.advanceBatches();
        const refreshed = await this.get(user.id, storyId);
        const current = refreshed.batches.find((item) => item.id === batch.id) ?? storyBatchToContract(batch);
        return { story: refreshed, batch: current };
    }

    /**
     * What a batch would make, without starting it: the shots that still need it, the model, and the credits it would cost
     * (null when a model can't price them). Refused like the batch itself when there is nothing to make or no model for it.
     * `ahead` only asks for the price, so clips count before their keyframes exist and nothing to make costs 0.
     */
    async planBatch(user: UserRow, storyId: string, input: unknown, { ahead = false }: { ahead?: boolean } = {}): Promise<{ shotIds: string[]; modelId?: string; credits: number | null }> {
        const request = storyBatchRequestSchema.parse(input);
        const story = await this.get(user.id, storyId);
        const shots = storyShots(story);
        const byId = new Map(shots.map((shot) => [shot.id, shot]));
        const clippable = clippableShots(shots);
        const eligible = (shot: Shot) => request.kind === "keyframe" ? shotNeedsKeyframe(shot)
            : request.kind === "voice" ? shotNeedsVoice(shot)
                : shotNeedsClip(shot) && (ahead || clippable.has(shot.id));
        // In the story's order, whatever order they were asked for in: some wait for one before them.
        const asked = request.shotIds?.length ? new Set(request.shotIds) : undefined;
        const shotIds = shots.filter((shot) => (!asked || asked.has(shot.id)) && eligible(shot)).map((shot) => shot.id);
        if (!shotIds.length && ahead) return { shotIds, credits: 0 };
        if (!shotIds.length) throw new ApiError("VALIDATION_FAILED", { shotIds: ["empty"] });
        // Verify model availability up front so callers fail fast instead of queueing an impossible batch.
        return { shotIds, ...this.priced(request.kind, shotIds.map((id) => byId.get(id)!), request.modelId) };
    }

    /** What making these shots' takes of one kind costs, on the model asked for or the story's own. */
    private priced(kind: StoryBatch["kind"], shots: Shot[], modelId?: string): { modelId: string; credits: number | null } {
        const { catalog } = this.deps;
        const total = (prices: (number | null)[]) => prices.includes(null) ? null : prices.reduce<number>((sum, price) => sum + price!, 0);
        if (kind === "keyframe") {
            const image = this.imageModel(modelId);
            return { modelId: image.id, credits: total(shots.map(() => image.pricing.unit === "image" ? Math.ceil(image.pricing.credits) : null)) };
        }
        if (kind === "voice") {
            const speech = catalog.get(storySpeechModel(catalog.publicEntries())?.id ?? "");
            if (!speech?.enabled || speech.kind !== "audio") throw new ApiError("MODEL_UNAVAILABLE");
            return { modelId: speech.id, credits: total(shots.map((shot) => speechCredits(speech, shotVoiceLine(shot)))) };
        }
        const video = catalog.get(modelId ?? storyVideoModel(catalog.publicEntries())?.id ?? "");
        if (!video?.enabled || video.kind !== "video" || !video.capabilities.includes("image_to_video_first")) throw new ApiError("MODEL_UNAVAILABLE");
        return { modelId: video.id, credits: total(shots.map((shot) => shotClipCredits(video, shot))) };
    }

    /** What everything a story still misses would cost, by kind: null where no model is on for it, or it has no price. */
    missingCredits(story: StoryRecord): Record<keyof ReturnType<typeof missingShots>, number | null> {
        const missing = missingShots(story);
        const price = (kind: StoryBatch["kind"], shots: Shot[]) => {
            try {
                return shots.length ? this.priced(kind, shots).credits : 0;
            } catch (error) {
                if (error instanceof ApiError) return null;
                throw error;
            }
        };
        return { keyframes: price("keyframe", missing.keyframes), voiceLines: price("voice", missing.voiceLines), clips: price("clip", missing.clips) };
    }

    async cancelBatch(user: UserRow, storyId: string, batchId: string): Promise<{ story: StoryRecord; batch: StoryBatch }> {
        const canceled = await this.deps.store.cancelStoryBatch(user.id, storyId, batchId);
        if (!canceled) throw new ApiError("NOT_FOUND");
        return { story: await this.get(user.id, storyId), batch: storyBatchToContract(canceled) };
    }

    private advancing: Promise<void> | null = null;
    private advanceAgain = false;

    /** Advances every running server-side story batch, serialized so concurrent completions never double-queue shots. */
    advanceBatches(): Promise<void> {
        if (this.advancing) {
            this.advanceAgain = true;
            return this.advancing;
        }
        this.advancing = (async () => {
            do {
                this.advanceAgain = false;
                for await (const batch of this.deps.store.runningStoryBatches()) {
                    await this.advanceBatch(batch).catch((error) => this.deps.log?.error("[stories] batch advance failed", { batchId: batch.id, error }));
                }
            } while (this.advanceAgain);
        })().finally(() => {
            this.advancing = null;
        });
        return this.advancing;
    }

    private async advanceBatch(batch: StoryBatchRow): Promise<void> {
        const { store, push } = this.deps;
        const user = await store.getUser(batch.userId);
        if (!user || user.deletedAt || user.suspendedAt) {
            await store.updateStoryBatch(batch.id, { completedShotIds: batch.completedShotIds, failedShotIds: batch.failedShotIds, status: "canceled" });
            return;
        }
        const story = await store.getStory(batch.userId, batch.storyId);
        // A key or app the user has disconnected starts nothing more (what it already started finishes).
        if (!story || (batch.apiKeyId && !(await store.apiKeyUsage(batch.apiKeyId, batch.userId)))) {
            await store.updateStoryBatch(batch.id, { completedShotIds: batch.completedShotIds, failedShotIds: batch.failedShotIds, status: "canceled" });
            return;
        }
        const shots = storyShots(story);
        const byId = new Map(shots.map((shot) => [shot.id, shot]));
        const done = new Set(batch.completedShotIds);
        const failed = new Set(batch.failedShotIds);
        const batchStartMs = Date.parse(batch.createdAt);
        const takesOf = (shot: Shot) => batch.kind === "keyframe" ? shot.takes : batch.kind === "voice" ? shot.voiceTakes : shot.clipTakes;
        const isDone = (shot: Shot) => batch.kind === "keyframe" ? Boolean(shot.keyframeAssetId) : batch.kind === "voice" ? Boolean(shot.voiceAssetId) : Boolean(shot.clipAssetId);

        let runningCount = 0;
        const pending: Shot[] = [];
        for (const shotId of batch.shotIds) {
            if (done.has(shotId) || failed.has(shotId)) continue;
            const shot = byId.get(shotId);
            if (!shot || isDone(shot)) {
                done.add(shotId);
                continue;
            }
            const takes = takesOf(shot);
            if (takes.some(takeIsRunning)) {
                runningCount++;
                continue;
            }
            const recentFailure = takes.find((take) => (take.status === "failed" || take.status === "canceled") && Boolean(take.createdAt) && Date.parse(take.createdAt!) >= batchStartMs - 1000);
            if (recentFailure) {
                failed.add(shotId);
                continue;
            }
            pending.push(shot);
        }

        let fatalError: StoryBatchRow["errorCode"];
        for (const shot of pending) {
            if (batch.kind === "clip" && shot.transition === "continue") {
                const prev = continuesFrom(shots, shot);
                // Wait while the clip before is being made or still to come. Once it failed (or was deleted), this shot starts
                // from its own keyframe, and generateClip refuses it if it has none.
                const toCome = prev && batch.shotIds.includes(prev.id) && !done.has(prev.id) && !failed.has(prev.id);
                if (prev && !prev.clipAssetId && (toCome || shotClipRunning(prev))) continue;
            }
            // The rest of a scene is drawn after its main picture, which they follow.
            if (batch.kind === "keyframe" && pictureToWaitFor(story.scenes.find((scene) => scene.shots.some((entry) => entry.id === shot.id))!, shot,
                (entry) => entry.takes.some(takeIsRunning) ? "coming" : hasPicture(entry) ? "there" : failed.has(entry.id) ? "failed" : batch.shotIds.includes(entry.id) ? "coming" : undefined)) continue;
            // Names the state this start was decided on: two servers at it at once (a deploy) make one job, while a shot
            // that got a take meanwhile may still get another.
            const options: Options = { locale: user.locale, apiKeyId: batch.apiKeyId, idempotencyKey: `${batch.id}:${shot.id}:${takesOf(shot)[0]?.id ?? "first"}` };
            try {
                if (batch.kind === "keyframe") {
                    await this.generateKeyframe(user, story.id, shot.id, { modelId: batch.modelId }, options);
                } else if (batch.kind === "voice") {
                    await this.generateVoiceLine(user, story.id, shot.id, options);
                } else {
                    await this.generateClip(user, story.id, shot.id, { modelId: batch.modelId }, options);
                }
                runningCount++;
            } catch (error) {
                if (error instanceof ApiError) {
                    if (error.code === "RATE_LIMITED") break; // user concurrency slots full; wait for a running job to finish
                    // Another server started this shot from a slightly different story: its take shows on the next pass.
                    if (error.code === "IDEMPOTENCY_KEY_REUSED") {
                        runningCount++;
                        continue;
                    }
                    if (error.code === "INSUFFICIENT_CREDITS" || error.code === "MODEL_UNAVAILABLE" || error.code === "ACCOUNT_SUSPENDED" || error.code === "API_KEY_LIMIT_REACHED") {
                        fatalError = error.code;
                        break;
                    }
                    // Isolated per-shot failure (e.g. MODERATION_BLOCKED, VALIDATION_FAILED): skip this shot and keep going.
                    failed.add(shot.id);
                    continue;
                }
                failed.add(shot.id);
            }
        }

        const remaining = batch.shotIds.filter((id) => !done.has(id) && !failed.has(id)).length;
        const finished = fatalError !== undefined || (remaining === 0 && runningCount === 0);
        const status: StoryBatchRow["status"] = fatalError ? "failed" : finished ? (done.size === 0 && failed.size > 0 ? "failed" : "completed") : "running";
        const updated = await store.updateStoryBatch(batch.id, {
            completedShotIds: [...done],
            failedShotIds: [...failed],
            status,
            errorCode: fatalError,
        });
        if (updated && finished && batch.notify && push) {
            void push.storyBatchFinished({
                userId: batch.userId,
                storyId: story.id,
                batchId: batch.id,
                title: story.title || story.idea,
                done: done.size,
                total: batch.shotIds.length,
                failed: failed.size,
            });
        }
    }

    /**
     * A "continue" shot picks up exactly where the shot before it ends: once that shot has a clip, its last frame becomes
     * this shot's keyframe (picked, so the animatic shows it too) and the start of its clip. Null for other shots, while
     * the shot before has no clip, or without FFmpeg: the shot's own keyframe is used.
     */
    private async continueFrame(user: UserRow, story: StoryRecord, shot: Shot): Promise<string | null> {
        if (shot.transition !== "continue") return null;
        const shots = storyShots(story);
        const previous = shots[shots.findIndex((entry) => entry.id === shot.id) - 1];
        if (!previous?.clipAssetId) return null;
        const frame = await this.deps.jobs.lastFrame(user.id, previous.clipAssetId);
        if (!frame) return null;
        if (frame.id !== shot.keyframeAssetId) {
            await this.write({ userId: user.id, storyId: story.id, version: story.version, shotPick: { shotId: shot.id, keyframeAssetId: frame.id } });
        }
        return frame.id;
    }

    /**
     * Starts the animatic: a render (animaticPlan) of every keyframe held for its shot with a slow zoom, its voice line
     * over it and captioned, priced like any render. Recorded as the story's animatic take; the video lands in the Library,
     * or stays with the user's web app when that makes it (`renderOn`, see JobService.createRender).
     */
    async renderAnimatic(user: UserRow, storyId: string, input: unknown, options: Options): Promise<{ story: StoryRecord; takeId: string; jobId: string }> {
        const { resolution, ...how } = storyAnimaticRequestSchema.parse(input);
        const story = await this.get(user.id, storyId);
        return this.startRender(user, story, animaticPlan(story, resolution), "animatic", how, options);
    }

    /**
     * Starts the story's render (storyRenderPlan): each shot's clip, or its held keyframe while it has none, with its
     * voice line and captions, priced like any render. Recorded as the story's render take; the video lands where the animatic's does.
     */
    async renderStory(user: UserRow, storyId: string, input: unknown, options: Options): Promise<{ story: StoryRecord; takeId: string; jobId: string }> {
        const { resolution, ...how } = storyRenderRequestSchema.parse(input);
        const story = await this.get(user.id, storyId);
        return this.startRender(user, story, storyRenderPlan(story, resolution), "render", how, options);
    }

    private async startRender(user: UserRow, story: StoryRecord, plan: StoryRenderPlan | null, target: "animatic" | "render",
        { notify = true, renderOn }: { notify?: boolean; renderOn?: RenderPlace }, { apiKeyId, idempotencyKey, productionId }: Options) {
        if (!plan) throw new ApiError("VALIDATION_FAILED", { scenes: ["no_keyframes"] });
        const { job, takeId } = await this.deps.jobs.createRender(user, { ...plan.request, ...(productionId ? { frameMode: "fill" as const } : {}), notify, ...(renderOn ? { renderOn } : {}) }, {
            apiKeyId, idempotencyKey, productionId, storyTake: { storyId: story.id, target, targetId: story.id },
        });
        return { story: await this.get(user.id, story.id), takeId: takeId!, jobId: job.id };
    }

    /**
     * Picks a shot's keyframe (one of the user's images) or clip (one of the user's videos); the apps offer the shot's
     * takes. A new keyframe lets go of a picked clip, which started from the old one. The web Timeline also changes the
     * shot's transition, trims its clip (the clip it has now, or the one picked with it) and leaves it out of the video.
     */
    async updateShot(user: UserRow, storyId: string, shotId: string, input: unknown): Promise<StoryRecord> {
        const { version, keyframeAssetId, clipAssetId, transition, clipTrim, hidden } = shotUpdateRequestSchema.parse(input);
        const story = await this.current(user.id, storyId, version);
        const shot = storyShots(story).find((item) => item.id === shotId);
        if (!shot) throw new ApiError("NOT_FOUND");
        if (keyframeAssetId) await this.checkAssets(user.id, [keyframeAssetId], "keyframeAssetId", "image");
        if (clipAssetId) await this.checkAssets(user.id, [clipAssetId], "clipAssetId", "video");
        let trim: { assetId: string; startSec: number; endSec: number } | null | undefined;
        if (clipTrim) {
            // A new keyframe lets go of the clip, so a trim goes with a clip picked in the same request or the one it has.
            const assetId = clipAssetId ?? (keyframeAssetId && keyframeAssetId !== shot.keyframeAssetId ? undefined : shot.clipAssetId);
            if (!assetId) throw new ApiError("VALIDATION_FAILED", { clipTrim: ["no_clip"] });
            const length = assetId === shot.clipAssetId ? shot.clipSec : (await this.deps.store.assetsByIds(user.id, [assetId]))[0]?.durationSec;
            const endSec = length ? Math.min(clipTrim.endSec, length) : clipTrim.endSec;
            if (endSec - clipTrim.startSec < MIN_TRIM_SEC - 1e-9) throw new ApiError("VALIDATION_FAILED", { clipTrim: ["past_end"] });
            trim = { assetId, startSec: clipTrim.startSec, endSec };
        } else if (clipTrim === null) trim = null;
        return this.write({ userId: user.id, storyId, version, shotPick: { shotId, keyframeAssetId, clipAssetId, transition, clipTrim: trim, hidden } });
    }

    /**
     * Plays one of the user's videos in a shot, or part of it: how an agent puts a clip it made with code in a story. It
     * names no version, since it changes nothing but this shot's clip.
     */
    async useClip(user: UserRow, storyId: string, shotId: string, input: unknown): Promise<StoryRecord> {
        const { assetId, startSec = 0, endSec } = useStoryClipRequestSchema.parse(input);
        const [asset] = await this.deps.store.assetsByIds(user.id, [assetId]);
        await this.deps.formats?.refuseOthersVideo(user.id, assetId);
        const clipTrim = startSec > 0 || endSec !== undefined ? { startSec, endSec: endSec ?? asset?.durationSec ?? startSec + MIN_TRIM_SEC } : null;
        return this.edit(user.id, storyId, ({ version }) => this.updateShot(user, storyId, shotId, { version, clipAssetId: assetId, clipTrim }));
    }

    /** Makes a change that names no version (an agent's) on the story as it is now, again if someone else changed it in between. */
    async edit(userId: string, storyId: string, change: (story: StoryRecord) => Promise<StoryRecord>): Promise<StoryRecord> {
        for (let attempt = 0; ; attempt++) {
            const story = await this.get(userId, storyId);
            try {
                return await change(story);
            } catch (error) {
                // Someone changed the story in between: look again.
                if (!(error instanceof ApiError) || error.code !== "STORY_CHANGED" || attempt >= 2) throw error;
            }
        }
    }

    /** The image model a sheet or keyframe uses: the one asked for, else storyImageModel's choice. */
    private imageModel(modelId: string | undefined) {
        const { catalog } = this.deps;
        const model = catalog.get(modelId ?? storyImageModel(catalog.publicEntries())?.id ?? "");
        if (!model?.enabled || model.kind !== "image") throw new ApiError("MODEL_UNAVAILABLE");
        return model;
    }

    async delete(userId: string, storyId: string): Promise<void> {
        if (!(await this.deps.store.deleteStory(userId, storyId))) throw new ApiError("NOT_FOUND");
    }

    /**
     * Has the text model write the outline: logline, cast and scenes (without shots). It replaces the scenes and
     * their shots, keeps a cast the story already has, and fills the title and logline only if they are empty.
     */
    async draftScript(user: UserRow, storyId: string, input: unknown, { apiKeyId }: Options): Promise<{ story: StoryRecord; credits: number }> {
        const { version } = storyScriptDraftRequestSchema.parse(input);
        const story = await this.current(user.id, storyId, version);
        const draft = await this.outline(user, story, apiKeyId);
        const updated = await this.write({
            userId: user.id, storyId, version,
            fields: {
                title: story.title || draft.title,
                logline: story.logline || draft.logline,
                cast: story.cast.length ? story.cast : draft.newCast.map((character) => ({ ...character, refAssetIds: [] })),
                locations: [...story.locations, ...draft.newLocations.map((location) => ({ ...location, refAssetIds: [] }))],
                step: story.step === "idea" ? "script" : story.step,
            },
            scenes: draft.scenes.map((scene) => ({ ...scene, shots: [] })),
        });
        return { story: updated, credits: draft.credits };
    }

    /** The outline for a story the client keeps (the web app's): nothing is saved here. */
    async draftOutlineFor(user: UserRow, input: unknown, { apiKeyId, charged }: Options): Promise<StoryOutlineDraft> {
        const { story } = storyOutlineDraftRequestSchema.parse(input);
        return this.outline(user, story, apiKeyId, charged);
    }

    /** Has the text model write (or rewrite) one scene's shots, optionally following the user's note. */
    async draftSceneShots(user: UserRow, storyId: string, sceneId: string, input: unknown, { apiKeyId }: Options): Promise<{ story: StoryRecord; credits: number }> {
        const { version, note, videoModelId } = sceneShotsDraftRequestSchema.parse(input);
        const story = await this.current(user.id, storyId, version);
        const { shots, credits } = await this.sceneShots(user, story, sceneId, { note, videoModelId, apiKeyId });
        const updated = await this.write({ userId: user.id, storyId, version, sceneShots: { sceneId, shots } });
        return { story: updated, credits };
    }

    /** One scene's shots for a story the client keeps: nothing is saved here. */
    async draftShotsFor(user: UserRow, input: unknown, { apiKeyId, charged }: Options): Promise<StoryShotsDraft> {
        const { story, sceneId, note, videoModelId } = storyShotsDraftRequestSchema.parse(input);
        return this.sceneShots(user, story, sceneId, { note, videoModelId, apiKeyId, charged });
    }

    /**
     * The drafted outline, with new ids: the title and logline, a cast (when the story has none), the places it adds
     * to the story's own (matched by name) and the scenes, which name their place by id.
     */
    private async outline(user: UserRow, story: DraftSource, apiKeyId: string | undefined, charged?: Options["charged"]): Promise<StoryOutlineDraft> {
        await this.requireDraftCredits(user.id);
        await this.moderate(user.id, apiKeyId, [story.idea, story.logline]);
        const { value: draft, credits } = await this.ask(user, {
            system: scriptPrompt(story), userText: story.idea, maxTokens: 4000, apiKeyId, charged,
            parse: (reply) => parseScript(reply, story.targetSec), mock: () => mockScript(story),
        });
        await this.moderate(user.id, apiKeyId, [
            draft.title, draft.logline, ...draft.cast.flatMap((character) => [character.name, character.description]),
            ...draft.locations.flatMap((location) => [location.name, location.description]), ...draft.scenes.flatMap((scene) => [scene.title, scene.summary]),
        ]);
        return buildOutlineDraft(story, draft, credits);
    }

    /** One scene's drafted shots, with new ids, their lengths snapped to the video model's (or common ones). */
    private async sceneShots(user: UserRow, story: DraftSource, sceneId: string, { note, videoModelId, apiKeyId, charged }: { note?: string; videoModelId?: string; apiKeyId?: string; charged?: Options["charged"] }): Promise<StoryShotsDraft> {
        const { catalog } = this.deps;
        const scene = story.scenes.find((item) => item.id === sceneId);
        if (!scene) throw new ApiError("NOT_FOUND");
        const video = videoModelId ? catalog.get(videoModelId) : undefined;
        if (videoModelId && (!video?.enabled || video.kind !== "video")) throw new ApiError("VALIDATION_FAILED", { videoModelId: ["not_found"] });
        const durations = video?.durationsSec?.length ? video.durationsSec : FALLBACK_CLIP_SECONDS;
        await this.requireDraftCredits(user.id);
        await this.moderate(user.id, apiKeyId, [scene.title, scene.summary, note ?? ""]);
        const { value: shots, credits } = await this.ask(user, {
            system: shotsPrompt(story, scene, durations, note), userText: `${scene.title}\n${scene.summary}`, maxTokens: 6000, apiKeyId, charged,
            parse: (reply) => parseShots(reply, durations, story.cast), mock: () => mockShots(story, scene, durations),
        });
        await this.moderate(user.id, apiKeyId, shots.flatMap((shot) => [shot.description, shot.camera, shot.dialogue ?? "", shot.voiceover ?? ""]));
        return { shots: shots.map((shot) => ({ ...shot, id: newId("sh") })), credits };
    }

    /**
     * A shot the safety check refused, described again without what it may have refused. It changes what the picture shows,
     * not only how it is said, and the new picture is checked like any other.
     */
    async harmlessShot(user: UserRow, story: StoryRecord, shot: Shot, { apiKeyId, productionId }: Options): Promise<string> {
        const { value } = await this.ask(user, {
            system: [
                "A shot of a video was refused by a safety check. Describe a different, harmless picture that keeps the video's story going.",
                "Leave out everything that could be the reason: violence, weapons, blood, injuries, nudity or sexual content, drugs, hate, real people, children in danger, brands and logos. Don't hint at them or paraphrase them; show something else instead.",
                `One or two sentences: who, doing what, where, the light. Write in the language of the shot. Reply with JSON only: {"description": string}.`,
                `The video: ${story.logline || story.idea}`,
            ].join("\n"),
            userText: shot.description, maxTokens: 400, apiKeyId, productionId,
            parse: (reply) => { try { return cut((JSON.parse(reply) as { description?: unknown }).description, 1000) || null; } catch { return null; } },
            mock: () => shot.description.replace(/mock:\w+/g, "").trim() || "A quiet landscape in soft light",
        });
        return value;
    }

    /** The story, if it is still at the version the client read (checked before spending anything on it). */
    private async current(userId: string, storyId: string, version: number): Promise<StoryRecord> {
        const story = await this.get(userId, storyId);
        if (story.version !== version) throw new ApiError("STORY_CHANGED");
        return story;
    }

    private async write(write: StoryWrite): Promise<StoryRecord> {
        const result = await this.deps.store.writeStory(write);
        if (!result.ok) throw new ApiError(result.reason === "conflict" ? "STORY_CHANGED" : "NOT_FOUND");
        return result.story;
    }

    private async checkLocationImages(userId: string, locations: LocationInput[] | undefined) {
        for (const [index, location] of (locations ?? []).entries()) await this.checkImages(userId, location.refAssetIds, `locations.${index}.refAssetIds`);
    }

    /** Reference images must be the user's own images. */
    private async checkImages(userId: string, ids: string[], field: string) {
        return this.checkAssets(userId, ids, field, "image");
    }

    /** A story's music must be the user's own audio file, and its logo their own image. */
    private async checkStyleFiles(userId: string, style: { musicAssetId?: string; logoAssetId?: string } | undefined) {
        if (style?.musicAssetId) await this.checkAssets(userId, [style.musicAssetId], "style.musicAssetId", "audio");
        if (style?.logoAssetId) await this.checkImages(userId, [style.logoAssetId], "style.logoAssetId");
    }

    private async checkAssets(userId: string, ids: string[], field: string, kind: "image" | "video" | "audio") {
        if (!ids.length) return;
        const found = await this.deps.store.assetsByIds(userId, ids);
        if (ids.some((id) => !found.some((asset) => asset.id === id && asset.kind === kind))) throw new ApiError("VALIDATION_FAILED", { [field]: ["not_found"] });
    }

    private async requireDraftCredits(userId: string) {
        const { catalog, store } = this.deps;
        const model = catalog.get(DRAFT_MODEL);
        const provider = model?.enabled ? catalog.chat(model.provider) : undefined;
        if (!model || !provider) throw new ApiError("MODEL_UNAVAILABLE");
        if (provider.mode === "mock") return;
        if ((await store.balance(userId)).available <= 0) throw new ApiError("INSUFFICIENT_CREDITS");
    }

    private async moderate(userId: string, apiKeyId: string | undefined, texts: string[]) {
        const written = texts.filter(Boolean).join("\n");
        if (written && !(await this.deps.moderator.checkPrompt(written, userId, apiKeyId)).allowed) throw new ApiError("MODERATION_BLOCKED");
    }

    /**
     * One small text around a video (contracts video-writer.ts), for the user in their own app: checked before and after like any script.
     * `pictures` go along where the model reads them; one that doesn't is asked again without.
     */
    async written<T>(user: UserRow, request: WriterRequest, { parse, mock, said, pictures = [] }: {
        parse: (reply: string) => T | null; mock: () => T; /** What of the answer people will read or hear. */ said: (value: T) => (string | undefined)[]; pictures?: string[];
    }): Promise<{ value: T; credits: number }> {
        await this.requireDraftCredits(user.id);
        await this.moderate(user.id, undefined, [request.userText]);
        let credits = 0;
        const charged = (more: number) => { credits += more; };
        const answer = await this.ask(user, { ...request, parse, mock, charged, pictures }).catch((error: unknown) => {
            if (!pictures.length || !(error instanceof ApiError) || (error.code !== "PROVIDER_FAILED" && error.code !== "VALIDATION_FAILED")) throw error;
            return this.ask(user, { ...request, parse, mock, charged });
        });
        await this.moderate(user.id, undefined, said(answer.value).map((text) => text ?? ""));
        return { value: answer.value, credits };
    }

    /** One JSON request to the drafting model, charged by tokens; the mock provider answers for free. */
    private async ask<T>(user: UserRow, { system, userText, maxTokens, apiKeyId, productionId, charged, parse, mock, pictures = [] }: {
        system: string; userText: string; maxTokens: number; pictures?: string[]; apiKeyId?: string; productionId?: string; charged?: Options["charged"]; parse: (reply: string) => T | null; mock: () => T;
    }): Promise<{ value: T; credits: number }> {
        const { catalog, text } = this.deps;
        const model = catalog.get(DRAFT_MODEL);
        const provider = model?.enabled ? catalog.chat(model.provider) : undefined;
        if (!model || !provider) throw new ApiError("MODEL_UNAVAILABLE");
        if (provider.mode === "mock") return { value: mock(), credits: 0 };
        const chat = await text.prepare(user, {
            model: DRAFT_MODEL,
            messages: [{ role: "system", content: system }, {
                role: "user", content: pictures.length ? [{ type: "text", text: userText }, ...pictures.map((url) => ({ type: "image_url", image_url: { url } }))] : userText,
            }],
            response_format: { type: "json_object" },
            max_tokens: maxTokens,
        }, { apiKeyId, productionId });
        const completion = await text.complete(chat);
        const usage = chatUsage(completion);
        const credits = usage ? textCredits(model, usage) ?? 0 : 0;
        charged?.(credits);
        const choice = (completion.choices as { message?: { content?: unknown } }[] | undefined)?.[0];
        const value = parse(typeof choice?.message?.content === "string" ? choice.message.content : "");
        if (value === null) throw new ApiError("PROVIDER_FAILED");
        return { value, credits };
    }
}
