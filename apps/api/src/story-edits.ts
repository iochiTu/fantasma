import {
    CAPTION_LOOKS, FALLBACK_CLIP_SECONDS, STORY_LIMITS, aspectRatioSchema, captionStyleSchema, clipTrimSchema, shotTransitionSchema, snapDuration, speechVoiceSchema, storyShots, storyVideoModel,
    type Character, type CharacterInput, type Location, type LocationInput, type SceneInput, type Shot, type ShotInput, type StoryRecord,
} from "@fantasmai/contracts";
import { z } from "zod";
import type { Catalog } from "./catalog";
import { ApiError } from "./errors";
import type { UserRow } from "./store";
import type { StoryService } from "./stories";

/**
 * How agents change a story (mcp-stories.ts). The apps send whole lists with the version they read; an agent names only what
 * changes, by id or by name, and the change is made on the story as it is now (StoryService.edit). Nested objects are strict, so a
 * misspelled field is an error the agent sees instead of a change that silently didn't happen.
 */

const id = z.string().trim().min(1).max(100);
const text = (max: number) => z.string().trim().max(max);
const images = z.array(id).max(STORY_LIMITS.maxRefAssets);

const person = {
    id: id.optional().describe("An existing one's id. Without it, one with the same name is changed, else a new one is added."),
    name: text(60).min(1).optional(),
    description: text(1000).optional().describe("What it looks like, in detail: every picture of it is drawn from this. People: age, face, hair, build, clothes. Places: setting, era, time of day, key objects, colors."),
    refAssetIds: images.optional().describe("Image assets that show it (replaces the list, best one first). Shots are drawn to match them."),
    locked: z.boolean().optional().describe("true: its look is final; nothing about it changes until it is unlocked."),
};
const voice = speechVoiceSchema.optional().describe("The voice its dialogue is read in. Without one, the story's voice.");
export const storyCharacterInput = z.object({ ...person, voice }).strict();
export const storyLocationInput = z.object(person).strict();

const shotText = {
    description: text(1000).min(1).optional().describe("What the picture shows and what happens: who, doing what, where, framing, light. The keyframe and clip are made from it. Required for a new shot."),
    camera: text(200).optional().describe("Framing and movement, e.g. \"close-up, slow push in\"."),
    durationSec: z.number().positive().max(30).optional().describe("How long the shot is, rounded to a length the video model makes (usually 4, 6, 8, 10 or 15). Leave room to say its line (about 3 words a second). Required for a new shot."),
    characters: z.array(id).max(STORY_LIMITS.maxCast).optional().describe("Who is in the picture, by name or id."),
    dialogue: text(1000).optional().describe("What the character says, as \"Name: words\". One speaker per shot, and not together with voiceover: everything said in a shot is read as one recording in one voice, the first speaker's. \"\" removes it."),
    voiceover: text(1000).optional().describe("What the narrator says over it. \"\" removes it."),
};
const transition = shotTransitionSchema.optional().describe("\"cut\" (default), \"crossfade\" (dissolves from the shot before), or \"continue\" (its clip starts from the last frame of the clip before, for one unbroken action; it then needs no keyframe of its own, except for the preview).");
export const storyScriptInput = {
    title: text(STORY_LIMITS.titleChars).optional(),
    logline: text(STORY_LIMITS.loglineChars).optional(),
    cast: z.array(storyCharacterInput).max(STORY_LIMITS.maxCast).optional().describe("Characters to add or change; ones you leave out stay."),
    locations: z.array(storyLocationInput).max(STORY_LIMITS.maxLocations).optional().describe("Places to add or change; ones you leave out stay."),
    mode: z.enum(["replace_all", "add_or_change"]).describe("\"replace_all\": scenes is the whole script, and scenes you leave out are removed. \"add_or_change\": scenes with an id change in place, new ones go at the end, the rest stay (write a long script a scene at a time)."),
    scenes: z.array(z.object({
        id: id.optional().describe("An existing scene; {id} alone keeps it as it is."),
        title: text(STORY_LIMITS.titleChars).min(1).optional().describe("Required for a new scene."),
        summary: text(2000).optional(),
        location: id.optional().describe("Where it happens, by name or id, from locations."),
        shots: z.array(z.object({ id: id.optional().describe("An existing shot to change or move; {id} alone keeps it as it is."), ...shotText, transition }).strict()).max(STORY_LIMITS.maxShotsPerScene).optional()
            .describe("All of the scene's shots in order (ones you leave out are removed). Leave the field out to keep the scene's shots."),
    }).strict()).max(STORY_LIMITS.maxScenes),
    removeMadeShots: z.boolean().optional().describe("true: also remove shots that already have pictures, voice lines or clips (the files stay in the account)."),
};
const scriptSchema = z.object(storyScriptInput);

export const storySettingsInput = {
    title: text(STORY_LIMITS.titleChars).optional(),
    idea: text(STORY_LIMITS.ideaChars).min(1).optional(),
    logline: text(STORY_LIMITS.loglineChars).optional(),
    aspectRatio: aspectRatioSchema.optional().describe("Pictures already made keep their old shape."),
    targetSec: z.number().int().min(STORY_LIMITS.minTargetSec).max(STORY_LIMITS.maxTargetSec).optional(),
    contentLocale: z.string().min(2).max(35).optional().describe("BCP-47 language of the script and voice lines."),
    stylePreset: text(40).min(1).optional().describe("The overall look, e.g. \"cinematic\", \"anime\", \"3d animation\", \"documentary\"."),
    palette: text(300).optional().describe("Colors of every picture."),
    lighting: text(300).optional(),
    lens: text(300).optional().describe("Lens and film look."),
    avoid: text(300).optional().describe("What pictures must not show."),
    styleRefAssetIds: images.optional().describe("Image assets whose look every picture follows (replaces the list)."),
    voice: speechVoiceSchema.optional().describe("The narrator's voice. Lines read in another voice are then missing again and cost credits to read."),
    musicAssetId: id.nullable().optional().describe("Music under the whole video, turned down under voice lines: an audio asset (add_music or upload_audio). null removes it."),
    musicVolume: z.number().min(0).max(1).optional(),
    captions: z.enum(["off", "on", "viral", "karaoke", "drama", "minimal"]).optional()
        .describe("\"off\", \"on\" (as styled now), or a look: \"viral\" (big, centered, word by word), \"karaoke\", \"drama\" (bottom, spoken word highlighted), \"minimal\" (small, still)."),
    captionStyle: captionStyleSchema.optional().describe("A look of your own instead."),
    watermark: text(60).optional().describe("The user's @handle, small at the top left. \"\" removes it."),
    logoAssetId: id.nullable().optional().describe("The user's own logo, an image asset, above it. null removes it."),
};
const settingsSchema = z.object(storySettingsInput);

export const storyCastInput = {
    kind: z.enum(["character", "location"]),
    ...person, voice,
    remove: z.boolean().optional().describe("true removes it from the story."),
};
const castSchema = z.object(storyCastInput);

export const storyShotInput = {
    ...shotText, transition,
    keyframeAssetId: id.optional().describe("Use this image as the shot's keyframe: another take, or any image asset. A clip made from the old one is dropped."),
    clipAssetId: id.optional().describe("Play this video in the shot: another take, or any video asset."),
    clipTrim: clipTrimSchema.nullable().optional().describe("Play only this part of its clip, in seconds; null plays all of it."),
    hidden: z.boolean().optional().describe("true leaves the shot out of the video without deleting it."),
    remove: z.boolean().optional().describe("true removes the shot from the story (its files stay in the account)."),
};
const shotSchema = z.object(storyShotInput);

type PersonInput = z.infer<typeof storyCharacterInput>;

const refuse = (field: string, issue: string) => new ApiError("VALIDATION_FAILED", { [field]: [issue] });
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const isMade = (shot: Shot) => Boolean(shot.keyframeAssetId || shot.voiceAssetId || shot.clipAssetId || shot.takes.length || shot.voiceTakes.length || shot.clipTakes.length);

const keptShot = (shot: Shot): ShotInput => ({
    id: shot.id, description: shot.description, camera: shot.camera, durationSec: shot.durationSec, characterIds: shot.characterIds,
    dialogue: shot.dialogue, voiceover: shot.voiceover, transition: shot.transition,
});

/** The list with one entry changed or added. A locked one only changes when it is unlocked in the same call. */
function withPerson<T extends CharacterInput | LocationInput>(list: T[], { voice: voiceId, ...given }: PersonInput, field: string): T[] {
    const index = given.id ? list.findIndex((item) => item.id === given.id) : list.findIndex((item) => given.name !== undefined && same(item.name, given.name));
    if (given.id && index < 0) throw refuse(`${field}.id`, "not_found");
    const changes = Object.fromEntries(Object.entries({ ...given, voiceId }).filter(([, value]) => value !== undefined));
    if (index < 0) {
        if (!given.name) throw refuse(`${field}.name`, "required");
        return [...list, { description: "", refAssetIds: [], ...changes } as unknown as T];
    }
    const current = list[index]!;
    if (current.locked && given.locked !== false && Object.entries(changes).some(([key, value]) => JSON.stringify(value) !== JSON.stringify(current[key as keyof T]))) throw refuse(field, "locked");
    return list.map((item, at) => at === index ? { ...item, ...changes } : item);
}

const plain = <T extends Character | Location>(items: T[]) => items.map(({ takes: _takes, ...item }) => item);

function idFor(list: { id?: string; name: string }[], given: string, field: string, issue: string): string {
    const found = list.find((item) => item.id === given) ?? list.find((item) => same(item.name, given));
    if (!found?.id) throw refuse(field, `${issue}: ${given}`);
    return found.id;
}

/** Where the story is: in the account (StoryService), or in the user's browser (app-stories.ts). */
export type StoryHost = Pick<StoryService, "edit" | "update" | "putScript" | "updateShot">;

export class StoryEdits {
    constructor(private readonly deps: { stories: StoryHost; catalog: Catalog }) {}

    /** The lengths shots can have: those of the model the clips will use, as in the drafts, so the plan matches what is made. */
    shotLengths(): number[] {
        return storyVideoModel(this.deps.catalog.publicEntries())?.durationsSec ?? [...FALLBACK_CLIP_SECONDS];
    }

    private seconds(asked: number): number {
        return snapDuration(asked, this.shotLengths());
    }

    /** The script an agent wrote itself: free, unlike a draft. New cast and places are saved first, so scenes can name them. */
    async saveScript(user: UserRow, storyId: string, input: unknown): Promise<StoryRecord> {
        const request = scriptSchema.parse(input);
        const { stories } = this.deps;
        return stories.edit(user.id, storyId, async (before) => {
            let cast: CharacterInput[] = plain(before.cast);
            let locations: LocationInput[] = plain(before.locations);
            request.cast?.forEach((item, index) => { cast = withPerson(cast, item, `cast.${index}`); });
            request.locations?.forEach((item, index) => { locations = withPerson(locations, item, `locations.${index}`); });

            // Everything is checked before the first save, so a refused script leaves the story as it was.
            const shots = new Map(storyShots(before).map((shot) => [shot.id, shot]));
            const read = (cast: { id?: string; name: string }[], locations: { id?: string; name: string }[]): SceneInput[] => {
                const written = request.scenes.map((scene, index): SceneInput => {
                    const at = `scenes.${index}`;
                    const known = before.scenes.find((item) => item.id === scene.id);
                    if (scene.id && !known) throw refuse(`${at}.id`, "not_found");
                    const title = scene.title ?? known?.title;
                    if (!title) throw refuse(`${at}.title`, "required");
                    return {
                        id: scene.id, title, summary: scene.summary ?? known?.summary ?? "", targetSec: known?.targetSec,
                        locationId: scene.location ? idFor(locations, scene.location, `${at}.location`, "not_in_locations") : known?.locationId,
                        shots: scene.shots?.map((shot, shotIndex): ShotInput => {
                            const field = `${at}.shots.${shotIndex}`;
                            const old = shot.id ? shots.get(shot.id) : undefined;
                            if (shot.id && !old) throw refuse(`${field}.id`, "not_found");
                            return this.shot(old, shot, cast, field);
                        }) ?? known?.shots.map(keptShot) ?? [],
                    };
                });
                if (request.mode === "replace_all") return written;
                const changed = new Map(written.filter((scene) => scene.id).map((scene) => [scene.id, scene]));
                // A shot moved into a changed scene leaves the scene it was in.
                const moved = new Set(written.flatMap((scene) => scene.shots.map((shot) => shot.id)));
                const kept = before.scenes.map((scene) => changed.get(scene.id) ?? {
                    id: scene.id, title: scene.title, summary: scene.summary, targetSec: scene.targetSec, locationId: scene.locationId,
                    shots: scene.shots.filter((shot) => !moved.has(shot.id)).map(keptShot),
                });
                return [...kept, ...written.filter((scene) => !scene.id)];
            };
            const placeholder = <T extends { id?: string; name: string }>(items: T[]) => items.map((item) => ({ id: item.id ?? "new", name: item.name }));
            const planned = read(placeholder(cast), placeholder(locations));
            const kept = new Set(planned.flatMap((scene) => scene.shots.map((shot) => shot.id)));
            const lost = [...shots.values()].filter((shot) => !kept.has(shot.id) && isMade(shot));
            if (lost.length && !request.removeMadeShots) throw refuse("scenes", `would_remove_made_shots: ${lost.map((shot) => shot.id).join(", ")}`);

            const story = await stories.update(user, storyId, {
                version: before.version, title: request.title, logline: request.logline,
                ...(request.cast ? { cast } : {}), ...(request.locations ? { locations } : {}),
                ...(before.step === "idea" ? { step: "script" } : {}),
            });
            return stories.putScript(user, storyId, { version: story.version, scenes: read(story.cast, story.locations) });
        });
    }

    /** Adds a picture at the end that is held for exactly this long, whatever lengths the video model makes. */
    async addPicture(user: UserRow, storyId: string, { description, assetId, seconds }: { description: string; assetId: string; seconds: number }): Promise<{ story: StoryRecord; shotId: string }> {
        const story = await this.deps.stories.edit(user.id, storyId, (before) => {
            const scenes: SceneInput[] = before.scenes.map((scene) => ({
                id: scene.id, title: scene.title, summary: scene.summary, targetSec: scene.targetSec, locationId: scene.locationId, shots: scene.shots.map(keptShot),
            }));
            const shot: ShotInput = { description, camera: "", durationSec: seconds, characterIds: [], transition: "cut" }, last = scenes.at(-1);
            if (last && last.shots.length < STORY_LIMITS.maxShotsPerScene) last.shots.push(shot);
            else scenes.push({ title: description, summary: "", shots: [shot] });
            return this.deps.stories.putScript(user, storyId, { version: before.version, scenes });
        });
        const shotId = storyShots(story).at(-1)!.id;
        return { shotId, story: await this.updateShot(user, storyId, shotId, { keyframeAssetId: assetId }) };
    }

    private shot(old: Shot | undefined, given: Omit<z.infer<typeof shotSchema>, "clipTrim">, cast: { id?: string; name: string }[], field: string): ShotInput {
        const description = given.description ?? old?.description;
        if (!description) throw refuse(`${field}.description`, "required");
        if (given.durationSec === undefined && !old) throw refuse(`${field}.durationSec`, "required");
        return {
            id: old?.id, description,
            camera: given.camera ?? old?.camera ?? "",
            durationSec: given.durationSec === undefined ? old!.durationSec : this.seconds(given.durationSec),
            characterIds: given.characters?.map((item) => idFor(cast, item, `${field}.characters`, "not_in_cast")) ?? old?.characterIds ?? [],
            dialogue: given.dialogue ?? old?.dialogue,
            voiceover: given.voiceover ?? old?.voiceover,
            transition: given.transition ?? old?.transition ?? "cut",
        };
    }

    async updateSettings(user: UserRow, storyId: string, input: unknown): Promise<StoryRecord> {
        const { title, idea, logline, aspectRatio, targetSec, contentLocale, stylePreset, avoid, styleRefAssetIds, musicAssetId, logoAssetId, captions, captionStyle, ...look } = settingsSchema.parse(input);
        const style = {
            ...look, preset: stylePreset, negative: avoid, refAssetIds: styleRefAssetIds, captionStyle,
            ...(captions === undefined ? {} : { captions: captions !== "off" }),
            ...(captions && captions !== "off" && captions !== "on" ? { captionStyle: CAPTION_LOOKS[captions] } : {}),
        };
        const changes = Object.fromEntries(Object.entries(style).filter(([, value]) => value !== undefined));
        return this.deps.stories.edit(user.id, storyId, (story) => {
            const { musicAssetId: music, logoAssetId: logo, ...current } = story.style;
            const track = musicAssetId === undefined ? music : musicAssetId ?? undefined, mark = logoAssetId === undefined ? logo : logoAssetId ?? undefined;
            return this.deps.stories.update(user, storyId, {
                version: story.version, title, idea, logline, aspect: aspectRatio, targetSec, contentLocale,
                ...(Object.keys(changes).length || musicAssetId !== undefined || logoAssetId !== undefined
                    ? { style: { ...current, ...changes, ...(track ? { musicAssetId: track } : {}), ...(mark ? { logoAssetId: mark } : {}) } } : {}),
            });
        });
    }

    async updateCast(user: UserRow, storyId: string, input: unknown): Promise<StoryRecord> {
        const { kind, remove, ...given } = castSchema.parse(input);
        if (kind === "location" && given.voice) throw refuse("voice", "only_for_characters");
        return this.deps.stories.edit(user.id, storyId, (story) => {
            const list: (CharacterInput | LocationInput)[] = plain<Character | Location>(kind === "character" ? story.cast : story.locations);
            const index = given.id ? list.findIndex((item) => item.id === given.id) : list.findIndex((item) => given.name !== undefined && same(item.name, given.name));
            if (remove && index < 0) throw refuse(given.id ? "id" : "name", "not_found");
            if (remove && list[index]!.locked && given.locked !== false) throw refuse(kind, "locked");
            const next = remove ? list.filter((_, at) => at !== index) : withPerson(list, given, kind);
            return this.deps.stories.update(user, storyId, { version: story.version, [kind === "character" ? "cast" : "locations"]: next });
        });
    }

    async updateShot(user: UserRow, storyId: string, shotId: string, input: unknown): Promise<StoryRecord> {
        const { remove, keyframeAssetId, clipAssetId, clipTrim, hidden, transition: joins, ...words } = shotSchema.parse(input);
        const { stories } = this.deps;
        return stories.edit(user.id, storyId, async (before) => {
            const old = storyShots(before).find((shot) => shot.id === shotId);
            if (!old) throw new ApiError("NOT_FOUND");
            let story = before;
            if (remove || Object.values(words).some((value) => value !== undefined)) {
                story = await stories.putScript(user, storyId, {
                    version: story.version,
                    scenes: story.scenes.map((scene) => ({
                        id: scene.id, title: scene.title, summary: scene.summary, targetSec: scene.targetSec, locationId: scene.locationId,
                        shots: scene.shots.flatMap((shot) => shot.id !== shotId ? [keptShot(shot)] : remove ? [] : [this.shot(old, words, before.cast, "shot")]),
                    })),
                });
            }
            if (remove || [keyframeAssetId, clipAssetId, clipTrim, hidden, joins].every((value) => value === undefined)) return story;
            return stories.updateShot(user, storyId, shotId, { version: story.version, keyframeAssetId, clipAssetId, clipTrim, hidden, transition: joins });
        });
    }
}
