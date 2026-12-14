import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import { router, type Href } from "expo-router";
import { FlatList, Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Card, Screen, SectionLabel, Title, type IconName } from "../../components/ui";
import { CreditsPill } from "../../components/credits";
import { assetLabel } from "../../components/media";
import { useAssets, useStories } from "../../queries";
import { useShortStory } from "../../shortStory";
import { radius, space, useTheme } from "../../theme";

const MODES: { key: "image" | "short" | "story"; href: Href; icon: IconName; accent: "accentImage" | "accentShort" | "accentStory" }[] = [
    { key: "image", href: "/image", icon: "image-outline", accent: "accentImage" },
    { key: "short", href: "/short", icon: "phone-portrait-outline", accent: "accentShort" },
    { key: "story", href: "/story", icon: "film-outline", accent: "accentStory" },
];

export default function CreateScreen() {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    const { story: short } = useShortStory();
    const latest = useStories().data?.pages[0]?.stories[0];
    const recent = useAssets(undefined, "", true).data?.pages[0]?.assets;
    const resume = short ? { href: "/short-story" as const, name: short.title || short.idea, cover: undefined }
        : latest ? { href: { pathname: "/story/[id]" as const, params: { id: latest.id } }, name: latest.title || latest.idea, cover: latest.coverUrl } : null;

    return <Screen>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm }}>
            <View style={{ flex: 1 }}><Title>{t("create.title")}</Title></View>
            <CreditsPill />
        </View>
        {resume ? <Card onPress={() => router.push(resume.href)}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
                {resume.cover ? <Image source={resume.cover} style={{ width: 64, height: 64, borderRadius: radius.sm }} />
                    : <Ionicons name="play-circle-outline" color={theme.primary} size={32} />}
                <View style={{ flex: 1, gap: space.xs }}>
                    <SectionLabel>{t("create.resume")}</SectionLabel>
                    <Text numberOfLines={2} style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{resume.name}</Text>
                </View>
                <Ionicons name="arrow-forward" size={18} color={theme.primary} />
            </View>
        </Card> : null}
        {MODES.map(({ key, href, icon, accent }) => <Card key={key} onPress={() => router.push(href)}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
                <View style={{ width: 44, height: 44, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: theme[accent] }}>
                    <Ionicons name={icon} size={22} color={theme.primaryText} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: theme.text, fontSize: 17, fontWeight: "600" }}>{t(`create.${key}.title`)}</Text>
                    <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 19 }}>{t(`create.${key}.description`)}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
            </View>
        </Card>)}
        {recent?.length ? <>
            <SectionLabel>{t("create.recent")}</SectionLabel>
            <FlatList horizontal data={recent} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}
                keyExtractor={(asset) => asset.id}
                renderItem={({ item }) => {
                    const preview = item.thumbnailUrl ?? (item.kind === "image" ? item.url : undefined);
                    return <Pressable accessibilityRole="button" accessibilityLabel={assetLabel(t, item)}
                        onPress={() => router.push({ pathname: "/asset/[id]", params: { id: item.id } })}
                        style={{ width: 104, height: 104, borderRadius: radius.md, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.surfaceMuted }}>
                        {preview ? <Image source={preview} style={{ width: "100%", height: "100%" }} />
                            : <Ionicons name={item.kind === "audio" ? "musical-notes-outline" : "film-outline"} size={24} color={theme.textMuted} />}
                    </Pressable>;
                }} />
        </> : null}
    </Screen>;
}
