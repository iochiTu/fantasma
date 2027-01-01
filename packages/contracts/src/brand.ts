import { z } from "zod";
import { speechVoiceSchema } from "./catalog";
import type { CAPTION_LOOKS, CaptionStyle } from "./render";

/**
 * What makes a user's videos look like theirs (AGENT_PLATFORM_PLAN.md, part 5): saved once with save_brand, then on every video
 * plan_video makes. The handle and logo become part of the story's style, so every renderer draws them (`brandMark`).
 */
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const BRAND_LIMITS = { looks: 10, nameChars: 40, handleChars: 60, closingChars: 90, closingLineChars: 60, coverTitleChars: 90, coverLineChars: 60 } as const;
export const DEFAULT_BRAND_COLORS = { accent: "#F59E0B", background: "#0B0B0F" } as const;

export const brandSchema = z.object({
    /** Shown small at the top left of every video. */
    handle: z.string().optional(),
    logoAssetId: z.string().optional(),
    colors: z.object({ accent: hex.optional(), background: hex.optional() }).optional(),
    voice: speechVoiceSchema.optional(),
    captions: z.enum(["viral", "karaoke", "drama", "minimal"]).optional(),
    /** The card every video ends on. */
    closing: z.object({ title: z.string(), line: z.string().optional() }).optional(),
});
export type Brand = z.infer<typeof brandSchema>;

/** How a cover's words look: warm white with a gold label, large in the look's color (else yellow), or plain white. */
export const COVER_THEMES = ["drama", "viral", "minimal"] as const;
export type CoverTheme = (typeof COVER_THEMES)[number];

/** One of an account's looks (`/v1/looks`, session only). The usual one is on every new video that doesn't name another. */
export const savedLookSchema = z.object({ id: z.string(), name: z.string(), usual: z.boolean(), brand: brandSchema, logo: z.object({ url: z.string() }).optional() });
export type SavedLookView = z.infer<typeof savedLookSchema>;
export const looksResponseSchema = z.object({ looks: z.array(savedLookSchema) });

/** How long the closing card is shown. */
export const CLOSING_CARD_SEC = 2.5;

/** A caption look in the brand's color, which the word being spoken takes. */
export const brandCaptions = (looks: typeof CAPTION_LOOKS, look: keyof typeof CAPTION_LOOKS, brand: Pick<Brand, "colors"> | undefined): CaptionStyle =>
    ({ ...looks[look], ...(brand?.colors?.accent ? { highlightColor: brand.colors.accent } : {}) });

/** Black or white, whichever is readable on a color. */
export function readableOn(color: string): "#000000" | "#FFFFFF" {
    const [r, g, b] = [1, 3, 5].map((at) => {
        const share = Number.parseInt(color.slice(at, at + 2), 16) / 255;
        return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
    });
    const light = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    // The contrast with black and with white.
    return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? "#000000" : "#FFFFFF";
}

/**
 * Where the logo and the handle go, the same in every renderer: at the top left, below what TikTok and Reels put there. The logo is
 * fitted into its box from its top left corner; the handle is below it, or in its place.
 */
export function brandMark({ width, height }: { width: number; height: number }, hasLogo: boolean) {
    const side = Math.min(width, height), x = Math.round(width * 0.06), y = Math.round(height * (height > width ? 0.105 : 0.06));
    const logo = { x, y, width: Math.round(side * 0.24), height: Math.round(side * 0.08) };
    return { logo, handle: { x, y: hasLogo ? y + logo.height + Math.round(side * 0.018) : y } };
}
