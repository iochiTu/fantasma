import { DEFAULT_BRAND_COLORS, readableOn, type Brand } from "@fantasmai/contracts";

/**
 * Pictures with words the server draws itself: the card a video ends on, and covers (AGENT_PLATFORM_PLAN.md, part 5). Image models
 * misspell words; these are typeset. FFmpeg lays out the picture, libass the words. Everything here is pure; FfmpegRenderer.drawPicture
 * runs it.
 */
export const COVER_THEMES = ["drama", "viral", "minimal"] as const;
export type CoverTheme = (typeof COVER_THEMES)[number];

type Box = { x: number; y: number; width: number; height: number };
type Words = {
    text: string; size: number; color: string; /** The middle of its lines. */ y: number;
    outline?: { color: string; width: number }; /** A box of this color behind it. */ box?: string;
};
export type DrawnPicture = {
    width: number; height: number;
    /** Below everything: one color, or a picture that fills the frame, darkened. */
    background: string | "picture";
    bar?: Box & { color: string };
    logo?: Box;
    words: Words[];
};

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/;
/** Marks that don't stand at the start of a line. */
const CLOSING = /^[\p{Pe}\p{Pf}、。，．,.!?！？:;：；…ー々%]/u;
/** About how wide bold letters are, as a share of their size. Rather too much than too little: nothing may leave the picture. */
const letterWidth = (letter: string) => WIDE.test(letter) || /\p{Extended_Pictographic}/u.test(letter) ? 1 : /[\p{Lu}MWmw@%]/u.test(letter) ? 0.74 : /[iljt.,'!:;| ]/.test(letter) ? 0.34 : 0.58;
export const textWidth = (text: string) => [...text].reduce((sum, letter) => sum + letterWidth(letter), 0);

/** Lines at most `most` letters-widths long: broken between words, and inside Chinese or Japanese text or a word that is longer than a line. */
export function breakLines(text: string, most: number): string[] {
    const lines: string[] = [];
    let line = "";
    for (const word of text.trim().split(/\s+/).filter(Boolean)) {
        const joined = line ? `${line} ${word}` : word;
        if (textWidth(joined) <= most) { line = joined; continue; }
        const splits = textWidth(word) > most || WIDE.test(word);
        if (line && !splits) { lines.push(line); line = ""; }
        if (!splits) { line = word; continue; }
        if (line) line += " ";
        for (const letter of word) {
            if (line && textWidth(line + letter) > most && !CLOSING.test(letter)) { lines.push(line.trimEnd()); line = ""; }
            line += letter;
        }
    }
    if (line) lines.push(line);
    return lines;
}

const LINE_HEIGHT = 1.24;
/** The largest letters with which a text needs at most `lines` lines. */
function fitted(text: string, width: number, sizes: number[], lines: number) {
    for (const size of sizes) {
        const broken = breakLines(text, width / size);
        if (broken.length <= lines) return { size, lines: broken };
    }
    const size = sizes.at(-1)!;
    return { size, lines: breakLines(text, width / size).slice(0, lines) };
}

/** Upper edge to lower edge of a block of lines. */
const blockHeight = (lines: string[], size: number) => lines.length * size * LINE_HEIGHT;

/** The card a video ends on: the logo, a few words, and a line below them ("@handle"). */
export function closingCard({ width, height }: { width: number; height: number }, { colors, closing, handle }: Pick<Brand, "colors" | "closing" | "handle">, hasLogo: boolean): DrawnPicture {
    const side = Math.min(width, height), room = Math.min(width * 0.8, side * 1.3);
    const background = colors?.background ?? DEFAULT_BRAND_COLORS.background, accent = colors?.accent ?? DEFAULT_BRAND_COLORS.accent;
    const title = fitted(closing?.title ?? handle ?? "", room, [0.085, 0.072, 0.06, 0.05].map((share) => side * share), 3);
    const line = closing?.line ?? (closing ? handle : undefined);
    const logoHeight = hasLogo ? side * 0.22 : 0, gap = side * 0.06, titleHeight = blockHeight(title.lines, title.size), lineSize = side * 0.042;
    const whole = logoHeight + (hasLogo ? gap : 0) + titleHeight + (line ? gap + lineSize * 1.8 : 0);
    const top = height * 0.48 - whole / 2, titleTop = top + logoHeight + (hasLogo ? gap : 0);
    return {
        width, height, background,
        ...(hasLogo ? { logo: { x: (width - side * 0.6) / 2, y: top, width: side * 0.6, height: logoHeight } } : { bar: { x: (width - side * 0.16) / 2, y: titleTop - side * 0.05, width: side * 0.16, height: Math.max(4, side * 0.007), color: accent } }),
        words: [
            { text: title.lines.join("\n"), size: title.size, color: readableOn(background), y: titleTop + titleHeight / 2 },
            ...(line ? [{ text: breakLines(line, room / lineSize)[0]!, size: lineSize, color: readableOn(accent), box: accent, y: titleTop + titleHeight + gap + lineSize * 0.9 }] : []),
        ],
    };
}

const COVER_LOOKS: Record<CoverTheme, { title: string; outline: string; badge: string; badgeText: string; line: string }> = {
    drama: { title: "#FFFBEB", outline: "#18181B", badge: "#F59E0B", badgeText: "#09090B", line: "#FDE68A" },
    viral: { title: "#FFE600", outline: "#101010", badge: "#101010", badgeText: "#FFE600", line: "#FFFFFF" },
    minimal: { title: "#FFFFFF", outline: "#1E293B", badge: "#FFFFFF", badgeText: "#0F172A", line: "#FFFFFF" },
};

/** A cover: large words over one of the video's pictures, inside the part that profile pages show of it. */
export function coverPicture({ width, height }: { width: number; height: number }, { title, badge, line, theme, accent, hasLogo }: { title: string; badge?: string; line?: string; theme: CoverTheme; accent?: string; hasLogo: boolean }): DrawnPicture {
    const side = Math.min(width, height), room = width * (height > width ? 0.82 : 0.74), look = COVER_LOOKS[theme];
    const head = fitted(title, room, [0.115, 0.1, 0.086, 0.072, 0.06].map((share) => side * share), 3);
    const titleHeight = blockHeight(head.lines, head.size), small = side * 0.042, middle = height * (height > width ? 0.51 : 0.54);
    const badgeColor = accent ?? look.badge;
    return {
        width, height, background: "picture",
        ...(hasLogo ? { logo: { x: (width - side * 0.4) / 2, y: height * (height > width ? 0.15 : 0.07), width: side * 0.4, height: side * 0.13 } } : {}),
        words: [
            ...(badge ? [{ text: breakLines(badge, room / small)[0]!, size: small, color: accent ? readableOn(accent) : look.badgeText, box: badgeColor, y: middle - titleHeight / 2 - side * 0.06 }] : []),
            { text: head.lines.join("\n"), size: head.size, color: theme === "viral" && accent ? accent : look.title, outline: { color: look.outline, width: head.size * 0.07 }, y: middle },
            ...(line ? [{ text: breakLines(line, room / small)[0]!, size: small, color: look.line, outline: { color: "#000000", width: small * 0.1 }, y: middle + titleHeight / 2 + side * 0.05 }] : []),
        ],
    };
}

const even = (value: number) => Math.max(2, Math.round(value));
const ffColor = (hex: string) => `0x${hex.replace("#", "")}`;

/**
 * The FFmpeg run that draws one. Inputs are files in the working folder: `picture` the background, `logo`, and `words` an ASS file
 * (pictureToAss).
 */
export function drawPictureArgs(drawn: DrawnPicture, { picture, logo, words, output }: { picture?: string; logo?: string; words?: string; output: string }): string[] {
    const { width, height, background, bar, logo: box } = drawn;
    const filled = picture && background === "picture";
    const steps = [
        filled ? `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,format=rgb24,drawbox=color=black@0.34:t=fill` : "format=rgb24",
        ...(bar ? [`drawbox=x=${Math.round(bar.x)}:y=${Math.round(bar.y)}:w=${even(bar.width)}:h=${even(bar.height)}:color=${ffColor(bar.color)}:t=fill`] : []),
    ].join(",");
    const last = words ? `subtitles=filename=${words}` : "null";
    const graph = logo && box
        ? `[0:v]${steps}[base];[1:v]${logoScale(box)}[logo];[base][logo]overlay=x=${Math.round(box.x)}+(${Math.round(box.width)}-w)/2:y=${Math.round(box.y)}+(${Math.round(box.height)}-h)/2,${last}[v]`
        : `[0:v]${steps},${last}[v]`;
    return [
        ...(filled ? ["-i", picture] : ["-f", "lavfi", "-i", `color=c=${ffColor(background === "picture" ? DEFAULT_BRAND_COLORS.background : background)}:s=${width}x${height}:d=1`]),
        ...(logo && box ? ["-i", logo] : []),
        "-filter_complex", graph, "-map", "[v]", "-frames:v", "1", "-update", "1", "-c:v", "png", output,
    ];
}

/** Fits a logo into its box, with its see-through parts. */
export const logoScale = (box: Pick<Box, "width" | "height">) => `scale=w=${even(box.width)}:h=${even(box.height)}:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba`;
