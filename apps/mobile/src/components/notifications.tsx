import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { openNotificationSettings, registerForPush, usePushPermission } from "../push";
import { space, useTheme } from "../theme";
import { Card, SectionLabel, TextButton } from "./ui";

/** Profile → Notifications (its own section): whether finished videos notify this phone, and how to turn that on. Hidden where push isn't available. */
export function NotificationsCard({ account }: { account: string }) {
    const { t } = useTranslation(["mobile"]);
    const theme = useTheme();
    const permission = usePushPermission();
    if (permission === "unsupported") return null;
    return <>
        <SectionLabel>{t("push.title")}</SectionLabel>
        <Card>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: space.md }}>
            <Text style={{ color: theme.text, fontSize: 16 }}>{t("push.finishedVideos")}</Text>
            <Text style={{ color: theme.textMuted, fontSize: 15 }}>{permission === "granted" ? t("push.on") : t("push.off")}</Text>
        </View>
        <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{permission === "denied" ? t("push.deniedHint") : t("push.hint")}</Text>
        {permission === "undetermined" ? <TextButton label={t("push.turnOn")} onPress={() => void registerForPush({ account, ask: true })} />
            : permission === "denied" ? <TextButton label={t("push.openSettings")} onPress={openNotificationSettings} /> : null}
        </Card>
    </>;
}
