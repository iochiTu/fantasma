import { MAX_CLIP_SEC, sentencesInside, type ClipRange, type TranscriptSentence } from "@fantasmai/transcribe";

/** Choosing a clip by tapping the lines of a long video (pure, tested in tests/clipLines.test.ts). */
export type Lines = { from: number; to: number };

/** After a tap: the first starts, the next ends it (either way round), and one more starts anew. The only one tapped again lets go. */
export function tapped(chosen: Lines | undefined, line: number): Lines | undefined {
    if (!chosen || chosen.from !== chosen.to) return { from: line, to: line };
    return line === chosen.from ? undefined : { from: Math.min(line, chosen.from), to: Math.max(line, chosen.from) };
}

export const rangeOf = (sentences: readonly TranscriptSentence[], { from, to }: Lines): ClipRange => ({ startSec: sentences[from]!.startSec, endSec: sentences[to]!.endSec });
export const isTooLong = ({ startSec, endSec }: ClipRange) => endSec - startSec > MAX_CLIP_SEC - 1;
export const isTooShort = ({ startSec, endSec }: ClipRange) => endSec - startSec < 1;

/** Where the user is in the video: minutes and seconds, as in the web app. */
export function clock(seconds: number): string {
    const whole = Math.floor(seconds), hours = Math.floor(whole / 3600), rest = `${String(Math.floor(whole / 60) % 60).padStart(hours ? 2 : 1, "0")}:${String(whole % 60).padStart(2, "0")}`;
    return hours ? `${hours}:${rest}` : rest;
}

/** Which lines are in a clip, to mark them in the text. */
export function linesInClips(sentences: readonly TranscriptSentence[], clips: readonly ClipRange[]): Set<number> {
    const lines = new Set<number>();
    for (const clip of clips) {
        const inside = sentencesInside(sentences, clip);
        if (inside) for (let line = inside.from; line <= inside.to; line++) lines.add(line);
    }
    return lines;
}
