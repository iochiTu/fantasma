import Ionicons from "@expo/vector-icons/Ionicons";
import { formatNumber } from "@fantasmai/i18n";
import { useRouter } from "expo-router";
import { Pressable, Text } from "react-native";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth";
import { useMe } from "../queries";
import { radius, space, useTheme } from "../theme";
import { TextButton } from "./ui";

/** Shown where the balance is too low for what the user is about to make. */
export function BuyCreditsLink() {
    const { t } = useTranslation(["mobile"]);
    const router = useRouter();
    return <TextButton label={t("buyCredits.title")} onPress={() => router.push("/buy-credits")} />;
}

/** Always-visible compact balance pill tapping through to Buy Credits & Usage. */
export function CreditsPill() {
    const { t, i18n } = useTranslation(["common"]);
    const theme = useTheme();
    const router = useRouter();
    const auth = useAuth();
    const me = useMe();
    if (auth.status !== "signedIn") return null;
    const available = me.data?.credits.available;
    const empty = available !== undefined && available <= 0;
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("credits.openBilling")}
            accessibilityValue={{ text: available === undefined ? t("status.loading") : t("credits.available", { credits: t("credits.amount", { count: available }) }) }}
            onPress={() => router.push("/buy-credits")}
            style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                minHeight: 44,
                paddingHorizontal: space.md,
                paddingVertical: 6,
                borderRadius: radius.pill,
                backgroundColor: theme.surface,
                borderWidth: 1,
                borderColor: empty ? theme.danger : theme.border,
                opacity: pressed ? 0.72 : 1,
            })}
        >
            <Ionicons name="sparkles-outline" size={14} color={empty ? theme.danger : theme.primary} />
            <Text style={{ color: empty ? theme.danger : theme.text, fontSize: 13, fontWeight: "700", fontVariant: ["tabular-nums"] }}>
                {available !== undefined ? formatNumber(i18n.language, available) : "…"}
            </Text>
        </Pressable>
    );
}
