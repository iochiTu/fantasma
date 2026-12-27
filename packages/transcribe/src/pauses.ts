import type { SpeechSegment } from "./transcript";

/** A stretch of a file, in seconds. */
export type TimeRange = { startSec: number; endSec: number };

const FRAME_SEC = 0.02;
/** Digital silence counts as this, so one muted second doesn't make a quiet room sound loud. */
const FLOOR_DB = -60;
/** Speech and the quiet around it are at least this far apart. Closer than that something else is playing, such as music, and a cut would be heard. */
const LEAST_CONTRAST_DB = 15;
/** How far up from the quiet to the speech something counts as sound. */
const SOUND_SHARE = 0.35;
/** A click or a tick this short doesn't end a pause. */
const TICK_SEC = 0.05;
/** Shorter ones are part of ordinary speech. */
export const LEAST_PAUSE_SEC = 0.4;

/** The quiet stretches of a piece of sound. Short ones at its ends are kept, since they may go on in the next piece. */
export function quietRanges(pcm: Float32Array, rate: number): TimeRange[] {
    const size = Math.round(rate * FRAME_SEC), count = Math.floor(pcm.length / size), levels: number[] = [];
    for (let frame = 0; frame < count; frame++) {
        let sum = 0;
        for (let at = frame * size, end = at + size; at < end; at++) sum += pcm[at]! ** 2;
        levels.push(Math.max(FLOOR_DB, 10 * Math.log10(sum / size + 1e-12)));
    }
    if (!count) return [];
    const sorted = [...levels].sort((a, b) => a - b), quiet = sorted[Math.floor(count * 0.1)]!, loud = sorted[Math.floor(count * 0.95)]!;
    const lengthSec = pcm.length / rate;
    if (loud <= FLOOR_DB + 5) return [{ startSec: 0, endSec: lengthSec }];
    if (loud - quiet < LEAST_CONTRAST_DB) return [];
    const limit = quiet + (loud - quiet) * SOUND_SHARE, ranges: TimeRange[] = [];
    for (let frame = 0; frame < count; frame++) {
        if (levels[frame]! >= limit) continue;
        const startSec = frame * FRAME_SEC;
        while (frame + 1 < count && levels[frame + 1]! < limit) frame++;
        ranges.push({ startSec, endSec: frame + 1 === count ? lengthSec : (frame + 1) * FRAME_SEC });
    }
    return joinPauses(ranges, 0).filter(({ startSec, endSec }) => endSec - startSec >= LEAST_PAUSE_SEC || startSec === 0 || endSec === lengthSec);
}

/** Joins stretches that touch or have only a tick between them, and leaves out short ones. */
export function joinPauses(ranges: readonly TimeRange[], least = LEAST_PAUSE_SEC): TimeRange[] {
    const joined: TimeRange[] = [];
    for (const range of ranges) {
        const last = joined.at(-1);
        if (last && range.startSec - last.endSec <= TICK_SEC + 1e-6) last.endSec = Math.max(last.endSec, range.endSec);
        else joined.push({ ...range });
    }
    return joined.filter(({ startSec, endSec }) => endSec - startSec >= least);
}

/** A word may be placed this far into the quiet beside it. Further in, it may have been said there, only softly. */
const REACH_SEC = 0.3;
/** Kept around a word that may have been said softly: what comes before it, and how long it may last. */
const SOFT_WORD_SEC = [0.1, 0.6] as const;

/**
 * Speech recognition lets the word before a pause last until the next one. Here words end where the sound does and start where it
 * begins again. Answers the words so placed, and the stretches that are pauses: the quiet parts in which no word was heard.
 */
export function placeWords(segments: readonly SpeechSegment[], quiet: readonly TimeRange[]): { segments: SpeechSegment[]; pauses: TimeRange[] } {
    const starts = segments.flatMap(({ words = [] }) => words.map(({ startSec }) => startSec));
    const pauses = quiet.flatMap((range) => {
        const soft = starts.filter((at) => at > range.startSec + REACH_SEC && at < range.endSec - REACH_SEC);
        if (!soft.length) return [range];
        const before = { startSec: range.startSec, endSec: Math.min(...soft) - SOFT_WORD_SEC[0] }, after = { startSec: Math.max(...soft) + SOFT_WORD_SEC[1], endSec: range.endSec };
        return [before, after].filter(({ startSec, endSec }) => endSec - startSec >= LEAST_PAUSE_SEC);
    }).filter(({ startSec, endSec }) => endSec - startSec >= 0.1);
    return {
        pauses,
        segments: segments.map((segment) => (segment.words ? {
            ...segment, words: segment.words.map((word) => {
                let { startSec, endSec } = word;
                for (const pause of pauses) {
                    if (startSec >= pause.endSec || endSec <= pause.startSec) continue;
                    // Nearer to the pause's end: it is the first word after it.
                    if (startSec >= pause.startSec && pause.endSec - startSec <= Math.max(REACH_SEC, startSec - pause.startSec)) startSec = pause.endSec;
                    else { endSec = Math.max(startSec, pause.startSec); break; }
                }
                return { ...word, startSec, endSec: Math.max(startSec, endSec) };
            }),
        } : segment)),
    };
}

/** The pauses of a file after part of it was heard again. */
export const replacePauses = (pauses: readonly TimeRange[], heard: TimeRange, found: readonly TimeRange[]): TimeRange[] => {
    const kept = pauses.filter(({ startSec, endSec }) => startSec < heard.startSec || endSec > heard.endSec);
    return [...kept, ...found.filter((pause) => !kept.some(({ startSec, endSec }) => startSec < pause.endSec && endSec > pause.startSec))].sort((a, b) => a.startSec - b.startSec);
};
