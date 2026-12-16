import type { CaptionCue, CaptionSize, CaptionStyle } from "@fantasmai/contracts";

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
>;

/** Matches the server's `captionsToAss` layout proportions (higher margin on portrait so social UI buttons clear). */
export function captionMetrics(width: number, height: number, style?: Partial<CaptionStyle>): CaptionMetrics {
    const factor = SIZE_FACTORS[style?.size ?? "medium"];
    const fontSize = Math.round(Math.min(width, height) * factor);
    const outlineWidth = Math.max(2, Math.round(fontSize * 0.08));
    const marginV = Math.round(height * (height > width ? 0.16 : 0.08));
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
    { width, height, durationSec, style }: { width: number; height: number; durationSec: number; style?: Partial<CaptionStyle> },
    measure: (line: string) => number,
): CaptionLineLayout[] {
    const active = activeCaptions(cues, timeSec, durationSec);
    if (!active.length) return [];
    const metrics = captionMetrics(width, height, style);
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

/** Burns active captions onto a 2D canvas context with bold text and a dark outline/shadow. */
export function drawCaptions(
    ctx: TextCanvasContext,
    cues: readonly CaptionCue[],
    timeSec: number,
    { width, height, durationSec, style }: { width: number; height: number; durationSec: number; style?: Partial<CaptionStyle> },
): void {
    if (!cues.length) return;
    const metrics = captionMetrics(width, height, style);
    ctx.save();
    ctx.font = captionFont(metrics.fontSize);
    const lines = layoutCaptions(cues, timeSec, { width, height, durationSec, style }, (line) => ctx.measureText(line).width);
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
