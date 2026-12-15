import { randomUUID } from "node:crypto";
import {
    FALLBACK_CLIP_SECONDS, MIN_TRIM_SEC, SHOT_TRANSITIONS, STORY_LIMITS, animaticPlan, clippableShots, continuesFrom, sceneShotsDraftRequestSchema,
    shotClipRunning, shotClipSeconds, shotNeedsKeyframe, shotNeedsVoice, shotUpdateRequestSchema, shotVoice, shotVoiceLine, snapDuration,
    storyAnimaticRequestSchema, storyBatchRequestSchema, storyClipRequestSchema, storyClipResolution, storyCreateRequestSchema, storyKeyframeRequestSchema,
    storyImageModel, storyRenderPlan, storyRenderRequestSchema, storySpeechModel, storyVideoModel, storyScriptDraftRequestSchema,
    storyScriptRequestSchema, storySheetRequestSchema, storyUpdateRequestSchema, takeIsRunning, textCredits,
    type AspectRatio, type Character, type CharacterFields, type CharacterInput, type Location, type LocationFields, type LocationInput, type ModelCatalogEntry,
    storyShots, type Scene, type SceneInput, type Shot, type StoryBatch, type StoryRecord, type StoryRenderPlan, type StorySummary, type StyleBible,
} from "@fantasmai/contracts";
import { chatUsage } from "@fantasmai/model-gateway";
import type { Catalog } from "./catalog";
import { ApiError } from "./errors";
import type { JobService, Moderator } from "./jobs";
import type { PushService } from "./push";
import { CAMERAS, languageName } from "./shorts";
import { storyBatchToContract, type SceneWrite, type ShotWrite, type Store, type StoryBatchRow, type StoryWrite, type UserRow } from "./store";
import type { TextService } from "./text";

/** The text model that writes scripts: the better one, since a weak script wastes a whole story's worth of clips. */
const DRAFT_MODEL = "text-quality";
/** Characters the script draft may invent (the cast limit leaves room for ones the user adds). */
const DRAFT_CAST = 6;
/** Places the script draft may invent. */
const DRAFT_LOCATIONS = 8;

type StoryDeps = { store: Store; catalog: Catalog; text: TextService; moderator: Moderator; jobs: JobService; push?: Pick<PushService, "storyBatchFinished">; log?: Pick<Console, "info" | "error"> };
type Options = { locale: string; apiKeyId?: string; idempotencyKey?: string };

const newId = (prefix: string) => `${prefix}_${randomUUID()}`;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const cut = (value: unknown, max: number) => (typeof value === "string" ? [...value.trim()].slice(0, max).join("") : "");

/** How many scenes a story of `targetSec` gets: about one per 40 seconds. */
export const sceneCountFor = (targetSec: number) => clamp(Math.round(targetSec / 40), 1, STORY_LIMITS.maxScenes);
/** How many shots a scene of `seconds` gets: about one per 6 seconds. */
export const shotCountFor = (seconds: number) => clamp(Math.round(seconds / 6), 1, STORY_LIMITS.maxShotsPerScene);

export type ScriptDraft = {
    title: string;
    logline: string;
    cast: { name: string; description: string }[];
    locations: { name: string; description: string }[];
    /** `location`: the name of one of the draft's locations, or empty. */
    scenes: { title: string; summary: string; targetSec: number; location: string }[];
};

export type ShotsDraft = Omit<ShotWrite, "id">[];

/** The JSON object in a model's reply (fenced or not), or null. */
function replyJson(reply: string): Record<string, unknown> | null {
    const start = reply.indexOf("{"), end = reply.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
        const value: unknown = JSON.parse(reply.slice(start, end + 1));
        return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
    } catch {
        return null;
    }
}

const records = (value: unknown): Record<string, unknown>[] =>
    Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => !!item && typeof item === "object") : [];

function storyContext(story: StoryRecord): string[] {
    const style = [story.style.preset, story.style.palette, story.style.lighting, story.style.lens].filter(Boolean).join("; ");
    return [
        story.title ? `Title: ${story.title}` : "",
        story.logline ? `Logline: ${story.logline}` : "",
        style ? `Visual style: ${style}` : "",
        story.cast.length ? `Cast:\n${story.cast.map((character) => `- ${character.name}: ${character.description}`).join("\n")}` : "",
    ].filter(Boolean);
}

const placeLine = (location: Location) => `${location.name}: ${location.description || location.name}`;

/** Instructions for the script outline: logline, cast and scenes, written in the story's content language. */
export function scriptPrompt(story: StoryRecord): string {
    const language = languageName(story.contentLocale);
    const scenes = sceneCountFor(story.targetSec);
    return [
        `You are a screenwriter planning a ${story.aspect} video story of about ${story.targetSec} seconds, made of AI-generated shots.`,
        "Turn the user's idea into a script outline. Reply with JSON only, no prose:",
        "{\"title\": string, \"logline\": string, \"cast\": [{\"name\": string, \"description\": string}], \"locations\": [{\"name\": string, \"description\": string}], \"scenes\": [{\"title\": string, \"summary\": string, \"targetSec\": number, \"location\": string}]}.",
        "Rules:",
        `- About ${scenes} scenes (at most ${STORY_LIMITS.maxScenes}) in story order; their targetSec add up to about ${story.targetSec}.`,
        "- summary: what happens in the scene in two to four sentences, concrete enough to plan its shots: who, where, what changes.",
        `- cast: the characters who appear on screen (at most ${DRAFT_CAST}). description: their look in one or two sentences (age, build, face, hair, clothes, colors), so every shot can draw them the same way.`,
        `- locations: the distinct places the scenes happen in (at most ${DRAFT_LOCATIONS}). description: what the place looks like in one or two sentences (setting, era, time of day, key objects, colors), so every shot there is drawn the same way.`,
        "- location: the name of the scene's place, exactly as written in locations. Scenes in the same place share one location; a new place gets a new one.",
        "- logline: one sentence. title: at most 60 characters.",
        `- Write the title, logline, names, descriptions and summaries in ${language}.`,
        ...(story.cast.length ? ["The cast is already chosen: use exactly these characters and return them unchanged in \"cast\"."] : []),
        ...(story.locations.length ? [
            "These locations already exist: return them unchanged in \"locations\" and use them where they fit; add a new location only for a place none of them is.",
            `Locations:\n${story.locations.map((location) => `- ${placeLine(location)}`).join("\n")}`,
        ] : []),
        ...(story.logline ? ["Keep to the logline given below."] : []),
        "Never include real people's names or likenesses, or anything sexual, hateful or violent.",
        ...storyContext(story),
    ].join("\n");
}

/** A script reply, checked and tidied, or null when it has no usable scenes. */
export function parseScript(reply: string, targetSec: number): ScriptDraft | null {
    const json = replyJson(reply);
    if (!json) return null;
    const rawScenes = records(json.scenes).slice(0, STORY_LIMITS.maxScenes).filter((scene) => cut(scene.title, STORY_LIMITS.titleChars));
    if (!rawScenes.length) return null;
    const even = targetSec / rawScenes.length;
    return {
        title: cut(json.title, STORY_LIMITS.titleChars),
        logline: cut(json.logline, STORY_LIMITS.loglineChars),
        cast: records(json.cast).slice(0, DRAFT_CAST).map((character) => ({ name: cut(character.name, 60), description: cut(character.description, 1000) })).filter((character) => character.name),
        locations: records(json.locations).slice(0, STORY_LIMITS.maxLocations).map((location) => ({ name: cut(location.name, 60), description: cut(location.description, 1000) })).filter((location) => location.name),
        scenes: rawScenes.map((scene) => {
            const seconds = Number(scene.targetSec);
            return {
                title: cut(scene.title, STORY_LIMITS.titleChars),
                summary: cut(scene.summary, 2000),
                targetSec: Math.round(clamp(Number.isFinite(seconds) && seconds > 0 ? seconds : even, 4, STORY_LIMITS.maxTargetSec)),
                location: cut(scene.location, 60),
            };
        }),
    };
}

/** Instructions for one scene's shots, with the rest of the story for context. */
export function shotsPrompt(story: StoryRecord, scene: Scene, durations: number[], note?: string): string {
    const language = languageName(story.contentLocale);
    const seconds = scene.targetSec ?? Math.round(story.targetSec / Math.max(1, story.scenes.length));
    const places = new Map(story.locations.map((location) => [location.id, location]));
    const place = scene.locationId ? places.get(scene.locationId) : undefined;
    const outline = [...story.scenes].sort((a, b) => a.order - b.order).map((item, index) => {
        const where = item.locationId ? places.get(item.locationId)?.name : undefined;
        return `${index + 1}. ${item.title}${where ? ` [${where}]` : ""}: ${item.summary}`;
    }).join("\n");
    return [
        "You are a film director breaking one scene of a video story into shots. Each shot becomes one AI-generated clip, drawn from a keyframe image.",
        "Reply with JSON only, no prose:",
        "{\"shots\": [{\"description\": string, \"camera\": string, \"durationSec\": number, \"characters\": [string], \"dialogue\": string, \"voiceover\": string, \"transition\": \"cut\" | \"continue\" | \"crossfade\"}]}.",
        "Rules:",
        `- About ${shotCountFor(seconds)} shots (at most ${STORY_LIMITS.maxShotsPerScene}); durationSec is one of ${durations.join(", ")}, and the total is close to ${seconds}.`,
        "- description: what we see, in one or two sentences: who, doing what, where, the light. Each one stands alone: describe the place again, and name characters as in the cast.",
        "- camera: framing and movement (\"close-up, slow push-in\").",
        "- characters: the names of the cast members on screen, exactly as written in the cast.",
        "- dialogue: a line spoken on screen as \"Name: line\", or empty. voiceover: narration over the shot, or empty. Keep either short enough to say in the shot's time.",
        "- transition: \"continue\" when the shot picks up exactly where the previous one ended (same moment and place), \"crossfade\" for time passing, otherwise \"cut\".",
        `- Write descriptions, camera, dialogue and voiceover in ${language}.`,
        "Never include real people's names or likenesses, or anything sexual, hateful or violent.",
        ...storyContext(story),
        `Scenes:\n${outline}`,
        `Plan the shots of scene ${scene.order + 1}, "${scene.title}", which lasts about ${seconds} seconds.`,
        ...(place ? [`It takes place here, and every shot's description shows this place the same way: ${placeLine(place)}`] : []),
        ...(note ? [`The user asks for this: ${note}`] : []),
    ].join("\n");
}

/** A shots reply, checked and tidied (lengths snapped, names turned into cast ids), or null when it has no shots. */
export function parseShots(reply: string, durations: number[], cast: Pick<Character, "id" | "name">[]): ShotsDraft | null {
    const json = replyJson(reply);
    if (!json) return null;
    const ids = new Map(cast.map((character) => [character.name.trim().toLowerCase(), character.id]));
    const shots = records(json.shots).slice(0, STORY_LIMITS.maxShotsPerScene).map((shot) => {
        const names = Array.isArray(shot.characters) ? shot.characters.filter((name): name is string => typeof name === "string") : [];
        const transition = SHOT_TRANSITIONS.find((value) => value === shot.transition) ?? "cut";
        return {
            description: cut(shot.description, 1000),
            camera: cut(shot.camera, 200),
            durationSec: snapDuration(Number(shot.durationSec) || 6, durations),
            characterIds: [...new Set(names.map((name) => ids.get(name.trim().toLowerCase())).filter((id): id is string => !!id))],
            dialogue: cut(shot.dialogue, 1000) || undefined,
            voiceover: cut(shot.voiceover, 1000) || undefined,
            transition,
        };
    }).filter((shot) => shot.description);
    return shots.length ? shots : null;
}

/** What the stored style presets (plain English, from the apps) look like in an image prompt. Other values go in as written. */
const PRESET_LOOKS: Record<string, string> = {
    "cinematic": "cinematic film still, natural light, shallow depth of field",
    "3d animation": "3D animated feature film, soft global illumination, appealing stylized shapes",
    "anime": "anime film, clean line art, cel shading, painted backgrounds",
    "watercolor": "watercolor illustration, soft washes, visible paper texture",
    "documentary": "documentary photograph, realistic, natural available light",
    "film noir": "black-and-white film noir, high contrast, hard shadows",
};

/** The style bible as one line of an image prompt. */
export function styleLine(style: StyleBible): string {
    return [
        PRESET_LOOKS[style.preset.trim().toLowerCase()] ?? style.preset.trim(),
        style.palette && `palette: ${style.palette}`, style.lighting && `lighting: ${style.lighting}`, style.lens && `lens: ${style.lens}`,
    ].filter(Boolean).join("; ");
}

/**
 * The prompt for a reference sheet: a character drawn three ways on a plain background, or a place with nobody in it,
 * so later keyframes can take it as a reference. `withRefs`: reference images go with it.
 */
export function sheetPrompt(story: StoryRecord, target: "character" | "location", item: Pick<Character, "name" | "description">, { note, withRefs }: { note?: string; withRefs: boolean }): string {
    const look = `${item.name}: ${item.description || item.name}`;
    const lines = target === "character" ? [
        "Character reference sheet for a video story: the same character three times side by side on a plain light grey background, front view, three-quarter view and side view, full body, neutral standing pose, even light.",
        "No text, no labels, no other people.",
        `Character: ${look}`,
        ...(withRefs ? ["Keep the character's face, hair, body and clothes exactly as in the reference images."] : []),
    ] : [
        "Establishing shot of a place in a video story: a wide view with no people in it, so it can be the background of many shots.",
        "No text.",
        `Place: ${look}`,
        ...(withRefs ? ["Keep the place's layout, objects, materials and colors as in the reference images."] : []),
    ];
    return cut([
        ...lines,
        `Style: ${styleLine(story.style)}`,
        ...(note ? [`Also: ${note}`] : []),
        ...(story.style.negative ? [`Avoid: ${story.style.negative}`] : []),
    ].join("\n"), 4000);
}

/** The characters a shot shows and the place its scene happens in. */
function shotCast(story: StoryRecord, scene: Scene, shot: Shot) {
    return {
        people: story.cast.filter((character) => shot.characterIds.includes(character.id)),
        place: story.locations.find((location) => location.id === scene.locationId),
    };
}

/**
 * The reference images for a shot's keyframe, at most `max`: the first image of each character in it, of the place and
 * of the style, then the second of each, and so on, so every one of them is shown even when the model takes few.
 */
export function keyframeRefs(story: StoryRecord, scene: Scene, shot: Shot, max: number): string[] {
    const { people, place } = shotCast(story, scene, shot);
    const groups = [...people.map((character) => character.refAssetIds), place?.refAssetIds ?? [], story.style.refAssetIds];
    const longest = Math.max(0, ...groups.map((ids) => ids.length));
    const refs: string[] = [];
    for (let index = 0; index < longest; index++) {
        for (const ids of groups) if (ids[index] && !refs.includes(ids[index]) && refs.length < max) refs.push(ids[index]);
    }
    return refs;
}

/**
 * The prompt for a shot's keyframe: the frame its clip starts from, showing what the shot describes, at the scene's
 * place, with the characters in it as their looks and reference images have them, in the story's style.
 */
export function keyframePrompt(story: StoryRecord, scene: Scene, shot: Shot, { note, withRefs }: { note?: string; withRefs: boolean }): string {
    const { people, place } = shotCast(story, scene, shot);
    const scenePart = [scene.title, scene.summary].filter(Boolean).join(": ");
    return cut([
        "Keyframe for a shot in a video story: a single still frame, the first frame of the shot, framed as the camera sees it.",
        `Shot: ${shot.description}`,
        ...(shot.camera ? [`Camera: ${shot.camera}`] : []),
        ...(scenePart ? [`Scene: ${cut(scenePart, 600)}`] : []),
        ...(place ? [`Place: ${placeLine(place)}`] : []),
        ...(people.length ? [`Characters: ${people.map((character) => `${character.name}: ${character.description || character.name}`).join("; ")}`] : []),
        ...(withRefs ? ["Keep each character's face, hair, body and clothes, and the place's layout, objects and colors, exactly as in the reference images; use them for nothing else."] : []),
        "No text, captions, subtitles or watermarks.",
        `Style: ${styleLine(story.style)}`,
        ...(note ? [`Also: ${note}`] : []),
        ...(story.style.negative ? [`Avoid: ${story.style.negative}`] : []),
    ].join("\n"), 4000);
}

/**
 * The prompt for a shot's clip, which starts from its keyframe: what happens during the shot and how the camera moves,
 * with who and where for context, in the story's style. Spoken lines are laid over later, so the clip has no speech.
 */
export function clipPrompt(story: StoryRecord, scene: Scene, shot: Shot, { note }: { note?: string }): string {
    const { people, place } = shotCast(story, scene, shot);
    return cut([
        "A shot of a video story, starting exactly from the given first frame and continuing it as one continuous take.",
        `Action: ${shot.description}`,
        ...(shot.camera ? [`Camera: ${shot.camera}`] : []),
        ...(place ? [`Place: ${placeLine(place)}`] : []),
        ...(people.length ? [`Characters: ${people.map((character) => `${character.name}: ${character.description || character.name}`).join("; ")}`] : []),
        "Keep every character's look and the place exactly as in the first frame. Natural, believable motion; no cuts.",
        "No text, captions, subtitles or watermarks. No one speaks on camera.",
        `Style: ${styleLine(story.style)}`,
        ...(note ? [`Also: ${note}`] : []),
        ...(story.style.negative ? [`Avoid: ${story.style.negative}`] : []),
    ].join("\n"), 4000);
}

/** The aspect a model makes closest to the one wanted: it, if the model can, else the model's first. */
const aspectFor = (model: Pick<ModelCatalogEntry, "aspectRatios">, wanted: AspectRatio): AspectRatio =>
    !model.aspectRatios || model.aspectRatios.includes(wanted) ? wanted : model.aspectRatios[0]!;

/** Development without a text provider: an outline made from the idea itself, so the rest of the flow can be tried. */
export function mockScript(story: StoryRecord): ScriptDraft {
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

export function mockShots(story: StoryRecord, scene: Scene, durations: number[]): ShotsDraft {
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

/** Keeps the ids of characters the story already has (and their lock, unless the input sets it); anything else is new. */
export function resolveCast(current: CharacterFields[], input: CharacterInput[]): CharacterFields[] {
    const known = new Map(current.map((character) => [character.id, character]));
    const used = new Set<string>();
    return input.map((character) => {
        const id = character.id && known.has(character.id) && !used.has(character.id) ? character.id : newId("ch");
        used.add(id);
        return {
            id, name: character.name, description: character.description, refAssetIds: character.refAssetIds,
            locked: character.locked ?? known.get(id)?.locked ?? false,
            ...(character.voiceId ? { voiceId: character.voiceId } : {}),
        };
    });
}

/**
 * Keeps the ids of locations the story already has (each once); anything else becomes a new location. `ids` maps
 * every id the client sent to the one kept or given, so scenes in the same request can name a new location.
 */
export function resolveLocations(current: LocationFields[], input: LocationInput[]): { locations: LocationFields[]; ids: Map<string, string> } {
    const known = new Map(current.map((location) => [location.id, location]));
    const used = new Set<string>();
    const ids = new Map<string, string>();
    const locations = input.map((location) => {
        const id = location.id && known.has(location.id) && !used.has(location.id) ? location.id : newId("lo");
        used.add(id);
        if (location.id && !ids.has(location.id)) ids.set(location.id, id);
        return { id, name: location.name, description: location.description, refAssetIds: location.refAssetIds, locked: location.locked ?? known.get(id)?.locked ?? false };
    });
    return { locations, ids };
}

/**
 * Keeps the ids of scenes and shots the story already has (each once); anything else gets a new id. A scene's
 * location must be one of `locations` (the story's, or the request's resolved through `locationIds`), or it has none.
 */
export function resolveScript(story: StoryRecord, scenes: SceneInput[], locations: LocationFields[] = story.locations, locationIds?: Map<string, string>): SceneWrite[] {
    const sceneIds = new Set(story.scenes.map((scene) => scene.id));
    const placeIds = new Set(locations.map((location) => location.id));
    const place = (id: string | undefined) => {
        const resolved = id === undefined ? undefined : locationIds ? locationIds.get(id) : id;
        return resolved && placeIds.has(resolved) ? resolved : undefined;
    };
    const shotIds = new Set(story.scenes.flatMap((scene) => scene.shots.map((shot) => shot.id)));
    const castIds = new Set(story.cast.map((character) => character.id));
    const used = new Set<string>();
    const keep = (id: string | undefined, known: Set<string>, prefix: string) => {
        const chosen = id && known.has(id) && !used.has(id) ? id : newId(prefix);
        used.add(chosen);
        return chosen;
    };
    return scenes.map((scene) => ({
        id: keep(scene.id, sceneIds, "sc"),
        title: scene.title,
        summary: scene.summary,
        ...(scene.targetSec ? { targetSec: scene.targetSec } : {}),
        ...(place(scene.locationId) ? { locationId: place(scene.locationId) } : {}),
        shots: scene.shots.map((shot) => ({
            id: keep(shot.id, shotIds, "sh"),
            description: shot.description,
            camera: shot.camera,
            durationSec: shot.durationSec,
            characterIds: [...new Set(shot.characterIds.filter((id) => castIds.has(id)))],
            dialogue: shot.dialogue || undefined,
            voiceover: shot.voiceover || undefined,
            transition: shot.transition,
        })),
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
        await this.checkImages(user.id, request.style.refAssetIds, "style.refAssetIds");
        await this.checkMusic(user.id, request.style);
        return this.deps.store.createStory(user.id, {
            projectId: request.projectId ?? null, title: request.title ?? "", idea: request.idea, format: request.format, aspect: request.aspect,
            targetSec: request.targetSec, contentLocale: request.contentLocale ?? locale, logline: "", step: "idea", style: request.style, cast: [], locations: [],
        });
    }

    async update(user: UserRow, storyId: string, input: unknown): Promise<StoryRecord> {
        const { version, cast, locations, ...fields } = storyUpdateRequestSchema.parse(input);
        const story = await this.current(user.id, storyId, version);
        if (fields.style) await this.checkImages(user.id, fields.style.refAssetIds, "style.refAssetIds");
        await this.checkMusic(user.id, fields.style);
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
    async generateSheet(user: UserRow, storyId: string, input: unknown, { apiKeyId, idempotencyKey }: Options): Promise<{ story: StoryRecord; takeId: string; jobId: string }> {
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
        }, { apiKeyId, idempotencyKey, storyTake: { storyId, target: request.target, targetId: item.id } });
        return { story: await this.get(user.id, storyId), takeId: takeId!, jobId: job.id };
    }

    /**
     * Starts a shot's keyframe: an image job (charged like any other) from the shot, its scene's place, the reference
     * images of its characters and place, and the story's style, recorded atomically as one of the shot's takes.
     */
    async generateKeyframe(user: UserRow, storyId: string, shotId: string, input: unknown, { apiKeyId, idempotencyKey }: Options): Promise<{ story: StoryRecord; takeId: string; jobId: string }> {
        const request = storyKeyframeRequestSchema.parse(input);
        const story = await this.get(user.id, storyId);
        const scene = story.scenes.find((entry) => entry.shots.some((shot) => shot.id === shotId));
        const shot = scene?.shots.find((entry) => entry.id === shotId);
        if (!scene || !shot) throw new ApiError("NOT_FOUND");
        const model = this.imageModel(request.modelId);
        const refs = keyframeRefs(story, scene, shot, model.maxReferenceImages ?? STORY_LIMITS.maxRefAssets);
        const { job, takeId } = await this.deps.jobs.create(user, {
            kind: "image", modelId: model.id, prompt: keyframePrompt(story, scene, shot, { note: request.note, withRefs: refs.length > 0 }),
            referenceAssetIds: refs, aspectRatio: aspectFor(model, story.aspect), count: 1,
        }, { apiKeyId, idempotencyKey, storyTake: { storyId, target: "shot", targetId: shot.id } });
        return { story: await this.get(user.id, storyId), takeId: takeId!, jobId: job.id };
    }

    /**
     * Starts a shot's voice line: its voiceover and dialogue (shotVoiceLine) read aloud in the story's voice and content
     * language, a speech job (charged per character) recorded atomically as one of the shot's voice takes.
     */
    async generateVoiceLine(user: UserRow, storyId: string, shotId: string, { apiKeyId, idempotencyKey }: Options): Promise<{ story: StoryRecord; takeId: string; jobId: string }> {
        const { catalog, jobs } = this.deps;
        const story = await this.get(user.id, storyId);
        const shot = story.scenes.flatMap((scene) => scene.shots).find((entry) => entry.id === shotId);
        if (!shot) throw new ApiError("NOT_FOUND");
        const text = shotVoiceLine(shot);
        if (!text) throw new ApiError("VALIDATION_FAILED", { shotId: ["no_line"] });
        const model = catalog.get(storySpeechModel(catalog.publicEntries())?.id ?? "");
        if (!model?.enabled || model.kind !== "audio") throw new ApiError("MODEL_UNAVAILABLE");
        const { job, takeId } = await jobs.create(user, { kind: "audio", modelId: model.id, text, voice: shotVoice(story, shot), language: story.contentLocale }, {
            apiKeyId, idempotencyKey, storyTake: { storyId, target: "voice", targetId: shot.id },
        });
        return { story: await this.get(user.id, storyId), takeId: takeId!, jobId: job.id };
    }

    /**
     * Starts a shot's clip: a video job (charged like any other) that animates the shot from its keyframe, following its
     * description and camera, at the shot's length snapped to the model's, recorded atomically as one of the shot's clip takes.
     */
    async generateClip(user: UserRow, storyId: string, shotId: string, input: unknown, { apiKeyId, idempotencyKey }: Options): Promise<{ story: StoryRecord; takeId: string; jobId: string }> {
        const { catalog, jobs } = this.deps;
        const request = storyClipRequestSchema.parse(input);
        const story = await this.get(user.id, storyId);
        const scene = story.scenes.find((entry) => entry.shots.some((shot) => shot.id === shotId));
        const shot = scene?.shots.find((entry) => entry.id === shotId);
        if (!scene || !shot) throw new ApiError("NOT_FOUND");
        const model = catalog.get(request.modelId ?? storyVideoModel(catalog.publicEntries())?.id ?? "");
        if (!model?.enabled || model.kind !== "video" || !model.capabilities.includes("image_to_video_first")) throw new ApiError("MODEL_UNAVAILABLE");
        const firstFrame = await this.continueFrame(user, story, shot) ?? shot.keyframeAssetId;
        if (!firstFrame) throw new ApiError("VALIDATION_FAILED", { shotId: ["no_keyframe"] });
        const { job, takeId } = await jobs.create(user, {
            kind: "video", modelId: model.id, prompt: clipPrompt(story, scene, shot, { note: request.note }), firstFrameAssetId: firstFrame,
            aspectRatio: aspectFor(model, story.aspect), durationSec: shotClipSeconds(model, shot), resolution: storyClipResolution(model), generateAudio: false,
        }, { apiKeyId, idempotencyKey, storyTake: { storyId, target: "clip", targetId: shot.id } });
        return { story: await this.get(user.id, storyId), takeId: takeId!, jobId: job.id };
    }

    /**
     * Starts a server-driven background batch (missing keyframes, voice lines, or clips — including `continue` chaining).
     * Clients submit once and can safely close or lock their screen while the server paces jobs and sends a push on finish.
     */
    async startBatch(user: UserRow, storyId: string, input: unknown, _options: Options): Promise<{ story: StoryRecord; batch: StoryBatch }> {
        const request = storyBatchRequestSchema.parse(input);
        const story = await this.get(user.id, storyId);
        const shots = storyShots(story);
        const byId = new Map(shots.map((shot) => [shot.id, shot]));
        const clippable = clippableShots(shots);
        const eligible = (shot: Shot) => request.kind === "keyframe" ? shotNeedsKeyframe(shot)
            : request.kind === "voice" ? shotNeedsVoice(shot)
                : clippable.has(shot.id) && !shot.clipAssetId && !shotClipRunning(shot);
        const shotIds = request.shotIds?.length
            ? [...new Set(request.shotIds)].filter((id) => { const shot = byId.get(id); return Boolean(shot && eligible(shot)); })
            : shots.filter(eligible).map((shot) => shot.id);
        if (!shotIds.length) throw new ApiError("VALIDATION_FAILED", { shotIds: ["empty"] });
        // Verify model availability up front so callers fail fast instead of queueing an impossible batch.
        if (request.kind === "keyframe") this.imageModel(request.modelId);
        else if (request.kind === "voice") {
            const speech = this.deps.catalog.get(storySpeechModel(this.deps.catalog.publicEntries())?.id ?? "");
            if (!speech?.enabled || speech.kind !== "audio") throw new ApiError("MODEL_UNAVAILABLE");
        } else {
            const video = this.deps.catalog.get(request.modelId ?? storyVideoModel(this.deps.catalog.publicEntries())?.id ?? "");
            if (!video?.enabled || video.kind !== "video" || !video.capabilities.includes("image_to_video_first")) throw new ApiError("MODEL_UNAVAILABLE");
        }
        const batch = await this.deps.store.createStoryBatch({
            storyId, userId: user.id, kind: request.kind, modelId: request.modelId, shotIds, notify: request.notify,
        });
        await this.advanceBatches();
        const refreshed = await this.get(user.id, storyId);
        const current = refreshed.batches.find((item) => item.id === batch.id) ?? storyBatchToContract(batch);
        return { story: refreshed, batch: current };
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
                const batches = await this.deps.store.runningStoryBatches();
                for (const batch of batches) {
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
        if (!story) {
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
                if (prev && !prev.clipAssetId) {
                    if (failed.has(prev.id) && !shot.keyframeAssetId) {
                        failed.add(shot.id);
                        continue;
                    }
                    // Previous clip is still running or pending ahead of this shot; wait until it finishes.
                    if (batch.shotIds.includes(prev.id) || shotClipRunning(prev)) continue;
                }
            }
            try {
                if (batch.kind === "keyframe") {
                    await this.generateKeyframe(user, story.id, shot.id, { modelId: batch.modelId }, { locale: user.locale });
                } else if (batch.kind === "voice") {
                    await this.generateVoiceLine(user, story.id, shot.id, { locale: user.locale });
                } else {
                    await this.generateClip(user, story.id, shot.id, { modelId: batch.modelId }, { locale: user.locale });
                }
                runningCount++;
            } catch (error) {
                if (error instanceof ApiError) {
                    if (error.code === "RATE_LIMITED") break; // user concurrency slots full; wait for a running job to finish
                    if (error.code === "INSUFFICIENT_CREDITS" || error.code === "MODEL_UNAVAILABLE" || error.code === "ACCOUNT_SUSPENDED") {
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
     * over it and captioned, priced like any render. Recorded as the story's animatic take; the video lands in the Library.
     */
    async renderAnimatic(user: UserRow, storyId: string, input: unknown, options: Options): Promise<{ story: StoryRecord; takeId: string; jobId: string }> {
        const { resolution, notify } = storyAnimaticRequestSchema.parse(input);
        const story = await this.get(user.id, storyId);
        return this.startRender(user, story, animaticPlan(story, resolution), "animatic", notify ?? true, options);
    }

    /**
     * Starts the story's render (storyRenderPlan): each shot's clip, or its held keyframe while it has none, with its
     * voice line and captions, priced like any render. Recorded as the story's render take; the video lands in the Library.
     */
    async renderStory(user: UserRow, storyId: string, input: unknown, options: Options): Promise<{ story: StoryRecord; takeId: string; jobId: string }> {
        const { resolution, notify } = storyRenderRequestSchema.parse(input);
        const story = await this.get(user.id, storyId);
        return this.startRender(user, story, storyRenderPlan(story, resolution), "render", notify ?? true, options);
    }

    private async startRender(user: UserRow, story: StoryRecord, plan: StoryRenderPlan | null, target: "animatic" | "render", notify: boolean, { apiKeyId, idempotencyKey }: Options) {
        if (!plan) throw new ApiError("VALIDATION_FAILED", { scenes: ["no_keyframes"] });
        // Without caption support it is still made, carried by its voice lines.
        const base = this.deps.jobs.rendersCaptions ? plan.request : { ...plan.request, captions: [] };
        const { job, takeId } = await this.deps.jobs.createRender(user, { ...base, notify }, {
            apiKeyId, idempotencyKey, storyTake: { storyId: story.id, target, targetId: story.id },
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
        await this.requireDraftCredits(user.id);
        await this.moderate(user.id, apiKeyId, [story.idea, story.logline]);
        const { value: draft, credits } = await this.ask(user, {
            system: scriptPrompt(story), userText: story.idea, maxTokens: 4000, apiKeyId,
            parse: (reply) => parseScript(reply, story.targetSec), mock: () => mockScript(story),
        });
        await this.moderate(user.id, apiKeyId, [
            draft.title, draft.logline, ...draft.cast.flatMap((character) => [character.name, character.description]),
            ...draft.locations.flatMap((location) => [location.name, location.description]), ...draft.scenes.flatMap((scene) => [scene.title, scene.summary]),
        ]);
        const cast = story.cast.length ? story.cast : draft.cast.map((character) => ({ id: newId("ch"), name: character.name, description: character.description, refAssetIds: [] }));
        // The story's locations stay as they are (with their reference images); places the draft adds join them.
        const key = (name: string) => name.trim().toLowerCase();
        const locations: LocationFields[] = [...story.locations];
        for (const place of draft.locations) {
            if (locations.length >= STORY_LIMITS.maxLocations || locations.some((location) => key(location.name) === key(place.name))) continue;
            locations.push({ id: newId("lo"), name: place.name, description: place.description, refAssetIds: [] });
        }
        const placeIds = new Map(locations.map((location) => [key(location.name), location.id]));
        const updated = await this.write({
            userId: user.id, storyId, version,
            fields: {
                title: story.title || draft.title,
                logline: story.logline || draft.logline,
                cast,
                locations,
                step: story.step === "idea" ? "script" : story.step,
            },
            scenes: draft.scenes.map((scene) => ({
                id: newId("sc"), title: scene.title, summary: scene.summary, targetSec: scene.targetSec,
                ...(placeIds.get(key(scene.location)) ? { locationId: placeIds.get(key(scene.location)) } : {}), shots: [],
            })),
        });
        return { story: updated, credits };
    }

    /** Has the text model write (or rewrite) one scene's shots, optionally following the user's note. */
    async draftSceneShots(user: UserRow, storyId: string, sceneId: string, input: unknown, { apiKeyId }: Options): Promise<{ story: StoryRecord; credits: number }> {
        const { catalog } = this.deps;
        const { version, note, videoModelId } = sceneShotsDraftRequestSchema.parse(input);
        const story = await this.current(user.id, storyId, version);
        const scene = story.scenes.find((item) => item.id === sceneId);
        if (!scene) throw new ApiError("NOT_FOUND");
        const video = videoModelId ? catalog.get(videoModelId) : undefined;
        if (videoModelId && (!video?.enabled || video.kind !== "video")) throw new ApiError("VALIDATION_FAILED", { videoModelId: ["not_found"] });
        const durations = video?.durationsSec?.length ? video.durationsSec : FALLBACK_CLIP_SECONDS;
        await this.requireDraftCredits(user.id);
        await this.moderate(user.id, apiKeyId, [scene.title, scene.summary, note ?? ""]);
        const { value: shots, credits } = await this.ask(user, {
            system: shotsPrompt(story, scene, durations, note), userText: `${scene.title}\n${scene.summary}`, maxTokens: 6000, apiKeyId,
            parse: (reply) => parseShots(reply, durations, story.cast), mock: () => mockShots(story, scene, durations),
        });
        await this.moderate(user.id, apiKeyId, shots.flatMap((shot) => [shot.description, shot.camera, shot.dialogue ?? "", shot.voiceover ?? ""]));
        const updated = await this.write({ userId: user.id, storyId, version, sceneShots: { sceneId, shots: shots.map((shot) => ({ ...shot, id: newId("sh") })) } });
        return { story: updated, credits };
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

    /** A story's music must be the user's own audio file. */
    private async checkMusic(userId: string, style: { musicAssetId?: string } | undefined) {
        if (style?.musicAssetId) await this.checkAssets(userId, [style.musicAssetId], "style.musicAssetId", "audio");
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

    /** One JSON request to the drafting model, charged by tokens; the mock provider answers for free. */
    private async ask<T>(user: UserRow, { system, userText, maxTokens, apiKeyId, parse, mock }: {
        system: string; userText: string; maxTokens: number; apiKeyId?: string; parse: (reply: string) => T | null; mock: () => T;
    }): Promise<{ value: T; credits: number }> {
        const { catalog, text } = this.deps;
        const model = catalog.get(DRAFT_MODEL);
        const provider = model?.enabled ? catalog.chat(model.provider) : undefined;
        if (!model || !provider) throw new ApiError("MODEL_UNAVAILABLE");
        if (provider.mode === "mock") return { value: mock(), credits: 0 };
        const chat = await text.prepare(user, {
            model: DRAFT_MODEL,
            messages: [{ role: "system", content: system }, { role: "user", content: userText }],
            response_format: { type: "json_object" },
            max_tokens: maxTokens,
        }, { apiKeyId });
        const completion = await text.complete(chat);
        const usage = chatUsage(completion);
        const credits = usage ? textCredits(model, usage) ?? 0 : 0;
        const choice = (completion.choices as { message?: { content?: unknown } }[] | undefined)?.[0];
        const value = parse(typeof choice?.message?.content === "string" ? choice.message.content : "");
        if (value === null) throw new ApiError("PROVIDER_FAILED");
        return { value, credits };
    }
}
