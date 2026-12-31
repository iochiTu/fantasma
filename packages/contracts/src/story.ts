import { z } from "zod";
import { assetSchema } from "./assets";
import { BRAND_LIMITS } from "./brand";
import { DEFAULT_SPEECH_VOICE, SPEECH_VOICES, aspectRatioSchema, speechVoiceSchema, videoClipCredits, type ModelCatalogEntry, type SpeechVoice } from "./catalog";
import { apiErrorCodeSchema } from "./errors";
import { generationStatusSchema } from "./generation";
import { RENDER_LIMITS, captionStyleSchema, crossfadeSec, renderCredits, renderPlaceSchema, serverRenderCredits, type RenderRequestInput } from "./render";
import { snapDuration } from "./shorts";

/**
 * Story pipeline data (PLAN.md §5). These rows are owned by the server: background jobs update takes
 * while people edit, so they live in Postgres, and canvas documents only reference their ids.
 *
 * The script is drafted in two steps, so each text-model call stays small even for a ten-minute story:
 * POST /v1/stories/:id/script/draft writes the logline, cast and scenes (title, summary, length), and
 * POST /v1/stories/:id/scenes/:sceneId/shots/draft writes one scene's shots. Every change names the story's
 * `version`; a stale one gets STORY_CHANGED (409), so two devices can't overwrite each other's edits.
 */

export const storyFormatSchema = z.enum(["long", "short"]);
export const STORY_STEPS = ["idea", "script", "cast", "storyboard", "export"] as const;
export const storyStepSchema = z.enum(STORY_STEPS);
export const SHOT_TRANSITIONS = ["cut", "continue", "crossfade"] as const;
export const shotTransitionSchema = z.enum(SHOT_TRANSITIONS);
export type ShotTransition = z.infer<typeof shotTransitionSchema>;

export const STORY_LIMITS = {
    ideaChars: 2000,
    titleChars: 120,
    loglineChars: 500,
    /** Short enough for an ad. */
    minTargetSec: 5,
    maxTargetSec: 1200,
    maxScenes: 30,
    maxShotsPerScene: 24,
    maxShots: 300,
    maxCast: 12,
    maxLocations: 20,
    maxRefAssets: 8,
    noteChars: 500,
} as const;
/** Target lengths offered for a story, in seconds (1, 3, 5, 10 and 20 minutes). */
export const STORY_TARGETS_SEC = [60, 180, 300, 600, 1200] as const;

const text = (max: number) => z.string().trim().max(max);

/**
 * One generated try at something: a reference sheet for a character or a location (the Cast & Look step), a shot's
 * keyframe, voice line or clip, the story's animatic, or its render. It is a generation job
 * (or a render); its status, file and price are the job's.
 */
export const takeSchema = z.object({
    id: z.string(),
    kind: z.enum(["image", "video", "audio"]),
    assetId: z.string().optional(),
    modelId: z.string(),
    prompt: z.string(),
    seed: z.number().int().optional(),
    voice: z.string().optional(),
    status: generationStatusSchema,
    credits: z.number().int().nonnegative(),
    /**
     * Set on a finished animatic or render that the user's own web app made for an agent: the video is in that browser's
     * Library only, so there is no `assetId`.
     */
    renderedOn: z.literal("device").optional(),
    /**
     * For a sheet: its image is one of the character's or location's reference images. For a keyframe, voice line or
     * clip: it is the shot's keyframe, voice line or clip.
     */
    selected: z.boolean(),
    createdAt: z.string().optional(),
});
export type Take = z.infer<typeof takeSchema>;

/** The shortest part of a clip a trim may keep. */
export const MIN_TRIM_SEC = 0.5;

/** Where a shot's clip starts and stops playing, in seconds of the clip. */
export const clipTrimSchema = z.object({
    startSec: z.number().finite().min(0).max(60),
    endSec: z.number().finite().positive().max(60),
}).refine((trim) => trim.endSec - trim.startSec >= MIN_TRIM_SEC - 1e-9, { message: "too_short", path: ["endSec"] });
export type ClipTrim = z.infer<typeof clipTrimSchema>;
export const shotSchema = z.object({
    id: z.string(),
    order: z.number().int().nonnegative(),
    /** What the shot shows, in the story's content language. Keyframe and clip prompts are built from it. */
    description: z.string(),
    camera: z.string().default(""),
    durationSec: z.number().positive().max(30),
    /** Ids from the story's cast. */
    characterIds: z.array(z.string()).default([]),
    dialogue: z.string().optional(),
    voiceover: z.string().optional(),
    transition: shotTransitionSchema.default("cut"),
    /**
     * The still the shot's clip starts from: the keyframe picked (PATCH /v1/stories/:id/shots/:shotId), else the newest
     * keyframe made for it. None until one is made.
     */
    keyframeAssetId: z.string().optional(),
    /** Keyframes made for it, newest first (read only: POST /v1/stories/:id/shots/:shotId/keyframes adds one). */
    takes: z.array(takeSchema).default([]),
    /**
     * Its voice line (shotVoiceLine) read aloud: the newest finished voice take that reads the line as it is now, in the
     * story's voice now. None when the shot has no line, or the line or voice changed since.
     */
    voiceAssetId: z.string().optional(),
    /** How long that voice line lasts, in seconds, when known. */
    voiceSec: z.number().positive().optional(),
    /** Voice lines made for it, newest first (read only: POST /v1/stories/:id/shots/:shotId/voice adds one). */
    voiceTakes: z.array(takeSchema).default([]),
    /**
     * Its video clip: the clip picked (PATCH /v1/stories/:id/shots/:shotId), else the newest finished clip that starts
     * from the shot's keyframe as it is now. None until one is made, or after another keyframe is picked.
     */
    clipAssetId: z.string().optional(),
    /** How long that clip lasts, in seconds, when known. */
    clipSec: z.number().positive().optional(),
    /** Clips made for it, newest first (read only: POST /v1/stories/:id/shots/:shotId/clip adds one). */
    clipTakes: z.array(takeSchema).default([]),
    /** The part of its clip that plays (the Timeline's trim). Set for the clip it has now; gone once it has another. */
    clipTrim: clipTrimSchema.optional(),
    /** Left out of the animatic and the render (the Timeline's "Leave out"). */
    hidden: z.boolean().optional(),
});
export type Shot = z.infer<typeof shotSchema>;

export const sceneSchema = z.object({
    id: z.string(),
    order: z.number().int().nonnegative(),
    title: z.string(),
    summary: z.string().default(""),
    /** The length the script planned for the scene; its shots' lengths add up to roughly this. */
    targetSec: z.number().positive().optional(),
    /** Where the scene happens: an id from the story's locations. Scenes sharing one look the same. */
    locationId: z.string().optional(),
    shots: z.array(shotSchema),
});
export type Scene = z.infer<typeof sceneSchema>;

export const characterSchema = z.object({
    id: z.string(),
    name: z.string().min(1),
    /** What the character looks like, for reference sheets and every keyframe they appear in. */
    description: z.string(),
    voiceId: z.string().optional(),
    refAssetIds: z.array(z.string()).default([]),
    /** Approved in Cast & Look: the apps stop changing its look and no more sheets are made until it is unlocked. */
    locked: z.boolean().default(false),
    /** Reference sheets generated for it, newest first (read only: POST /v1/stories/:id/sheets adds one). */
    takes: z.array(takeSchema).default([]),
});
export type Character = z.infer<typeof characterSchema>;
/** A character as the server writes it: `locked` and `takes` may be left out (takes are never stored with it). */
export type CharacterFields = z.input<typeof characterSchema>;

/**
 * A place scenes happen in (the "background" in the apps). Its look and reference images keep every shot there
 * consistent; a scene moves somewhere else by picking another location.
 */
export const locationSchema = z.object({
    id: z.string(),
    name: z.string().min(1),
    /** What the place looks like: setting, era, time of day, key objects, colors. */
    description: z.string(),
    refAssetIds: z.array(z.string()).default([]),
    locked: z.boolean().default(false),
    takes: z.array(takeSchema).default([]),
});
export type Location = z.infer<typeof locationSchema>;
export type LocationFields = z.input<typeof locationSchema>;

export const styleBibleSchema = z.object({
    preset: text(40).default("cinematic"),
    palette: text(300).default(""),
    lighting: text(300).default(""),
    lens: text(300).default(""),
    negative: text(300).default(""),
    refAssetIds: z.array(z.string()).max(STORY_LIMITS.maxRefAssets).default([]),
    /** The voice the story's lines are read in (storyVoice: DEFAULT_SPEECH_VOICE until picked). */
    voice: speechVoiceSchema.optional(),
    /** Music under the whole story (the user's own audio file), turned down while a voice line plays. None: no music. */
    musicAssetId: z.string().optional(),
    /** How loud the music plays between voice lines, 0–1 (STORY_MUSIC_VOLUME until set on the Timeline). */
    musicVolume: z.number().finite().min(0).max(1).optional(),
    /** false: the animatic and the render have no captions (they do until turned off on the Timeline). */
    captions: z.boolean().optional(),
    /** Optional typography and word-animation styling for burned-in captions. */
    captionStyle: captionStyleSchema.optional(),
    /** The user's handle and logo, small in the corner of the animatic and the render (brand.ts). */
    watermark: z.string().trim().max(BRAND_LIMITS.handleChars).optional(),
    logoAssetId: z.string().max(100).optional(),
});
export type StyleBible = z.infer<typeof styleBibleSchema>;

export const STORY_BATCH_KINDS = ["keyframe", "voice", "clip"] as const;
export const storyBatchKindSchema = z.enum(STORY_BATCH_KINDS);
export type StoryBatchKind = z.infer<typeof storyBatchKindSchema>;
export const storyBatchStatusSchema = z.enum(["running", "completed", "canceled", "failed"]);
export type StoryBatchStatus = z.infer<typeof storyBatchStatusSchema>;

export const storyBatchSchema = z.object({
    id: z.string(),
    kind: storyBatchKindSchema,
    modelId: z.string().optional(),
    total: z.number().int().nonnegative(),
    done: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    pending: z.number().int().nonnegative(),
    status: storyBatchStatusSchema,
    errorCode: apiErrorCodeSchema.optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
});
export type StoryBatch = z.infer<typeof storyBatchSchema>;

export const storyBatchRequestSchema = z.object({
    kind: storyBatchKindSchema,
    shotIds: z.array(z.string().min(1).max(100)).max(STORY_LIMITS.maxShots).optional(),
    modelId: z.string().min(1).optional(),
    notify: z.boolean().default(true),
});
export type StoryBatchRequestInput = z.input<typeof storyBatchRequestSchema>;

export const storySchema = z.object({
    id: z.string(),
    /** The web canvas project the story belongs to, if any. */
    projectId: z.string().nullable().default(null),
    /** Empty until the user names it or the script draft does; show the idea instead. */
    title: z.string(),
    /** The user's idea, as they wrote it. */
    idea: z.string().default(""),
    format: storyFormatSchema,
    aspect: aspectRatioSchema,
    targetSec: z.number().positive(),
    /** Language the script and voiceover are written in; can differ from the UI language. */
    contentLocale: z.string().min(2),
    logline: z.string().default(""),
    step: storyStepSchema.default("idea"),
    style: styleBibleSchema,
    cast: z.array(characterSchema).default([]),
    locations: z.array(locationSchema).default([]),
    scenes: z.array(sceneSchema).default([]),
    /** The newest animatic render (read only: POST /v1/stories/:id/animatic makes one); its asset is the video. */
    animatic: takeSchema.optional(),
    /** The newest render of the whole story from its clips (read only: POST /v1/stories/:id/render makes one). */
    render: takeSchema.optional(),
    /** Server-orchestrated background batches (active and recently finished) so clients can disconnect safely. */
    batches: z.array(storyBatchSchema).default([]),
    /** Credits every finished take of the story has cost so far: sheets, keyframes, voice lines, clips and renders (read only). */
    spentCredits: z.number().int().nonnegative().default(0),
});
export type Story = z.infer<typeof storySchema>;

/** A story as the API returns it: with the version the next change must name and optional embedded signed assets. */
export const storyRecordSchema = storySchema.extend({
    version: z.number().int().positive(),
    createdAt: z.string(),
    updatedAt: z.string(),
    /** Embedded asset metadata (signed URLs & thumbnails) for assets referenced by this story, eliminating N+1 fetches. */
    assets: z.record(assetSchema).optional(),
});
export type StoryRecord = z.infer<typeof storyRecordSchema>;

export function storyShots(story: Pick<Story, "scenes">): Shot[] {
    return [...story.scenes].sort((a, b) => a.order - b.order).flatMap((scene) => [...scene.shots].sort((a, b) => a.order - b.order));
}

export function storyDurationSec(story: Pick<Story, "scenes">): number {
    return storyShots(story).reduce((sum, shot) => sum + shot.durationSec, 0);
}

// ── Requests ────────────────────────────────────────────────────────────────

const versionField = z.number().int().positive();

/** A character as clients send it: `id` keeps an existing one (and the shots that name it); without it, a new one. */
export const characterInputSchema = z.object({
    id: z.string().optional(),
    name: z.string().trim().min(1).max(60),
    description: text(1000).default(""),
    voiceId: z.string().max(100).optional(),
    refAssetIds: z.array(z.string()).max(STORY_LIMITS.maxRefAssets).default([]),
    /** Left out: an existing character stays as locked as it was. */
    locked: z.boolean().optional(),
});
export type CharacterInput = z.infer<typeof characterInputSchema>;

/**
 * A location as clients send it. An `id` the story has keeps that location; any other id (or none) makes a new one,
 * and scenes sent in the same request may name it by that id until the server gives it a real one.
 */
export const locationInputSchema = z.object({
    id: z.string().max(100).optional(),
    name: z.string().trim().min(1).max(60),
    description: text(1000).default(""),
    refAssetIds: z.array(z.string()).max(STORY_LIMITS.maxRefAssets).default([]),
    locked: z.boolean().optional(),
});
export type LocationInput = z.infer<typeof locationInputSchema>;

/** POST /v1/stories */
export const storyCreateRequestSchema = z.object({
    idea: z.string().trim().min(1).max(STORY_LIMITS.ideaChars),
    title: text(STORY_LIMITS.titleChars).optional(),
    format: storyFormatSchema.default("long"),
    aspect: aspectRatioSchema.default("16:9"),
    targetSec: z.number().int().min(STORY_LIMITS.minTargetSec).max(STORY_LIMITS.maxTargetSec).default(180),
    /** Default: the request's language. */
    contentLocale: z.string().min(2).max(35).optional(),
    style: styleBibleSchema.default({}),
    projectId: z.string().min(1).max(200).optional(),
    /** Optional previous episode story id to inherit cast, locations, aspect ratio, and visual style. */
    previousStoryId: z.string().min(1).max(100).optional(),
});
export type StoryCreateRequest = z.infer<typeof storyCreateRequestSchema>;
export type StoryCreateRequestInput = z.input<typeof storyCreateRequestSchema>;

/** PATCH /v1/stories/:id: the fields to change. `style`, `cast` and `locations` replace the whole style, cast or list. */
export const storyUpdateRequestSchema = z.object({
    version: versionField,
    title: text(STORY_LIMITS.titleChars).optional(),
    idea: z.string().trim().min(1).max(STORY_LIMITS.ideaChars).optional(),
    logline: text(STORY_LIMITS.loglineChars).optional(),
    step: storyStepSchema.optional(),
    aspect: aspectRatioSchema.optional(),
    targetSec: z.number().int().min(STORY_LIMITS.minTargetSec).max(STORY_LIMITS.maxTargetSec).optional(),
    contentLocale: z.string().min(2).max(35).optional(),
    style: styleBibleSchema.optional(),
    cast: z.array(characterInputSchema).max(STORY_LIMITS.maxCast).optional(),
    locations: z.array(locationInputSchema).max(STORY_LIMITS.maxLocations).optional(),
    projectId: z.string().min(1).max(200).nullable().optional(),
});
export type StoryUpdateRequest = z.infer<typeof storyUpdateRequestSchema>;
export type StoryUpdateRequestInput = z.input<typeof storyUpdateRequestSchema>;

/** A shot as clients send it: `id` keeps an existing shot (and, later, its takes). Empty dialogue or voiceover means none. */
export const shotInputSchema = z.object({
    id: z.string().optional(),
    description: z.string().trim().min(1).max(1000),
    camera: text(200).default(""),
    durationSec: z.number().positive().max(30),
    characterIds: z.array(z.string()).max(STORY_LIMITS.maxCast).default([]),
    dialogue: text(1000).optional(),
    voiceover: text(1000).optional(),
    transition: shotTransitionSchema.default("cut"),
});
export type ShotInput = z.infer<typeof shotInputSchema>;

export const sceneInputSchema = z.object({
    id: z.string().optional(),
    title: z.string().trim().min(1).max(STORY_LIMITS.titleChars),
    summary: text(2000).default(""),
    targetSec: z.number().positive().max(STORY_LIMITS.maxTargetSec).optional(),
    /** A location of the story, or one sent in the same request's `locations`; none for no particular place. */
    locationId: z.string().max(100).optional(),
    shots: z.array(shotInputSchema).max(STORY_LIMITS.maxShotsPerScene).default([]),
});
export type SceneInput = z.infer<typeof sceneInputSchema>;

/**
 * PUT /v1/stories/:id/script: the whole script, in order. Scenes and shots left out are deleted. With `cast` or
 * `locations`, the story's cast or locations are replaced too, so a new place and the scenes moving to it (or a
 * character's new reference images) are saved together with the scenes.
 */
export const storyScriptRequestSchema = z.object({
    version: versionField,
    cast: z.array(characterInputSchema).max(STORY_LIMITS.maxCast).optional(),
    locations: z.array(locationInputSchema).max(STORY_LIMITS.maxLocations).optional(),
    scenes: z.array(sceneInputSchema).max(STORY_LIMITS.maxScenes)
        .refine((scenes) => scenes.reduce((sum, scene) => sum + scene.shots.length, 0) <= STORY_LIMITS.maxShots, "too_many_shots"),
});
export type StoryScriptRequest = z.infer<typeof storyScriptRequestSchema>;
export type StoryScriptRequestInput = z.input<typeof storyScriptRequestSchema>;

/**
 * POST /v1/stories/:id/script/draft. Replaces the scenes (and their shots); keeps a cast the story already has and the
 * locations it has (adding any new places the draft needs).
 */
export const storyScriptDraftRequestSchema = z.object({ version: versionField });

/** POST /v1/stories/:id/scenes/:sceneId/shots/draft. Replaces that scene's shots. */
export const sceneShotsDraftRequestSchema = z.object({
    version: versionField,
    /** What to change, in the user's words ("more close-ups", "end on the moon"). */
    note: text(STORY_LIMITS.noteChars).optional(),
    /** The video model the clips will use: shot lengths are snapped to the lengths it can make. */
    videoModelId: z.string().min(1).optional(),
});

export const SHEET_TARGETS = ["character", "location"] as const;

/**
 * POST /v1/stories/:id/sheets: generate a reference sheet for a character (front, side and back views) or a location
 * (an empty establishing view), from its look, its reference images and the story's style. It starts an image job
 * (charged like any) and records it as a take; use the take's image by adding it to `refAssetIds`. It reads the saved
 * story, so it needs no version and doesn't change it.
 */
export const storySheetRequestSchema = z.object({
    target: z.enum(SHEET_TARGETS),
    targetId: z.string().min(1).max(100),
    /** An image model that takes reference images; default: storyImageModel's choice. */
    modelId: z.string().min(1).optional(),
    /** What to change, in the user's words ("red scarf", "at dusk"). */
    note: text(STORY_LIMITS.noteChars).optional(),
});
export type StorySheetRequest = z.infer<typeof storySheetRequestSchema>;
export type StorySheetRequestInput = z.input<typeof storySheetRequestSchema>;

/**
 * POST /v1/stories/:id/shots/:shotId/keyframes: draw the shot's keyframe (its first frame) from its description and
 * camera, the scene's background, the reference images of the characters in it and of the background, and the story's
 * style. Like a sheet it is an image job recorded as a take, needs no version and doesn't change the story. A shot
 * without a picked keyframe uses its newest one, so a batch needs no picking. Each user runs only a few jobs at a time
 * (RATE_LIMITED past that): clients start a batch a few at a time.
 */
export const storyKeyframeRequestSchema = z.object({
    modelId: z.string().min(1).optional(),
    note: text(STORY_LIMITS.noteChars).optional(),
});
export type StoryKeyframeRequestInput = z.input<typeof storyKeyframeRequestSchema>;

/**
 * PATCH /v1/stories/:id/shots/:shotId: pick the shot's keyframe (one of the user's images, usually one of its takes)
 * or its clip (one of the user's videos, usually one of its clip takes).
 */
export const shotUpdateRequestSchema = z.object({
    version: versionField,
    keyframeAssetId: z.string().min(1).max(100).optional(),
    clipAssetId: z.string().min(1).max(100).optional(),
    /** The Timeline: how it follows the shot before. */
    transition: shotTransitionSchema.optional(),
    /** The Timeline: the part of the shot's clip (as it is now) that plays; null plays all of it. */
    clipTrim: clipTrimSchema.nullable().optional(),
    /** The Timeline: leave the shot out of the animatic and the render, or put it back. */
    hidden: z.boolean().optional(),
}).refine((value) => value.keyframeAssetId || value.clipAssetId || value.transition || value.clipTrim !== undefined || value.hidden !== undefined,
    { message: "required", path: ["keyframeAssetId"] });
export type ShotUpdateRequestInput = z.input<typeof shotUpdateRequestSchema>;

/** The image model stories use by default: an enabled one that takes reference images, the quality tier first. */
export function storyImageModel<T extends Pick<ModelCatalogEntry, "enabled" | "capabilities" | "tier">>(models: T[]): T | undefined {
    const usable = models.filter((model) => model.enabled && model.capabilities.includes("image_edit_multi_ref"));
    return usable.find((model) => model.tier === "quality") ?? usable[0];
}

export const takeIsRunning = (take: Pick<Take, "status">) => take.status === "queued" || take.status === "running";

/** Sheets, keyframes, voice lines, clips, an animatic or a render still being made: clients poll the story while there are any. */
export function storyHasRunningTakes(story: Pick<Story, "cast" | "locations" | "scenes"> & { animatic?: Take; render?: Take; batches?: StoryBatch[] }): boolean {
    return [...story.cast, ...story.locations, ...storyShots(story)].some((item) => item.takes.some(takeIsRunning))
        || storyShots(story).some((shot) => shot.voiceTakes.some(takeIsRunning) || shot.clipTakes.some(takeIsRunning))
        || [story.animatic, story.render].some((take) => !!take && takeIsRunning(take))
        || Boolean(story.batches?.some((batch) => batch.status === "running"));
}

// ── Batches: what "Make missing …" still has to start ───────────────────────

/** A shot still to start a keyframe for: it has none, and none is being made. */
export function shotNeedsKeyframe(shot: Pick<Shot, "keyframeAssetId" | "clipAssetId" | "takes">): boolean {
    // A shot that plays the user's own video was never drawn, so there is nothing to make for it.
    return !shot.keyframeAssetId && !shot.clipAssetId && !shot.takes.some(takeIsRunning);
}

/** What deciding which picture of a scene the others follow reads from a shot. */
export type SceneShot = Pick<Shot, "id" | "order" | "keyframeAssetId" | "hidden">;
export const hasPicture = (shot: Pick<Shot, "keyframeAssetId">) => Boolean(shot.keyframeAssetId);

/** The scene's main picture is that of the first shot, of those the video shows, that `counts`. */
function mainShot<T extends SceneShot>(scene: { shots: T[] }, counts: (shot: T) => boolean): T | undefined {
    return [...scene.shots].sort((a, b) => a.order - b.order).find((shot) => !shot.hidden && counts(shot));
}

/**
 * The shot of its scene whose picture this one is drawn after, so that the scene keeps its place, light and look: the first
 * that has one. None for that shot itself: drawing it again is how a scene gets another look.
 */
export function pictureToFollow<T extends SceneShot>(scene: { shots: T[] }, shot: { id: string }, has: (shot: T) => boolean = hasPicture): T | undefined {
    const main = mainShot(scene, has);
    return main && main.id !== shot.id ? main : undefined;
}

/** Where a shot's picture is, for whoever makes several: there, still to be made or being made, or failed this time. */
export type PictureState = "there" | "coming" | "failed" | undefined;

/**
 * The shot whose picture has to be there before this one is drawn: the scene's main one, while it is still coming. When it
 * fails the next one leads; once two have failed none waits any more, or a scene would fail one shot after another while the
 * model is down. Whatever starts several pictures asks this, so all of them agree.
 */
export function pictureToWaitFor<T extends SceneShot>(scene: { shots: T[] }, shot: { id: string }, state: (shot: T) => PictureState): T | undefined {
    if (scene.shots.filter((item) => state(item) === "failed").length > 1) return undefined;
    const main = mainShot(scene, (item) => state(item) === "there" || state(item) === "coming");
    return main && main.id !== shot.id && state(main) === "coming" ? main : undefined;
}

/** A shot whose line still has to be read: it has one, it isn't read as it is now, and no reading is running. */
export function shotNeedsVoice(shot: Pick<Shot, "dialogue" | "voiceover" | "voiceAssetId" | "voiceTakes">): boolean {
    return Boolean(shotVoiceLine(shot)) && !shot.voiceAssetId && !shot.voiceTakes.some(takeIsRunning);
}

export function shotClipRunning(shot: Pick<Shot, "clipTakes">): boolean {
    return shot.clipTakes.some(takeIsRunning);
}

/** The shot a "continue" shot picks up from: the one before it in story order (`shots`). */
export function continuesFrom<T extends Pick<Shot, "id" | "transition">>(shots: T[], shot: T): T | undefined {
    return shot.transition === "continue" ? shots[shots.findIndex((entry) => entry.id === shot.id) - 1] : undefined;
}

/**
 * The ids of the shots (in story order) a clip can be made for: those with a keyframe, and "continue" shots once the
 * shot before has a clip, is getting one or can get one, since the server starts them from its last frame.
 */
export function clippableShots(shots: Pick<Shot, "id" | "transition" | "keyframeAssetId" | "clipAssetId" | "clipTakes">[]): Set<string> {
    const can = new Set<string>();
    shots.forEach((shot, index) => {
        const previous = shot.transition === "continue" ? shots[index - 1] : undefined;
        if (shot.keyframeAssetId || (previous && (previous.clipAssetId || shotClipRunning(previous) || can.has(previous.id)))) can.add(shot.id);
    });
    return can;
}

// ── Voice lines and the animatic ────────────────────────────────────────────

export function voiceSampleId(story: StoryRecord, voice: SpeechVoice): string | undefined {
    for (const shot of storyShots(story)) {
        const sample = shot.voiceTakes.find((take) => take.voice === voice && take.assetId);
        if (sample) return sample.assetId;
    }
}

/** The voice a story's lines are read in. */
export function storyVoice(story: { style: Pick<StyleBible, "voice"> }): SpeechVoice {
    return story.style.voice ?? DEFAULT_SPEECH_VOICE;
}

/**
 * The voice a shot's line is read in: if dialogue names a cast speaker ("Mia: Run!") who has a valid voiceId,
 * or the shot has a single character with a valid voiceId (without narrator voiceover), use that character's
 * voice; otherwise fall back to the story's voice.
 */
export function shotVoice(
    story: { style: Pick<StyleBible, "voice">; cast?: ReadonlyArray<Pick<Character, "id" | "name" | "voiceId">> },
    shot: Pick<Shot, "dialogue" | "voiceover" | "characterIds">,
): SpeechVoice {
    const cast = story.cast ?? [];
    const valid = (value: string | undefined): value is SpeechVoice => Boolean(value && (SPEECH_VOICES as readonly string[]).includes(value));
    if (shot.dialogue) {
        const match = shot.dialogue.match(/^\s*([^:：\n]{1,40})[:：]/);
        if (match) {
            const speaker = match[1]!.trim().toLowerCase();
            const found = cast.find((member) => member.name.trim().toLowerCase() === speaker);
            if (found && valid(found.voiceId)) return found.voiceId;
        }
    }
    if (!shot.voiceover?.trim() && shot.characterIds.length === 1) {
        const sole = cast.find((member) => member.id === shot.characterIds[0]);
        if (sole && valid(sole.voiceId)) return sole.voiceId;
    }
    return storyVoice(story);
}

/**
 * What a shot's voice line says: its voiceover, then its dialogue without the speakers' names ("Mia: Run!" → "Run!").
 * Empty when the shot has neither.
 */
export function shotVoiceLine(shot: Pick<Shot, "dialogue" | "voiceover">): string {
    const spoken = (shot.dialogue ?? "").split("\n").map((line) => line.replace(/^\s*[^:：\n]{1,40}[:：]\s*/, "").trim()).filter(Boolean).join(" ");
    return [shot.voiceover?.trim() ?? "", spoken].filter(Boolean).join(" ");
}

/** The speech model stories read lines with: an enabled text-to-speech model, the quality tier first. */
export function storySpeechModel<T extends Pick<ModelCatalogEntry, "enabled" | "capabilities" | "tier">>(models: T[]): T | undefined {
    const usable = models.filter((model) => model.enabled && model.capabilities.includes("text_to_speech"));
    return usable.find((model) => model.tier === "quality") ?? usable[0];
}

/** POST /v1/stories/:id/animatic. Like a sheet it reads the saved story and needs no version. */
export const storyAnimaticRequestSchema = z.object({
    resolution: z.enum(["720p", "1080p"]).default("720p"), notify: z.boolean().optional(),
    /** Where to render it, as on a render (renderRequestSchema). */
    renderOn: renderPlaceSchema.optional(),
});
export type StoryAnimaticRequestInput = z.input<typeof storyAnimaticRequestSchema>;

/** A still is held this much longer than its voice line, so the line isn't cut off. */
const LINE_TAIL_SEC = 0.3;
/** How loud a story's music plays between voice lines (it ducks under them). */
export const STORY_MUSIC_VOLUME = 0.35;

/** A story as a render, and what went into it. */
export type StoryRenderPlan = {
    request: RenderRequestInput;
    /** Estimated length (a clip's own length is used when known, else its shot's). */
    durationSec: number;
    /** Its price when the user's own device makes it (renderCredits)... */
    credits: number;
    /** ...and when our servers do (serverRenderCredits). */
    serverCredits: number;
    /** Shots left out: no keyframe yet. */
    skipped: number;
    /** Shots left out on purpose (`hidden`). */
    hidden: number;
    /** Shots whose voice line plays. */
    voiced: number;
    /** Shots shown as their clip (the rest are held keyframes). */
    clips: number;
    /** The story's music plays under it. */
    music: boolean;
};

type PlannedStory = Pick<Story, "title" | "idea" | "aspect" | "scenes"> & { style?: Pick<StyleBible, "musicAssetId" | "musicVolume" | "captions" | "captionStyle" | "watermark" | "logoAssetId"> };

/** A shot's place in the finished video. */
export type TimelineEntry = {
    shotId: string;
    /** It plays its clip, or holds its keyframe (with a slow zoom). */
    kind: "clip" | "still";
    assetId: string;
    /** When it starts in the finished video (a crossfade starts it `overlapSec` before the one before ends). */
    startSec: number;
    /** How long it plays. */
    seconds: number;
    /** A clip's part that plays, in seconds of the clip, when trimmed. */
    trim?: ClipTrim;
    /** Its voice line, laid over it from its start (cut off where it ends). */
    voiceAssetId?: string;
    voiceSec?: number;
    /** Its line, captioned while it plays unless the story's captions are off. */
    line?: string;
    crossfade: boolean;
    overlapSec: number;
};

export type StoryTimeline = {
    entries: TimelineEntry[];
    durationSec: number;
    /** Shots left out: no keyframe yet. */
    skipped: number;
    /** Shots left out on purpose (`hidden`). */
    hidden: number;
};

/** The part of a shot's clip that plays: its trim, kept inside the clip when the clip's length is known. */
function playedTrim(shot: Pick<Shot, "clipTrim" | "clipSec">): ClipTrim | undefined {
    const trim = shot.clipTrim;
    if (!trim) return undefined;
    const end = shot.clipSec ? Math.min(trim.endSec, shot.clipSec) : trim.endSec;
    return end - trim.startSec >= MIN_TRIM_SEC - 1e-9 ? { startSec: trim.startSec, endSec: end } : undefined;
}

/**
 * The story as the finished video lays it out: each shot with a keyframe, in order, as its clip (with `clips`, when it
 * has one; at the clip's own length, or its trim's) or as its keyframe held for the shot's length (longer if its voice
 * line runs over), a `crossfade` shot overlapping the one before. The animatic and render plans are made from it, and
 * the web Timeline draws and previews it, so they all agree on lengths.
 */
export function storyTimeline(story: Pick<Story, "scenes">, { clips: useClips }: { clips: boolean }): StoryTimeline {
    const entries: TimelineEntry[] = [];
    let at = 0;
    let skipped = 0;
    let hidden = 0;
    for (const shot of storyShots(story)) {
        if (shot.hidden) {
            hidden += 1;
            continue;
        }
        const clipAssetId = useClips ? shot.clipAssetId : undefined;
        // A clip needs no keyframe: the user's own, or one made with code, was never drawn from one.
        if (!shot.keyframeAssetId && !clipAssetId) {
            skipped += 1;
            continue;
        }
        if (entries.length >= RENDER_LIMITS.clips) break;
        const line = shotVoiceLine(shot);
        const voice: Pick<TimelineEntry, "voiceAssetId" | "voiceSec"> = line && shot.voiceAssetId ? { voiceAssetId: shot.voiceAssetId, ...(shot.voiceSec ? { voiceSec: shot.voiceSec } : {}) } : {};
        let entry: Omit<TimelineEntry, "startSec" | "crossfade" | "overlapSec">;
        if (clipAssetId) {
            // A clip plays at its own length (or its trim's); a voice line longer than it is cut off where it ends.
            const trim = playedTrim(shot);
            const seconds = trim ? trim.endSec - trim.startSec : shot.clipSec ?? shot.durationSec;
            entry = { shotId: shot.id, kind: "clip", assetId: clipAssetId, seconds: Math.round(seconds * 100) / 100, ...(trim ? { trim } : {}), ...voice };
        } else {
            const seconds = Math.min(60, Math.max(shot.durationSec, voice.voiceAssetId && shot.voiceSec ? Math.round((shot.voiceSec + LINE_TAIL_SEC) * 10) / 10 : 0));
            entry = { shotId: shot.id, kind: "still", assetId: shot.keyframeAssetId!, seconds, ...voice };
        }
        // A crossfade overlaps this shot with the one before: it starts that much earlier (a "continue" shot is a cut, its
        // clip starting from the last frame of the one before).
        const previous = entries[entries.length - 1];
        const crossfade = shot.transition === "crossfade" && Boolean(previous);
        const overlapSec = crossfade ? crossfadeSec(previous!.seconds, entry.seconds) : 0;
        at -= overlapSec;
        entries.push({ ...entry, ...(line ? { line } : {}), startSec: Math.round(at * 1000) / 1000, crossfade, overlapSec });
        at += entry.seconds;
    }
    return { entries, durationSec: Math.round(at * 10) / 10, skipped, hidden };
}

/** How loud a story's music plays, and whether it is captioned. */
export const storyMusicVolume = (story: { style?: Pick<StyleBible, "musicVolume"> }) => story.style?.musicVolume ?? STORY_MUSIC_VOLUME;
export const storyCaptions = (story: { style?: Pick<StyleBible, "captions"> }) => story.style?.captions !== false;

function storyPlan(story: PlannedStory, resolution: "720p" | "1080p", useClips: boolean): StoryRenderPlan | null {
    const timeline = storyTimeline(story, { clips: useClips });
    if (!timeline.entries.length) return null;
    const clips: NonNullable<RenderRequestInput["clips"]> = timeline.entries.map((entry) => ({
        assetId: entry.assetId,
        ...(entry.kind === "still" ? { durationSec: entry.seconds, motion: "zoom_in" as const } : entry.trim ? { startSec: entry.trim.startSec, endSec: entry.trim.endSec } : {}),
        ...(entry.voiceAssetId ? { voiceAssetId: entry.voiceAssetId } : {}),
        ...(entry.crossfade ? { crossfade: true } : {}),
    }));
    const captions = storyCaptions(story)
        ? timeline.entries.filter((entry) => entry.line).slice(0, RENDER_LIMITS.captions)
            .map((entry) => ({ text: entry.line!.slice(0, 300), startSec: entry.startSec, endSec: entry.startSec + entry.seconds, ...(entry.voiceSec ? { spokenSec: entry.voiceSec } : {}) }))
        : [];
    const music = story.style?.musicAssetId;
    const { durationSec } = timeline;
    return {
        request: {
            kind: "render", title: (story.title || story.idea).slice(0, 200), aspectRatio: story.aspect, resolution, clips, clipAudio: true, captions,
            ...(captions.length && story.style?.captionStyle ? { captionStyle: story.style.captionStyle } : {}),
            ...(music ? { music: { assetId: music, volume: storyMusicVolume(story), duck: true } } : {}),
            ...(story.style?.watermark ? { watermark: story.style.watermark } : {}), ...(story.style?.logoAssetId ? { logoAssetId: story.style.logoAssetId } : {}),
        },
        durationSec,
        credits: renderCredits(durationSec),
        serverCredits: serverRenderCredits(durationSec),
        skipped: timeline.skipped,
        hidden: timeline.hidden,
        voiced: timeline.entries.filter((entry) => entry.voiceAssetId).length,
        clips: timeline.entries.filter((entry) => entry.kind === "clip").length,
        music: Boolean(music),
    };
}

/**
 * The animatic as a render: each shot's keyframe held for the shot's length (longer if its voice line runs over) with a
 * slow zoom, its voice line laid over it and captioned; a `crossfade` shot dissolves in, and the story's music plays under
 * it all, ducked under the lines. Shots without a keyframe are left out (`skipped`). The phone prices it with this and the
 * server renders it, so both agree on its length and credits. Null when no shot has a keyframe.
 */
export function animaticPlan(story: PlannedStory, resolution: "720p" | "1080p" = "720p"): StoryRenderPlan | null {
    return storyPlan(story, resolution, false);
}

/**
 * The story as a render: like the animatic, but a shot with a clip plays its clip (at the clip's length) instead of its
 * held keyframe, so a story can be rendered before every clip is made. Null when no shot has a keyframe.
 */
export function storyRenderPlan(story: PlannedStory, resolution: "720p" | "1080p" = "720p"): StoryRenderPlan | null {
    return storyPlan(story, resolution, true);
}

/**
 * What would sound wrong in a story's video although it can be made: lines with no voice yet, and voices longer than the clip
 * they play over. For whoever starts the render (agents, mcp-stories.ts and the local agent).
 */
export function storyRenderWarnings(story: Pick<Story, "scenes">, options: { clips: boolean }): string[] {
    const { entries } = storyTimeline(story, options);
    const unread = entries.filter((entry) => entry.line && !entry.voiceAssetId);
    const cutOff = entries.filter((entry) => entry.kind === "clip" && entry.voiceSec !== undefined && entry.voiceSec > entry.seconds + 0.2);
    const named = (list: TimelineEntry[]) => list.map((entry) => entry.shotId).join(", ");
    return [
        ...(unread.length ? [`No voice in ${named(unread)}: the line is only captioned, because it isn't read yet (make_story_takes kind "voice").`] : []),
        ...(cutOff.length ? [`The end of the line is cut off in ${named(cutOff)}: the voice is longer than the clip.`] : []),
    ];
}

/** Credits a story costs per finished minute: what it has cost so far over its length. Null for a story with no length. */
export function storyMinuteCredits(spentCredits: number, durationSec: number): number | null {
    return durationSec > 0 ? Math.round((spentCredits * 60) / durationSec) : null;
}

/** PUT /v1/stories/:id/shots/:shotId/clip: play one of the user's own videos (made with code, filmed, uploaded) in a shot, or part of it. */
export const useStoryClipRequestSchema = z.object({
    assetId: z.string().min(1).max(100),
    startSec: z.number().finite().nonnegative().optional(),
    endSec: z.number().finite().positive().optional(),
}).refine((value) => value.endSec === undefined || value.endSec > (value.startSec ?? 0), { message: "END_BEFORE_START", path: ["endSec"] });

/** POST /v1/stories/:id/render. Like the animatic it reads the saved story and needs no version. */
export const storyRenderRequestSchema = z.object({
    resolution: z.enum(["720p", "1080p"]).default("720p"), notify: z.boolean().optional(),
    /** Where to render it, as on a render (renderRequestSchema). */
    renderOn: renderPlaceSchema.optional(),
});
export type StoryRenderRequestInput = z.input<typeof storyRenderRequestSchema>;

// ── Clips ───────────────────────────────────────────────────────────────────

/** Clip lengths assumed for a video model that lists none. */
export const FALLBACK_CLIP_SECONDS = [4, 6, 8, 10];

/**
 * The video model a story's clips use: an enabled one that can start from a first frame, the fast tier first (clips are
 * the costliest part of a story; the script snaps shot lengths to the same model).
 */
export function storyVideoModel<T extends Pick<ModelCatalogEntry, "enabled" | "capabilities" | "tier">>(models: T[]): T | undefined {
    const usable = models.filter((model) => model.enabled && model.capabilities.includes("image_to_video_first"));
    return usable.find((model) => model.tier === "fast") ?? usable[0];
}

/** How long a shot's clip is asked to be: the shot's length snapped to one the model makes. */
export function shotClipSeconds(model: Pick<ModelCatalogEntry, "durationsSec">, shot: Pick<Shot, "durationSec">): number {
    return snapDuration(shot.durationSec, model.durationsSec?.length ? model.durationsSec : FALLBACK_CLIP_SECONDS);
}

/** The resolution story clips are made at: the model's first (its cheapest). Renders scale them to the story's. */
export const storyClipResolution = (model: Pick<ModelCatalogEntry, "resolutions">): string => model.resolutions?.[0] ?? "768p";

/** Credits for a shot's clip, or null when the model isn't priced per second at that resolution. */
export function shotClipCredits(model: ModelCatalogEntry, shot: Pick<Shot, "durationSec">): number | null {
    return videoClipCredits(model, shotClipSeconds(model, shot), storyClipResolution(model));
}

/**
 * POST /v1/stories/:id/shots/:shotId/clip: animate the shot from its keyframe (its first frame), following its
 * description and camera, in the story's style. A video job recorded as one of the shot's clip takes; like a keyframe it
 * needs no version and doesn't change the story. Clips cost far more than keyframes: clients confirm a batch's price.
 */
export const storyClipRequestSchema = z.object({
    modelId: z.string().min(1).optional(),
    note: text(STORY_LIMITS.noteChars).optional(),
});
export type StoryClipRequestInput = z.input<typeof storyClipRequestSchema>;

// ── Responses ───────────────────────────────────────────────────────────────

export const storyResponseSchema = z.object({ story: storyRecordSchema });

/** POST /v1/stories/:id/sheets, /shots/:shotId/keyframes, /voice and /clip, /animatic and /render (202): the story with the new take in it. */
/** A take just started: the story, the take and the job that makes it (follow it with GET /v1/generations/:id). */
export const storyTakeResponseSchema = z.object({ story: storyRecordSchema, takeId: z.string(), jobId: z.string() });
export const storySheetResponseSchema = storyTakeResponseSchema;
export const storyBatchResponseSchema = z.object({ story: storyRecordSchema, batch: storyBatchSchema });

export const storyDraftResponseSchema = z.object({
    story: storyRecordSchema,
    /** Credits the draft cost (text model tokens). */
    credits: z.number().int().nonnegative(),
});

export const storySummarySchema = z.object({
    id: z.string(),
    title: z.string(),
    idea: z.string(),
    format: storyFormatSchema,
    aspect: aspectRatioSchema,
    targetSec: z.number().positive(),
    step: storyStepSchema,
    sceneCount: z.number().int().nonnegative(),
    shotCount: z.number().int().nonnegative(),
    durationSec: z.number().nonnegative(),
    coverAssetId: z.string().optional(),
    coverUrl: z.string().optional(),
    updatedAt: z.string(),
});
export type StorySummary = z.infer<typeof storySummarySchema>;

/** GET /v1/stories: newest change first. */
export const storyListResponseSchema = z.object({ stories: z.array(storySummarySchema), nextCursor: z.string().nullable() });

// ── Drafts for a story the client keeps (the web app keeps its stories in the browser) ──

const draftItemSchema = z.object({ id: z.string().min(1).max(100), name: z.string().trim().min(1).max(60), description: text(1000).default("") });

/**
 * A story as the drafting routes read it: what the prompts use and nothing more. Nothing is saved on the server; the
 * client applies the draft to its own copy.
 */
export const storyDraftContextSchema = z.object({
    title: text(STORY_LIMITS.titleChars).default(""),
    idea: z.string().trim().min(1).max(STORY_LIMITS.ideaChars),
    logline: text(STORY_LIMITS.loglineChars).default(""),
    aspect: aspectRatioSchema,
    targetSec: z.number().int().min(STORY_LIMITS.minTargetSec).max(STORY_LIMITS.maxTargetSec),
    contentLocale: z.string().min(2).max(35),
    style: styleBibleSchema.default({}),
    cast: z.array(draftItemSchema).max(STORY_LIMITS.maxCast).default([]),
    locations: z.array(draftItemSchema).max(STORY_LIMITS.maxLocations).default([]),
    scenes: z.array(z.object({
        id: z.string().min(1).max(100),
        order: z.number().int().nonnegative(),
        title: z.string().trim().min(1).max(STORY_LIMITS.titleChars),
        summary: text(2000).default(""),
        targetSec: z.number().positive().max(STORY_LIMITS.maxTargetSec).optional(),
        locationId: z.string().max(100).optional(),
    })).max(STORY_LIMITS.maxScenes).default([]),
});
export type StoryDraftContext = z.infer<typeof storyDraftContextSchema>;
export type StoryDraftContextInput = z.input<typeof storyDraftContextSchema>;

/** POST /v1/stories/drafts/script: the logline, cast, places and scenes for the story sent (session only, charged by tokens). */
export const storyOutlineDraftRequestSchema = z.object({ story: storyDraftContextSchema });

/** POST /v1/stories/drafts/shots: one scene's shots for the story sent. */
export const storyShotsDraftRequestSchema = z.object({
    story: storyDraftContextSchema,
    sceneId: z.string().min(1).max(100),
    /** The user's note, or the rules of a whole format (a kept recipe), which are longer. */
    note: text(2000).optional(),
    /** The video model the clips will use: shot lengths are snapped to the lengths it can make. */
    videoModelId: z.string().min(1).optional(),
});

const draftedItemSchema = z.object({ id: z.string(), name: z.string(), description: z.string() });

/**
 * The outline drafted for a story the client keeps. Apply it like the server does for its own: the title and logline
 * only where the story has none, `newCast` only when it has no cast yet, `newLocations` after its own places, and
 * `scenes` (without shots) in place of its scenes.
 */
export const storyOutlineDraftResponseSchema = z.object({
    title: z.string(),
    logline: z.string(),
    newCast: z.array(draftedItemSchema),
    newLocations: z.array(draftedItemSchema),
    scenes: z.array(z.object({ id: z.string(), title: z.string(), summary: z.string(), targetSec: z.number().positive(), locationId: z.string().optional() })),
    credits: z.number().int().nonnegative(),
});
export type StoryOutlineDraft = z.infer<typeof storyOutlineDraftResponseSchema>;

/** One scene's shots drafted for a story the client keeps, with new ids: they replace the scene's shots. */
export const storyShotsDraftResponseSchema = z.object({
    shots: z.array(z.object({
        id: z.string(), description: z.string(), camera: z.string(), durationSec: z.number().positive(), characterIds: z.array(z.string()),
        dialogue: z.string().optional(), voiceover: z.string().optional(), transition: shotTransitionSchema,
    })),
    credits: z.number().int().nonnegative(),
});
export type StoryShotsDraft = z.infer<typeof storyShotsDraftResponseSchema>;
