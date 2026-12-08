import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { grantAiConsent, useAiConsent } from "../aiConsent";
import { space, useTheme } from "../theme";
import { Card, PrimaryButton, Screen, TextButton } from "./ui";

/** Shows a creation screen only once the user has agreed to send their prompts and references to AI services. */
export function AiConsentGate({ children }: { children: ReactNode }) {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const router = useRouter();
    const consent = useAiConsent();
    if (consent === "granted") return children;
    if (consent === "loading") return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: theme.background }}><ActivityIndicator color={theme.text} /></View>;
    const body = { color: theme.text, fontSize: 15, lineHeight: 22 } as const;
    return <Screen>
        <Card>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
                <Ionicons name="shield-checkmark-outline" size={24} color={theme.primary} />
                <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 19, fontWeight: "700", flex: 1 }}>{t("aiConsent.title")}</Text>
            </View>
            <Text style={body}>{t("aiConsent.intro")}</Text>
            <View style={{ gap: space.xs }}>
                {t("aiConsent.sent").split("\n").map((line) => <View key={line} style={{ flexDirection: "row", gap: space.sm, paddingStart: space.xs }}>
                    <Text style={body}>•</Text>
                    <Text style={[body, { flex: 1 }]}>{line.replace(/^•\s*/, "")}</Text>
                </View>)}
            </View>
            <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("aiConsent.use")}</Text>
            <TextButton label={t("aiConsent.privacy")} onPress={() => router.push("/legal/privacy")} />
            <PrimaryButton label={t("aiConsent.agree")} onPress={() => void grantAiConsent()} />
            <TextButton label={t("aiConsent.notNow")} onPress={() => router.canGoBack() ? router.back() : router.replace("/")} />
        </Card>
    </Screen>;
}
