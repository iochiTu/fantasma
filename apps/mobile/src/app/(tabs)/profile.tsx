import Ionicons from "@expo/vector-icons/Ionicons";
import { MCP_PATH } from "@fantasmai/contracts";
import { LOCALE_NAMES, SUPPORTED_LOCALES, type Locale } from "@fantasmai/i18n";
import Constants from "expo-constants";
import { setStringAsync } from "expo-clipboard";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { apiBaseUrl } from "../../api";
import { signOut, useAuth } from "../../auth";
import { NotificationsCard } from "../../components/notifications";
import { ReferralCard } from "../../components/referral";
import { Card, PrimaryButton, Screen, SectionLabel, TextButton } from "../../components/ui";
import { setLocalePreference, useLocalePreference } from "../../i18n";
import { restorePurchases, storeAvailable, storeName, syncPurchaseIdentity } from "../../purchases";
import { unregisterPush } from "../../push";
import { queryClient, queryKeys, useMe } from "../../queries";
import { radius, setThemePreference, space, useTheme, useThemePreference } from "../../theme";

export default function ProfileScreen() {
    const { t } = useTranslation(["mobile", "common", "legal"]);
    const theme = useTheme();
    const preference = useLocalePreference();
    const appearance = useThemePreference();
    const router = useRouter();
    const auth = useAuth();
    const credits = useMe().data?.credits;
    const [restoring, setRestoring] = useState(false);
    const [restoreMessage, setRestoreMessage] = useState<{ text: string; error?: boolean }>();
    const [copiedAgent, setCopiedAgent] = useState<"prompt" | "url">();
    useEffect(() => {
        if (!copiedAgent) return;
        const timer = setTimeout(() => setCopiedAgent(undefined), 2000);
        return () => clearTimeout(timer);
    }, [copiedAgent]);
    const mcpUrl = (() => {
        try {
            return `${apiBaseUrl()}${MCP_PATH}`;
        } catch {
            return "";
        }
    })();
    const onRestore = async () => {
        if (auth.status !== "signedIn" || restoring) return;
        setRestoring(true);
        setRestoreMessage(undefined);
        try {
            await restorePurchases(auth.userId);
            await queryClient.invalidateQueries({ queryKey: queryKeys.me });
            setRestoreMessage({ text: t("buyCredits.restored", { store: storeName }) });
        } catch {
            setRestoreMessage({ text: t("buyCredits.restoreFailed"), error: true });
        } finally {
            setRestoring(false);
        }
    };
    const options: { value: Locale | null; label: string }[] = [
        { value: null, label: t("common:language.system") },
        ...SUPPORTED_LOCALES.map((locale) => ({ value: locale, label: LOCALE_NAMES[locale] })),
    ];
    return <Screen>
        <SectionLabel>{t("profile.account")}</SectionLabel>
        {auth.status === "signedOut" ? <Card>
            <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("profile.signInHint")}</Text>
            <PrimaryButton label={t("profile.signIn")} onPress={() => router.push("/sign-in")} />
        </Card> : auth.status === "signedIn" ? <Card>
            {auth.dev ? <>
                <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{t("profile.devAccount")}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("profile.devAccountHint")}</Text>
            </> : <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{t("auth.signedInAs", { email: auth.email ?? "" })}</Text>}
            {credits ? <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", paddingTop: space.sm, borderTopWidth: 1, borderTopColor: theme.border }}>
                <Text style={{ color: theme.text, fontSize: 16 }}>{t("profile.credits")}</Text>
                <View style={{ alignItems: "flex-end" }}>
                    <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{t("common:credits.available", { credits: t("common:credits.amount", { count: credits.available }) })}</Text>
                    {credits.held ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("common:credits.held", { credits: t("common:credits.amount", { count: credits.held }) })}</Text> : null}
                </View>
            </View> : null}
            {credits ? <PrimaryButton label={t("buyCredits.title")} onPress={() => router.push("/buy-credits")} /> : null}
            {storeAvailable ? <>
                <TextButton label={restoring ? t("buyCredits.restoring") : t("buyCredits.restore")} disabled={restoring} onPress={() => void onRestore()} />
                {restoreMessage ? <Text style={{ color: restoreMessage.error ? theme.danger : theme.textMuted, fontSize: 13, textAlign: "center" }}>{restoreMessage.text}</Text> : null}
            </> : null}
            {auth.dev ? null : <TextButton label={t("auth.signOut")} onPress={() => void unregisterPush().finally(() => syncPurchaseIdentity(null)).finally(signOut)} />}
            <TextButton tone="danger" label={t("deleteAccount.title")} onPress={() => router.push("/delete-account")} />
        </Card> : null}

        {auth.status === "signedIn" ? <>
            <ReferralCard />
            <NotificationsCard account={auth.userId} />
            {mcpUrl ? <>
                <SectionLabel>{t("profile.agents.sectionTitle")}</SectionLabel>
                <Card>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
                        <Ionicons name="sparkles-outline" size={20} color={theme.primary} />
                        <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600", flex: 1 }}>{t("profile.agents.title")}</Text>
                    </View>
                    <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("profile.agents.description")}</Text>
                    <Text selectable style={{ color: theme.textMuted, fontSize: 12, backgroundColor: theme.surfaceMuted, borderRadius: radius.sm, padding: space.sm }}>
                        {mcpUrl}
                    </Text>
                    <PrimaryButton
                        label={t(copiedAgent === "prompt" ? "profile.agents.copied" : "profile.agents.copyPrompt")}
                        onPress={() => void setStringAsync(t("profile.agents.promptTemplate", { mcpUrl })).then((ok) => { if (ok) setCopiedAgent("prompt"); })}
                    />
                    <PrimaryButton
                        variant="secondary"
                        label={t(copiedAgent === "url" ? "profile.agents.copied" : "profile.agents.copyMcpUrl")}
                        onPress={() => void setStringAsync(mcpUrl).then((ok) => { if (ok) setCopiedAgent("url"); })}
                    />
                </Card>
            </> : null}
        </> : null}

        <SectionLabel>{t("profile.appearance")}</SectionLabel>
        <View style={{ flexDirection: "row", gap: space.sm }}>
            {(["system", "light", "dark"] as const).map((value) => {
                const selected = appearance === value;
                const color = selected ? theme.primary : theme.text;
                return <Pressable key={value} accessibilityRole="radio" accessibilityLabel={t(`profile.theme.${value}`)}
                    accessibilityState={{ checked: selected }} onPress={() => setThemePreference(value)}
                    style={({ pressed }) => ({ flex: 1, alignItems: "center", justifyContent: "center", gap: space.sm,
                        backgroundColor: selected ? theme.selected : theme.surface, borderWidth: 1, borderRadius: radius.md,
                        borderColor: selected ? theme.primary : theme.border, paddingVertical: space.md, paddingHorizontal: space.xs, opacity: pressed ? 0.7 : 1 })}>
                    <Ionicons name={value === "system" ? "phone-portrait-outline" : value === "light" ? "sunny-outline" : "moon-outline"} size={22} color={color} />
                    <Text style={{ color, fontWeight: selected ? "600" : "400", fontSize: 14, textAlign: "center" }}>{t(`profile.theme.${value}`)}</Text>
                </Pressable>;
            })}
        </View>
        <SectionLabel>{t("common:language.label")}</SectionLabel>
        <Card>
            {options.map(({ value, label }, index) => {
                const selected = preference === value;
                return <Pressable key={value ?? "system"} accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={() => void setLocalePreference(value)}
                    style={{ flexDirection: "row", minHeight: 44, alignItems: "center", justifyContent: "space-between", paddingVertical: space.sm, borderTopWidth: index ? 1 : 0, borderTopColor: theme.border }}>
                    <Text style={{ color: selected ? theme.primary : theme.text, flexShrink: 1, fontSize: 16 }}>{label}</Text>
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
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: space.lg, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: space.xs }}>
                <TextButton label={t("legal:privacy.title")} onPress={() => router.push("/legal/privacy")} />
                <TextButton label={t("legal:terms.title")} onPress={() => router.push("/legal/terms")} />
            </View>
        </Card>
    </Screen>;
}
