import { readFile, writeFile } from "node:fs/promises";
import { retimed, toPlainText, toSrt, type SpeechResult, type TimeRange, type TranscriptSentence } from "@fantasmai/transcribe";
import { z } from "zod";
import type { Library, LocalMedia } from "./library";
import { parseSubtitles } from "./subtitles";

/** A transcript is a subtitle file the user may correct, the same as plain text, and what neither can say: when each word is said, and where nobody speaks. */
export const besideTranscript = (path: string) => ({ text: path.replace(/\.srt$/, ".txt"), times: path.replace(/\.srt$/, ".json") });

const range = { startSec: z.number(), endSec: z.number() };
const timesSchema = z.object({
    sentences: z.array(z.object({ text: z.string(), ...range, words: z.array(z.object({ at: z.number().int().nonnegative(), ...range })).optional() })),
    pauses: z.array(z.object(range)),
});

export async function saveTranscript(path: string, { sentences, pauses }: Pick<SpeechResult, "sentences" | "pauses">) {
    const beside = besideTranscript(path);
    await writeFile(path, toSrt(sentences));
    await writeFile(beside.text, toPlainText(sentences));
    await writeFile(beside.times, JSON.stringify({ sentences, pauses }));
}

/** Saves what was heard in a file as its transcript, and notes it as a file of the library. */
export async function keepTranscript(library: Library, item: LocalMedia, result: Pick<SpeechResult, "sentences" | "pauses">): Promise<LocalMedia | undefined> {
    const path = await library.freePath(library.transcripts, item.name.replace(/\.[^.]+$/, ""), "srt");
    await saveTranscript(path, result);
    return (await library.add([path], { owned: true })).added[0];
}

const cents = (seconds: number) => Math.round(seconds * 100) / 100;

/** A sentence's words as an assistant reads them: [word with its punctuation, start, end]. */
export const spokenWordTimes = ({ text, words }: TranscriptSentence): [word: string, startSec: number, endSec: number][] | undefined =>
    words?.map(({ at, startSec, endSec }, index) => [text.slice(index ? at : 0, words[index + 1]?.at).trim(), cents(startSec), cents(endSec)]);

/** A subtitle file's sentences, with their words' times and the pauses when it is a transcript made here. Corrections made to the file count. */
export async function readTranscript(item: LocalMedia): Promise<{ sentences: TranscriptSentence[]; pauses?: TimeRange[] }> {
    const cues: TranscriptSentence[] = parseSubtitles(await readFile(item.path, "utf8"));
    const saved = item.owned && item.path.endsWith(".srt") ? await readFile(besideTranscript(item.path).times, "utf8").catch(() => null) : null;
    if (!saved) return { sentences: cues };
    let times: z.infer<typeof timesSchema>;
    try { times = timesSchema.parse(JSON.parse(saved)); } catch { return { sentences: cues }; }
    const known = new Map(times.sentences.map((sentence) => [Math.round(sentence.startSec * 100), sentence]));
    return {
        pauses: times.pauses,
        sentences: cues.map((cue) => {
            const sentence = known.get(Math.round(cue.startSec * 100));
            // Moved or joined by hand: its words are somewhere else now.
            if (!sentence?.words?.length || Math.abs(sentence.endSec - cue.endSec) > 0.2) return cue;
            const { words } = sentence.text === cue.text ? sentence : retimed(sentence, cue.text);
            return { ...cue, ...(words ? { words } : {}) };
        }),
    };
}
