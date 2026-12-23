/** What speech recognition gives for a stretch of sound: a phrase with its times in the file, in seconds. */
export type SpeechSegment = { text: string; startSec: number; endSec: number };
/** One line of a transcript. */
export type TranscriptSentence = { text: string; startSec: number; endSec: number };

/** Written without spaces between words. */
const SPACELESS = new Set(["zh", "ja", "th", "lo", "my", "km", "bo"]);
const ABBREVIATION = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|Dra|Sr|Sra|Prof|St|vs|No|\p{Lu})\.\s*$/u;
/** A pause this long ends a sentence even without a full stop. */
const PAUSE_SEC = 1.5;
/** A longer sentence is split, so each line can be read as a subtitle and found by its time. */
const MAX_SEC = 15;
const MAX_CHARS = { spaced: 200, spaceless: 60 };

/** "zh-Hans" → "zh": the part speech recognition knows. */
export const baseLanguage = (language: string) => language.split("-")[0]!.toLowerCase();

type Anchor = { from: number; to: number; startSec: number; endSec: number };

/** Sentences from recognized phrases, which may hold several sentences or only part of one. Times inside a phrase follow its letters. */
export function toSentences(segments: readonly SpeechSegment[], language: string): TranscriptSentence[] {
    const base = baseLanguage(language), spaceless = SPACELESS.has(base);
    let text = "";
    const anchors: Anchor[] = [];
    const breaks = new Set<number>(), soft = new Set<number>();
    for (const segment of segments) {
        const phrase = segment.text.replace(/\s+/g, " ").trim();
        // No letters or digits: a lone "..." or "♪".
        if (!/[\p{L}\p{N}]/u.test(phrase)) continue;
        const last = anchors.at(-1);
        if (last && !spaceless) text += " ";
        const from = text.length;
        if (last) (segment.startSec - last.endSec >= PAUSE_SEC ? breaks : soft).add(from);
        text += phrase;
        anchors.push({ from, to: text.length, startSec: segment.startSec, endSec: Math.max(segment.startSec, segment.endSec) });
    }
    if (!anchors.length) return [];

    let previous = 0;
    for (const { index } of new Intl.Segmenter(base, { granularity: "sentence" }).segment(text)) {
        if (index && !ABBREVIATION.test(text.slice(previous, index))) { breaks.add(index); previous = index; }
    }
    // Chinese and Japanese often come without punctuation: then each phrase is a line.
    if (spaceless) for (const at of soft) if (!/[、，,]\s*$/.test(text.slice(0, at))) breaks.add(at);

    const inside = (at: number) => anchors.find((anchor) => at < anchor.to) ?? anchors.at(-1)!;
    const time = (anchor: Anchor, at: number) => anchor.startSec + (anchor.endSec - anchor.startSec) * Math.min(1, Math.max(0, (at - anchor.from) / Math.max(1, anchor.to - anchor.from)));
    const sentences: TranscriptSentence[] = [];
    const add = (from: number, to: number) => {
        while (from < to && /\s/.test(text[from]!)) from++;
        while (to > from && /\s/.test(text[to - 1]!)) to--;
        if (from >= to) return;
        const startSec = time(inside(from), from), endSec = time(inside(to - 1), to);
        if (endSec - startSec > MAX_SEC || to - from > (spaceless ? MAX_CHARS.spaceless : MAX_CHARS.spaced)) {
            const at = middleBreak(text, from, to, soft, base);
            if (at) { add(from, at); add(at, to); return; }
        }
        if (/[\p{L}\p{N}]/u.test(text.slice(from, to))) sentences.push({ text: text.slice(from, to), startSec: round(startSec), endSec: round(Math.max(endSec, startSec + 0.2)) });
    };
    const cuts = [0, ...[...breaks].sort((a, b) => a - b), text.length];
    for (let index = 1; index < cuts.length; index++) add(cuts[index - 1]!, cuts[index]!);
    return sentences;
}

/** The best place near the middle to split a long sentence: between phrases, else after a comma, else between words. */
function middleBreak(text: string, from: number, to: number, soft: ReadonlySet<number>, language: string): number | undefined {
    const middle = (from + to) / 2, reach = (to - from) * 0.35;
    const nearest = (places: number[]) => places.filter((at) => Math.abs(at - middle) <= reach).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0];
    const commas = [...text.slice(from, to).matchAll(/[,;:，、；：]\s*/g)].map((match) => from + match.index + match[0].length);
    return nearest([...soft]) ?? nearest(commas)
        ?? nearest([...new Intl.Segmenter(language, { granularity: "word" }).segment(text.slice(from, to))].filter((part) => part.isWordLike).map((part) => from + part.index).filter((at) => at > from));
}

const round = (value: number) => Math.round(value * 100) / 100;

/** How well a text compresses. Speech stays under 2; a phrase repeated over and over goes far above. */
async function compression(text: string): Promise<number> {
    const bytes = new TextEncoder().encode(text);
    const packed = await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer();
    return bytes.length / packed.byteLength;
}

/** Whether recognition got stuck repeating itself, as Whisper does on music and noise. */
export const isStuck = async (text: string) => text.length >= 40 && await compression(text) > 2.4;

/** Whether a list ends with the same few items (up to 12) over and over: six times, and at least 18 items in all. */
export function repeats(items: readonly number[]): boolean {
    for (let size = 1; size <= 12; size++) {
        const need = Math.max(6 * size, 18);
        if (items.length < need + size) continue;
        let same = true;
        for (let index = items.length - need; same && index < items.length; index++) same = items[index] === items[index - size];
        if (same) return true;
    }
    return false;
}

function clock(seconds: number, mark: "," | "."): string {
    const ms = Math.round(seconds * 1000), pad = (value: number, size = 2) => String(value).padStart(size, "0");
    return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}${mark}${pad(ms % 1000, 3)}`;
}

/** "4:05", or "1:04:05" from an hour on. */
export function shortClock(seconds: number): string {
    const [hours, minutes, rest] = clock(Math.floor(seconds), ".").slice(0, 8).split(":").map(Number) as [number, number, number];
    return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}` : `${minutes}:${String(rest).padStart(2, "0")}`;
}

/** A SubRip file. A line ends when the next one starts at the latest, so players never show two at once. */
export function toSrt(sentences: readonly TranscriptSentence[]): string {
    return sentences.filter(({ text }) => text.trim()).map(({ text, startSec, endSec }, index, all) => {
        const next = all[index + 1]?.startSec ?? Infinity;
        return `${index + 1}\n${clock(startSec, ",")} --> ${clock(Math.max(startSec + 0.1, Math.min(endSec, next)), ",")}\n${text.trim()}\n`;
    }).join("\n");
}

/** One sentence a line, with its time in front unless told otherwise. */
export function toPlainText(sentences: readonly TranscriptSentence[], { times = true }: { times?: boolean } = {}): string {
    return sentences.filter(({ text }) => text.trim()).map(({ text, startSec }) => `${times ? `[${shortClock(startSec)}] ` : ""}${text.trim()}`).join("\n");
}
