import Ionicons from "@expo/vector-icons/Ionicons";
import { referralLink, type ReferralSummary } from "@fantasmai/contracts";
import { formatDate } from "@fantasmai/i18n";
import { setStringAsync } from "expo-clipboard";
import { useState } from "react";
import { Pressable, Share, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { errorCode } from "../api";
import { useRedeemReferral, useReferral } from "../queries";
import { radius, space, useTheme } from "../theme";
import { Card, ErrorBanner, PrimaryButton, SectionLabel, TextButton } from "./ui";

/** Where invite links point. Unset: invites share just the code. */
const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL?.replace(/\/$/, "");

/** Profile card: the user's invite code with a Share button, what invites earned, and (for new accounts) a field to enter someone else's code. */
export function ReferralCard() {
    const { t } = useTranslation(["common", "errors"]);
    const theme = useTheme();
    const query = useReferral();
    const referral = query.data?.referral;
    const [copied, setCopied] = useState<string>();
    const [applied, setApplied] = useState<number>();
    if (!referral) return query.error ? <Card>
        <ErrorBanner>{t(`errors:${errorCode(query.error)}`)}</ErrorBanner>
        <TextButton disabled={query.isFetching} label={t("common:actions.retry")} onPress={() => void query.refetch()} />
    </Card> : null;
    const amount = (count: number) => t("common:credits.amount", { count });
    const waiting = referral.invited - referral.rewarded;
    const share = () => {
        const message = t("common:referral.shareMessage", { bonus: amount(referral.inviteeCredits), code: referral.code });
        void Share.share({ message: WEB_URL ? `${message} ${referralLink(WEB_URL, referral.code)}` : message }).catch(() => undefined);
    };
    return <Card>
        <SectionLabel>{t("common:referral.title")}</SectionLabel>
        <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>
            {t("common:referral.pitch", { bonus: amount(referral.inviteeCredits), reward: amount(referral.referrerCredits) })}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: theme.surfaceMuted, borderRadius: radius.md, padding: space.md }}>
            <View>
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>{t("common:referral.yourCode")}</Text>
                <Text selectable accessibilityLabel={`${t("common:referral.yourCode")}: ${referral.code.split("").join(" ")}`}
                    style={{ color: theme.text, fontSize: 22, fontWeight: "700", letterSpacing: 3, fontVariant: ["tabular-nums"] }}>{referral.code}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={t(copied === referral.code ? "common:referral.copied" : "common:referral.copyCode")}
                style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
                onPress={() => void setStringAsync(referral.code).then((ok) => setCopied(ok ? referral.code : undefined), () => setCopied(undefined))}>
                <Ionicons name={copied === referral.code ? "checkmark" : "copy-outline"} size={24} color={theme.primary} />
            </Pressable>
        </View>
        <PrimaryButton label={t("common:referral.share")} onPress={share} />
        {referral.invited ? <View style={{ gap: 2 }}>
            <Text style={{ color: theme.text, fontSize: 15 }}>
                {t("common:referral.invited", { count: referral.invited })} · {t("common:referral.earned", { credits: amount(referral.creditsEarned) })}
            </Text>
            {waiting > 0 && referral.rewarded < referral.maxRewards ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("common:referral.waiting", { count: waiting })}</Text> : null}
            {referral.rewarded >= referral.maxRewards ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("common:referral.capReached", { max: referral.maxRewards })}</Text> : null}
        </View> : null}
        {referral.canRedeem ? <RedeemField referral={referral} onApplied={setApplied} /> : null}
        {applied !== undefined ? <Text accessibilityLiveRegion="polite" style={{ color: theme.text, fontSize: 14 }}>
            {t("common:referral.applied", { credits: amount(applied) })}
        </Text> : referral.redeemedCode ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("common:referral.joinedWith", { code: referral.redeemedCode })}</Text> : null}
    </Card>;
}

function RedeemField({ referral, onApplied }: { referral: ReferralSummary; onApplied: (credits: number) => void }) {
    const { t, i18n } = useTranslation(["common", "errors"]);
    const theme = useTheme();
    const redeem = useRedeemReferral();
    const [code, setCode] = useState("");
    const submit = () => {
        if (code.trim() && !redeem.isPending) redeem.mutate(code.trim(), { onSuccess: () => onApplied(referral.inviteeCredits) });
    };
    return <View style={{ gap: space.sm, paddingTop: space.sm, borderTopWidth: 1, borderTopColor: theme.border }}>
        <Text style={{ color: theme.text, fontSize: 15, fontWeight: "600" }}>{t("common:referral.haveCode")}</Text>
        {referral.redeemBy ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>
            {t("common:referral.haveCodeHint", { date: formatDate(i18n.language, referral.redeemBy), bonus: t("common:credits.amount", { count: referral.inviteeCredits }) })}
        </Text> : null}
        <TextInput
            value={code}
            onChangeText={setCode}
            placeholder={t("common:referral.codeLabel")}
            placeholderTextColor={theme.textMuted}
            accessibilityLabel={t("common:referral.codeLabel")}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={16}
            returnKeyType="done"
            onSubmitEditing={submit}
            style={{ color: theme.text, fontSize: 17, letterSpacing: 2, backgroundColor: theme.surfaceMuted, borderRadius: radius.md, padding: space.md }}
        />
        <TextButton label={redeem.isPending ? t("common:referral.applying") : t("common:referral.apply")} disabled={redeem.isPending || !code.trim()} onPress={submit} />
        {redeem.isError ? <Text accessibilityLiveRegion="polite" style={{ color: theme.text, fontSize: 14, textAlign: "center" }}>{t(`errors:${errorCode(redeem.error)}`)}</Text> : null}
    </View>;
}
