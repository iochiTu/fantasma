import Ionicons from "@expo/vector-icons/Ionicons";
import { renderCredits, serverRenderCredits, videoClipCredits, type CreditEntry, type Purchase } from "@fantasmai/contracts";
import { formatMoney, formatNumber, formatRelativeTime } from "@fantasmai/i18n";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { api, errorCode } from "../api";
import { Card, Chip, PrimaryButton, Row, Screen, SectionLabel, TextButton } from "../components/ui";
import { buyCredits, loadCreditShop, storeName, type BuyResult, type CreditOffer, type CreditShop } from "../purchases";
import { queryClient, queryKeys, useMe, useModels } from "../queries";
import { space, useTheme } from "../theme";

type Tab = "buy" | "usage" | "purchases";

/**
 * Credit packs, credit usage ledger, and purchase history.
 * Packs sell through App Store / Google Play (or mock in development).
 */
export default function BuyCreditsScreen() {
    const { t, i18n } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const me = useMe();
    const [tab, setTab] = useState<Tab>("buy");
    const shop = useQuery({ queryKey: ["creditShop", i18n.language], queryFn: () => loadCreditShop(i18n.language), staleTime: 5 * 60_000 });
    const buy = useMutation({
        mutationFn: ({ shop, offer }: { shop: CreditShop; offer: CreditOffer }) => buyCredits(shop, offer, me.data!.user.id),
        onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.me }),
    });
    const credits = me.data?.credits;
    const offers = shop.data && shop.data.mode !== "unavailable" ? shop.data.offers : [];
    const buying = buy.isPending ? buy.variables?.offer.productId : undefined;

    return <Screen>
        {credits ? <Card>
            <Text style={{ color: theme.text, fontSize: 18, fontWeight: "700", fontVariant: ["tabular-nums"] }}>
                {t("common:credits.available", { credits: t("common:credits.amount", { count: credits.available }) })}
            </Text>
            {credits.held > 0 ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>
                {t("common:credits.held", { credits: t("common:credits.amount", { count: credits.held }) })}
            </Text> : null}
        </Card> : null}

        <Row>
            {(["buy", "usage", "purchases"] as const).map((item) => (
                <Chip key={item} label={t(`common:credits.tabs.${item}`)} selected={tab === item} onPress={() => setTab(item)} />
            ))}
        </Row>

        {tab === "buy" ? <>
            <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21 }}>{t("buyCredits.intro")}</Text>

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

            <EstimatorGuideCard />

            {shop.data?.mode === "mock" ? <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>{t("buyCredits.testMode")}</Text> : null}
            {shop.data?.mode === "store" ? <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>{t("buyCredits.storeNote", { store: storeName })}</Text> : null}
        </> : tab === "usage" ? <UsageTab /> : <PurchasesTab />}
    </Screen>;
}

function EstimatorGuideCard() {
    const { t } = useTranslation(["common"]);
    const theme = useTheme();
    const models = useModels();
    const lines = useMemo(() => {
        const entries = (models.data?.models ?? []).filter((entry) => entry.enabled);
        const minImage = entries.reduce<number | null>((min, entry) => {
            if (entry.pricing.unit !== "image") return min;
            const c = Math.ceil(entry.pricing.credits);
            return min === null || c < min ? c : min;
        }, null);
        const minVideo = entries.reduce<number | null>((min, entry) => {
            if (entry.pricing.unit !== "second") return min;
            const res = entry.resolutions?.[0] ?? Object.keys(entry.pricing.creditsByResolution)[0];
            const c = res ? videoClipCredits(entry, 6, res) : null;
            return c !== null && (min === null || c < min) ? c : min;
        }, null);
        const minAudio = entries.reduce<number | null>((min, entry) => {
            if (entry.pricing.unit !== "character") return min;
            const c = Math.ceil(entry.pricing.creditsPer1k);
            return min === null || c < min ? c : min;
        }, null);
        const result: string[] = [];
        if (minImage !== null) result.push(t("credits.guide.image", { credits: t("credits.amount", { count: minImage }) }));
        if (minVideo !== null) result.push(t("credits.guide.video", { credits: t("credits.amount", { count: minVideo }) }));
        if (minAudio !== null) result.push(t("credits.guide.audio", { credits: t("credits.amount", { count: minAudio }) }));
        result.push(t("credits.guide.render", { credits: t("credits.amount", { count: renderCredits(60) }), server: t("credits.amount", { count: serverRenderCredits(60) }) }));
        return result;
    }, [models.data?.models, t]);
    return <Card>
        <SectionLabel>{t("credits.guide.title")}</SectionLabel>
        {lines.map((line) => <Text key={line} style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{line}</Text>)}
    </Card>;
}

function UsageTab() {
    const { t, i18n } = useTranslation(["common", "errors"]);
    const theme = useTheme();
    const [entries, setEntries] = useState<CreditEntry[]>();
    const [nextCursor, setNextCursor] = useState<string>();
    const [loadingMore, setLoadingMore] = useState(false);
    const [problem, setProblem] = useState<string>();

    const load = useCallback(async (cursor?: string) => {
        if (cursor) setLoadingMore(true);
        else setProblem(undefined);
        try {
            const data = await api.credits(cursor);
            setEntries((prev) => (cursor && prev ? [...prev, ...data.entries] : data.entries));
            setNextCursor(data.nextCursor);
        } catch (error) {
            setProblem(t(`errors:${errorCode(error)}`));
        } finally {
            setLoadingMore(false);
        }
    }, [t]);

    useEffect(() => { void load(); }, [load]);

    if (problem && !entries) return <Card>
        <Text style={{ color: theme.danger, fontSize: 14 }}>{problem}</Text>
        <TextButton label={t("actions.retry")} onPress={() => void load()} />
    </Card>;
    if (!entries) return <ActivityIndicator style={{ paddingVertical: space.xl }} />;
    if (!entries.length) return <Card><Text style={{ color: theme.textMuted, fontSize: 14, textAlign: "center" }}>{t("credits.emptyUsage")}</Text></Card>;

    return <Card>
        {entries.map((entry, index) => (
            <View key={entry.id} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, paddingVertical: space.sm, borderTopWidth: index ? 1 : 0, borderTopColor: theme.border }}>
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontSize: 15, fontWeight: "500" }}>{t(`credits.reasons.${entry.reason}`)}</Text>
                    <Text style={{ color: theme.textMuted, fontSize: 12 }}>{formatRelativeTime(i18n.language, entry.createdAt)}</Text>
                </View>
                <Text style={{ color: entry.delta >= 0 ? theme.primary : theme.text, fontSize: 15, fontWeight: "700", fontVariant: ["tabular-nums"] }}>
                    {formatNumber(i18n.language, entry.delta, { signDisplay: "exceptZero" })}
                </Text>
            </View>
        ))}
        {problem ? <Text style={{ color: theme.danger, fontSize: 13 }}>{problem}</Text> : null}
        {nextCursor ? <TextButton label={loadingMore ? t("status.loading") : t("credits.loadMore")} disabled={loadingMore} onPress={() => void load(nextCursor)} /> : null}
    </Card>;
}

function PurchasesTab() {
    const { t, i18n } = useTranslation(["common", "errors"]);
    const theme = useTheme();
    const [purchases, setPurchases] = useState<Purchase[]>();
    const [nextCursor, setNextCursor] = useState<string>();
    const [loadingMore, setLoadingMore] = useState(false);
    const [problem, setProblem] = useState<string>();

    const load = useCallback(async (cursor?: string) => {
        if (cursor) setLoadingMore(true);
        else setProblem(undefined);
        try {
            const data = await api.purchases(cursor);
            setPurchases((prev) => (cursor && prev ? [...prev, ...data.purchases] : data.purchases));
            setNextCursor(data.nextCursor);
        } catch (error) {
            setProblem(t(`errors:${errorCode(error)}`));
        } finally {
            setLoadingMore(false);
        }
    }, [t]);

    useEffect(() => { void load(); }, [load]);

    if (problem && !purchases) return <Card>
        <Text style={{ color: theme.danger, fontSize: 14 }}>{problem}</Text>
        <TextButton label={t("actions.retry")} onPress={() => void load()} />
    </Card>;
    if (!purchases) return <ActivityIndicator style={{ paddingVertical: space.xl }} />;
    if (!purchases.length) return <Card><Text style={{ color: theme.textMuted, fontSize: 14, textAlign: "center" }}>{t("credits.emptyPurchases")}</Text></Card>;

    return <Card>
        {purchases.map((purchase, index) => (
            <View key={purchase.id} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, paddingVertical: space.sm, borderTopWidth: index ? 1 : 0, borderTopColor: theme.border }}>
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontSize: 15, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
                        {t("credits.amount", { count: purchase.credits })}
                    </Text>
                    <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                        {formatRelativeTime(i18n.language, purchase.paidAt ?? purchase.createdAt)} · {t(`credits.purchaseStatus.${purchase.status}`)}
                    </Text>
                </View>
                <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700", fontVariant: ["tabular-nums"] }}>
                    {formatMoney(i18n.language, purchase.price.amount, purchase.price.currency)}
                </Text>
            </View>
        ))}
        {problem ? <Text style={{ color: theme.danger, fontSize: 13 }}>{problem}</Text> : null}
        {nextCursor ? <TextButton label={loadingMore ? t("status.loading") : t("credits.loadMore")} disabled={loadingMore} onPress={() => void load(nextCursor)} /> : null}
    </Card>;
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
