import type { AspectRatio, ModelCatalogEntry } from "./catalog";
import { FACTS_RULE, languageName, snapDuration } from "./shorts";
export { languageName };
import {
    SHOT_TRANSITIONS, STORY_LIMITS, hasPicture, pictureToFollow,
    type Character, type CharacterFields, type CharacterInput, type Location, type LocationFields, type LocationInput,
    type Scene, type SceneInput, type SceneShot, type Shot, type Story, type StoryDraftContext, type StoryOutlineDraft, type StyleBible,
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
 * What a shot's keyframe is asked for with: the frame its clip starts from, showing what the shot describes, at the scene's
 * place, with the characters in it as their looks and reference images have them, in the story's style.
 *
 * `refs` are its reference images, at most `maxRefs`: the first image of each character in it, of the place, the picture of
 * its scene it follows (`pictureToFollow`) and the first of the style, then the second of each, and so on, so every one of
 * them is shown even when the model takes few. The prompt says by number, in the order of `refs`, what each one is.
 *
 * `outdated`: shots whose picture isn't to be followed. `mayTakeNone`: the model may take no images at all (one of the user's
 * own channel), so the scene's picture goes only with others, which such a model would be asked for anyway.
 */
export function keyframeTake(
    story: PromptStory,
    scene: Pick<Scene, "title" | "summary" | "locationId"> & { shots: SceneShot[] },
    shot: Pick<Shot, "id" | "description" | "camera" | "characterIds">,
    { maxRefs, note, outdated = [], mayTakeNone = false }: { maxRefs: number; note?: string; outdated?: readonly string[]; mayTakeNone?: boolean },
): { prompt: string; refs: string[] } {
    const { people, place } = shotCast(story, scene, shot);
    const own = [...people.flatMap((character) => character.refAssetIds), ...(place?.refAssetIds ?? [])], style = story.style.refAssetIds;
    const followed = mayTakeNone && !own.length && !style.length ? undefined : pictureToFollow(scene, shot, (item) => hasPicture(item) && !outdated.includes(item.id));
    const groups = [...people.map((character) => character.refAssetIds), place?.refAssetIds ?? [], followed ? [followed.keyframeAssetId!] : [], style];
    const longest = Math.max(0, ...groups.map((ids) => ids.length));
    const refs: string[] = [];
    for (let index = 0; index < longest; index++) {
        for (const ids of groups) if (ids[index] && !refs.includes(ids[index]) && refs.length < maxRefs) refs.push(ids[index]);
    }

    const images = (ids: string[]) => {
        const numbers = ids.map((id) => refs.indexOf(id) + 1).filter(Boolean);
        return numbers.length ? `reference image${numbers.length > 1 ? "s" : ""} ${numbers.join(", ")}` : "";
    };
    const named = ({ name, description, refAssetIds }: Pick<Character, "name" | "description" | "refAssetIds">) => `${name}${images(refAssetIds) && ` (${images(refAssetIds)})`}: ${description || name}`;
    const kept = [
        ...(people.some((character) => images(character.refAssetIds)) ? ["each character's face, hair, body and clothes"] : []),
        // Only when it has an image of its own: else the scene's other picture is taken for it, and copied with its camera view.
        ...(place && images(place.refAssetIds) ? ["the place's layout, objects and colors"] : []),
    ];
    const styled = images(style.filter((id) => !own.includes(id))), followedImage = followed ? images([followed.keyframeAssetId!]) : "";
    const scenePart = [scene.title, scene.summary].filter(Boolean).join(": ");
    const prompt = cutText([
        "Keyframe for a shot in a video story: a single still frame, the first frame of the shot, framed as the camera sees it.",
        ...(shot.camera ? [`Camera: ${shot.camera}`] : []),
        `Shot: ${shot.description}`,
        ...(scenePart ? [`Scene: ${cutText(scenePart, 600)}`] : []),
        ...(place ? [`Place: ${named(place)}`] : []),
        ...(people.length ? [`Characters: ${people.map(named).join("; ")}`] : []),
        ...(kept.length ? [`Keep ${kept.join(", and ")}, exactly as in their own reference images, and use each image only for what it is named for. Several images of one character show the same one.`] : []),
        ...(followedImage ? [followLine(followedImage, Boolean(place), shot.camera)] : []),
        "No text, captions, subtitles or watermarks.",
        `Style: ${styleLine(story.style)}${styled && ` (as in ${styled}: only the style, not what is in it)`}`,
        ...(note ? [`Also: ${note}`] : []),
        ...(story.style.negative ? [`Avoid: ${story.style.negative}`] : []),
    ].join("\n"), 4000);
    return { prompt, refs };
}

/**
 * What to take from the scene's other picture. Shots of a scene without a place may be anywhere, so they share only the look.
 * People go by what the shots say, not by `characterIds`: many shots describe someone without naming them there.
 * It says where the camera is now rather than what not to copy: image models keep a reference's whole view when only told not to.
 */
function followLine(image: string, samePlace: boolean, camera: string): string {
    const lead = `Draw a new picture, not an edit of ${image}, which is another shot of this scene.`, same = "Anyone who is in both shots looks and is dressed the same.";
    return samePlace
        ? `${lead} The camera has moved since: frame this one as asked above${camera && ` (${camera})`}, from another position, so that another part of the place is behind it and things are in other positions and sizes than in that image. It is the same place, with the same objects, materials, light and colors, unless the shot above says otherwise. ${same} Add nobody who isn't in the shot above.`
        : `${lead} Take only its visual style and color treatment: the place, light, framing and poses are this shot's own, as asked above. ${same}`;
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

// ── Story script & shot drafting prompts and JSON parsers ───────────────────

const DRAFT_CAST = 6;
const DRAFT_LOCATIONS = 8;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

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

function storyContext(story: StoryDraftContext): string[] {
    const style = [story.style.preset, story.style.palette, story.style.lighting, story.style.lens].filter(Boolean).join("; ");
    return [
        story.title ? `Title: ${story.title}` : "",
        story.logline ? `Logline: ${story.logline}` : "",
        style ? `Visual style: ${style}` : "",
        story.cast.length ? `Cast:\n${story.cast.map((character) => `- ${character.name}: ${character.description}`).join("\n")}` : "",
    ].filter(Boolean);
}

/** Instructions for the script outline: logline, cast and scenes, written in the story's content language. */
export function scriptPrompt(story: StoryDraftContext): string {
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
        `- ${FACTS_RULE}`,
        "Never include real people's names or likenesses, or anything sexual, hateful or violent.",
        ...storyContext(story),
    ].join("\n");
}

/** A script reply, checked and tidied, or null when it has no usable scenes. */
export function parseScript(reply: string, targetSec: number): ScriptDraft | null {
    const json = replyJson(reply);
    if (!json) return null;
    const rawScenes = records(json.scenes).slice(0, STORY_LIMITS.maxScenes).filter((scene) => cutText(scene.title, STORY_LIMITS.titleChars));
    if (!rawScenes.length) return null;
    const even = targetSec / rawScenes.length;
    return {
        title: cutText(json.title, STORY_LIMITS.titleChars),
        logline: cutText(json.logline, STORY_LIMITS.loglineChars),
        cast: records(json.cast).slice(0, DRAFT_CAST).map((character) => ({ name: cutText(character.name, 60), description: cutText(character.description, 1000) })).filter((character) => character.name),
        locations: records(json.locations).slice(0, STORY_LIMITS.maxLocations).map((location) => ({ name: cutText(location.name, 60), description: cutText(location.description, 1000) })).filter((location) => location.name),
        scenes: rawScenes.map((scene) => {
            const seconds = Number(scene.targetSec);
            return {
                title: cutText(scene.title, STORY_LIMITS.titleChars),
                summary: cutText(scene.summary, 2000),
                targetSec: Math.round(clamp(Number.isFinite(seconds) && seconds > 0 ? seconds : even, 4, STORY_LIMITS.maxTargetSec)),
                location: cutText(scene.location, 60),
            };
        }),
    };
}

/** Turns a parsed script draft into a `StoryOutlineDraft` with fresh ids and resolved scene locations. */
export function buildOutlineDraft(story: Pick<StoryDraftContext, "cast" | "locations">, draft: ScriptDraft, credits = 0): StoryOutlineDraft {
    const newCast = story.cast.length ? [] : draft.cast.map((character) => ({ id: newStoryId("ch"), name: character.name, description: character.description }));
    const key = (name: string) => name.trim().toLowerCase();
    const places: { id: string; name: string; description: string }[] = [...story.locations];
    const newLocations: typeof places = [];
    for (const place of draft.locations) {
        if (places.length >= STORY_LIMITS.maxLocations || places.some((location) => key(location.name) === key(place.name))) continue;
        const added = { id: newStoryId("lo"), name: place.name, description: place.description };
        places.push(added);
        newLocations.push(added);
    }
    const placeIds = new Map(places.map((location) => [key(location.name), location.id]));
    return {
        title: draft.title,
        logline: draft.logline,
        newCast,
        newLocations,
        credits,
        scenes: draft.scenes.map((scene) => ({
            id: newStoryId("sc"),
            title: scene.title,
            summary: scene.summary,
            targetSec: scene.targetSec,
            ...(placeIds.get(key(scene.location)) ? { locationId: placeIds.get(key(scene.location)) } : {}),
        })),
    };
}

/** Instructions for one scene's shots, with the rest of the story for context. */
export function shotsPrompt(story: StoryDraftContext, scene: StoryDraftContext["scenes"][number], durations: number[], note?: string): string {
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
        `- ${FACTS_RULE}`,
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
            description: cutText(shot.description, 1000),
            camera: cutText(shot.camera, 200),
            durationSec: snapDuration(Number(shot.durationSec) || 6, durations),
            characterIds: [...new Set(names.map((name) => ids.get(name.trim().toLowerCase())).filter((id): id is string => !!id))],
            dialogue: cutText(shot.dialogue, 1000) || undefined,
            voiceover: cutText(shot.voiceover, 1000) || undefined,
            transition,
        };
    }).filter((shot) => shot.description);
    return shots.length ? shots : null;
}
