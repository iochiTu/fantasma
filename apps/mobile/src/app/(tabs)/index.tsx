import Ionicons from "@expo/vector-icons/Ionicons";
import { router, type Href } from "expo-router";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Card, Screen, Title, type IconName } from "../../components/ui";
import { CreditsPill } from "../../components/credits";
import { space, useTheme, type Theme } from "../../theme";

const MODES: { key: "image" | "short" | "story"; href: Href; icon: IconName; accent: keyof Theme }[] = [
    { key: "image", href: "/image", icon: "image-outline", accent: "accentImage" },
    { key: "short", href: "/short", icon: "phone-portrait-outline", accent: "accentShort" },
    { key: "story", href: "/story", icon: "film-outline", accent: "accentStory" },
];

export default function CreateScreen() {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    return <Screen>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm }}>
            <View style={{ flex: 1 }}><Title>{t("create.title")}</Title></View>
            <CreditsPill />
        </View>
        {MODES.map(({ key, href, icon, accent }) => <Card key={key} onPress={() => router.push(href)} accessibilityLabel={t(`create.${key}.title`)}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
                <View style={{ width: 44, height: 44, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: theme[accent] }}>
                    <Ionicons name={icon} size={22} color="#fff" />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: theme.text, fontSize: 17, fontWeight: "600" }}>{t(`create.${key}.title`)}</Text>
                    <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 19 }}>{t(`create.${key}.description`)}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
            </View>
        </Card>)}
    </Screen>;
}
