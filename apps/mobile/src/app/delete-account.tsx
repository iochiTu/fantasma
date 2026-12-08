import Ionicons from "@expo/vector-icons/Ionicons";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { api, errorCode } from "../api";
import { forgetDeletedAccount, useAuth } from "../auth";
import { Card, PrimaryButton, Screen, TextButton } from "../components/ui";
import { discardShortStory } from "../shortStory";
import { space, useTheme } from "../theme";

const GONE = ["files", "work", "credits", "keys"] as const;

/**
 * Deletes the account for good (App Store guideline 5.1.1(v)): what goes and what stays, then a second tap
 * to confirm. Afterwards this device signs out.
 */
export default function DeleteAccountScreen() {
    const { t } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const router = useRouter();
    const auth = useAuth();
    const [confirming, setConfirming] = useState(false);
    const remove = useMutation({
        mutationFn: api.deleteAccount,
        onSuccess: async () => {
            discardShortStory();
            await forgetDeletedAccount();
        },
    });

    if (remove.isSuccess) return <Screen>
        <View style={{ alignItems: "center", gap: space.md, paddingVertical: space.xxl }}>
            <Ionicons name="checkmark-circle-outline" size={48} color={theme.textMuted} />
            <Text style={{ color: theme.text, fontSize: 20, fontWeight: "700", textAlign: "center" }}>{t("deleteAccount.done")}</Text>
            <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21, textAlign: "center" }}>{t("deleteAccount.doneHint")}</Text>
        </View>
        <PrimaryButton label={t("deleteAccount.finish")} onPress={() => router.replace("/")} />
    </Screen>;

    return <Screen>
        {auth.status === "signedIn" && auth.email ? <Text style={{ color: theme.textMuted, fontSize: 15 }}>{t("auth.signedInAs", { email: auth.email })}</Text> : null}
        <Card>
            <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{t("deleteAccount.goneTitle")}</Text>
            {GONE.map((item) => <View key={item} style={{ flexDirection: "row", gap: space.sm }}>
                <Ionicons name="close-circle-outline" size={18} color={theme.danger} style={{ marginTop: 1 }} />
                <Text style={{ flex: 1, color: theme.text, fontSize: 15, lineHeight: 21 }}>{t(`deleteAccount.gone.${item}`)}</Text>
            </View>)}
            <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("deleteAccount.kept")}</Text>
        </Card>
        <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("deleteAccount.saveFirst")}</Text>
        {remove.isError ? <Text style={{ color: theme.danger, fontSize: 14 }}>{t(`errors:${errorCode(remove.error)}`)}</Text> : null}
        <PrimaryButton tone="danger" disabled={remove.isPending}
            label={remove.isPending ? t("deleteAccount.deleting") : confirming ? t("deleteAccount.confirm") : t("deleteAccount.delete")}
            onPress={() => confirming ? remove.mutate() : setConfirming(true)} />
        {confirming && !remove.isPending ? <TextButton label={t("common:actions.cancel")} onPress={() => setConfirming(false)} /> : null}
    </Screen>;
}
