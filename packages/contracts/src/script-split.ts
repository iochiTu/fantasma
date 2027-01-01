import labels from "./script-labels.json";
import { SHORT_LIMITS } from "./shorts";

/**
 * Splits a script somebody pasted, their own or a chat assistant's answer, into shots: what each one shows and what is said in it. The web's
 * Shorts and the box's "Paste a script" (REDESIGN_PLAN.md) use it. The labels people put before their lines are in script-labels.json.
 */

/** Shot lengths offered in the studio, in seconds. */
export const SHOT_DURATIONS = [3, 4, 5, 6, 8, 10, 12, 15] as const;
export const SHOT_PROMPT_CHARS = 1000;
export const SCRIPT_CHARS = 20_000;

/** What is said in it, what it shows, and how long that takes. */
export type ScriptShot = { caption: string; prompt: string; durationSec: number };
export type SplitScript = { title: string; shots: ScriptShot[] };

const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}　-〿＀-￯]/gu;
const wideCount = (text: string) => text.match(WIDE)?.length ?? 0;
/** The room a line takes on screen: a Chinese or Japanese character is as wide as two letters. */
const columns = (text: string) => [...text].length + wideCount(text);

/** The shortest offered length the line can be read aloud in (about 15 letters, or 4.5 CJK characters, a second). */
export function shotLengthFor(line: string): number {
    const wide = wideCount(line);
    const seconds = ([...line].length - wide) / 15 + wide / 4.5 + 0.5;
    return SHOT_DURATIONS.find((value) => value >= seconds) ?? SHOT_DURATIONS.at(-1)!;
}

const segments = (granularity: "sentence" | "word" | "grapheme") => (text: string) => [...new Intl.Segmenter(undefined, { granularity }).segment(text)].map((part) => part.segment);
/** Where a line may be divided, best places first. */
const BREAKS: readonly ((text: string) => string[])[] = [
    segments("sentence"),
    (text) => text.split(/(?<=[,;:—–]\s|[，、；：])/),
    segments("word"),
    segments("grapheme"),
];

/** Divides a line that takes more than `room`, keeping sentences whole where it can. */
function fitCaption(text: string, room: number, level = 0): string[] {
    if (columns(text.trim()) <= room || level === BREAKS.length) return [text];
    const parts: string[] = [];
    for (const unit of BREAKS[level]!(text)) {
        for (const piece of fitCaption(unit, room, level + 1)) {
            const joined = (parts.at(-1) ?? "") + piece;
            if (parts.length && columns(joined.trim()) <= room) parts[parts.length - 1] = joined;
            else parts.push(piece);
        }
    }
    return parts;
}

/** What such lines are called in a language. */
export const scriptLabels = (language: string) => labels[language as keyof typeof labels] ?? labels.en;

type Label = "title" | "heading" | "visual" | "narration" | "ignored";
/** The words people put before a line in their scripts, in every language at once. */
const words = (kind: Label) => Object.values(labels).flatMap((language) => language[kind])
    .sort((a, b) => b.length - a.length).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
const label = (kind: Label) => new RegExp(`^(?:${words(kind)})\\s*(?:[(（][^)）]*[)）]\\s*)?[:：]\\s*`, "iu");
const TITLE = label("title"), VISUAL = label("visual"), NARRATION = label("narration"), IGNORED = label("ignored");
/** "Picture: a cup. Says: Good morning." on one line. */
const SAID_AFTER = new RegExp(`(?<=[\\s.。!！?？;；|/])(?:${words("narration")})\\s*[:：]\\s*`, "iu");
const SEPARATOR = "[:：.、–—-]";
const NUMBER = "(?:\\d+|[一二三四五六七八九十]+)";
const HEADING = new RegExp(`^(?:(?:${words("heading")})\\s*#?\\s*${NUMBER}|第\\s*${NUMBER}\\s*[个個]?\\s*(?:${words("heading")}))\\s*(?:[(（[][^)）\\]]*[)）\\]]\\s*${SEPARATOR}?|${SEPARATOR}|$)\\s*`, "iu");
const TIMING = /^[[(（]\s*\d[\d:.]*\s*s?(?:\s*[-–—~]\s*\d[\d:.]*\s*s?)?\s*[\])）]\s*[:：–—-]?\s*/iu;
const BULLET = /^(?:[-*•–]\s+|\d{1,2}[.)]\s+|\d{1,2}、\s*)/u;
const BRACKETED = /^[[(（【]([^\])）】]+)[\])）】]$/u;
const QUOTED = /^(?:"([^"]+)"|“([^”]+)”|「([^」]+)」|『([^』]+)』|«([^»]+)»|„([^“”]+)[“”])$/u;
const RULE = /^(?:[-*_=]\s*){3,}$/;

export function visualScriptLine(line: string) {
    const text = line.trimStart().replace(HEADING, "").replace(TIMING, "").replace(BULLET, "");
    return VISUAL.test(text);
}

/** Bold and slanted marks, as chats write them. */
const plain = (line: string) => line.trim().replace(/^#{1,6}\s+/, "").replace(/\*\*|__/g, "").replace(/(^|[\s>(（"“])\*([^*\s][^*]*)\*/g, "$1$2").replace(/^>\s*/, "").trim();
const cells = (line: string) => (line.includes("|") ? line.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|") : line.split("\t")).map(plain);
const names = (kind: Label) => new RegExp(`^(?:${words(kind)})(?![\\p{L}\\p{N}])`, "iu");
const SHOWS = names("visual"), SAYS = names("narration");

/** A table with a column for what is shown or said becomes the same lines as a script without one. Chats copy theirs with bars or tabs. */
function withoutTables(lines: string[]): string[] {
    const out: string[] = [];
    let columns: { shows: number; says: number } | undefined, number = 0;
    for (const line of lines) {
        const row = /\t|\|.*\|/.test(line) ? cells(line) : [];
        if (row.length < 2) { columns = undefined; out.push(line); continue; }
        if (!columns) {
            const shows = row.findIndex((cell) => SHOWS.test(cell)), says = row.findIndex((cell, index) => index !== shows && SAYS.test(cell));
            if (says < 0) { out.push(line); continue; }
            columns = { shows, says };
            continue;
        }
        if (row.every((cell) => /^:?-*:?$/.test(cell))) continue;
        out.push(`Shot ${++number}:`, ...(row[columns.shows] ? [`Visual: ${row[columns.shows]}`] : []), ...(row[columns.says] ? [`Narration: ${row[columns.says]}`] : []));
    }
    return out;
}

type Draft = { lead: string[]; narration: string[]; visual: string[] };

/**
 * Splits a script into shots. "Shot 1" / "Scene 2" headings decide when there are any; otherwise a blank line does, and a
 * script without blank lines has a shot per line. "Visual:" lines (or whole lines in brackets) describe the picture,
 * "Narration:" lines and everything else are read aloud. Under headings with such labels, what a chat says before, between and after
 * the shots is left out. Lines that take more than `room` on screen are divided over several shots.
 */
export function splitScript(source: string, { room = SHORT_LIMITS.captionChars }: { room?: number } = {}): SplitScript {
    const written = withoutTables(source.split(/\r\n?|\n/)).filter((line) => !RULE.test(line.trim())), lines = written.map(plain);
    const headed = lines.some((line) => HEADING.test(line));
    const spaced = !headed && /\S\s*\n\s*\n\s*\S/.test(lines.join("\n"));
    const told = headed && lines.some((line) => NARRATION.test(line.replace(BULLET, "")));
    const drafts: Draft[] = [];
    let title = "", blank = false, last: "narration" | "visual" | undefined;
    const start = () => { last = undefined; drafts.push({ lead: [], narration: [], visual: [] }); };
    const current = () => drafts.at(-1) ?? (start(), drafts.at(-1)!);

    for (const [index, raw] of lines.entries()) {
        if (!raw) { blank = true; continue; }
        const afterBlank = blank;
        blank = false;
        const heading = HEADING.exec(raw) ?? TIMING.exec(raw);
        const bullet = heading ? null : BULLET.exec(raw);
        const text = raw.slice((heading ?? bullet)?.[0].length ?? 0).trim();
        if (heading) start();
        if (!text) continue;
        if (TITLE.test(text) && !title) { title = text.replace(TITLE, "").replace(/^["“«「]|["”»」]$/g, "").slice(0, 120); continue; }
        if (IGNORED.test(text)) { last = undefined; continue; }

        const visual = VISUAL.test(text) ? text.replace(VISUAL, "") : undefined;
        const bracketed = visual === undefined ? BRACKETED.exec(text)?.[1] : undefined;
        const narration = NARRATION.test(text) ? text.replace(NARRATION, "") : undefined;
        if (visual !== undefined || bracketed !== undefined) {
            if (!heading && !headed && (current().visual.length || (bracketed !== undefined && afterBlank && current().narration.length))) start();
            const shown = (visual ?? bracketed)!, says = SAID_AFTER.exec(shown);
            current().visual.push((says ? shown.slice(0, says.index).replace(/[|/;；\s]+$/, "") : shown).trim());
            if (says) current().narration.push(shown.slice(says.index + says[0].length).trim());
            last = says ? "narration" : "visual";
        } else if (narration !== undefined) {
            if (!heading && !headed && current().narration.length) start();
            current().narration.push(narration.trim());
            last = "narration";
        } else if (told && !heading) {
            // Before the first shot: the chat's own words, or the title it gave. After that only what goes on from a label belongs to a shot.
            if (!drafts.length) { if (!title && /^\s*#/.test(written[index]!)) title = text.slice(0, 120); continue; }
            const list = last && current()[last];
            if (list && (!afterBlank || !list.at(-1))) list.push(text);
        } else if (heading || (bullet && !headed)) {
            // A shot's own line: its narration, or just its name when labelled lines follow.
            if (!heading && (current().lead.length || current().narration.length || current().visual.length)) start();
            current().lead.push(text);
        } else {
            const { lead, narration: said } = current();
            if (!headed && (spaced ? afterBlank && (lead.length || said.length || current().visual.length) : lead.length || said.length)) start();
            current().narration.push(text);
        }
    }

    const shots = drafts.flatMap(({ lead, narration, visual }): ScriptShot[] => {
        const said = (narration.length ? narration : lead).map((line) => { const quote = QUOTED.exec(line); return quote?.slice(1).find(Boolean) ?? line; }).join(" ").replace(/\s+/g, " ").trim();
        const prompt = (visual.length ? visual : narration.length ? lead : []).join(" ").trim().slice(0, SHOT_PROMPT_CHARS);
        if (!said) return prompt ? [{ caption: "", prompt, durationSec: 5 }] : [];
        return fitCaption(said, room).map((part) => part.trim()).filter(Boolean).map((caption) => ({ caption, prompt, durationSec: shotLengthFor(caption) }));
    });
    return { title, shots };
}
