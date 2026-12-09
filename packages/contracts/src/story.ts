import { z } from "zod";
import { DEFAULT_SPEECH_VOICE, aspectRatioSchema, speechVoiceSchema, type ModelCatalogEntry, type SpeechVoice } from "./catalog";
import { generationStatusSchema } from "./generation";
import { RENDER_LIMITS, renderCredits, type RenderRequestInput } from "./render";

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

export const STORY_LIMITS = {
    ideaChars: 2000,
    titleChars: 120,
    loglineChars: 500,
    minTargetSec: 30,
    maxTargetSec: 600,
    maxScenes: 30,
    maxShotsPerScene: 24,
    maxShots: 200,
    maxCast: 12,
    maxLocations: 20,
    maxRefAssets: 8,
    noteChars: 500,
} as const;
/** Target lengths offered for a story, in seconds (1, 3, 5 and 10 minutes). */
export const STORY_TARGETS_SEC = [60, 180, 300, 600] as const;

const text = (max: number) => z.string().trim().max(max);

/**
 * One generated try at something: a reference sheet for a character or a location (the Cast & Look step), a shot's
 * keyframe or voice line (the Storyboard step), the story's animatic, and later a shot's clip. It is a generation job
 * (or a render); its status, file and price are the job's.
 */
export const takeSchema = z.object({
    id: z.string(),
    kind: z.enum(["image", "video", "audio"]),
    assetId: z.string().optional(),
    modelId: z.string(),
    prompt: z.string(),
    seed: z.number().int().optional(),
    status: generationStatusSchema,
    credits: z.number().int().nonnegative(),
    /** For a sheet: its image is one of the character's or location's reference images. For a keyframe: it is the shot's keyframe. */
    selected: z.boolean(),
    createdAt: z.string().optional(),
});
export type Take = z.infer<typeof takeSchema>;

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
});
export type StyleBible = z.infer<typeof styleBibleSchema>;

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
});
export type Story = z.infer<typeof storySchema>;

/** A story as the API returns it: with the version the next change must name. */
export const storyRecordSchema = storySchema.extend({
    version: z.number().int().positive(),
    createdAt: z.string(),
    updatedAt: z.string(),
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

/** PATCH /v1/stories/:id/shots/:shotId: pick the shot's keyframe (one of the user's images, usually one of its takes). */
export const shotUpdateRequestSchema = z.object({
    version: versionField,
    keyframeAssetId: z.string().min(1).max(100),
});
export type ShotUpdateRequestInput = z.input<typeof shotUpdateRequestSchema>;

/** The image model stories use by default: an enabled one that takes reference images, the quality tier first. */
export function storyImageModel<T extends Pick<ModelCatalogEntry, "enabled" | "capabilities" | "tier">>(models: T[]): T | undefined {
    const usable = models.filter((model) => model.enabled && model.capabilities.includes("image_edit_multi_ref"));
    return usable.find((model) => model.tier === "quality") ?? usable[0];
}

export const takeIsRunning = (take: Pick<Take, "status">) => take.status === "queued" || take.status === "running";

/** Sheets, keyframes, voice lines or an animatic still being made: clients poll the story while there are any. */
export function storyHasRunningTakes(story: Pick<Story, "cast" | "locations" | "scenes"> & { animatic?: Take }): boolean {
    return [...story.cast, ...story.locations, ...storyShots(story)].some((item) => item.takes.some(takeIsRunning))
        || storyShots(story).some((shot) => shot.voiceTakes.some(takeIsRunning))
        || (!!story.animatic && takeIsRunning(story.animatic));
}

// ── Voice lines and the animatic ────────────────────────────────────────────

/** The voice a story's lines are read in. */
export function storyVoice(story: { style: Pick<StyleBible, "voice"> }): SpeechVoice {
    return story.style.voice ?? DEFAULT_SPEECH_VOICE;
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
export const storyAnimaticRequestSchema = z.object({ resolution: z.enum(["720p", "1080p"]).default("720p") });
export type StoryAnimaticRequestInput = z.input<typeof storyAnimaticRequestSchema>;

/** A still is held this much longer than its voice line, so the line isn't cut off. */
const LINE_TAIL_SEC = 0.3;

/**
 * The animatic as a render: each shot's keyframe held for the shot's length (longer if its voice line runs over) with a
 * slow zoom, its voice line laid over it and captioned. Shots without a keyframe are left out (`skipped`). The phone
 * prices it with this and the server renders it, so both agree on its length and credits. Null when no shot has a keyframe.
 */
export function animaticPlan(story: Pick<Story, "title" | "idea" | "aspect" | "scenes">, resolution: "720p" | "1080p" = "720p"):
    { request: RenderRequestInput; durationSec: number; credits: number; skipped: number; voiced: number } | null {
    const clips: NonNullable<RenderRequestInput["clips"]> = [];
    const captions: NonNullable<RenderRequestInput["captions"]> = [];
    let at = 0;
    let skipped = 0;
    let voiced = 0;
    for (const shot of storyShots(story)) {
        if (!shot.keyframeAssetId) {
            skipped += 1;
            continue;
        }
        if (clips.length >= RENDER_LIMITS.clips) break;
        const line = shotVoiceLine(shot);
        const voice = line && shot.voiceAssetId ? shot.voiceAssetId : undefined;
        const seconds = Math.min(60, Math.max(shot.durationSec, voice && shot.voiceSec ? Math.round((shot.voiceSec + LINE_TAIL_SEC) * 10) / 10 : 0));
        clips.push({ assetId: shot.keyframeAssetId, durationSec: seconds, motion: "zoom_in", ...(voice ? { voiceAssetId: voice } : {}) });
        if (voice) voiced += 1;
        if (line && captions.length < RENDER_LIMITS.captions) captions.push({ text: line.slice(0, 300), startSec: at, endSec: at + seconds });
        at += seconds;
    }
    if (!clips.length) return null;
    const durationSec = Math.round(at * 10) / 10;
    return {
        request: { kind: "render", title: (story.title || story.idea).slice(0, 200), aspectRatio: story.aspect, resolution, clips, clipAudio: true, captions },
        durationSec,
        credits: renderCredits(durationSec),
        skipped,
        voiced,
    };
}

// ── Responses ───────────────────────────────────────────────────────────────

export const storyResponseSchema = z.object({ story: storyRecordSchema });

/** POST /v1/stories/:id/sheets, /shots/:shotId/keyframes, /shots/:shotId/voice and /animatic (202): the story with the new take in it. */
export const storyTakeResponseSchema = z.object({ story: storyRecordSchema, takeId: z.string() });
export const storySheetResponseSchema = storyTakeResponseSchema;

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
    updatedAt: z.string(),
});
export type StorySummary = z.infer<typeof storySummarySchema>;

/** GET /v1/stories: newest change first. */
export const storyListResponseSchema = z.object({ stories: z.array(storySummarySchema) });
