import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useTranslation } from "react-i18next";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { radius, space, useTheme } from "../theme";
import type { StudioMode } from "../studioDraft";

// Metro bundles the same local artwork that the Web app serves from /studio.
const sky = require("../../../../packages/workbench/public/studio/sky.webp");
const scenes = [
    ["silk", "image", require("../../../../packages/workbench/public/studio/silk.webp")],
    ["orbit", "short", require("../../../../packages/workbench/public/studio/orbit.webp")],
    ["citrus", "image", require("../../../../packages/workbench/public/studio/citrus.webp")],
    ["coast", "short", require("../../../../packages/workbench/public/studio/coast.webp")],
    ["plush", "image", require("../../../../packages/workbench/public/studio/plush.webp")],
    ["rush", "short", require("../../../../packages/workbench/public/studio/rush.webp")],
] as const;

const displayFont = Platform.select({ ios: "Georgia", default: "serif" });

export function StudioBanner({ signIn = false }: { signIn?: boolean }) {
    const { t } = useTranslation("common");
    return <View style={styles.banner}>
        <Image source={sky} accessible={false} contentFit="cover" contentPosition={{ left: "84%", top: 0 }} style={StyleSheet.absoluteFill} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(6,16,38,0.28)" }]} />
        <Text accessibilityRole="header" style={styles.headline}>{signIn ? t("app.name") : t("studio.question")}</Text>
    </View>;
}

export function StudioScenes({ filter, onSelect }: {
    filter?: "image" | "short";
    onSelect: (mode: Exclude<StudioMode, "story">, prompt: string) => void;
}) {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    return <View style={{ gap: space.md }}>
        <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: "600", letterSpacing: -0.4, color: theme.text }}>{t("common:studio.ideas")}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: space.md }}>
            {scenes.map(([key, mode, source]) => {
                if (filter && filter !== mode) return null;
                const title = t(`common:studio.${key}`);
                const type = mode === "image" ? t("create.image.title") : t("create.video");
                return <Pressable key={key} accessibilityRole="button" accessibilityLabel={t("common:studio.editScene", { title, type })}
                    onPress={() => onSelect(mode, t(`common:studio.${key}Prompt`))}
                    style={({ pressed }) => [styles.scene, { width: filter ? "31.5%" : "48.5%", aspectRatio: filter ? 0.82 : 0.88, opacity: pressed ? 0.75 : 1 }]}>
                    <Image source={source} accessible={false} style={StyleSheet.absoluteFill} contentFit="cover" />
                    {!filter ? <View style={styles.badge}>
                        <Ionicons name={mode === "image" ? "image-outline" : "videocam-outline"} color="white" size={14} />
                        <Text style={{ flexShrink: 1, fontSize: 12, fontWeight: "600", color: "white" }}>{type}</Text>
                    </View> : null}
                    <View style={styles.caption}>
                        <Text style={{ flex: 1, color: "white", fontSize: filter ? 12 : 14, fontWeight: "600" }}>{title}</Text>
                        {!filter ? <Ionicons name="arrow-up-outline" size={17} color="white" style={{ transform: [{ rotate: "45deg" }] }} /> : null}
                    </View>
                </Pressable>;
            })}
        </View>
    </View>;
}

const styles = StyleSheet.create({
    banner: { minHeight: 178, backgroundColor: "#102343", justifyContent: "center", paddingHorizontal: space.xl, paddingTop: space.lg, paddingBottom: 44, overflow: "hidden" },
    headline: { width: "46%", color: "white", fontFamily: displayFont, fontSize: 30, lineHeight: 36, letterSpacing: -0.8, textShadowColor: "#08162f", textShadowRadius: 8 },
    scene: { backgroundColor: "#102343", borderRadius: radius.lg, overflow: "hidden", justifyContent: "flex-end" },
    badge: { position: "absolute", top: space.sm, left: space.sm, maxWidth: "90%", borderRadius: radius.sm, paddingVertical: 5, paddingHorizontal: space.sm, backgroundColor: "rgba(5,7,15,0.65)", flexDirection: "row", alignItems: "center", gap: space.xs },
    caption: { backgroundColor: "rgba(5,7,15,0.62)", padding: space.sm, flexDirection: "row", alignItems: "center", gap: space.xs },
});
