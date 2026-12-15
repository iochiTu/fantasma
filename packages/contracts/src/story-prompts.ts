import type { AspectRatio, ModelCatalogEntry } from "./catalog";
import type {
    Character, CharacterFields, CharacterInput, Location, LocationFields, LocationInput, Scene, SceneInput, Shot, Story, StyleBible,
} from "./story";

/**
 * Story prompt builders and script helpers, shared by the API (stories it keeps for the phone) and the web app (stories
 * it keeps in the browser), so a keyframe or clip asked for from either is described the same way.
 */

/** At most `max` characters (code points) of a trimmed string; "" for anything else. */
export const cutText = (value: unknown, max: number) => (typeof value === "string" ? [...value.trim()].slice(0, max).join("") : "");

/** A new id for a story's character, location, scene or shot (`ch_…`, `lo_…`, `sc_…`, `sh_…`). */
export const newStoryId = (prefix: string) => `${prefix}_${globalThis.crypto.randomUUID()}`;

export const placeLine = (location: Pick<Location, "name" | "description">) => `${location.name}: ${location.description || location.name}`;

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

/** What a prompt reads from a story: its style, cast and places. */
export type PromptStory = Pick<Story, "style" | "cast" | "locations">;

/**
 * The prompt for a reference sheet: a character drawn three ways on a plain background, or a place with nobody in it,
 * so later keyframes can take it as a reference. `withRefs`: reference images go with it.
 */
export function sheetPrompt(story: Pick<Story, "style">, target: "character" | "location", item: Pick<Character, "name" | "description">, { note, withRefs }: { note?: string; withRefs: boolean }): string {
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
    return cutText([
        ...lines,
        `Style: ${styleLine(story.style)}`,
        ...(note ? [`Also: ${note}`] : []),
        ...(story.style.negative ? [`Avoid: ${story.style.negative}`] : []),
    ].join("\n"), 4000);
}

/** The characters a shot shows and the place its scene happens in. */
function shotCast(story: Pick<Story, "cast" | "locations">, scene: Pick<Scene, "locationId">, shot: Pick<Shot, "characterIds">) {
    return {
        people: story.cast.filter((character) => shot.characterIds.includes(character.id)),
        place: story.locations.find((location) => location.id === scene.locationId),
    };
}

/**
 * The reference images for a shot's keyframe, at most `max`: the first image of each character in it, of the place and
 * of the style, then the second of each, and so on, so every one of them is shown even when the model takes few.
 */
export function keyframeRefs(story: PromptStory, scene: Pick<Scene, "locationId">, shot: Pick<Shot, "characterIds">, max: number): string[] {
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
export function keyframePrompt(story: PromptStory, scene: Pick<Scene, "title" | "summary" | "locationId">, shot: Pick<Shot, "description" | "camera" | "characterIds">, { note, withRefs }: { note?: string; withRefs: boolean }): string {
    const { people, place } = shotCast(story, scene, shot);
    const scenePart = [scene.title, scene.summary].filter(Boolean).join(": ");
    return cutText([
        "Keyframe for a shot in a video story: a single still frame, the first frame of the shot, framed as the camera sees it.",
        `Shot: ${shot.description}`,
        ...(shot.camera ? [`Camera: ${shot.camera}`] : []),
        ...(scenePart ? [`Scene: ${cutText(scenePart, 600)}`] : []),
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
export function clipPrompt(story: PromptStory, scene: Pick<Scene, "locationId">, shot: Pick<Shot, "description" | "camera" | "characterIds">, { note }: { note?: string }): string {
    const { people, place } = shotCast(story, scene, shot);
    return cutText([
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
export const storyAspectFor = (model: Pick<ModelCatalogEntry, "aspectRatios">, wanted: AspectRatio): AspectRatio =>
    !model.aspectRatios || model.aspectRatios.includes(wanted) ? wanted : model.aspectRatios[0]!;

// ── Script edits: which ids a client's script keeps ─────────────────────────

export type ShotWrite = { id: string; description: string; camera: string; durationSec: number; characterIds: string[]; dialogue?: string; voiceover?: string; transition: Shot["transition"] };
export type SceneWrite = { id: string; title: string; summary: string; targetSec?: number; locationId?: string; shots: ShotWrite[] };

/** Keeps the ids of characters the story already has (and their lock, unless the input sets it); anything else is new. */
export function resolveCast(current: CharacterFields[], input: CharacterInput[]): CharacterFields[] {
    const known = new Map(current.map((character) => [character.id, character]));
    const used = new Set<string>();
    return input.map((character) => {
        const id = character.id && known.has(character.id) && !used.has(character.id) ? character.id : newStoryId("ch");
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
        const id = location.id && known.has(location.id) && !used.has(location.id) ? location.id : newStoryId("lo");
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
export function resolveScript(story: Pick<Story, "scenes" | "cast" | "locations">, scenes: SceneInput[], locations: Pick<LocationFields, "id">[] = story.locations, locationIds?: Map<string, string>): SceneWrite[] {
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
        const chosen = id && known.has(id) && !used.has(id) ? id : newStoryId(prefix);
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
