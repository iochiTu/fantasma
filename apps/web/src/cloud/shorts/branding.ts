import { renderSize, type AspectRatio, type RenderResolution } from "@fantasmai/contracts";
import { t } from "@workbench/lib/i18n";
import type { ShortProject } from "./store";

export const OUTRO_DURATION_SEC = 2;
export const OUTRO_ASSET_ID = "__outro_card__";
export const COVER_THEMES = ["drama", "viral", "minimal"] as const;
export type CoverTheme = (typeof COVER_THEMES)[number];

const FONT_FAMILY = 'system-ui, -apple-system, "PingFang SC", "Hiragino Sans", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif';

export function defaultOutroTitle(project: Pick<ShortProject, "episodeNumber">): string {
    return t("workbench:cloud.shorts.branding.defaultOutroTitle", { number: (project.episodeNumber ?? 1) + 1 });
}

function fillRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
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

export function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
    const clean = text.trim().replace(/\r\n?|\n/g, " ").replace(/\s+/g, " ");
    if (!clean) return [];
    const lines: string[] = [];
    const pushLine = (line: string) => {
        if (line && lines.length < maxLines) lines.push(line);
    };

    const words = clean.split(" ");
    let current = "";
    for (const word of words) {
        if (lines.length >= maxLines) break;
        const candidate = current ? `${current} ${word}` : word;
        if (ctx.measureText(candidate).width <= maxWidth) {
            current = candidate;
            continue;
        }
        if (current) {
            pushLine(current);
            current = "";
        }
        if (ctx.measureText(word).width <= maxWidth) {
            current = word;
        } else {
            let chunk = "";
            for (const ch of word) {
                const next = chunk + ch;
                if (chunk && ctx.measureText(next).width > maxWidth) {
                    pushLine(chunk);
                    if (lines.length >= maxLines) {
                        chunk = "";
                        break;
                    }
                    chunk = ch;
                } else {
                    chunk = next;
                }
            }
            if (chunk) current = chunk;
        }
    }
    if (current && lines.length < maxLines) pushLine(current);
    return lines;
}

export async function renderOutroCardBlob({
    aspectRatio,
    resolution,
    title,
    subtitle,
}: {
    aspectRatio: AspectRatio;
    resolution: RenderResolution;
    title: string;
    subtitle?: string;
}): Promise<{ blob: Blob; width: number; height: number }> {
    const { width, height } = renderSize(aspectRatio, resolution);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context is unavailable");

    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, "#09090B");
    bg.addColorStop(0.5, "#18181B");
    bg.addColorStop(1, "#09090B");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const glow = ctx.createRadialGradient(width / 2, height * 0.45, width * 0.05, width / 2, height * 0.45, Math.max(width, height) * 0.55);
    glow.addColorStop(0, "rgba(245, 158, 11, 0.22)");
    glow.addColorStop(1, "rgba(245, 158, 11, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    const minDim = Math.min(width, height);
    const maxWidth = width * (aspectRatio === "9:16" ? 0.8 : 0.72);
    const fontSize = Math.round(minDim * 0.068);
    const lineHeight = Math.round(fontSize * 1.28);
    ctx.font = `800 ${fontSize}px ${FONT_FAMILY}`;
    const lines = wrapCanvasText(ctx, title, maxWidth, 3);
    const cleanSub = subtitle?.trim() ?? "";

    const totalTextH = lines.length * lineHeight;
    const centerY = height * 0.48;
    const startY = centerY - totalTextH / 2 + fontSize * 0.85;

    ctx.fillStyle = "rgba(245, 158, 11, 0.75)";
    fillRoundedRect(ctx, width / 2 - minDim * 0.08, startY - fontSize - minDim * 0.045, minDim * 0.16, Math.max(4, Math.round(minDim * 0.006)), 4);

    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#FFFFFF";
    ctx.shadowColor = "rgba(0, 0, 0, 0.65)";
    ctx.shadowBlur = Math.round(fontSize * 0.25);
    lines.forEach((line, index) => {
        ctx.fillText(line, width / 2, startY + index * lineHeight);
    });
    ctx.shadowBlur = 0;

    if (cleanSub) {
        const subSize = Math.max(18, Math.round(minDim * 0.036));
        ctx.font = `700 ${subSize}px ${FONT_FAMILY}`;
        const pillPadX = Math.round(subSize * 0.85);
        const pillH = Math.round(subSize * 1.8);
        const pillW = Math.min(maxWidth, ctx.measureText(cleanSub).width + pillPadX * 2);
        const pillY = startY + (lines.length - 1) * lineHeight + Math.round(minDim * 0.07);
        ctx.fillStyle = "#F59E0B";
        fillRoundedRect(ctx, (width - pillW) / 2, pillY, pillW, pillH, pillH / 2);
        ctx.fillStyle = "#09090B";
        ctx.textBaseline = "middle";
        ctx.fillText(cleanSub, width / 2, pillY + pillH / 2 + 1, pillW - pillPadX);
    }

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("Outro card could not be encoded");
    return { blob, width, height };
}

export type CoverDrawOptions = {
    image: CanvasImageSource | null;
    imageWidth: number;
    imageHeight: number;
    aspectRatio: AspectRatio;
    title: string;
    badge?: string;
    subtitle?: string;
    theme: CoverTheme;
};

const COVER_PALETTES: Record<CoverTheme, {
    titleFill: string;
    titleStroke: string;
    badgeBg: string;
    badgeText: string;
    subText: string;
}> = {
    drama: { titleFill: "#FFFBEB", titleStroke: "#18181B", badgeBg: "#F59E0B", badgeText: "#09090B", subText: "#FDE68A" },
    viral: { titleFill: "#FFE600", titleStroke: "#101010", badgeBg: "#101010", badgeText: "#FFE600", subText: "#FFFFFF" },
    minimal: { titleFill: "#FFFFFF", titleStroke: "rgba(15, 23, 42, 0.7)", badgeBg: "rgba(255, 255, 255, 0.2)", badgeText: "#FFFFFF", subText: "rgba(255, 255, 255, 0.9)" },
};

export function drawCoverToCanvas(
    canvas: HTMLCanvasElement,
    { image, imageWidth, imageHeight, aspectRatio, title, badge, subtitle, theme }: CoverDrawOptions,
): void {
    const width = canvas.width;
    const height = canvas.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, width, height);
    if (image && imageWidth > 0 && imageHeight > 0) {
        const scale = Math.max(width / imageWidth, height / imageHeight);
        const drawW = imageWidth * scale;
        const drawH = imageHeight * scale;
        ctx.drawImage(image, (width - drawW) / 2, (height - drawH) / 2, drawW, drawH);
    } else {
        const fallback = ctx.createLinearGradient(0, 0, 0, height);
        fallback.addColorStop(0, "#1E1B4B");
        fallback.addColorStop(1, "#09090B");
        ctx.fillStyle = fallback;
        ctx.fillRect(0, 0, width, height);
    }

    const vignette = ctx.createLinearGradient(0, 0, 0, height);
    vignette.addColorStop(0, "rgba(0, 0, 0, 0.35)");
    vignette.addColorStop(0.35, "rgba(0, 0, 0, 0.15)");
    vignette.addColorStop(0.7, "rgba(0, 0, 0, 0.52)");
    vignette.addColorStop(1, "rgba(0, 0, 0, 0.75)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);

    const palette = COVER_PALETTES[theme];
    const minDim = Math.min(width, height);
    const maxTextWidth = width * (aspectRatio === "9:16" ? 0.84 : 0.76);
    const fontSize = Math.round(minDim * 0.088);
    const lineHeight = Math.round(fontSize * 1.18);
    ctx.font = `900 ${fontSize}px ${FONT_FAMILY}`;
    const lines = wrapCanvasText(ctx, title, maxTextWidth, 3);

    // Center inside the 3:4 profile grid crop band when portrait so profile thumbnails never clip headlines.
    const bandTop = aspectRatio === "9:16" ? height * 0.28 : height * 0.2;
    const bandBottom = aspectRatio === "9:16" ? height * 0.74 : height * 0.84;
    const centerY = (bandTop + bandBottom) / 2;

    const cleanBadge = badge?.trim() ?? "";
    const cleanSub = subtitle?.trim() ?? "";
    const totalTitleH = lines.length * lineHeight;
    let cursorY = centerY - totalTitleH / 2 + fontSize * 0.45;

    if (cleanBadge) {
        const badgeSize = Math.max(18, Math.round(minDim * 0.036));
        ctx.font = `800 ${badgeSize}px ${FONT_FAMILY}`;
        const padX = Math.round(badgeSize * 0.75);
        const badgeH = Math.round(badgeSize * 1.65);
        const badgeW = Math.min(maxTextWidth, ctx.measureText(cleanBadge).width + padX * 2);
        const badgeY = cursorY - fontSize * 0.85 - badgeH - Math.round(minDim * 0.028);
        ctx.fillStyle = palette.badgeBg;
        fillRoundedRect(ctx, (width - badgeW) / 2, badgeY, badgeW, badgeH, Math.round(badgeH * 0.28));
        ctx.fillStyle = palette.badgeText;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(cleanBadge, width / 2, badgeY + badgeH / 2 + 1, badgeW - padX);
    }

    ctx.font = `900 ${fontSize}px ${FONT_FAMILY}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;
    ctx.lineWidth = Math.max(4, Math.round(fontSize * 0.16));
    ctx.strokeStyle = palette.titleStroke;
    ctx.fillStyle = palette.titleFill;
    ctx.shadowColor = "rgba(0, 0, 0, 0.7)";
    ctx.shadowBlur = Math.round(fontSize * 0.25);
    ctx.shadowOffsetY = Math.round(fontSize * 0.06);

    lines.forEach((line, index) => {
        const y = cursorY + index * lineHeight;
        ctx.strokeText(line, width / 2, y);
        ctx.fillText(line, width / 2, y);
    });
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    if (cleanSub) {
        const subSize = Math.max(16, Math.round(minDim * 0.036));
        ctx.font = `700 ${subSize}px ${FONT_FAMILY}`;
        ctx.fillStyle = palette.subText;
        ctx.strokeStyle = "rgba(0, 0, 0, 0.85)";
        ctx.lineWidth = Math.max(2, Math.round(subSize * 0.18));
        const subY = cursorY + (lines.length - 1) * lineHeight + Math.round(minDim * 0.065);
        ctx.strokeText(cleanSub, width / 2, subY, maxTextWidth);
        ctx.fillText(cleanSub, width / 2, subY, maxTextWidth);
    }
}

export async function renderCoverBlob(
    options: CoverDrawOptions & { resolution?: RenderResolution },
): Promise<{ blob: Blob; width: number; height: number }> {
    const { width, height } = renderSize(options.aspectRatio, options.resolution ?? "1080p");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    drawCoverToCanvas(canvas, options);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("Cover image could not be encoded");
    return { blob, width, height };
}
