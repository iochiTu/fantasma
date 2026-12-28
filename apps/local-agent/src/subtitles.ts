import { readdir } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import type { CaptionCue } from "@fantasmai/contracts";

/** Subtitle files that belong to a video by their name: talk.srt or talk.en.vtt beside talk.mp4. */
export async function subtitlesBeside(path: string): Promise<string[]> {
    const name = basename(path, extname(path)).toLowerCase(), names = await readdir(dirname(path)).catch(() => []);
    return names.filter((file) => /\.(srt|vtt)$/i.test(file) && file.toLowerCase().startsWith(`${name}.`)).sort().slice(0, 5).map((file) => join(dirname(path), file));
}

const TIME = /(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[,.](\d{1,3})/;
const RANGE = new RegExp(`${TIME.source}\\s*-->\\s*${TIME.source}`);

function toSeconds([h, m, s, ms]: (string | undefined)[]): number {
    return Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s) + Number((ms ?? "0").padEnd(3, "0")) / 1000;
}

/** The cues of a SubRip (.srt) or WebVTT (.vtt) file. Formatting tags are dropped; a cue without a time or text is skipped. */
export function parseSubtitles(source: string): CaptionCue[] {
    const cues: CaptionCue[] = [];
    for (const block of source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
        const lines = block.split("\n");
        const at = lines.findIndex((line) => RANGE.test(line));
        if (at < 0) continue;
        const times = RANGE.exec(lines[at]!)!;
        const startSec = toSeconds(times.slice(1, 5)), endSec = toSeconds(times.slice(5, 9));
        const text = lines.slice(at + 1).map((line) => line.replace(/<[^>]*>|\{\\[^}]*\}/g, "").trim()).filter(Boolean).join("\n")
            .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&nbsp;", " ").replaceAll("&amp;", "&").slice(0, 300).trim();
        if (text && endSec > startSec) cues.push({ text, startSec, endSec });
    }
    return cues;
}
