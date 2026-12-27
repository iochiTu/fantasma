import { captionFont, roundRectFill, wrapCaptionLines, type TextCanvasContext } from "./captions";

/** How long a hook title stays, from the first picture on: that one is often the video's cover too. */
export const HOOK_TITLE_SEC = 5;
const FADE_SEC = 0.3;
/** `top`: below what TikTok and Reels put at the top. `low`: above two lines of large captions at the bottom of a clip. */
export type HookTitlePlace = "top" | "low";
/** `between`: above captions in the middle, under the upper one of two people. Used while a frame is split, whatever was chosen. */
export type HookTitle = { text: string; place: HookTitlePlace | "between" };
/** Letter sizes as a share of the frame's shorter side: the largest that fits in the lines its place allows, or the smallest. */
const SIZES = [0.068, 0.058, 0.05, 0.043];
const MAX_LINES = { top: 3, low: 3, /** The chin of the upper one of two people is right above it. */ between: 2 };
/** Marks that don't belong at the start of a line, where text without spaces could put them. */
const CLOSING = /^[\p{Pe}\p{Pf}、。，．,.!?！？:;：；…ー々]/u;

type Frame = { width: number; height: number };
const LINE = 1.22, PADDING = 0.7;
const boxHeight = (lines: number, fontSize: number) => lines * Math.round(fontSize * LINE) + Math.round(fontSize * PADDING);
const EDGES = { top: { portrait: 0.12, other: 0.06 }, low: { portrait: 0.645, other: 0.71 } };
/** Half of two lines of large captions, with a little air, as a share of the shorter side. */
const HALF_CAPTIONS = 0.105;
const boxTop = (place: HookTitle["place"], { width, height }: Frame, high: number) => {
    if (place === "between") return Math.round(height / 2 - Math.min(width, height) * HALF_CAPTIONS) - high;
    return Math.round(height * EDGES[place][height > width ? "portrait" : "other"]) - (place === "top" ? 0 : high);
};

/** What a title of two lines covers of the frame's height, as shares of it. */
export function hookTitleBand(place: HookTitle["place"], frame: Frame): { from: number; to: number } {
    const high = boxHeight(2, Math.min(frame.width, frame.height) * SIZES[0]!), top = boxTop(place, frame, high);
    return { from: top / frame.height, to: (top + high) / frame.height };
}

export type HookTitleLayout = { lines: string[]; fontSize: number; lineHeight: number; box: { x: number; y: number; width: number; height: number } };

/** How a hook title is broken into lines, and its box. Null for an empty one. */
export function layoutHookTitle({ text, place }: HookTitle, frame: Frame, measure: (line: string, fontSize: number) => number): HookTitleLayout | null {
    const { width, height } = frame, side = Math.min(width, height), widest = Math.min(width * 0.86, side * 1.4);
    let found: { lines: string[]; fontSize: number } | undefined;
    for (const size of SIZES) {
        const fontSize = Math.round(side * size), room = widest - fontSize * 1.2;
        const wrap = (share: number) => wrapCaptionLines(text.replace(/\s+/g, " "), room * share, (line) => measure(line, fontSize));
        let lines = wrap(1);
        if (!lines.length) return null;
        // Lines of about the same length, rather than one last word by itself.
        for (let share = 0.95; share >= 0.4; share -= 0.05) {
            const narrower = wrap(share);
            if (narrower.length > lines.length) break;
            if (!narrower.some((line) => CLOSING.test(line)) || lines.some((line) => CLOSING.test(line))) lines = narrower;
        }
        found = { lines, fontSize };
        if (lines.length <= MAX_LINES[place]) break;
    }
    const { lines, fontSize } = found!, lineHeight = Math.round(fontSize * LINE);
    const high = boxHeight(lines.length, fontSize), boxWidth = Math.round(Math.max(...lines.map((line) => measure(line, fontSize))) + fontSize * 1.2);
    return { lines, fontSize, lineHeight, box: { x: Math.round((width - boxWidth) / 2), y: boxTop(place, frame, high), width: boxWidth, height: high } };
}

/** How visible the title is at a time of the finished video. */
export const hookTitleOpacity = (timeSec: number): number => Math.max(0, Math.min(1, (HOOK_TITLE_SEC - timeSec) / FADE_SEC));

/** The last layout, since every frame asks for the same one. */
let last: { key: string; layout: HookTitleLayout | null } | undefined;

/** Draws a hook title: dark letters in a white box, readable over any picture and unlike the captions. */
export function drawHookTitle(ctx: TextCanvasContext, title: HookTitle, timeSec: number, frame: Frame): void {
    const opacity = hookTitleOpacity(timeSec);
    if (!opacity) return;
    ctx.save();
    const key = `${frame.width}x${frame.height} ${title.place} ${title.text}`;
    if (last?.key !== key) last = { key, layout: layoutHookTitle(title, frame, (line, fontSize) => { ctx.font = captionFont(fontSize); return ctx.measureText(line).width; }) };
    if (last.layout) {
        const { lines, fontSize, lineHeight, box } = last.layout;
        ctx.globalAlpha = opacity;
        ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
        ctx.shadowBlur = Math.round(fontSize * 0.35);
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = Math.round(fontSize * 0.08);
        ctx.fillStyle = "#FFFFFF";
        roundRectFill(ctx, box.x, box.y, box.width, box.height, Math.round(fontSize * 0.35));
        ctx.shadowColor = "transparent";
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ctx.font = captionFont(fontSize);
        ctx.fillStyle = "#101010";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const top = box.y + (box.height - lines.length * lineHeight) / 2;
        for (const [index, line] of lines.entries()) ctx.fillText(line, box.x + box.width / 2, top + (index + 0.5) * lineHeight);
    }
    ctx.restore();
}
