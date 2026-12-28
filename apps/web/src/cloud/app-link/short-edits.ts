import { CAPTION_LOOKS, type AppCommandInput, type ShortShotEdit } from "@fantasmai/contracts";
import { ownFootage, voiceReads, withFootage } from "../shorts/footage";
import { shotLengthFor, shotSeconds, shotVoiceId } from "../shorts/script";
import { recordShotMedia, selectTake } from "../shorts/shot-takes";
import { newShortShot, type ShortCharacter, type ShortProject, type ShortProjectShot } from "../shorts/store";
import { CommandProblem } from "./problem";
import { undone } from "./undo";

/** What an assistant sees of a Short and changes in it, apart from the page and the models (pure, tested in tests/app-link-short.test.ts). */

export type ShortFile = { id: string; kind: "image" | "video" | "audio"; title: string; durationSec?: number };
export type ShortEditTools = {
    /** The files the edit names, already in the Library. */
    files: ReadonlyMap<string, ShortFile>;
    /** Built-in music, already in the Library. */
    music?: ShortFile;
};

const MUSIC_VOLUME = 0.25;
const DEFAULT_SHOT_SEC = 5;
/** The end of a clip, as measured, may lie a little before what was read as its length. */
const END_SLACK_SEC = 0.1;

function editShot(project: ShortProject, old: ShortProjectShot | undefined, edit: ShortShotEdit, field: string, tools: ShortEditTools): ShortProjectShot {
    const kind = edit.picture && (edit.picture === "still" ? "image" : "video");
    let shot = old ?? newShortShot(kind ?? (project.visualSource === "ai-image" ? "image" : "video"), edit.says ? shotLengthFor(edit.says) : DEFAULT_SHOT_SEC);
    const before = shot;
    // A clip and a still are made in different ways: what is there of the other kind stays among its takes.
    if (kind && kind !== shot.visualKind) shot = recordShotMedia(shot, { ...shot, visualKind: kind, localAssetId: undefined, serverAssetId: undefined, approvedFrame: undefined, clipTrim: undefined, visualStatus: "idle", visualError: undefined });
    // A frame settled on for the old words would bring back what the user wants gone.
    if (edit.shows !== undefined && edit.shows !== shot.prompt) shot = { ...shot, prompt: edit.shows, approvedFrame: undefined };
    if (edit.says !== undefined && edit.says !== shot.caption) {
        // A subtitle of its own would go on saying the old line.
        shot = { ...shot, caption: edit.says, subtitle: undefined };
        if (old && edit.seconds === undefined && !shot.localAssetId) shot = { ...shot, durationSec: Math.max(shot.durationSec, shotLengthFor(edit.says)) };
    }
    if (edit.seconds !== undefined) shot = { ...shot, durationSec: edit.seconds };
    if (edit.continues !== undefined) shot = { ...shot, continueFromPrev: edit.continues || undefined };
    if (edit.file !== undefined) {
        const file = tools.files.get(edit.file);
        if (!file || file.kind === "audio") throw new CommandProblem("no_such_file", `${field}.file`);
        const take = shot.takes?.find((item) => item.kind !== "audio" && item.assetId === file.id);
        const seconds = edit.seconds === undefined ? {} : { durationSec: edit.seconds };
        shot = recordShotMedia(shot, take ? selectTake(shot, take)
            : file.kind === "video" ? withFootage(project, { ...shot, approvedFrame: undefined }, { assetId: file.id, durationSec: file.durationSec })
                : { ...shot, ...seconds, visualKind: "image", localAssetId: file.id, serverAssetId: undefined, approvedFrame: undefined, visualStatus: "done", visualError: undefined });
        if (shot.localAssetId !== file.id) throw new CommandProblem("no_such_file", `${field}.file`);
    }
    if (edit.keepSound !== undefined) {
        const footage = ownFootage(shot);
        if (!footage) throw new CommandProblem("own_video_only", `${field}.keepSound`);
        shot = { ...shot, footage: { ...footage, sound: edit.keepSound } };
    }
    if (edit.trim !== undefined) {
        if (edit.trim && (shot.visualKind !== "video" || !shot.localAssetId)) throw new CommandProblem("not_a_video", `${field}.trim`);
        const whole = [...tools.files.values()].find(({ id }) => id === shot.localAssetId)?.durationSec ?? shot.durationSec;
        if (edit.trim && edit.trim.endSec > whole + END_SLACK_SEC) throw new CommandProblem("past_end", `${field}.trim`);
        shot = { ...shot, clipTrim: edit.trim ? { startSec: edit.trim.startSec, endSec: Math.min(edit.trim.endSec, whole) } : undefined };
    }
    return shot === before && old ? old : shot;
}

function editPeople(cast: readonly ShortCharacter[], people: NonNullable<AppCommandInput<"edit_short">["people"]>, tools: ShortEditTools): ShortCharacter[] {
    let next = [...cast];
    for (const [index, person] of people.entries()) {
        const field = `people.${index}`, old = next.find(({ name }) => name.trim().toLowerCase() === person.name.toLowerCase());
        if (person.remove) {
            if (!old) throw new CommandProblem("no_such_person", `${field}.name`);
            next = next.filter((member) => member !== old);
            continue;
        }
        const refAssetIds = person.files?.map((given, at) => {
            const file = tools.files.get(given);
            if (file?.kind !== "image") throw new CommandProblem("no_such_file", `${field}.files.${at}`);
            return file.id;
        });
        if (!old && !refAssetIds) throw new CommandProblem("missing", `${field}.files`);
        const changes = {
            ...(person.kind ? { kind: person.kind } : {}), ...(person.description === undefined ? {} : { description: person.description }),
            ...(refAssetIds ? { refAssetIds } : {}), ...(person.inEveryShot === undefined ? {} : { allShots: person.inEveryShot }),
        };
        next = old ? next.map((member) => (member === old ? { ...member, ...changes } : member))
            : [...next, { id: `ch_${crypto.randomUUID()}`, name: person.name, description: "", refAssetIds: [], allShots: true, ...changes }];
    }
    return next;
}

/** The Short with an assistant's changes, all or none. */
export function editShort(project: ShortProject, input: Omit<AppCommandInput<"edit_short">, "id">, tools: ShortEditTools): ShortProject {
    let next = { ...project };
    if (input.title !== undefined) next.title = input.title;
    if (input.pictures) next.visualSource = input.pictures === "still" ? "ai-image" : "ai-video";
    if (input.aspectRatio) next.aspectRatio = input.aspectRatio;
    if (input.resolution) next.resolution = input.resolution;
    if (input.contentLocale) next = { ...next, contentLocale: input.contentLocale, ...(next.voiceProfile ? { voiceProfile: { ...next.voiceProfile, language: input.contentLocale } } : {}) };
    if (input.style !== undefined) next = { ...next, stylePreset: "custom", customStyle: input.style };
    if (input.voiceover !== undefined) next.voiceoverEnabled = input.voiceover;
    // A voice of the user's own naming would go on being used instead.
    if (input.voice) next = { ...next, voice: input.voice, voiceProfile: undefined };
    if (input.captions) next = { ...next, captionsEnabled: input.captions !== "off", ...(input.captions === "off" ? {} : { captionStyle: { ...CAPTION_LOOKS[input.captions] } }) };
    if (input.music === "none") next.bgm = undefined;
    else if (input.music !== undefined) {
        const file = tools.files.get(input.music) ?? tools.music;
        if (file?.kind !== "audio") throw new CommandProblem("no_such_file", "music");
        next.bgm = { assetId: file.id, title: file.title, volume: next.bgm?.volume ?? MUSIC_VOLUME, duck: next.bgm?.duck ?? true };
    }
    if (input.musicVolume !== undefined) {
        if (!next.bgm) throw new CommandProblem("missing", "music");
        next.bgm = { ...next.bgm, volume: input.musicVolume };
    }
    if (input.crossfade !== undefined) next.crossfadeEnabled = input.crossfade;
    if (input.watermark !== undefined) next.branding = { ...next.branding, watermark: input.watermark || undefined };
    if (input.outro !== undefined) next.branding = { ...next.branding, outroEnabled: input.outro !== null, ...(input.outro ? { outroTitle: input.outro.title, outroSubtitle: input.outro.subtitle } : {}) };
    if (input.people) next.cast = editPeople(next.cast ?? [], input.people, tools);

    const known = new Map(next.shots.map((shot) => [shot.id, shot]));
    for (const [index, id] of (input.removeShots ?? []).entries()) if (!known.has(id)) throw new CommandProblem("no_such_shot", `removeShots.${index}`);
    if (input.shots) {
        const named = new Set<string>();
        const shots = input.shots.map((edit, index) => {
            const field = `shots.${index}`, old = edit.id === undefined ? undefined : known.get(edit.id);
            if (edit.id !== undefined && !old) throw new CommandProblem("no_such_shot", `${field}.id`);
            if (old && named.has(old.id)) throw new CommandProblem("name_taken", `${field}.id`);
            if (old) named.add(old.id);
            if (!old && !edit.shows && !edit.says && !edit.file) throw new CommandProblem("missing", `${field}.shows`);
            return editShot(next, old, edit, field, tools);
        });
        const changed = new Map(shots.map((shot) => [shot.id, shot]));
        next.shots = input.mode === "replace_all" ? shots : [...next.shots.map((shot) => changed.get(shot.id) ?? shot), ...shots.filter(({ id }) => !known.has(id))];
        // Written by hand, so the look is added to what each shot shows (shotVisualPrompt), and nothing drafts over it.
        next.scriptMode = "manual";
    }
    if (input.removeShots) next.shots = next.shots.filter(({ id }) => !input.removeShots!.includes(id));
    return next;
}

// ── Reading ─────────────────────────────────────────────────────────────────

export type ShortFacts = {
    /** A file's length, or undefined for one that isn't there any more. */
    file: (id: string) => { durationSec?: number } | undefined;
    /** Shots an assistant or the page is making right now. */
    running: boolean;
    pictureCredits: (shot: ShortProjectShot) => number | null;
    lineCredits: (shot: ShortProjectShot) => number | null;
};

const round = (value: number) => Math.round(value * 10) / 10;
const count = (list: readonly unknown[]) => list.length;

const LOOKS = Object.entries(CAPTION_LOOKS) as [string, ShortProject["captionStyle"]][];
const lookOf = ({ captionsEnabled, captionStyle }: ShortProject) => (!captionsEnabled ? "off" : LOOKS.find(([, look]) => look.position === captionStyle.position && look.size === captionStyle.size && (look.animation ?? "none") === (captionStyle.animation ?? "none") && look.color === captionStyle.color)?.[0] ?? "custom");

/** What each shot still misses. */
export function missingIn(project: ShortProject, facts: Pick<ShortFacts, "file">) {
    const picture = project.shots.filter((shot) => !shot.localAssetId || !facts.file(shot.localAssetId));
    const line = project.shots.filter((shot) => { const id = shotVoiceId(shot, project); return voiceReads(project, shot) && shot.caption.trim() && (!id || !facts.file(id)); });
    return { pictures: picture.filter((shot) => shot.visualKind === "image"), clips: picture.filter((shot) => shot.visualKind === "video"), voices: line };
}

function viewShot(project: ShortProject, shot: ShortProjectShot, number: number, facts: ShortFacts) {
    const media = shot.localAssetId ? facts.file(shot.localAssetId) : undefined, voice = shotVoiceId(shot, project), voiceThere = voice && facts.file(voice);
    const own = ownFootage(shot), reads = voiceReads(project, shot), playedSec = shot.visualKind === "video" && media ? shotSeconds(shot, media.durationSec) : undefined;
    const making = facts.running ? [...(shot.visualStatus === "running" ? ["picture"] : []), ...(shot.voiceStatus === "running" ? ["voice"] : [])] : [];
    const problems = [
        ...(!shot.prompt.trim() && !shot.caption.trim() && !media ? ["It says and shows nothing: give shows, or says."] : []),
        ...(voiceThere && reads && playedSec && shot.voiceAtSec === undefined && shot.voiceDurationSec && shot.voiceDurationSec > playedSec + 0.2
            ? [`Its line takes ${round(shot.voiceDurationSec)} s but the clip plays ${round(playedSec)} s, so the end of the line is cut off. Shorten the line, or give more seconds and make the shot again.`] : []),
    ];
    const others = (shot.takes ?? []).filter((take) => take.kind !== "audio" && take.assetId !== shot.localAssetId && facts.file(take.assetId));
    return {
        id: shot.id, number, ...(shot.prompt ? { shows: shot.prompt } : {}), ...(shot.caption ? { says: shot.caption } : {}),
        picture: shot.visualKind === "image" ? "still" : "clip", seconds: round(playedSec ?? shot.durationSec),
        ...(media ? { file: `file/${shot.localAssetId}` } : {}), ...(own ? { ownVideo: true, keepSound: own.sound } : {}), ...(shot.clipTrim ? { trim: shot.clipTrim } : {}),
        ...(shot.continueFromPrev ? { continues: true } : {}),
        ...(shot.caption && reads ? { voice: voiceThere ? "read" : "missing" } : {}),
        ...(making.length ? { making } : {}),
        ...(!making.length && (shot.visualStatus === "failed" || shot.voiceStatus === "failed") ? { failed: (shot.visualStatus === "failed" ? shot.visualError : shot.voiceError) || "It couldn't be made." } : {}),
        ...(others.length ? { otherTakes: others.slice(0, 6).map((take) => `file/${take.assetId}`) } : {}),
        ...(problems.length ? { problem: problems.join(" ") } : {}),
    };
}

/** A Short as an assistant reads it: fields as edit_short takes them, what is missing and what that costs. */
export function viewShort(project: ShortProject, facts: ShortFacts) {
    const { pictures, clips, voices } = missingIn(project, facts);
    const sum = (list: readonly ShortProjectShot[], price: (shot: ShortProjectShot) => number | null) => list.reduce<number | null>((total, shot) => { const credits = price(shot); return total === null || credits === null ? null : total + credits; }, 0);
    const people = (project.cast ?? []).map(({ name, kind, description, allShots, refAssetIds }) => ({ name, ...(kind ? { kind } : {}), ...(description ? { description } : {}), files: refAssetIds.map((id) => `file/${id}`), inEveryShot: allShots }));
    const videos = project.renders.filter(({ assetId }) => facts.file(assetId)).slice(0, 5);
    return {
        title: project.title || project.topic, ...(project.topic && project.topic !== project.title ? { idea: project.topic } : {}),
        shots: project.shots.map((shot, index) => viewShot(project, shot, index + 1, facts)),
        aspectRatio: project.aspectRatio, resolution: project.resolution, contentLocale: project.contentLocale,
        style: project.stylePreset === "custom" ? project.customStyle : project.stylePreset,
        voiceover: project.voiceoverEnabled, ...(project.voiceoverEnabled ? { voice: project.voiceProfile?.voice ?? project.voice } : {}), captions: lookOf(project),
        ...(project.bgm ? { music: { title: project.bgm.title, volume: project.bgm.volume } } : {}), crossfade: project.crossfadeEnabled,
        ...(project.branding?.watermark ? { watermark: project.branding.watermark } : {}), ...(project.branding?.outroEnabled ? { outro: { title: project.branding.outroTitle, subtitle: project.branding.outroSubtitle } } : {}),
        ...(people.length ? { people } : {}),
        missing: { pictures: count(pictures), voices: count(voices), clips: count(clips) },
        missingCredits: { pictures: sum(pictures, facts.pictureCredits), voices: sum(voices, facts.lineCredits), clips: sum(clips, facts.pictureCredits) },
        ...(videos.length ? { videos: videos.map(({ assetId, durationSec, aspectRatio, resolution, createdAt }) => ({ file: `file/${assetId}`, seconds: round(durationSec), aspectRatio, resolution, createdAt })) } : {}),
    };
}

// ── Taking back ─────────────────────────────────────────────────────────────

const edited = (now: Record<string, unknown>, after: Record<string, unknown>) => now.prompt !== after.prompt || now.caption !== after.caption;
/** An edit taken back. A shot it added stays when the user wrote in it since. A line that is back is heard as it was read before. */
export function undoneShort(before: ShortProject, after: ShortProject, now: ShortProject): ShortProject {
    const project = { ...undone({ ...before, renders: [], updatedAt: "" }, { ...after, renders: [], updatedAt: "" }, { ...now, renders: [], updatedAt: "" }, edited), renders: now.renders, updatedAt: now.updatedAt };
    const old = new Map(before.shots.map((shot) => [shot.id, shot])), current = new Map(now.shots.map((shot) => [shot.id, shot]));
    return { ...project, shots: project.shots.map((shot) => {
        const was = old.get(shot.id);
        if (!was?.voiceLocalAssetId || shot.caption !== was.caption || shot.caption === current.get(shot.id)?.caption) return shot;
        const { voiceLocalAssetId, voiceServerAssetId, voiceDurationSec, voiceText, voiceUsed, voiceStatus } = was;
        return { ...shot, voiceLocalAssetId, voiceServerAssetId, voiceDurationSec, voiceText, voiceUsed, voiceStatus, voiceError: undefined };
    }) };
}

/** Shots made again show what they showed before, unless the user has picked something else since. What was made stays among their takes. */
export function withOldPictures(now: ShortProject, before: readonly ShortProjectShot[], made: ReadonlyMap<string, string>): ShortProject {
    const old = new Map(before.map((shot) => [shot.id, shot]));
    return { ...now, shots: now.shots.map((shot) => {
        const was = old.get(shot.id);
        if (!was?.localAssetId || !made.has(shot.id) || shot.localAssetId !== made.get(shot.id)) return shot;
        const { visualKind, localAssetId, serverAssetId, durationSec, motion, clipTrim, approvedFrame, footage } = was;
        // recordShotMedia looks the trim up among the takes, where the old one may not be.
        return { ...recordShotMedia(shot, { ...shot, visualKind, localAssetId, serverAssetId, durationSec, motion, approvedFrame, footage, visualStatus: "done", visualError: undefined }), clipTrim };
    }) };
}

