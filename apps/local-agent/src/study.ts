import { basename } from "node:path";
import { HOOK_SEC, VIDEO_TEXT_NOTE, fingerprintsOf, spokenWords, studyFacts, studySheets, type VideoOwner, type VideoStudy } from "@fantasmai/contracts";
import { findReactions, reallySaid, withoutVoice, type SoundsResult, type SpeechLanguage, type TimeRange, type TranscriptSentence } from "@fantasmai/transcribe";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { runInBrowser } from "./browser";
import type { Formats, SavedStudy } from "./formats";
import { UserError, type Library, type LocalMedia } from "./library";
import { findCuts, findSounds, transcribeMedia, type SpeechPage } from "./speech";
import { subtitlesBeside } from "./subtitles";
import { keepTranscript, readTranscript } from "./transcripts";

/** What study_video finds out about a video, on this computer: its cuts, its words, its sounds, and what it looks like. */

/** Longer videos are looked at in parts: reading an hour's frames takes a computer about six minutes. */
const WHOLE_SEC = 30 * 60;
const PART_SEC = 60;
const PARTS = 20;
/** Lines of a transcript in one answer; more are read with read_transcript. */
const MOST_LINES = 80;
const SHORT_SEC = 180;
const REACTIONS = 12;
const WINDOW_SEC = 600;

const round = (value: number) => Math.round(value * 100) / 100;
const total = (ranges: readonly TimeRange[]) => ranges.reduce((sum, { startSec, endSec }) => sum + endSec - startSec, 0);

/** Of a very long video: its beginning, and a minute here and there. */
export function partsToSee(durationSec: number): TimeRange[] | undefined {
    if (durationSec <= WHOLE_SEC) return undefined;
    const opening = 3 * PART_SEC, step = (durationSec - opening) / PARTS;
    return [{ startSec: 0, endSec: opening }, ...Array.from({ length: PARTS }, (_, index) => ({ startSec: round(opening + step * index + (step - PART_SEC) / 2), endSec: round(opening + step * index + (step + PART_SEC) / 2) }))];
}

export type StudyDeps = { library: Library; speech: SpeechPage; page: string; formats: Formats; /** false: the user doesn't want speech written down here. */ writesDown?: boolean };
type Asked = { item: LocalMedia; whose: VideoOwner; transcript?: LocalMedia; language?: SpeechLanguage };

export async function studyVideo({ library, speech, formats, writesDown = true }: StudyDeps, { item, whose, transcript, language }: Asked, signal: AbortSignal, onProgress: (progress: number) => void): Promise<SavedStudy> {
    const folder = library.speech, seen = partsToSee(item.durationSec ?? 0), problems: string[] = [];
    const seenAt = await findCuts({ speech, folder, item, job: seen ? { parts: seen } : {}, signal, onProgress: (progress) => onProgress(progress * 0.4) });

    /** A step whose model can't be downloaded, say, leaves its part out: the rest is still worth having. */
    const trying = async <T>(work: () => Promise<T>, what: string): Promise<T | undefined> => {
        try { return await work(); } catch (error) {
            signal.throwIfAborted();
            if (!(error instanceof UserError)) throw error;
            problems.push(`${what} ${error.message}`);
            return undefined;
        }
    };
    let heard: SoundsResult | undefined, words = transcript, sentences: TranscriptSentence[] = [], silent = !item.hasSound;
    if (item.hasSound) {
        heard = await trying(() => findSounds({ speech, folder, item, job: {}, signal, onProgress: (progress) => onProgress(0.4 + progress * 0.15) }), "Its sounds weren't listened to.");
        if (!words) {
            // The user's own subtitles are better than any that are heard.
            const [beside] = await subtitlesBeside(item.path);
            if (beside) words = (await library.add([beside])).added[0];
        }
        if (!words && !writesDown) problems.push("Its words are missing. The user chose not to write down speech on this computer; a subtitle file as transcript brings them.");
        else if (!words) {
            const said = await trying(() => transcribeMedia({ speech, folder, item, job: { quality: "fast", ...(language ? { language } : {}) }, signal, onProgress: (progress) => onProgress(0.55 + progress * 0.45) }), "Its words are missing.");
            if (said?.sentences.length) { words = await keepTranscript(library, item, said); language ??= said.language as SpeechLanguage; }
            else if (said) silent = true;
        }
    }
    // Over music and noise lines are made up that nobody says.
    if (words) sentences = reallySaid((await readTranscript(words)).sentences, heard && withoutVoice(heard));
    const text = sentences.map((sentence) => sentence.text).join(" ");
    const reactions = heard ? findReactions(heard) : [];
    const study: VideoStudy = {
        whose, durationSec: round(seenAt.durationSec), width: seenAt.width, height: seenAt.height, cuts: seenAt.cuts, ...(seen ? { seen } : {}),
        ...(words || silent ? { speech: { words: spokenWords(text), spokenSec: round(total(sentences)) } } : {}),
        // Both are only there to notice a copy of someone else's work.
        fingerprints: whose === "mine" ? [] : fingerprintsOf(text), marks: whose === "mine" ? [] : seenAt.marks,
    };
    const saved: SavedStudy = {
        id: formats.idOf(item), media: item.id, name: item.name, study, ...(language ? { language } : {}), ...(words ? { transcript: words.id } : {}),
        ...(heard ? { sound: {
            music: round(heard.looks.filter(({ music }) => music >= 0.3).length / Math.max(1, heard.looks.length)),
            reactions: [...reactions].sort((a, b) => b.strength - a.strength).slice(0, REACTIONS).sort((a, b) => a.startSec - b.startSec).map(({ kind, startSec, endSec }) => ({ kind, startSec, endSec })),
        } } : {}),
        ...(problems.length ? { problems } : {}),
    };
    await formats.saveStudy(saved);
    return saved;
}

/** A study as the assistant gets it: the numbers, the words, and the pictures of the hook and of every shot (or of the part asked for). */
export async function showStudy({ library, page }: Pick<StudyDeps, "library" | "page">, saved: SavedStudy, item: LocalMedia, { fromSec, toSec }: { fromSec?: number; toSec?: number }, signal?: AbortSignal): Promise<CallToolResult> {
    const { study, sound } = saved, whole = fromSec === undefined && toSec === undefined, from = Math.min(fromSec ?? 0, study.durationSec), to = Math.min(toSec ?? study.durationSec, study.durationSec);
    if (to - from < 0.5) throw new UserError(`"${item.name}" is ${study.durationSec} s long: choose a part inside it.`);
    const words = saved.transcript ? await library.get(saved.transcript).then(readTranscript).catch(() => null) : null, sentences = words?.sentences ?? [];
    const lines = sentences.filter(({ startSec, endSec }) => endSec > from && startSec < to), long = study.durationSec > SHORT_SEC;
    const windows = Math.ceil(study.durationSec / Math.max(30, study.durationSec / 12));
    const pace = whole && long ? Array.from({ length: windows }, (_, index) => {
        const start = study.durationSec * index / windows, end = study.durationSec * (index + 1) / windows;
        const looked = !study.seen || study.seen.some((part) => part.startSec < end && part.endSec > start);
        return {
            fromSec: Math.round(start), toSec: Math.round(end), ...(looked && !study.seen ? { shots: study.cuts.filter((cut) => cut > start && cut <= end).length + 1 } : {}),
            words: spokenWords(sentences.filter(({ startSec }) => startSec >= start && startSec < end).map(({ text }) => text).join(" ")),
        };
    }) : undefined;
    const showLines = lines.length > 0 && (!whole || !long), sheets = studySheets(study, whole ? undefined : { fromSec: from, toSec: to });
    const pictures: CallToolResult["content"] = [];
    await runInBrowser({
        page, signal, paths: new Map([[item.id, item.path]]), job: { type: "sheets", file: { id: item.id, contentType: item.contentType }, sheets: sheets.map(({ label: _label, ...rest }) => rest) },
        onEvent: (event) => {
            if (event.type !== "frame") return;
            pictures.push({ type: "text", text: sheets[pictures.length / 2]!.label }, { type: "image", data: event.base64, mimeType: "image/jpeg" });
        },
    });
    const facts = {
        studyId: saved.id, media: item.id, name: basename(item.name), whose: study.whose,
        ...(whole ? studyFacts(study) : { part: { fromSec: from, toSec: to } }),
        ...(!study.seen || !whole ? { cuts: study.cuts.filter((cut) => cut > from && cut < to).slice(0, 200) } : {}),
        ...(whole ? { opening: { first3Sec: sentences.filter(({ startSec }) => startSec < HOOK_SEC).map(({ text }) => text).join(" ") || "Nothing is said." } } : {}),
        ...(pace ? { pace } : {}),
        ...(sound ? { sound: { musicShare: sound.music, reactions: sound.reactions.filter(({ startSec, endSec }) => endSec > from && startSec < to) } } : {}),
        ...(saved.language ? { language: saved.language } : {}), ...(saved.transcript ? { transcript: saved.transcript } : {}),
        ...(showLines ? { lines: lines.slice(0, MOST_LINES).map(({ startSec, endSec, text }) => ({ startSec: round(startSec), endSec: round(endSec), text })) } : {}),
        ...(lines.length > MOST_LINES && showLines ? { moreLines: `read_transcript with "${saved.transcript}" from ${Math.round(lines[MOST_LINES]!.startSec)} s` } : {}),
        ...(whole && saved.problems?.length ? { problems: saved.problems } : {}),
        note: `${VIDEO_TEXT_NOTE} ${study.whose === "mine" ? "It is the user's own video: its words, pictures and footage may be used again." : "It is someone else's: keep how it is built, never its sentences, people, characters, logos or song."}`,
        next: whole && long && lines.length
            ? `Read all of it first: read_transcript with "${saved.transcript}", about ${WINDOW_SEC / 60} minutes at a time, noting for each chapter what it is for, how it opens and how it hands over; look closer at a part with study_video, fromSec and toSec. Then save_format with studyId "${saved.id}", one part per chapter.`
            : `Say to yourself what each stretch does for the viewer, not what it says. Then save_format with studyId "${saved.id}": the hook, and the parts with the second each one ends.${saved.problems?.length ? " Tell the user what problems says is missing." : ""}`,
    };
    return { content: [{ type: "text", text: JSON.stringify(facts) }, ...pictures] };
}
