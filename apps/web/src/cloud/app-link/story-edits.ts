import { continuesFrom, hasPicture, pictureToWaitFor, shotClipRunning, shotNeedsKeyframe, shotNeedsVoice, storyShots, type AppMake, type Shot, type StoryRecord } from "@fantasmai/contracts";
import type { LocalScene, LocalShot, LocalStory } from "../stories/local-model";
import { undone } from "./undo";

/** What an assistant's work on a story of this browser needs apart from the page (pure, tested in tests/app-link-story.test.ts). */

const FILE_FIELDS = new Set(["refAssetIds", "musicAssetId", "logoAssetId", "keyframeAssetId", "clipAssetId", "voiceAssetId", "assetId"]);

/** Every file id in a story, or a change of one, as `rename` says; `field` is where it stands. */
export async function withFiles(value: unknown, rename: (id: string, field: string, kind: "image" | "video" | "audio") => string | Promise<string>, path = ""): Promise<unknown> {
    if (Array.isArray(value)) return Promise.all(value.map((item, index) => withFiles(item, rename, `${path}${index}.`)));
    if (typeof value !== "object" || value === null) return value;
    return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([key, item]) => {
        const field = `${path}${key}`, kind = key === "clipAssetId" ? "video" as const : key === "musicAssetId" || key === "voiceAssetId" ? "audio" as const : "image" as const;
        if (!FILE_FIELDS.has(key)) return [key, await withFiles(item, rename, `${field}.`)];
        if (Array.isArray(item)) return [key, await Promise.all(item.map((id: string, index) => rename(id, `${field}.${index}`, kind)))];
        return [key, typeof item === "string" ? await rename(item, field, kind) : item];
    })));
}

const WORDS = ["description", "dialogue", "voiceover", "name", "title", "summary"];
const written = (doc: LocalStory) => {
    const { title, idea, logline, format, aspect, targetSec, contentLocale, step, style, cast, locations, scenes } = doc;
    return { title, idea, logline, format, aspect, targetSec, contentLocale, step, style, cast, locations, scenes };
};

/** An edit taken back. What the user wrote in since stays, and shots that come back have what was made for them. */
export function undoneStory(before: LocalStory, after: LocalStory, now: LocalStory): LocalStory {
    const back = undone(written(before), written(after), written(now), (item, was) => WORDS.some((key) => item[key] !== was[key]));
    // A shot moved to another scene and changed there since would be in both.
    const seen = new Set<string>(), scenes = back.scenes.map((scene): LocalScene => ({ ...scene, shots: scene.shots.filter(({ id }) => !seen.has(id) && Boolean(seen.add(id))) }));
    const here = new Set([...seen, ...back.cast.map(({ id }) => id), ...back.locations.map(({ id }) => id)]), known = new Set(now.takes.map(({ id }) => id));
    const takes = [...now.takes, ...before.takes.filter((take) => !known.has(take.id) && take.status === "succeeded" && here.has(take.targetId))];
    return { ...now, ...back, scenes, takes, version: now.version + 1 };
}

export type MadeShot = { picture?: string; clip?: string };
/** The files a shot shows, by its id: before a run, or made in it. */
export type ShotFiles = ReadonlyMap<string, MadeShot>;

/** Shots made again show what they showed before, unless the user has picked something else since. What was made stays among their takes. */
export function withOldTakes(now: LocalStory, before: ShotFiles, made: ShotFiles, trims: ReadonlyMap<string, LocalShot["clipTrim"]>): LocalStory {
    const restored = (shot: LocalShot): LocalShot => {
        const was = before.get(shot.id), is = made.get(shot.id);
        if (!was || !is) return shot;
        const next = { ...shot };
        if (is.picture && shot.keyframeAssetId === is.picture) next.keyframeAssetId = was.picture;
        if (shot.clipAssetId === undefined ? next.keyframeAssetId !== shot.keyframeAssetId : shot.clipAssetId === is.clip) {
            next.clipAssetId = was.clip;
            next.clipTrim = trims.get(shot.id);
        }
        return next;
    };
    return { ...now, version: now.version + 1, scenes: now.scenes.map((scene) => ({ ...scene, shots: scene.shots.map(restored) })) };
}

// ── Making ──────────────────────────────────────────────────────────────────

/** What run_app_project makes of a shot. */
export type Priced = "pictures" | "voices" | "clips";
export type StoryJob = { id: string; after?: string; /** Made even if the one it waits for failed. */ anyway?: boolean; kind: Priced; shot: Shot; again: boolean };

export function planStory(story: StoryRecord, ids: readonly string[] | undefined, make: readonly AppMake[] | undefined): { jobs: StoryJob[]; video: boolean } {
    const steps = new Set<AppMake>(make ?? ["pictures", "voices", "clips", "video"]), shots = storyShots(story), again = new Set(ids), all = !ids || steps.has("video");
    const jobs: StoryJob[] = [], pictures = new Set<string>(), clips = new Set<string>();
    for (const shot of shots) {
        const redo = again.has(shot.id), wanted = redo || (all && !shot.hidden), previous = continuesFrom(shots, shot);
        // It starts from the last picture of the clip before it, so it needs none of its own.
        const continued = steps.has("clips") && previous && (previous.clipAssetId || clips.has(previous.id));
        if (!wanted) continue;
        if (steps.has("pictures") && !continued && (redo || shotNeedsKeyframe(shot))) {
            pictures.add(shot.id);
            // The rest of a scene is drawn after its main picture, which they follow.
            const main = pictureToWaitFor(story.scenes.find((scene) => scene.shots.some((item) => item.id === shot.id))!, shot, (item) => pictures.has(item.id) ? "coming" : hasPicture(item) ? "there" : undefined);
            jobs.push({ id: `${shot.id}:pictures`, kind: "pictures", shot, again: redo, ...(main ? { after: `${main.id}:pictures`, anyway: true } : {}) });
        }
        if (steps.has("voices") && shotNeedsVoice(shot)) jobs.push({ id: `${shot.id}:voices`, kind: "voices", shot, again: false });
        if (steps.has("clips") && (redo || (!shot.clipAssetId && !shotClipRunning(shot))) && (pictures.has(shot.id) || continued || shot.keyframeAssetId)) {
            clips.add(shot.id);
            jobs.push({ id: `${shot.id}:clips`, kind: "clips", shot, again: redo, after: continued ? `${previous.id}:clips` : `${shot.id}:pictures` });
        }
    }
    return { jobs, video: steps.has("video") };
}
