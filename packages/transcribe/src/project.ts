import { CommandProblem, renderCredits, same, undone, type AppCommandInput, type ClipEdit, type ClippingContent } from "@fantasmai/contracts";
import { MAX_CLIP_SEC, clipName, keptParts, partsSeconds, sentenceRange, sentencesInside, type ClipRange } from "./clips";
import { changeFraming, framingCovers, shownParts, type Framing, type TwoPeople } from "./framing";
import type { TimeRange } from "./pauses";
import { retimed, type TranscriptSentence } from "./transcript";

/** A long video with its clips, and what an assistant or the phone changes there: the same in the web app and on the server (pure, tested in tests/project.test.ts and apps/web/tests/app-link-clips.test.ts). */

export type ProjectClip = ClipRange & {
    id: string; title: string; reason?: string; score?: number; heard?: string; suggested?: boolean; rechecked?: boolean; cropX?: number;
    /** Only where the video is: the speaker's place in it, and the finished clip. */
    framing?: Framing; assetId?: string;
    /** Only in the account: some browser has the finished clip. */
    made?: true;
};
export type ProjectVideo<C extends ProjectClip = ProjectClip> = { sentences: TranscriptSentence[]; durationSec: number; pauses?: TimeRange[]; corrected?: boolean; clips?: C[] };

/** The clip after a change its finished video doesn't show. */
const withoutVideo = <C extends ProjectClip>(clip: C): C => ({ ...clip, assetId: undefined, made: undefined });

const LEAST_SEC = 1;
/** The end of a video, as read, may lie a little before what an assistant was told. */
const END_SLACK_SEC = 0.5;

function cutOf(edit: ClipEdit, old: ClipRange | undefined, { sentences, durationSec }: Pick<ProjectVideo, "sentences" | "durationSec">, field: string): ClipRange {
    const startSec = edit.startSec ?? old?.startSec, endSec = edit.endSec ?? old?.endSec;
    if (startSec === undefined) throw new CommandProblem("missing", `${field}.startSec`);
    if (endSec === undefined) throw new CommandProblem("missing", `${field}.endSec`);
    if (startSec >= durationSec || endSec > durationSec + END_SLACK_SEC) throw new CommandProblem("past_end", startSec >= durationSec ? `${field}.startSec` : `${field}.endSec`);
    if (endSec - startSec < LEAST_SEC) throw new CommandProblem("too_short", `${field}.endSec`);
    const inside = edit.exactTimes ? null : sentencesInside(sentences, { startSec, endSec });
    const range = inside ? sentenceRange(sentences, inside.from, inside.to, durationSec) : { startSec, endSec: Math.min(endSec, durationSec) };
    if (range.endSec - range.startSec > MAX_CLIP_SEC) throw new CommandProblem("too_long", `${field}.endSec`);
    if (range.endSec - range.startSec < LEAST_SEC) throw new CommandProblem("too_short", `${field}.endSec`);
    return range;
}

/** Someone, two people or the whole picture, for one part of the clip or all of it. The speaker has been looked for before. */
function shownAs<C extends ProjectClip>(clip: C, shows: NonNullable<ClipEdit["shows"]>, atSec: number | undefined, twoPeople: TwoPeople, field: string): C {
    if (!framingCovers(clip.framing, clip)) throw new CommandProblem("app_failed", `${field}.shows`);
    const { pairs } = clip.framing;
    if (atSec !== undefined && (atSec < clip.startSec || atSec >= clip.endSec)) throw new CommandProblem("past_end", `${field}.atSec`);
    if (shows === "both" && !pairs.some((pair) => (atSec === undefined ? pair.startSec < clip.endSec && pair.endSec > clip.startSec : pair.startSec <= atSec && atSec < pair.endSec))) throw new CommandProblem("no_two_people", `${field}.shows`);
    const starts = shows === "both" ? pairs.map(({ startSec }) => startSec) : shownParts(clip.framing, twoPeople).map(({ startSec }) => startSec);
    const framing = (atSec === undefined ? starts : [atSec]).reduce((now, at) => changeFraming(now, at, { show: shows }, twoPeople), clip.framing);
    return { ...clip, framing };
}

/** The video's clips and words with an assistant's changes, all or none. New clips come first, in the order given. */
export function editClips<C extends ProjectClip, V extends ProjectVideo<C>>(video: V & ProjectVideo<C>, { clips: edits = [], corrections = [] }: Pick<AppCommandInput<"edit_clips">, "clips" | "corrections">, { newId, twoPeople, hookTitle, untitled = false }: { newId: () => string; twoPeople: TwoPeople; hookTitle: boolean; /** A new clip may still be without a title. */ untitled?: boolean }): V {
    const sentences = [...video.sentences];
    for (const [index, { line, text }] of corrections.entries()) {
        if (!sentences[line]) throw new CommandProblem("no_such_line", `corrections.${index}.line`);
        sentences[line] = retimed(sentences[line], text);
    }
    const heard = { sentences, durationSec: video.durationSec }, corrected = corrections.map(({ line }) => sentences[line]!);
    // Its captions would still have the old words.
    let clips = (video.clips ?? []).map((clip) => ((clip.assetId || clip.made) && corrected.some((line) => line.startSec < clip.endSec && line.endSec > clip.startSec) ? withoutVideo(clip) : clip));
    const added: C[] = [];
    for (const [index, edit] of edits.entries()) {
        const field = `clips.${index}`, old = edit.id === undefined ? undefined : clips.find(({ id }) => id === edit.id);
        if (edit.id !== undefined && !old) throw new CommandProblem("no_such_clip", `${field}.id`);
        if (edit.remove) {
            if (!old) throw new CommandProblem("missing", `${field}.id`);
            clips = clips.filter((clip) => clip !== old);
            continue;
        }
        if (!old && !edit.title && !untitled) throw new CommandProblem("missing", `${field}.title`);
        const cut = !old || edit.startSec !== undefined || edit.endSec !== undefined ? cutOf(edit, old, heard, field) : { startSec: old.startSec, endSec: old.endSec };
        let clip = { ...(old ?? { id: newId(), title: "" }), ...cut, suggested: undefined, ...(edit.title === undefined ? {} : { title: edit.title }), ...(edit.why === undefined ? {} : { reason: edit.why }), ...(edit.cropX === undefined ? {} : { cropX: edit.cropX }) } as C;
        if (old && (cut.startSec !== old.startSec || cut.endSec !== old.endSec)) clip = { ...clip, rechecked: undefined };
        if (edit.shows) clip = shownAs(clip, edit.shows, edit.atSec, twoPeople, field);
        const looksSame = old && clip.startSec === old.startSec && clip.endSec === old.endSec && (!hookTitle || clip.title === old.title) && clip.cropX === old.cropX && same(clip.framing, old.framing);
        if (!looksSame) clip = withoutVideo(clip);
        if (old) clips = clips.map((item) => (item === old ? clip : item));
        else added.push(clip);
    }
    return { ...video, sentences, ...(corrections.length ? { corrected: true as const } : {}), clips: [...added, ...clips] };
}

/** Clips found by a sound, or without words, are cut by the second; the others on whole sentences. */
export const cutsBySecond = (clip: ClipRange & Pick<ProjectClip, "heard">, sentences: readonly TranscriptSentence[]) => Boolean(clip.heard) || !sentencesInside(sentences, clip);

/** The clip with one end a sentence (or a second) earlier or later; null where that isn't possible. */
export function trimmed({ sentences, durationSec }: Pick<ProjectVideo, "sentences" | "durationSec">, clip: ClipRange & Pick<ProjectClip, "heard">, edge: "from" | "to", step: -1 | 1): ClipRange | null {
    const inside = clip.heard ? null : sentencesInside(sentences, clip);
    if (!inside) {
        const startSec = clip.startSec + (edge === "from" ? step : 0), endSec = clip.endSec + (edge === "to" ? step : 0), length = endSec - startSec;
        return startSec >= 0 && endSec <= durationSec && length >= 2 && length <= MAX_CLIP_SEC ? { startSec, endSec } : null;
    }
    const from = inside.from + (edge === "from" ? step : 0), to = inside.to + (edge === "to" ? step : 0);
    return from >= 0 && to < sentences.length && from <= to && sentences[to]!.endSec - sentences[from]!.startSec < MAX_CLIP_SEC - 1 ? sentenceRange(sentences, from, to, durationSec) : null;
}

// ── Reading ─────────────────────────────────────────────────────────────────

const round = (value: number) => Math.round(value * 10) / 10;

export const clipCredits = ({ pauses }: Pick<ProjectVideo, "pauses">, clip: ClipRange, removePauses: boolean) => renderCredits(partsSeconds(removePauses && pauses ? keptParts(clip, pauses) : [clip]));

/** Lines as `number [start-end] words`, from a time on or only those with certain words, as many as fit. */
export function readLines(sentences: readonly TranscriptSentence[], { fromSec = 0, find }: { fromSec?: number; find?: string }, mostChars: number): { lines: string[]; nextFromSec?: number } {
    const words = find?.toLowerCase(), lines: string[] = [];
    let chars = 0;
    for (const [index, { text, startSec, endSec }] of sentences.entries()) {
        if (endSec <= fromSec || (words && !text.toLowerCase().includes(words))) continue;
        const line = `${index} [${round(startSec)}-${round(endSec)}] ${text}`;
        chars += line.length;
        if (chars > mostChars && lines.length) return { lines, nextFromSec: startSec };
        lines.push(line);
    }
    return { lines };
}

/** `made`: how its finished video is named, if there is one. */
export function viewClip(video: ProjectVideo, clip: ProjectClip & { cutaways?: readonly unknown[] }, { removePauses, made }: { removePauses: boolean; made?: string | true }) {
    return {
        id: clip.id, title: clip.title || clipName(clip, video.sentences), startSec: round(clip.startSec), endSec: round(clip.endSec), seconds: round(partsSeconds(removePauses && video.pauses ? keptParts(clip, video.pauses) : [clip])),
        ...(clip.reason ? { why: clip.reason } : {}), ...(clip.heard ? { heard: clip.heard } : {}), ...(clip.cropX === undefined ? {} : { cropX: round(clip.cropX * 10) / 10 }),
        ...(framingCovers(clip.framing, clip) && clip.framing.pairs.length ? { twoPeopleFromSec: clip.framing.pairs.map(({ startSec }) => round(startSec)) } : {}),
        ...(clip.cutaways?.length ? { cutaways: clip.cutaways.length } : {}),
        ...(made ? { made } : { credits: clipCredits(video, clip, removePauses) }),
    };
}

/** What people do and loud action, in the part of the video that is read. */
export const readReactions = (sounds: readonly (TimeRange & { kind: string })[] = [], { fromSec = 0, nextFromSec }: { fromSec?: number; nextFromSec?: number }) =>
    sounds.filter(({ endSec }) => endSec > fromSec && (nextFromSec === undefined || endSec <= nextFromSec)).slice(0, 60).map(({ kind, startSec, endSec }) => `${kind} ${Math.round(startSec)}-${Math.round(endSec)}`);

// ── Taking back, and putting together ───────────────────────────────────────

const withoutFile = <C extends ProjectClip>({ assetId: _file, made: _made, framing: _framing, ...clip }: C) => clip;
const recut = (now: { id: string }, was: { id: string }) => (["title", "startSec", "endSec"] as const).some((field) => (now as ProjectClip)[field] !== (was as ProjectClip)[field]);

/** An edit taken back. Clips the user has retitled or recut since stay as they are. */
export function undoneClips<C extends ProjectClip, V extends ProjectVideo<C>>(before: V & ProjectVideo<C>, after: V & ProjectVideo<C>, now: V & ProjectVideo<C>): V {
    const sentences = lineByLine(before.sentences, after.sentences, now.sentences) ?? now.sentences;
    const old = new Map((before.clips ?? []).map((clip) => [clip.id, clip])), is = new Map((now.clips ?? []).map((clip) => [clip.id, clip]));
    const clips = undone(before.clips ?? [], after.clips ?? [], now.clips ?? [], recut)
        // A video belongs to the clip it was made from: the old one's comes back with it, one made since goes when the clip changes.
        .map((clip): C => {
            const was = old.get(clip.id), current = is.get(clip.id);
            if (current && same(withoutFile(clip), withoutFile(current)) && same(sentences, now.sentences)) return { ...clip, assetId: current.assetId ?? clip.assetId, made: current.made ?? clip.made };
            const asBefore = was && same(withoutFile(clip), withoutFile(was));
            return { ...clip, assetId: asBefore ? was.assetId : undefined, made: asBefore ? was.made : undefined };
        });
    return { ...now, sentences, corrected: undone(before.corrected, after.corrected, now.corrected), clips };
}

/** `undone` for lines, which have no ids: only while there are as many. */
function lineByLine(before: TranscriptSentence[], after: TranscriptSentence[], now: TranscriptSentence[]): TranscriptSentence[] | null {
    if (same(before, after)) return now;
    if (same(now, after)) return before;
    return now.length === before.length && now.length === after.length ? now.map((line, index) => undone(before[index]!, after[index]!, line)) : null;
}

/**
 * Two devices changed the same project since `base`: both changes stay, and where they touched the same thing, `mine` does. A clip one of them
 * removed stays only if the other changed it. Lines are merged one by one unless one side heard them again.
 */
export function mergedProject(theirs: ClippingContent, base: ClippingContent, mine: ClippingContent): ClippingContent {
    const { sentences: _lines, clips: _clips, ...rest } = undone({ ...theirs, sentences: [], clips: [] }, { ...base, sentences: [], clips: [] }, { ...mine, sentences: [], clips: [] });
    return { ...rest, sentences: lineByLine(theirs.sentences, base.sentences, mine.sentences) ?? mine.sentences, clips: undone(theirs.clips, base.clips, mine.clips, () => true) };
}
