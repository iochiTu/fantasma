import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Card, PrimaryButton, Screen } from "../components/ui";
import { radius, space, useTheme } from "../theme";

type Mode = "quickClip" | "shortStory";

/** Short video (PLAN.md §6.2): one quick clip, or a 3–8 shot short assembled on the server. */
export default function ShortVideoScreen() {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const [mode, setMode] = useState<Mode>("quickClip");
    const [prompt, setPrompt] = useState("");
    const [notice, setNotice] = useState(false);
    const options: { value: Mode; icon: "flash-outline" | "albums-outline"; description: string }[] = [
        { value: "quickClip", icon: "flash-outline", description: t("short.quickClipDescription") },
        { value: "shortStory", icon: "albums-outline", description: t("short.shortStoryDescription") },
    ];
    return <Screen>
        {options.map(({ value, icon, description }) => {
            const selected = mode === value;
            return <Card key={value} onPress={() => setMode(value)} accessibilityLabel={t(`short.${value}`)}>
                <View style={{ flexDirection: "row", gap: space.md, alignItems: "center" }}>
                    <Ionicons name={icon} size={22} color={selected ? theme.accentShort : theme.textMuted} />
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{t(`short.${value}`)}</Text>
                        <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 19 }}>{description}</Text>
                    </View>
                    <Ionicons name={selected ? "radio-button-on" : "radio-button-off"} size={20} color={selected ? theme.accentShort : theme.textMuted} />
                </View>
            </Card>;
        })}
        <TextInput
            value={prompt}
            onChangeText={setPrompt}
            placeholder={t("short.placeholder")}
            placeholderTextColor={theme.textMuted}
            multiline
            accessibilityLabel={t("short.placeholder")}
            style={{ minHeight: 96, color: theme.text, fontSize: 16, textAlignVertical: "top", backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1, borderRadius: radius.md, padding: space.md }}
        />
        <PrimaryButton label={t("image.generate")} disabled={!prompt.trim()} onPress={() => setNotice(true)} />
        {notice ? <Text accessibilityLiveRegion="polite" style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>{t("common:status.comingSoon")}</Text> : null}
    </Screen>;
}
