import { REPORT_DETAILS_MAX, REPORT_REASONS, type ReportReason } from "@fantasmai/contracts";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { api, errorCode } from "../api";
import { radius, space, useTheme } from "../theme";
import { Card, Chip, PrimaryButton, TextButton } from "./ui";

/**
 * "Report" for a generated file (App Store guideline 1.2): pick a reason, add a note if you like, send it.
 * The report goes to the team for review; the file stays in the library.
 */
export function ReportContent({ assetId }: { assetId: string }) {
    const { t } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const [open, setOpen] = useState(false);
    const [reason, setReason] = useState<ReportReason>();
    const [details, setDetails] = useState("");
    const send = useMutation({ mutationFn: () => api.reportContent({ assetId, reason: reason!, details }) });

    if (send.isSuccess) return <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20, textAlign: "center" }}>{t("report.thanks")}</Text>;
    if (!open) return <TextButton label={t("report.open")} onPress={() => setOpen(true)} />;
    return <Card>
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{t("report.title")}</Text>
        <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("report.hint")}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
            {REPORT_REASONS.map((value) => <Chip key={value} label={t(`report.reasons.${value}`)} selected={reason === value} onPress={() => setReason(value)} />)}
        </View>
        <TextInput value={details} onChangeText={setDetails} placeholder={t("report.detailsPlaceholder")} placeholderTextColor={theme.textMuted}
            multiline maxLength={REPORT_DETAILS_MAX} accessibilityLabel={t("report.detailsPlaceholder")}
            style={{ minHeight: 72, color: theme.text, backgroundColor: theme.surfaceMuted, borderRadius: radius.md, padding: space.md, fontSize: 15, textAlignVertical: "top" }} />
        {send.isError ? <Text style={{ color: theme.danger, fontSize: 14 }}>{t(`errors:${errorCode(send.error)}`)}</Text> : null}
        <PrimaryButton label={send.isPending ? t("report.sending") : t("report.send")} disabled={!reason || send.isPending} onPress={() => send.mutate()} />
        <TextButton label={t("common:actions.cancel")} onPress={() => setOpen(false)} disabled={send.isPending} />
    </Card>;
}
