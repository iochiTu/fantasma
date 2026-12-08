import Ionicons from "@expo/vector-icons/Ionicons";
import { formatNumber } from "@fantasmai/i18n";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ActivityIndicator, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { errorCode } from "../api";
import { Card, PrimaryButton, Screen } from "../components/ui";
import { buyCredits, loadCreditShop, storeName, type BuyResult, type CreditOffer, type CreditShop } from "../purchases";
import { queryClient, queryKeys, useMe } from "../queries";
import { space, useTheme } from "../theme";

/**
 * Credit packs, sold through the App Store or Google Play (a development API sells them through its mock).
 * Buying waits until the credits are on the account, then says so.
 */
export default function BuyCreditsScreen() {
    const { t, i18n } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const me = useMe();
    const shop = useQuery({ queryKey: ["creditShop", i18n.language], queryFn: () => loadCreditShop(i18n.language), staleTime: 5 * 60_000 });
    const buy = useMutation({
        mutationFn: ({ shop, offer }: { shop: CreditShop; offer: CreditOffer }) => buyCredits(shop, offer, me.data!.user.id),
        onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.me }),
    });
    const credits = me.data?.credits;
    const offers = shop.data && shop.data.mode !== "unavailable" ? shop.data.offers : [];
    const buying = buy.isPending ? buy.variables?.offer.productId : undefined;

    return <Screen>
        <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21 }}>{t("buyCredits.intro")}</Text>
        {credits ? <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>
            {t("common:credits.available", { credits: t("common:credits.amount", { count: credits.available }) })}
        </Text> : null}

        {buy.data ? <Outcome result={buy.data} /> : null}
        {buy.isError ? <Text style={{ color: theme.danger, fontSize: 14, lineHeight: 20 }}>{t("buyCredits.failed")}</Text> : null}

        {shop.isPending ? <ActivityIndicator style={{ paddingVertical: space.xl }} /> : null}
        {shop.isError ? <Text style={{ color: theme.danger, fontSize: 14 }}>{t(`errors:${errorCode(shop.error)}`)}</Text> : null}
        {shop.data?.mode === "unavailable" ? <Card>
            <Text style={{ color: theme.text, fontSize: 15, lineHeight: 21 }}>
                {shop.data.reason === "needsStoreApp" ? t("buyCredits.needsStoreApp") : t("errors:PAYMENTS_UNAVAILABLE")}
            </Text>
        </Card> : null}

        {offers.map((offer) => <Card key={offer.productId}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
                <Ionicons name="sparkles-outline" size={20} color={theme.primary} />
                <Text style={{ flex: 1, color: theme.text, fontSize: 18, fontWeight: "700" }}>{t("common:credits.amount", { count: offer.credits })}</Text>
                {offer.bonusPercent > 0 ? <Text style={{ color: theme.primary, fontSize: 14, fontWeight: "600" }}>
                    {t("buyCredits.bonus", { percent: formatNumber(i18n.language, offer.bonusPercent / 100, { style: "percent" }) })}
                </Text> : null}
            </View>
            <PrimaryButton disabled={buy.isPending || !me.data}
                label={buying === offer.productId ? t("buyCredits.buying") : t("buyCredits.buy", { price: offer.price })}
                onPress={() => shop.data && buy.mutate({ shop: shop.data, offer })} />
        </Card>)}

        {shop.data?.mode === "mock" ? <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>{t("buyCredits.testMode")}</Text> : null}
        {shop.data?.mode === "store" ? <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>{t("buyCredits.storeNote", { store: storeName })}</Text> : null}
    </Screen>;
}

function Outcome({ result }: { result: BuyResult }) {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    if (result.status === "cancelled") return null;
    const added = result.status === "added";
    return <Card>
        <View style={{ flexDirection: "row", gap: space.sm }}>
            <Ionicons name={added ? "checkmark-circle" : "time-outline"} size={20} color={added ? theme.primary : theme.textMuted} style={{ marginTop: 1 }} />
            <Text style={{ flex: 1, color: theme.text, fontSize: 15, lineHeight: 21 }}>
                {added ? t("buyCredits.added", { credits: t("common:credits.amount", { count: result.credits }) }) : t(`buyCredits.${result.status}`)}
            </Text>
        </View>
    </Card>;
}
