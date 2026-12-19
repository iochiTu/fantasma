import { defaultHighlightColor, type CaptionStyle } from "@fantasmai/contracts";
import { View } from "react-native";
import { radius } from "../theme";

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
