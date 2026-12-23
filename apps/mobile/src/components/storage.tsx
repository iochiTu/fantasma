import { storageSize } from "@fantasmai/contracts";
import { formatDate, formatNumber } from "@fantasmai/i18n";
import { useRouter } from "expo-router";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { useStorage } from "../queries";
import { space, useTheme } from "../theme";
import { Card, TextButton } from "./ui";

/** Profile → Cloud storage: what the account keeps on the server, its limit, and what that costs or will cost in credits. */
export function StorageCard() {
    const { t, i18n } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const router = useRouter();
    const storage = useStorage().data;
    if (!storage) return null;
    const size = (bytes: number) => {
        const { unit, value } = storageSize(bytes);
        return t(`common:storage.size.${unit}`, { value: formatNumber(i18n.language, value) });
    };
    const credits = (count: number) => t("common:credits.amount", { count });
    const { pricing } = storage;
    const price = pricing ? { free: size(pricing.freeBytes), credits: credits(pricing.creditsPerGbMonth), date: formatDate(i18n.language, pricing.startsAt) } : undefined;
    const share = storage.limitBytes ? Math.min(100, (storage.usedBytes / storage.limitBytes) * 100) : 0;
    const muted = { color: theme.textMuted, fontSize: 13, lineHeight: 18 };
    return <Card>
        <View style={{ gap: space.sm }}>
            <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{t("common:storage.title")}</Text>
            <Text style={{ color: theme.text, fontSize: 15 }}>{t("common:storage.used", { used: size(storage.usedBytes), limit: size(storage.limitBytes) })}</Text>
            <View style={{ height: 6, borderRadius: 3, overflow: "hidden", backgroundColor: theme.border }}>
                <View style={{ height: 6, borderRadius: 3, width: `${share}%`, backgroundColor: theme.primary }} />
            </View>
            {pricing && price ? <>
                <Text style={muted}>{pricing.active ? t("common:storage.price", price) : t("common:storage.starts", price)}</Text>
                <Text style={pricing.monthlyCredits ? { ...muted, color: theme.text, fontWeight: "600" } : muted}>
                    {!pricing.monthlyCredits ? t("common:storage.within") : t(pricing.active ? "common:storage.monthly" : "common:storage.monthlyFuture", { credits: credits(pricing.monthlyCredits) })}
                </Text>
                {pricing.nextChargeAt && pricing.accruedCredits !== undefined
                    ? <Text style={muted}>{t("common:storage.nextCharge", { date: formatDate(i18n.language, pricing.nextChargeAt), credits: credits(pricing.accruedCredits) })}</Text> : null}
                <Text style={muted}>{t("common:storage.noCredits")}</Text>
            </> : <Text style={muted}>{t("common:storage.what")}</Text>}
        </View>
        <TextButton label={t("profile.openLibrary")} onPress={() => router.navigate("/library")} />
    </Card>;
}
