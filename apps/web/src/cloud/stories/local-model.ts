import {
    MIN_TRIM_SEC, newStoryId, resolveCast, resolveLocations, resolveScript, shotVoice, shotVoiceLine, storyShots,
    type Character, type GenerationStatus, type Location, type SceneWrite, type ShotTransition, type ShotWrite, type StoryCreateRequest,
    type StoryOutlineDraft, type StoryRecord, type StoryScriptRequest, type StoryShotsDraft, type StoryUpdateRequest, type Take,
} from "@fantasmai/contracts";

/**
 * Stories the web app keeps in the browser: what is stored, and how it reads as the `StoryRecord` the screens (and the
 * phone's server) use. Kept free of browser APIs so it can be tested on its own; `local-store.ts` saves it.
 *
 * It follows the server's rules (`apps/api/src/store.ts` `toStory`, `apps/api/src/stories.ts`): a shot's keyframe is the
 * one picked while its file exists, else the newest one made; its voice line is the newest reading of the line as it is
 * now, in the voice it should have now; its clip is the one picked, else the newest one made from its keyframe.
 */

/** Takes shown per character, location, shot (each of keyframes, lines and clips), animatic and render; older ones are let go. */
export const TAKES_PER_TARGET = 12;

export type TakeTarget = "character" | "location" | "shot" | "voice" | "clip" | "animatic" | "render";

/** A take as kept here: the job that makes it on the server, then the file saved in this browser. */
export type LocalTake = {
    id: string;
    target: TakeTarget;
    targetId: string;
    kind: Take["kind"];
    modelId: string;
    prompt: string;
    voice?: string;
    status: GenerationStatus;
    /** What it holds while it runs, then what it cost. */
    credits: number;
    /** The server job while it runs and until its file is saved here. */
    jobId?: string;
    /** The server credit hold for a browser render while it runs; cleared on settle. */
    holdId?: string;
    /** The file in this browser (an asset of the workbench's Library). */
    assetId?: string;
    /** A clip's first frame: the keyframe (a local file) it was made from. */
    firstFrame?: string;
    /** The file's length in seconds, for lines and clips. */
    durationSec?: number;
    errorCode?: string;
    createdAt: string;
};

export type LocalShot = {
    id: string;
    description: string;
    camera: string;
    durationSec: number;
    characterIds: string[];
    dialogue?: string;
    voiceover?: string;
    transition: ShotTransition;
    /** The keyframe picked (a local image), if any. */
    keyframeAssetId?: string;
    /** The clip picked (a local video), if any. */
    clipAssetId?: string;
    /** The Timeline's trim, for the clip it was set on. */
    clipTrim?: { assetId: string; startSec: number; endSec: number };
    hidden?: boolean;
};

export type LocalScene = { id: string; title: string; summary: string; targetSec?: number; locationId?: string; shots: LocalShot[] };

export type LocalCharacter = Omit<Character, "takes">;
export type LocalLocation = Omit<Location, "takes">;

export type LocalStory = Omit<StoryRecord, "cast" | "locations" | "scenes" | "animatic" | "render" | "batches" | "assets"> & {
    cast: LocalCharacter[];
    locations: LocalLocation[];
    scenes: LocalScene[];
    takes: LocalTake[];
    /** The phone story it was copied from, if it was. */
    importedFrom?: string;
    /** Last time this browser story synced with the cloud story record. */
    cloudSyncedAt?: string;
};

/** What the store knows about the files a story names (local asset ids). */
export type StoryFiles = {
    /** Whether the file is still in this browser, and of this kind when one is given. */
    has(id: string, kind?: "image" | "video" | "audio"): boolean;
    /** Its length in seconds, when known. */
    durationSec?(id: string): number | undefined;
};

const ALL_FILES: StoryFiles = { has: () => true };

/** A refusal with the API's code, so the screens treat it like the server's. */
export class LocalStoryError extends Error {
    constructor(readonly code: "NOT_FOUND" | "STORY_CHANGED" | "VALIDATION_FAILED", readonly fields?: Record<string, string[]>) {
        super(code);
        this.name = "LocalStoryError";
    }
}

const newest = (a: LocalTake, b: LocalTake) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0);
const publicTake = (take: LocalTake, selected: boolean): Take => ({
    id: take.id, kind: take.kind, modelId: take.modelId, prompt: take.prompt, status: take.status, credits: take.credits, selected, createdAt: take.createdAt,
    ...(take.assetId ? { assetId: take.assetId } : {}),
    ...(take.voice ? { voice: take.voice } : {}),
});

/** Takes by "target:id", newest first; a finished take whose file is gone drops out, like on the server. */
function takesByTarget(takes: LocalTake[], files: StoryFiles): Map<string, LocalTake[]> {
    const byTarget = new Map<string, LocalTake[]>();
    for (const take of [...takes].sort(newest)) {
        if (take.status === "succeeded" && !(take.assetId && files.has(take.assetId))) continue;
        const key = `${take.target}:${take.targetId}`;
        const list = byTarget.get(key) ?? [];
        if (list.length >= TAKES_PER_TARGET) continue;
        list.push(take);
        byTarget.set(key, list);
    }
    return byTarget;
}

/** The story as the screens read it. */
export function deriveStory(doc: LocalStory, files: StoryFiles = ALL_FILES): StoryRecord {
    const takes = takesByTarget(doc.takes, files);
    const refs = (ids: string[], kind: "image" | "audio" = "image") => ids.filter((id) => files.has(id, kind));
    const withTakes = <T extends { id: string; refAssetIds: string[]; locked?: boolean }>(target: "character" | "location", item: T) => {
        const refAssetIds = refs(item.refAssetIds);
        return {
            ...item, refAssetIds, locked: item.locked ?? false,
            takes: (takes.get(`${target}:${item.id}`) ?? []).map((take) => publicTake(take, !!take.assetId && refAssetIds.includes(take.assetId))),
        };
    };
    const { musicAssetId: music, logoAssetId: logo, ...style } = doc.style;
    const cast = doc.cast.map((character) => withTakes("character", character));
    const locations = doc.locations.map((location) => withTakes("location", location));
    const castIds = new Set(cast.map((character) => character.id));
    const locationIds = new Set(locations.map((location) => location.id));
    const animatic = takes.get(`animatic:${doc.id}`)?.[0];
    const render = takes.get(`render:${doc.id}`)?.[0];
    const { takes: _takes, importedFrom: _importedFrom, ...fields } = doc;
    return {
        ...fields,
        style: { ...style, refAssetIds: refs(style.refAssetIds), ...(music && files.has(music, "audio") ? { musicAssetId: music } : {}), ...(logo && files.has(logo, "image") ? { logoAssetId: logo } : {}) },
        cast, locations,
        scenes: doc.scenes.map((scene, sceneOrder) => ({
            id: scene.id, order: sceneOrder, title: scene.title, summary: scene.summary,
            ...(scene.targetSec ? { targetSec: scene.targetSec } : {}),
            ...(scene.locationId && locationIds.has(scene.locationId) ? { locationId: scene.locationId } : {}),
            shots: scene.shots.map((shot, order) => {
                const shotTakes = takes.get(`shot:${shot.id}`) ?? [];
                const picked = shot.keyframeAssetId && files.has(shot.keyframeAssetId, "image") ? shot.keyframeAssetId : undefined;
                const keyframeAssetId = picked ?? shotTakes.find((take) => take.status === "succeeded" && take.assetId)?.assetId;
                const lines = { ...(shot.dialogue !== undefined ? { dialogue: shot.dialogue } : {}), ...(shot.voiceover !== undefined ? { voiceover: shot.voiceover } : {}) };
                const characterIds = shot.characterIds.filter((id) => castIds.has(id));
                const line = shotVoiceLine(lines);
                const expectedVoice = shotVoice({ style: doc.style, cast }, { ...lines, characterIds });
                const voiceTakes = takes.get(`voice:${shot.id}`) ?? [];
                const spoken = line ? voiceTakes.find((take) => take.status === "succeeded" && take.assetId && take.prompt === line && take.voice === expectedVoice) : undefined;
                const clipTakes = takes.get(`clip:${shot.id}`) ?? [];
                const pickedClip = shot.clipAssetId && files.has(shot.clipAssetId, "video") ? shot.clipAssetId : undefined;
                const clip = pickedClip ? clipTakes.find((take) => take.assetId === pickedClip) ?? { assetId: pickedClip, durationSec: files.durationSec?.(pickedClip) }
                    : keyframeAssetId ? clipTakes.find((take) => take.status === "succeeded" && take.assetId && take.firstFrame === keyframeAssetId) : undefined;
                const trim = shot.clipTrim;
                return {
                    id: shot.id, order, description: shot.description, camera: shot.camera, durationSec: shot.durationSec, characterIds, ...lines,
                    transition: shot.transition,
                    ...(keyframeAssetId ? { keyframeAssetId } : {}),
                    takes: shotTakes.map((take) => publicTake(take, !!take.assetId && take.assetId === keyframeAssetId)),
                    ...(spoken ? { voiceAssetId: spoken.assetId, ...(spoken.durationSec ? { voiceSec: spoken.durationSec } : {}) } : {}),
                    voiceTakes: voiceTakes.map((take) => publicTake(take, take === spoken)),
                    ...(clip?.assetId ? { clipAssetId: clip.assetId, ...(clip.durationSec ? { clipSec: clip.durationSec } : {}) } : {}),
                    clipTakes: clipTakes.map((take) => publicTake(take, !!take.assetId && take.assetId === clip?.assetId)),
                    ...(trim && clip?.assetId && trim.assetId === clip.assetId ? { clipTrim: { startSec: trim.startSec, endSec: trim.endSec } } : {}),
                    ...(shot.hidden ? { hidden: true } : {}),
                };
            }),
        })),
        ...(animatic ? { animatic: publicTake(animatic, true) } : {}),
        ...(render ? { render: publicTake(render, true) } : {}),
        batches: [],
    };
}

// ── Changes ─────────────────────────────────────────────────────────────────
// Each returns the changed story; one that changes what the user wrote moves the version on (`edited`), like the
// server's writes, while takes don't (a take's progress isn't an edit to clash with).

const edited = (doc: LocalStory, now: string): LocalStory => ({ ...doc, version: doc.version + 1, updatedAt: now });

function requireFiles(files: StoryFiles, ids: string[], field: string, kind: "image" | "video" | "audio") {
    if (ids.some((id) => !files.has(id, kind))) throw new LocalStoryError("VALIDATION_FAILED", { [field]: ["not_found"] });
}

export function createStory(request: StoryCreateRequest, { id = newStoryId("st"), now, locale }: { id?: string; now: string; locale: string }): LocalStory {
    return {
        id, projectId: request.projectId ?? null, title: request.title ?? "", idea: request.idea, format: request.format, aspect: request.aspect,
        targetSec: request.targetSec, contentLocale: request.contentLocale ?? locale, logline: "", step: "idea", style: request.style,
        cast: [], locations: [], scenes: [], takes: [], spentCredits: 0, version: 1, createdAt: now, updatedAt: now,
    };
}

const storedCast = (cast: ReturnType<typeof resolveCast>): LocalCharacter[] => cast.map((character) => ({
    id: character.id, name: character.name, description: character.description, refAssetIds: character.refAssetIds ?? [], locked: character.locked ?? false,
    ...(character.voiceId ? { voiceId: character.voiceId } : {}),
}));
const storedLocations = (locations: ReturnType<typeof resolveLocations>["locations"]): LocalLocation[] => locations.map((location) => ({
    id: location.id, name: location.name, description: location.description, refAssetIds: location.refAssetIds ?? [], locked: location.locked ?? false,
}));

/** PATCH /v1/stories/:id, here. */
export function applyUpdate(doc: LocalStory, request: StoryUpdateRequest, files: StoryFiles, now: string): LocalStory {
    const { version: _version, cast, locations, ...fields } = request;
    if (fields.style) requireFiles(files, fields.style.refAssetIds, "style.refAssetIds", "image");
    if (fields.style?.musicAssetId) requireFiles(files, [fields.style.musicAssetId], "style.musicAssetId", "audio");
    if (fields.style?.logoAssetId) requireFiles(files, [fields.style.logoAssetId], "style.logoAssetId", "image");
    for (const [index, character] of (cast ?? []).entries()) requireFiles(files, character.refAssetIds, `cast.${index}.refAssetIds`, "image");
    for (const [index, location] of (locations ?? []).entries()) requireFiles(files, location.refAssetIds, `locations.${index}.refAssetIds`, "image");
    const current = deriveStory(doc, files);
    const defined = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<LocalStory>;
    return edited({
        ...doc, ...defined,
        ...(cast ? { cast: storedCast(resolveCast(current.cast, cast)) } : {}),
        ...(locations ? { locations: storedLocations(resolveLocations(current.locations, locations).locations) } : {}),
    }, now);
}

/** The scenes as written, keeping what each shot that stays already had picked (shots may move between scenes). */
function withScenes(doc: LocalStory, scenes: SceneWrite[]): LocalScene[] {
    const before = new Map(doc.scenes.flatMap((scene) => scene.shots.map((shot) => [shot.id, shot] as const)));
    return scenes.map((scene) => ({
        id: scene.id, title: scene.title, summary: scene.summary,
        ...(scene.targetSec ? { targetSec: scene.targetSec } : {}),
        ...(scene.locationId ? { locationId: scene.locationId } : {}),
        shots: scene.shots.map((shot) => withShot(before.get(shot.id), shot)),
    }));
}

function withShot(before: LocalShot | undefined, shot: ShotWrite): LocalShot {
    const { keyframeAssetId, clipAssetId, clipTrim, hidden } = before ?? {};
    return {
        id: shot.id, description: shot.description, camera: shot.camera, durationSec: shot.durationSec, characterIds: shot.characterIds, transition: shot.transition,
        ...(shot.dialogue ? { dialogue: shot.dialogue } : {}),
        ...(shot.voiceover ? { voiceover: shot.voiceover } : {}),
        ...(keyframeAssetId ? { keyframeAssetId } : {}),
        ...(clipAssetId ? { clipAssetId } : {}),
        ...(clipTrim ? { clipTrim } : {}),
        ...(hidden ? { hidden } : {}),
    };
}

/** PUT /v1/stories/:id/script, here: the whole script, and the cast and locations when sent. */
export function applyScript(doc: LocalStory, request: StoryScriptRequest, files: StoryFiles, now: string): LocalStory {
    for (const [index, character] of (request.cast ?? []).entries()) requireFiles(files, character.refAssetIds, `cast.${index}.refAssetIds`, "image");
    for (const [index, location] of (request.locations ?? []).entries()) requireFiles(files, location.refAssetIds, `locations.${index}.refAssetIds`, "image");
    const current = deriveStory(doc, files);
    const cast = request.cast ? storedCast(resolveCast(current.cast, request.cast)) : doc.cast;
    if (!request.locations) return pruned(edited({ ...doc, cast, scenes: withScenes(doc, resolveScript(current, request.scenes)) }, now));
    const { locations, ids } = resolveLocations(current.locations, request.locations);
    return pruned(edited({ ...doc, cast, locations: storedLocations(locations), scenes: withScenes(doc, resolveScript(current, request.scenes, locations, ids)) }, now));
}

/** A drafted outline (POST /v1/stories/drafts/script), applied as the server applies its own. */
export function applyOutline(doc: LocalStory, draft: StoryOutlineDraft, now: string): LocalStory {
    return pruned(edited({
        ...doc,
        title: doc.title || draft.title,
        logline: doc.logline || draft.logline,
        cast: doc.cast.length ? doc.cast : draft.newCast.map((character) => ({ ...character, refAssetIds: [], locked: false })),
        locations: [...doc.locations, ...draft.newLocations.map((location) => ({ ...location, refAssetIds: [], locked: false }))],
        step: doc.step === "idea" ? "script" : doc.step,
        scenes: draft.scenes.map((scene) => ({ ...scene, shots: [] })),
    }, now));
}

/** One scene's drafted shots (POST /v1/stories/drafts/shots), in place of its shots. */
export function applyShots(doc: LocalStory, sceneId: string, draft: StoryShotsDraft["shots"], now: string): LocalStory {
    if (!doc.scenes.some((scene) => scene.id === sceneId)) throw new LocalStoryError("NOT_FOUND");
    return pruned(edited({
        ...doc,
        scenes: doc.scenes.map((scene) => scene.id === sceneId ? { ...scene, shots: draft.map((shot) => withShot(undefined, shot)) } : scene),
    }, now));
}

export type ShotUpdate = {
    keyframeAssetId?: string;
    clipAssetId?: string;
    transition?: ShotTransition;
    clipTrim?: { startSec: number; endSec: number } | null;
    hidden?: boolean;
};

/**
 * PATCH /v1/stories/:id/shots/:shotId, here. Another keyframe lets go of a picked clip (it started from the old one); a
 * trim belongs to the clip picked with it, or to the clip the shot has now.
 */
export function applyShotUpdate(doc: LocalStory, shotId: string, update: ShotUpdate, files: StoryFiles, now: string): LocalStory {
    const shot = storyShots(deriveStory(doc, files)).find((item) => item.id === shotId);
    if (!shot) throw new LocalStoryError("NOT_FOUND");
    if (update.keyframeAssetId) requireFiles(files, [update.keyframeAssetId], "keyframeAssetId", "image");
    if (update.clipAssetId) requireFiles(files, [update.clipAssetId], "clipAssetId", "video");
    let trim: LocalShot["clipTrim"] | null | undefined;
    if (update.clipTrim) {
        const assetId = update.clipAssetId ?? (update.keyframeAssetId && update.keyframeAssetId !== shot.keyframeAssetId ? undefined : shot.clipAssetId);
        if (!assetId) throw new LocalStoryError("VALIDATION_FAILED", { clipTrim: ["no_clip"] });
        const length = assetId === shot.clipAssetId ? shot.clipSec : files.durationSec?.(assetId);
        const endSec = length ? Math.min(update.clipTrim.endSec, length) : update.clipTrim.endSec;
        if (endSec - update.clipTrim.startSec < MIN_TRIM_SEC - 1e-9) throw new LocalStoryError("VALIDATION_FAILED", { clipTrim: ["past_end"] });
        trim = { assetId, startSec: update.clipTrim.startSec, endSec };
    } else if (update.clipTrim === null) trim = null;
    return edited({
        ...doc,
        scenes: doc.scenes.map((scene) => ({
            ...scene,
            shots: scene.shots.map((item) => {
                if (item.id !== shotId) return item;
                let next = { ...item };
                if (update.keyframeAssetId && update.keyframeAssetId !== item.keyframeAssetId) {
                    const { clipAssetId: _clip, ...rest } = next;
                    next = { ...rest, keyframeAssetId: update.keyframeAssetId };
                }
                if (update.clipAssetId) next.clipAssetId = update.clipAssetId;
                if (update.transition) next.transition = update.transition;
                if (trim === null) delete next.clipTrim;
                else if (trim) next.clipTrim = trim;
                if (update.hidden !== undefined) {
                    if (update.hidden) next.hidden = true;
                    else delete next.hidden;
                }
                return next;
            }),
        })),
    }, now);
}

/** Records a take that was just started; the oldest finished takes of its target beyond what is shown are let go. */
export function addTake(doc: LocalStory, take: LocalTake): LocalStory {
    return pruned({ ...doc, takes: [...doc.takes, take] });
}

/**
 * A take's progress. Once it has finished, what it cost joins the story's spent credits (taken from the job, so a
 * failed one that was refunded adds nothing).
 */
export function updateTake(doc: LocalStory, takeId: string, change: Partial<Omit<LocalTake, "id" | "target" | "targetId">>, { charged }: { charged?: number } = {}): LocalStory {
    const take = doc.takes.find((item) => item.id === takeId);
    if (!take) return doc;
    return {
        ...doc,
        takes: doc.takes.map((item) => (item.id === takeId ? { ...item, ...change } : item)),
        ...(charged ? { spentCredits: doc.spentCredits + charged } : {}),
    };
}

/** Lets go of takes nobody can see any more: of parts deleted from the story, and beyond the newest few of each target. */
function pruned(doc: LocalStory): LocalStory {
    const shots = new Set(doc.scenes.flatMap((scene) => scene.shots.map((shot) => shot.id)));
    const targets: Record<TakeTarget, Set<string>> = {
        character: new Set(doc.cast.map((character) => character.id)), location: new Set(doc.locations.map((location) => location.id)),
        shot: shots, voice: shots, clip: shots, animatic: new Set([doc.id]), render: new Set([doc.id]),
    };
    const kept = new Map<string, number>();
    const takes = [...doc.takes].sort(newest).filter((take) => {
        // A take still being made stays until it finishes, so its job is never lost track of.
        if (take.status === "queued" || take.status === "running") return true;
        if (!targets[take.target].has(take.targetId)) return false;
        const key = `${take.target}:${take.targetId}`;
        const count = kept.get(key) ?? 0;
        kept.set(key, count + 1);
        return count < TAKES_PER_TARGET * 2;
    });
    return takes.length === doc.takes.length ? doc : { ...doc, takes: doc.takes.filter((take) => takes.includes(take)) };
}

/** The files a story names: what a copy, a backup or a canvas needs to carry with it. */
export function storyFileIds(doc: LocalStory): string[] {
    return [...new Set([
        ...doc.style.refAssetIds, ...(doc.style.musicAssetId ? [doc.style.musicAssetId] : []), ...(doc.style.logoAssetId ? [doc.style.logoAssetId] : []),
        ...doc.cast.flatMap((character) => character.refAssetIds), ...doc.locations.flatMap((location) => location.refAssetIds),
        ...doc.scenes.flatMap((scene) => scene.shots.flatMap((shot) => [shot.keyframeAssetId, shot.clipAssetId].filter((id): id is string => Boolean(id)))),
        ...doc.takes.flatMap((take) => [take.assetId, take.firstFrame].filter((id): id is string => Boolean(id))),
    ])];
}

/** The list's row for a story: its size and a picture (its first keyframe, else its newest image). */
export function summarize(doc: LocalStory, files: StoryFiles = ALL_FILES) {
    const story = deriveStory(doc, files);
    const shots = storyShots(story);
    const cover = shots.find((shot) => shot.keyframeAssetId)?.keyframeAssetId
        ?? [...doc.takes].sort(newest).find((take) => take.kind === "image" && take.assetId && files.has(take.assetId, "image"))?.assetId;
    return {
        id: doc.id, title: doc.title, idea: doc.idea, format: doc.format, aspect: doc.aspect, targetSec: doc.targetSec, step: doc.step,
        sceneCount: doc.scenes.length, shotCount: shots.length, durationSec: Math.round(shots.reduce((sum, shot) => sum + shot.durationSec, 0) * 100) / 100,
        ...(cover ? { coverAssetId: cover } : {}),
        updatedAt: doc.updatedAt,
    };
}

// ── Copies of the phone's stories (import.ts) ───────────────────────────────

/** The ids of the files a server story uses. */
export function usedFiles(story: StoryRecord): string[] {
    const ids = [
        ...story.style.refAssetIds, ...(story.style.musicAssetId ? [story.style.musicAssetId] : []), ...(story.style.logoAssetId ? [story.style.logoAssetId] : []),
        ...story.cast.flatMap((character) => character.refAssetIds), ...story.locations.flatMap((location) => location.refAssetIds),
        ...storyShots(story).flatMap((shot) => [shot.keyframeAssetId, shot.voiceAssetId, shot.clipAssetId]),
        ...[story.animatic, story.render].map((take) => (take?.status === "succeeded" ? take.assetId : undefined)),
    ];
    return [...new Set(ids.filter((id): id is string => Boolean(id)))];
}

/**
 * The browser's copy of a server story, naming its files by `files` (server id → local id); a file that wasn't copied
 * drops out. The takes in use come along as takes, so the story reads the same; what the story cost comes along too.
 */
export function localFromServer(story: StoryRecord, files: ReadonlyMap<string, string>, { id = newStoryId("st"), now }: { id?: string; now: string }): LocalStory {
    const local = (assetId: string | undefined) => (assetId ? files.get(assetId) : undefined);
    const refs = (ids: string[]) => ids.map((assetId) => files.get(assetId)).filter((assetId): assetId is string => Boolean(assetId));
    const takes: LocalTake[] = [];
    const keep = (target: TakeTarget, targetId: string, take: Take | undefined, extra: Partial<LocalTake> = {}) => {
        const assetId = local(take?.assetId);
        if (!take || take.status !== "succeeded" || !assetId) return;
        takes.push({
            id: newStoryId("tk"), target, targetId, kind: take.kind, modelId: take.modelId, prompt: take.prompt, status: "succeeded", credits: take.credits,
            assetId, createdAt: take.createdAt ?? now, ...(take.voice ? { voice: take.voice } : {}), ...extra,
        });
    };
    for (const character of story.cast) for (const take of character.takes) if (take.selected) keep("character", character.id, take);
    for (const location of story.locations) for (const take of location.takes) if (take.selected) keep("location", location.id, take);
    for (const shot of storyShots(story)) {
        keep("shot", shot.id, shot.takes.find((take) => take.selected));
        keep("voice", shot.id, shot.voiceTakes.find((take) => take.selected), shot.voiceSec ? { durationSec: shot.voiceSec } : {});
        keep("clip", shot.id, shot.clipTakes.find((take) => take.selected), {
            ...(local(shot.keyframeAssetId) ? { firstFrame: local(shot.keyframeAssetId) } : {}), ...(shot.clipSec ? { durationSec: shot.clipSec } : {}),
        });
    }
    keep("animatic", "", story.animatic);
    keep("render", "", story.render);
    const doc: LocalStory = {
        id, projectId: null, title: story.title, idea: story.idea, format: story.format, aspect: story.aspect, targetSec: story.targetSec,
        contentLocale: story.contentLocale, logline: story.logline, step: story.step,
        style: { ...story.style, refAssetIds: refs(story.style.refAssetIds), musicAssetId: local(story.style.musicAssetId), logoAssetId: local(story.style.logoAssetId) },
        cast: story.cast.map(({ takes: _takes, ...character }) => ({ ...character, refAssetIds: refs(character.refAssetIds) })),
        locations: story.locations.map(({ takes: _takes, ...location }) => ({ ...location, refAssetIds: refs(location.refAssetIds) })),
        scenes: [...story.scenes].sort((a, b) => a.order - b.order).map((scene) => ({
            id: scene.id, title: scene.title, summary: scene.summary,
            ...(scene.targetSec ? { targetSec: scene.targetSec } : {}), ...(scene.locationId ? { locationId: scene.locationId } : {}),
            shots: [...scene.shots].sort((a, b) => a.order - b.order).map((shot) => {
                const keyframe = local(shot.keyframeAssetId);
                const clip = local(shot.clipAssetId);
                return {
                    id: shot.id, description: shot.description, camera: shot.camera, durationSec: shot.durationSec, characterIds: shot.characterIds,
                    transition: shot.transition,
                    ...(shot.dialogue !== undefined ? { dialogue: shot.dialogue } : {}), ...(shot.voiceover !== undefined ? { voiceover: shot.voiceover } : {}),
                    // What the phone showed in use is picked here, so the copy reads the same.
                    ...(keyframe ? { keyframeAssetId: keyframe } : {}),
                    ...(clip ? { clipAssetId: clip } : {}),
                    ...(clip && shot.clipTrim ? { clipTrim: { assetId: clip, ...shot.clipTrim } } : {}),
                    ...(shot.hidden ? { hidden: true } : {}),
                };
            }),
        })),
        takes: [], spentCredits: story.spentCredits, version: 1, createdAt: now, updatedAt: now, importedFrom: story.id,
    };
    if (!doc.style.musicAssetId) delete doc.style.musicAssetId;
    if (!doc.style.logoAssetId) delete doc.style.logoAssetId;
    // The animatic and render take name the story by its own id.
    doc.takes = takes.map((take) => (take.target === "animatic" || take.target === "render" ? { ...take, targetId: id } : take));
    return doc;
}

// ── Backups (backup.ts) ──────────────────────────────────────────────────────

/**
 * A story restored from a backup, naming its files by `files` (the backup's id → the id it got here). Files that
 * didn't come back drop out, and so do takes that hadn't finished: their jobs belong to the browser that started them.
 */
export function renameFiles(doc: LocalStory, files: ReadonlyMap<string, string>, { id = doc.id, now }: { id?: string; now: string }): LocalStory {
    const file = (assetId: string | undefined) => (assetId ? files.get(assetId) : undefined);
    const refs = (ids: string[]) => ids.map((assetId) => files.get(assetId)).filter((assetId): assetId is string => Boolean(assetId));
    const takes = doc.takes.flatMap((take): LocalTake[] => {
        const assetId = file(take.assetId);
        if (take.status !== "succeeded" || !assetId) return [];
        const { jobId: _jobId, holdId: _holdId, firstFrame, ...rest } = take;
        const frame = file(firstFrame);
        const targetId = take.target === "animatic" || take.target === "render" ? id : take.targetId;
        return [{ ...rest, targetId, assetId, ...(frame ? { firstFrame: frame } : {}) }];
    });
    const style = { ...doc.style, refAssetIds: refs(doc.style.refAssetIds) };
    const music = file(doc.style.musicAssetId);
    if (music) style.musicAssetId = music;
    else delete style.musicAssetId;
    const logo = file(doc.style.logoAssetId);
    if (logo) style.logoAssetId = logo;
    else delete style.logoAssetId;
    return {
        ...doc, id, style, takes, createdAt: doc.createdAt, updatedAt: now,
        cast: doc.cast.map((character) => ({ ...character, refAssetIds: refs(character.refAssetIds) })),
        locations: doc.locations.map((location) => ({ ...location, refAssetIds: refs(location.refAssetIds) })),
        scenes: doc.scenes.map((scene) => ({
            ...scene,
            shots: scene.shots.map(({ keyframeAssetId, clipAssetId, clipTrim, ...shot }) => {
                const keyframe = file(keyframeAssetId);
                const clip = file(clipAssetId);
                const trimmed = file(clipTrim?.assetId);
                return {
                    ...shot, ...(keyframe ? { keyframeAssetId: keyframe } : {}), ...(clip ? { clipAssetId: clip } : {}),
                    ...(clipTrim && trimmed ? { clipTrim: { ...clipTrim, assetId: trimmed } } : {}),
                };
            }),
        })),
    };
}
