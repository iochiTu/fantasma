import { brandMark, captionWordSpans, defaultHighlightColor, type CaptionCue, type CaptionSize, type CaptionStyle, type CaptionWordSpan } from "@fantasmai/contracts";

const SIZE_FACTORS: Record<CaptionSize, number> = { small: 0.045, medium: 0.06, large: 0.075 };

export type CaptionMetrics = {
    fontSize: number;
    outlineWidth: number;
    marginV: number;
    marginH: number;
    maxWidth: number;
    lineHeight: number;
};

export type CaptionLineLayout = {
    text: string;
    x: number;
    y: number;
};

export type TextCanvasContext = Pick<
    CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    "save" | "restore" | "font" | "textAlign" | "textBaseline" | "lineJoin" | "miterLimit" | "lineWidth"
    | "strokeStyle" | "fillStyle" | "shadowColor" | "shadowBlur" | "shadowOffsetX" | "shadowOffsetY"
    | "measureText" | "strokeText" | "fillText"
    | "translate" | "scale" | "globalAlpha" | "beginPath" | "moveTo" | "lineTo" | "quadraticCurveTo" | "closePath" | "fill"
>;

/**
 * Matches the server's `captionsToAss` layout proportions (higher margin on portrait so social UI buttons clear).
 * `bottom`: how far from the bottom edge captions at the bottom of a portrait video end instead, as a share of its height.
 */
export function captionMetrics(width: number, height: number, style?: Partial<CaptionStyle>, bottom?: number): CaptionMetrics {
    const factor = SIZE_FACTORS[style?.size ?? "medium"];
    const fontSize = Math.round(Math.min(width, height) * factor);
    const outlineWidth = Math.max(2, Math.round(fontSize * 0.08));
    const portrait = (style?.position ?? "bottom") === "bottom" ? bottom ?? 0.16 : 0.16;
    const marginV = Math.round(height * (height > width ? portrait : 0.08));
    const marginH = Math.round(width * 0.07);
    return {
        fontSize,
        outlineWidth,
        marginV,
        marginH,
        maxWidth: Math.max(1, width - marginH * 2),
        lineHeight: Math.round(fontSize * 1.25),
    };
}

export function captionFont(fontSize: number): string {
    return `700 ${fontSize}px system-ui, -apple-system, "PingFang SC", "Hiragino Sans", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif`;
}

/** Splits caption text on explicit newlines and wraps words (and CJK / long unspaced runs) to fit `maxWidth`. */
export function wrapCaptionLines(text: string, maxWidth: number, measure: (line: string) => number): string[] {
    const paragraphs = text.trim().replace(/\r\n?|\n/g, "\n").split("\n");
    const lines: string[] = [];

    for (const rawParagraph of paragraphs) {
        const paragraph = rawParagraph.trim();
        if (!paragraph) continue;
        const words = paragraph.split(/\s+/);
        let current = "";

        const pushBrokenWord = (word: string) => {
            let chunk = "";
            for (const ch of word) {
                const next = chunk + ch;
                if (chunk && measure(next) > maxWidth) {
                    lines.push(chunk);
                    chunk = ch;
                } else {
                    chunk = next;
                }
            }
            if (chunk) current = chunk;
        };

        for (const word of words) {
            const candidate = current ? `${current} ${word}` : word;
            if (measure(candidate) <= maxWidth) {
                current = candidate;
                continue;
            }
            if (current) {
                lines.push(current);
                current = "";
            }
            if (measure(word) <= maxWidth) current = word;
            else pushBrokenWord(word);
        }
        if (current) lines.push(current);
    }

    return lines;
}

/** Cues active at `timeSec`, matching `captionsToAss`'s clipping to `durationSec` and start-time ordering. */
export function activeCaptions(cues: readonly CaptionCue[], timeSec: number, durationSec: number): CaptionCue[] {
    return cues
        .filter((cue) => cue.startSec < durationSec && timeSec >= cue.startSec - 1e-6 && timeSec < Math.min(cue.endSec, durationSec) - 1e-6)
        .sort((a, b) => a.startSec - b.startSec);
}

/** Computes centered line positions (top, center, or bottom-up) for all cues visible at `timeSec`. */
export function layoutCaptions(
    cues: readonly CaptionCue[],
    timeSec: number,
    { width, height, durationSec, style, bottom }: { width: number; height: number; durationSec: number; style?: Partial<CaptionStyle>; bottom?: number },
    measure: (line: string) => number,
): CaptionLineLayout[] {
    const active = activeCaptions(cues, timeSec, durationSec);
    if (!active.length) return [];
    const metrics = captionMetrics(width, height, style, bottom);
    const wrapped = active.flatMap((cue) => wrapCaptionLines(cue.text, metrics.maxWidth, measure));
    if (!wrapped.length) return [];

    const x = width / 2;
    const position = style?.position ?? "bottom";
    if (position === "top") {
        return wrapped.map((text, index) => ({
            text,
            x,
            y: metrics.marginV + (index + 1) * metrics.lineHeight,
        }));
    }
    if (position === "center") {
        const startY = (height - wrapped.length * metrics.lineHeight) / 2 + metrics.lineHeight;
        return wrapped.map((text, index) => ({
            text,
            x,
            y: startY + index * metrics.lineHeight,
        }));
    }
    const bottomY = height - metrics.marginV;
    return wrapped.map((text, index) => ({
        text,
        x,
        y: bottomY - (wrapped.length - 1 - index) * metrics.lineHeight,
    }));
}

/** `joined`: another part of the text touches it, without a space. */
type TimedLineWord = { span: CaptionWordSpan; width: number; x: number; joined: boolean };
type TimedLine = { words: TimedLineWord[]; width: number };

function contrastTextColor(hex: string): string {
    const clean = hex.replace("#", "");
    if (clean.length !== 6) return "#101010";
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) >= 145 ? "#101010" : "#FFFFFF";
}

export function roundRectFill(ctx: TextCanvasContext, x: number, y: number, w: number, h: number, r: number) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
    ctx.fill();
}

/** Extra space between words where the spoken one is drawn larger or on a box, as a share of the letters' size. The words stay in place. */
const LIT_WORD_SPACE = 0.22;
/** Chinese and Japanese are written without spaces, and a gap would fall inside a word. There the spoken part keeps its place and only grows, and its box only stands out, by this share. */
const LIT_JOINED_SHARE = 0.35;

/** How much larger the spoken word is: most at first. A long word grows by a smaller share, so that it never reaches the words beside it. */
export function popScale(ageSec: number, wordWidth: number, fontSize: number, joined = false): number {
    return 1 + (joined ? LIT_JOINED_SHARE : 1) * (0.18 - 0.1 * Math.min(1, ageSec / 0.12)) * Math.min(1, (2 * fontSize) / wordWidth);
}

function wrapTimedLines(spans: readonly CaptionWordSpan[], maxWidth: number, spaceWidth: number, measure: (text: string) => number): TimedLine[] {
    const lines: TimedLine[] = [];
    let current: TimedLine = { words: [], width: 0 };

    for (const span of spans) {
        const wordWidth = measure(span.text);
        if (span.lineBreakBefore && current.words.length) {
            lines.push(current);
            current = { words: [], width: 0 };
        }
        const gap = span.leadingSpace ? spaceWidth : 0;
        if (current.words.length && current.width + gap + wordWidth > maxWidth) {
            lines.push(current);
            current = { words: [], width: 0 };
        }
        const x = current.words.length ? current.width + gap : 0;
        const before = span.leadingSpace ? undefined : current.words.at(-1);
        if (before) before.joined = true;
        current.words.push({ span, width: wordWidth, x, joined: Boolean(before) });
        current.width = x + wordWidth;
    }
    if (current.words.length) lines.push(current);
    return lines;
}

function drawAnimatedCaptions(
    ctx: TextCanvasContext,
    cues: readonly CaptionCue[],
    timeSec: number,
    { width, height, durationSec, style, bottom }: { width: number; height: number; durationSec: number; style: Partial<CaptionStyle>; bottom?: number },
) {
    const active = activeCaptions(cues, timeSec, durationSec);
    if (!active.length) return;
    const metrics = captionMetrics(width, height, style, bottom);
    ctx.save();
    ctx.font = captionFont(metrics.fontSize);

    const animation = style.animation ?? "none";
    const measure = (text: string) => ctx.measureText(text).width;
    const lit = animation === "pop" || animation === "highlight" ? metrics.fontSize : 0;
    const space = measure(" ") + lit * LIT_WORD_SPACE;
    const lines = active.flatMap((cue) => {
        const clippedEnd = Math.min(cue.endSec, durationSec);
        return wrapTimedLines(captionWordSpans({ ...cue, endSec: clippedEnd }), metrics.maxWidth, space, measure);
    });
    if (!lines.length) {
        ctx.restore();
        return;
    }

    const baseColor = style.color ?? "#FFFFFF";
    const outlineColor = style.outlineColor ?? "#101010";
    const hlColor = style.highlightColor ?? defaultHighlightColor(baseColor);
    const position = style.position ?? "bottom";
    const firstY = position === "top"
        ? metrics.marginV + metrics.lineHeight
        : position === "center"
            ? (height - lines.length * metrics.lineHeight) / 2 + metrics.lineHeight
            : height - metrics.marginV - (lines.length - 1) * metrics.lineHeight;

    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;
    ctx.lineWidth = metrics.outlineWidth * 2;
    ctx.strokeStyle = outlineColor;

    const applyShadow = (enabled: boolean) => {
        ctx.shadowColor = enabled ? "rgba(0, 0, 0, 0.55)" : "transparent";
        ctx.shadowBlur = enabled ? Math.max(2, metrics.outlineWidth) : 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = enabled ? Math.max(1, Math.round(metrics.outlineWidth * 0.5)) : 0;
    };

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
        const line = lines[lineIdx]!;
        const baselineY = firstY + lineIdx * metrics.lineHeight;
        const leftEdge = (width - line.width) / 2;

        const isSpokenNow = ({ span }: TimedLine["words"][number]) => timeSec >= span.startSec - 1e-6 && timeSec < span.endSec - 1e-6;
        // The spoken word last, so that no neighbour's outline is drawn over it.
        for (const word of [...line.words].sort((a, b) => Number(isSpokenNow(a)) - Number(isSpokenNow(b)))) {
            const wordCenterX = leftEdge + word.x + word.width / 2;
            const spoken = timeSec >= word.span.startSec - 1e-6;
            const isCurrent = isSpokenNow(word);

            if (animation === "karaoke") {
                ctx.globalAlpha = spoken ? 1 : 0.65;
                applyShadow(true);
                ctx.strokeText(word.span.text, wordCenterX, baselineY);
                applyShadow(false);
                ctx.fillStyle = spoken ? hlColor : baseColor;
                ctx.fillText(word.span.text, wordCenterX, baselineY);
                continue;
            }

            if (animation === "pop" && isCurrent) {
                const age = Math.max(0, timeSec - word.span.startSec);
                const scale = popScale(age, word.width, metrics.fontSize, word.joined);
                const pivotY = baselineY - metrics.fontSize * 0.42;
                ctx.save();
                ctx.translate(wordCenterX, pivotY);
                ctx.scale(scale, scale);
                ctx.globalAlpha = 1;
                applyShadow(true);
                ctx.strokeText(word.span.text, 0, metrics.fontSize * 0.42);
                applyShadow(false);
                ctx.fillStyle = hlColor;
                ctx.fillText(word.span.text, 0, metrics.fontSize * 0.42);
                ctx.restore();
                continue;
            }

            if (animation === "highlight" && isCurrent) {
                const padX = Math.max(word.joined ? 2 : 4, Math.round(metrics.fontSize * 0.16 * (word.joined ? LIT_JOINED_SHARE : 1)));
                const padY = Math.max(2, Math.round(metrics.fontSize * 0.08));
                const pillRadius = Math.max(4, Math.round(metrics.fontSize * 0.18));
                ctx.globalAlpha = 1;
                applyShadow(false);
                ctx.fillStyle = hlColor;
                roundRectFill(
                    ctx,
                    leftEdge + word.x - padX,
                    baselineY - metrics.fontSize - padY * 0.25,
                    word.width + padX * 2,
                    metrics.fontSize + padY * 1.4,
                    pillRadius,
                );
                ctx.fillStyle = contrastTextColor(hlColor);
                ctx.fillText(word.span.text, wordCenterX, baselineY);
                continue;
            }

            ctx.globalAlpha = 1;
            applyShadow(true);
            ctx.strokeText(word.span.text, wordCenterX, baselineY);
            applyShadow(false);
            ctx.fillStyle = baseColor;
            ctx.fillText(word.span.text, wordCenterX, baselineY);
        }
    }

    ctx.restore();
}

/** Burns active captions onto a 2D canvas context with bold text and a dark outline/shadow. */
export function drawCaptions(
    ctx: TextCanvasContext,
    cues: readonly CaptionCue[],
    timeSec: number,
    { width, height, durationSec, style, bottom }: { width: number; height: number; durationSec: number; style?: Partial<CaptionStyle>; bottom?: number },
): void {
    if (!cues.length) return;
    if (style?.animation && style.animation !== "none") {
        drawAnimatedCaptions(ctx, cues, timeSec, { width, height, durationSec, style, bottom });
        return;
    }
    const metrics = captionMetrics(width, height, style, bottom);
    ctx.save();
    ctx.font = captionFont(metrics.fontSize);
    const lines = layoutCaptions(cues, timeSec, { width, height, durationSec, style, bottom }, (line) => ctx.measureText(line).width);
    if (!lines.length) {
        ctx.restore();
        return;
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;
    ctx.lineWidth = metrics.outlineWidth * 2;
    ctx.strokeStyle = style?.outlineColor ?? "#101010";
    ctx.fillStyle = style?.color ?? "#FFFFFF";
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = Math.max(2, metrics.outlineWidth);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = Math.max(1, Math.round(metrics.outlineWidth * 0.5));

    for (const line of lines) {
        ctx.strokeText(line.text, line.x, line.y);
    }
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    for (const line of lines) {
        ctx.fillText(line.text, line.x, line.y);
    }
    ctx.restore();
}

/** Burns an unobtrusive creator handle watermark into the top-left safe zone. */
export function drawWatermark(
    ctx: TextCanvasContext,
    text: string,
    { width, height }: { width: number; height: number },
    hasLogo = false,
): void {
    const clean = text.trim();
    if (!clean) return;
    const fontSize = Math.max(16, Math.round(Math.min(width, height) * 0.03));
    const { x: marginX, y: marginY } = brandMark({ width, height }, hasLogo).handle;
    const lineWidth = Math.max(2, Math.round(fontSize * 0.12));

    ctx.save();
    ctx.font = captionFont(fontSize);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;
    ctx.globalAlpha = 0.78;
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = "rgba(16, 16, 16, 0.8)";
    ctx.fillStyle = "#FFFFFF";
    ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
    ctx.shadowBlur = Math.max(2, Math.round(fontSize * 0.12));
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 1;
    ctx.strokeText(clean, marginX, marginY);
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillText(clean, marginX, marginY);
    ctx.restore();
}
