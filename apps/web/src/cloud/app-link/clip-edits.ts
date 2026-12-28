import { renderCredits, type AppCommandInput, type ClipEdit } from "@fantasmai/contracts";
import { MAX_CLIP_SEC, changeFraming, clipName, framingCovers, keptParts, partsSeconds, retimed, sentenceRange, sentencesInside, shownParts, type ClipRange, type TranscriptSentence, type TwoPeople } from "@fantasmai/transcribe";
import type { Look } from "../clipping/look";
import type { Clip, Transcript } from "../transcripts/store";
import { CommandProblem } from "./problem";
import { same, undone } from "./undo";

/** What an assistant sees of a long video and its clips and changes there, apart from the page (pure, tested in tests/app-link-clips.test.ts). */

const LEAST_SEC = 1;
/** The end of a video, as read, may lie a little before what an assistant was told. */
const END_SLACK_SEC = 0.5;

function cutOf(edit: ClipEdit, old: Clip | undefined, { sentences, durationSec }: Pick<Transcript, "sentences" | "durationSec">, field: string): ClipRange {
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
function shownAs(clip: Clip, shows: NonNullable<ClipEdit["shows"]>, atSec: number | undefined, twoPeople: TwoPeople, field: string): Clip {
    if (!framingCovers(clip.framing, clip)) throw new CommandProblem("app_failed", `${field}.shows`);
    const { pairs } = clip.framing;
    if (atSec !== undefined && (atSec < clip.startSec || atSec >= clip.endSec)) throw new CommandProblem("past_end", `${field}.atSec`);
    if (shows === "both" && !pairs.some((pair) => (atSec === undefined ? pair.startSec < clip.endSec && pair.endSec > clip.startSec : pair.startSec <= atSec && atSec < pair.endSec))) throw new CommandProblem("no_two_people", `${field}.shows`);
    const starts = shows === "both" ? pairs.map(({ startSec }) => startSec) : shownParts(clip.framing, twoPeople).map(({ startSec }) => startSec);
    const framing = (atSec === undefined ? starts : [atSec]).reduce((now, at) => changeFraming(now, at, { show: shows }, twoPeople), clip.framing);
    return { ...clip, framing };
}

/** The video's clips and words with an assistant's changes, all or none. New clips come first, in the order given. */
export function editClips(video: Transcript, { clips: edits = [], corrections = [] }: Pick<AppCommandInput<"edit_clips">, "clips" | "corrections">, { newId, twoPeople, hookTitle }: { newId: () => string; twoPeople: TwoPeople; hookTitle: boolean }): Transcript {
    const sentences = [...video.sentences];
    for (const [index, { line, text }] of corrections.entries()) {
        if (!sentences[line]) throw new CommandProblem("no_such_line", `corrections.${index}.line`);
        sentences[line] = retimed(sentences[line], text);
    }
    const heard = { sentences, durationSec: video.durationSec }, corrected = corrections.map(({ line }) => sentences[line]!);
    // Its captions would still have the old words.
    let clips = (video.clips ?? []).map((clip) => (clip.assetId && corrected.some((line) => line.startSec < clip.endSec && line.endSec > clip.startSec) ? { ...clip, assetId: undefined } : clip));
    const added: Clip[] = [];
    for (const [index, edit] of edits.entries()) {
        const field = `clips.${index}`, old = edit.id === undefined ? undefined : clips.find(({ id }) => id === edit.id);
        if (edit.id !== undefined && !old) throw new CommandProblem("no_such_clip", `${field}.id`);
        if (edit.remove) {
            if (!old) throw new CommandProblem("missing", `${field}.id`);
            clips = clips.filter((clip) => clip !== old);
            continue;
        }
        if (!old && !edit.title) throw new CommandProblem("missing", `${field}.title`);
        const cut = !old || edit.startSec !== undefined || edit.endSec !== undefined ? cutOf(edit, old, heard, field) : { startSec: old.startSec, endSec: old.endSec };
        let clip: Clip = { ...(old ?? { id: newId(), title: "" }), ...cut, suggested: undefined, ...(edit.title === undefined ? {} : { title: edit.title }), ...(edit.why === undefined ? {} : { reason: edit.why }), ...(edit.cropX === undefined ? {} : { cropX: edit.cropX }) };
        if (old && (cut.startSec !== old.startSec || cut.endSec !== old.endSec)) clip.rechecked = undefined;
        if (edit.shows) clip = shownAs(clip, edit.shows, edit.atSec, twoPeople, field);
        const looksSame = old && clip.startSec === old.startSec && clip.endSec === old.endSec && (!hookTitle || clip.title === old.title) && clip.cropX === old.cropX && same(clip.framing, old.framing);
        if (!looksSame) clip.assetId = undefined;
        if (old) clips = clips.map((item) => (item === old ? clip : item));
        else added.push(clip);
    }
    return { ...video, sentences, ...(corrections.length ? { corrected: true as const } : {}), clips: [...added, ...clips] };
}

const FRAMES = { follow: "follow", fill: "fill", blur: "whole", fit: "fit" } as const;
const FRAME_NAMES = { follow: "follow", fill: "fill", whole: "blur", fit: "fit" } as const;
/** An assistant's look in the page's own words. */
export function lookChange({ frame, captions, title, ...rest }: NonNullable<AppCommandInput<"edit_clips">["look"]>): Partial<Look> {
    const change = { ...rest, ...(frame ? { framing: FRAMES[frame] } : {}), ...(captions ? { preset: captions } : {}), ...(title ? { hookTitle: title } : {}) };
    return Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined));
}
export const viewLook = ({ framing, preset, hookTitle, ...rest }: Look) => ({ ...rest, frame: FRAME_NAMES[framing], captions: preset, title: hookTitle });

// ── Reading ─────────────────────────────────────────────────────────────────

const round = (value: number) => Math.round(value * 10) / 10;

export const clipCredits = ({ pauses }: Pick<Transcript, "pauses">, clip: ClipRange, removePauses: boolean) => renderCredits(partsSeconds(removePauses && pauses ? keptParts(clip, pauses) : [clip]));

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

export function viewClip(video: Transcript, clip: Clip, look: Look, isThere: (assetId: string) => boolean) {
    const made = clip.assetId && isThere(clip.assetId);
    return {
        id: clip.id, title: clip.title || clipName(clip, video.sentences), startSec: round(clip.startSec), endSec: round(clip.endSec), seconds: round(partsSeconds(look.removePauses && video.pauses ? keptParts(clip, video.pauses) : [clip])),
        ...(clip.reason ? { why: clip.reason } : {}), ...(clip.heard ? { heard: clip.heard } : {}), ...(clip.cropX === undefined ? {} : { cropX: round(clip.cropX * 10) / 10 }),
        ...(framingCovers(clip.framing, clip) && clip.framing.pairs.length ? { twoPeopleFromSec: clip.framing.pairs.map(({ startSec }) => round(startSec)) } : {}),
        ...(clip.cutaways?.length ? { cutaways: clip.cutaways.length } : {}),
        ...(made ? { made: `file/${clip.assetId}` } : { credits: clipCredits(video, clip, look.removePauses) }),
    };
}

// ── Taking back ─────────────────────────────────────────────────────────────

const withoutFile = ({ assetId: _file, framing: _framing, ...clip }: Clip) => clip;

/** An edit taken back. Clips the user has retitled or recut since stay as they are. */
export function undoneClips(before: Transcript, after: Transcript, now: Transcript): Transcript {
    const sentences = now.sentences.length === before.sentences.length && now.sentences.length === after.sentences.length
        ? now.sentences.map((sentence, index) => undone(before.sentences[index]!, after.sentences[index]!, sentence)) : now.sentences;
    const old = new Map((before.clips ?? []).map((clip) => [clip.id, clip])), is = new Map((now.clips ?? []).map((clip) => [clip.id, clip]));
    const clips = undone(before.clips ?? [], after.clips ?? [], now.clips ?? [], (clip, was) => clip.title !== was.title || clip.startSec !== was.startSec || clip.endSec !== was.endSec)
        // A video belongs to the clip it was made from: the old one's comes back with it, one made since goes when the clip changes.
        .map((clip): Clip => { const was = old.get(clip.id), current = is.get(clip.id); return current && same(withoutFile(clip), withoutFile(current)) && same(sentences, now.sentences) ? { ...clip, assetId: current.assetId ?? clip.assetId } : { ...clip, assetId: was && same(withoutFile(clip), withoutFile(was)) ? was.assetId : undefined }; });
    return { ...now, sentences, corrected: undone(before.corrected, after.corrected, now.corrected), clips };
}

/** Assets holds AI videos as well as footage. What the app made notes what it was made for or from; what the user added has no such notes. */
export function madeWithAi(metadata: Record<string, unknown> | undefined): boolean {
    if (typeof metadata?.hasAiMedia === "boolean") return metadata.hasAiMedia;
    return Object.keys(metadata ?? {}).some((note) => !["durationSec", "source", "nodeId"].includes(note));
}
