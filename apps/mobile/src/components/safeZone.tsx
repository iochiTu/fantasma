import { defaultHighlightColor, type CaptionStyle } from "@fantasmai/contracts";
import { Text, View, type TextStyle } from "react-native";
import { useTranslation } from "react-i18next";
import { radius, space, useTheme } from "../theme";

export const MOBILE_CAPTION_PRESET_IDS = ["viral", "karaoke", "drama", "classic"] as const;
export type MobileCaptionPresetId = (typeof MOBILE_CAPTION_PRESET_IDS)[number];

export const MOBILE_CAPTION_PRESETS: Record<MobileCaptionPresetId, CaptionStyle> = {
    viral: { position: "center", size: "large", color: "#FFFFFF", outlineColor: "#101010", animation: "pop", highlightColor: "#FFE600" },
    karaoke: { position: "bottom", size: "large", color: "#FFFFFF", outlineColor: "#101010", animation: "karaoke", highlightColor: "#38BDF8" },
    drama: { position: "bottom", size: "medium", color: "#FFFFFF", outlineColor: "#101010", animation: "highlight", highlightColor: "#FFE600" },
    classic: { position: "bottom", size: "medium", color: "#FFFFFF", outlineColor: "#101010", animation: "none" },
};

export function detectMobileCaptionPreset(style?: Partial<CaptionStyle>): MobileCaptionPresetId {
    if (!style) return "classic";
    const sAnim = style.animation ?? "none";
    const sHl = (style.highlightColor ?? defaultHighlightColor(style.color)).toUpperCase();
    for (const id of MOBILE_CAPTION_PRESET_IDS) {
        const preset = MOBILE_CAPTION_PRESETS[id];
        const pAnim = preset.animation ?? "none";
        const pHl = (preset.highlightColor ?? defaultHighlightColor(preset.color)).toUpperCase();
        if (sAnim === pAnim && (pAnim === "none" || sHl === pHl)) {
            return id;
        }
    }
    return "classic";
}

/** 9:16 TikTok / Instagram Reels safe-zone guide matching web `SafeZoneOverlay`. */
export function MobileSafeZoneOverlay() {
    return (
        <View
            pointerEvents="none"
            style={{
                position: "absolute",
                inset: 0,
                borderRadius: radius.lg,
                overflow: "hidden",
            }}
        >
            <View
                style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    right: 0,
                    height: "11%",
                    backgroundColor: "rgba(244, 63, 94, 0.2)",
                    borderBottomWidth: 1,
                    borderStyle: "dashed",
                    borderColor: "rgba(251, 113, 133, 0.85)",
                }}
            />
            <View
                style={{
                    position: "absolute",
                    top: "11%",
                    bottom: "22%",
                    right: 0,
                    width: "18%",
                    backgroundColor: "rgba(244, 63, 94, 0.2)",
                    borderLeftWidth: 1,
                    borderStyle: "dashed",
                    borderColor: "rgba(251, 113, 133, 0.85)",
                }}
            />
            <View
                style={{
                    position: "absolute",
                    bottom: 0,
                    left: 0,
                    right: 0,
                    height: "22%",
                    backgroundColor: "rgba(244, 63, 94, 0.2)",
                    borderTopWidth: 1,
                    borderStyle: "dashed",
                    borderColor: "rgba(251, 113, 133, 0.85)",
                }}
            />
        </View>
    );
}

const CAPTION_TYPOGRAPHY: Record<MobileCaptionPresetId, TextStyle> = {
    viral: {
        fontSize: 18,
        fontWeight: "900",
        textTransform: "uppercase",
        textShadowColor: "#000000",
        textShadowRadius: 4,
        textShadowOffset: { width: 0, height: 1 },
    },
    karaoke: {
        fontSize: 16,
        fontWeight: "800",
        textShadowColor: "#000000",
        textShadowRadius: 3,
        textShadowOffset: { width: 0, height: 1 },
    },
    drama: {
        fontSize: 15,
        fontWeight: "700",
        textShadowColor: "#000000",
        textShadowRadius: 3,
        textShadowOffset: { width: 0, height: 1 },
    },
    classic: {
        fontSize: 14,
        fontWeight: "600",
        textShadowColor: "#000000",
        textShadowRadius: 2,
        textShadowOffset: { width: 0, height: 1 },
    },
};

function captionSegments(text: string): [string, string, string] | null {
    const words = text.split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
        const focus = words.length >= 3 ? Math.floor(words.length / 2) : 1;
        const prefix = `${words.slice(0, focus).join(" ")} `;
        const suffix = focus < words.length - 1 ? ` ${words.slice(focus + 1).join(" ")}` : "";
        return [prefix, words[focus]!, suffix];
    }
    if (text.length >= 4) {
        const start = Math.floor(text.length / 3);
        const end = Math.min(text.length, start + 2);
        return [text.slice(0, start), text.slice(start, end), text.slice(end)];
    }
    return null;
}

/** Compact cinema preview showing how the chosen caption preset and optional watermark look on video. */
export function CaptionStylePreview({ preset, sample, watermark }: {
    preset: MobileCaptionPresetId;
    sample?: string;
    watermark?: string;
}) {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    const style = MOBILE_CAPTION_PRESETS[preset];
    const line = sample?.trim() || t("shortStory.captionPreviewSample");
    const highlightColor = style.animation !== "none" ? (style.highlightColor ?? "#FFE600") : "#FFFFFF";
    const parts = style.animation !== "none" ? captionSegments(line) : null;
    const handle = watermark?.trim();

    return (
        <View style={{
            height: 84,
            borderRadius: radius.md,
            backgroundColor: "#141418",
            overflow: "hidden",
            paddingHorizontal: space.md,
            paddingVertical: space.sm,
            borderWidth: 1,
            borderColor: theme.border,
            justifyContent: style.position === "center" ? "center" : "flex-end",
            alignItems: "center",
        }}>
            {handle ? (
                <Text numberOfLines={1} style={{
                    position: "absolute",
                    top: 6,
                    right: space.sm,
                    color: "rgba(255,255,255,0.72)",
                    fontSize: 11,
                    fontWeight: "600",
                }}>
                    {handle}
                </Text>
            ) : null}
            <Text numberOfLines={2} style={[CAPTION_TYPOGRAPHY[preset], { color: "#FFFFFF", textAlign: "center" }]}>
                {parts ? <>
                    {parts[0]}
                    <Text style={{ color: highlightColor }}>{parts[1]}</Text>
                    {parts[2]}
                </> : line}
            </Text>
        </View>
    );
}
