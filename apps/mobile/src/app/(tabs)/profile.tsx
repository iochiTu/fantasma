import Ionicons from "@expo/vector-icons/Ionicons";
import { LOCALE_NAMES, SUPPORTED_LOCALES, type Locale } from "@fantasmai/i18n";
import Constants from "expo-constants";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Card, PrimaryButton, Screen, SectionLabel } from "../../components/ui";
import { setLocalePreference, useLocalePreference } from "../../i18n";
import { space, useTheme } from "../../theme";

export default function ProfileScreen() {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const preference = useLocalePreference();
    const options: { value: Locale | null; label: string }[] = [
        { value: null, label: t("common:language.system") },
        ...SUPPORTED_LOCALES.map((locale) => ({ value: locale, label: LOCALE_NAMES[locale] })),
    ];
    return <Screen>
        <SectionLabel>{t("profile.account")}</SectionLabel>
        <Card>
            <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("profile.signInHint")}</Text>
            <PrimaryButton label={t("profile.signIn")} onPress={() => undefined} disabled />
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("common:status.comingSoon")}</Text>
        </Card>

        <SectionLabel>{t("common:language.label")}</SectionLabel>
        <Card>
            {options.map(({ value, label }, index) => {
                const selected = preference === value;
                return <Pressable key={value ?? "system"} accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={() => void setLocalePreference(value)}
                    style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: space.sm, borderTopWidth: index ? 1 : 0, borderTopColor: theme.border }}>
                    <Text style={{ color: theme.text, fontSize: 16 }}>{label}</Text>
                    {selected ? <Ionicons name="checkmark" size={20} color={theme.primary} /> : null}
                </Pressable>;
            })}
        </Card>

        <SectionLabel>{t("profile.about")}</SectionLabel>
        <Card>
            <View style={{ gap: space.xs }}>
                <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{t("common:app.name")}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 14 }}>{t("profile.version", { version: Constants.expoConfig?.version ?? "dev" })}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>{t("common:app.builtOn")}</Text>
            </View>
        </Card>
    </Screen>;
}
