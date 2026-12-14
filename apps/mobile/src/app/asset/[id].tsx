import type { Asset, AssetList } from "@fantasmai/contracts";
import { formatDate, formatDuration } from "@fantasmai/i18n";
import type { InfiniteData } from "@tanstack/react-query";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { errorCode } from "../../api";
import { ImageLightbox, LineageActions } from "../../components/imageActions";
import { AssetPreview, MediaActions } from "../../components/media";
import { DeleteAsset } from "../../components/deleteAsset";
import { ReportContent } from "../../components/report";
import { RefThumb } from "../../components/storyRefs";
import { Chip, Row, Screen, SectionLabel } from "../../components/ui";
import { queryClient, queryKeys, useAsset } from "../../queries";
import { space, useTheme } from "../../theme";

/** The library's copy of an item, so the viewer has something to show before its own fetch returns. */
function fromLibrary(id: string): Asset | undefined {
    for (const [, library] of queryClient.getQueriesData<InfiniteData<AssetList>>({ queryKey: queryKeys.assets })) {
        const found = library?.pages.flatMap((page) => page.assets).find((asset) => asset.id === id);
        if (found) return found;
    }
}

/** One library item: play/view, save, share, lineage actions (Animate, Use as Reference, Variations, Copy Prompt), report, delete. */
export default function AssetScreen() {
    const { t, i18n } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const router = useRouter();
    const { id = "" } = useLocalSearchParams<{ id: string }>();
    const query = useAsset(id, fromLibrary(id));
    const asset = query.data?.asset;
    const [zoom, setZoom] = useState(false);
    const title = t(asset ? `media.${asset.kind}` : "library.title");

    if (!asset) return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: space.md, backgroundColor: theme.background, padding: space.lg }}>
        <Stack.Screen options={{ title }} />
        {query.isError ? <>
            <Text style={{ color: theme.text, fontSize: 15, textAlign: "center" }}>{t(`errors:${errorCode(query.error)}`)}</Text>
            <Chip icon="refresh" label={t("common:actions.retry")} onPress={() => void query.refetch()} />
        </> : <ActivityIndicator color={theme.text} />}
    </View>;

    const details = [
        formatDate(i18n.language, asset.createdAt, { dateStyle: "medium", timeStyle: "short" }),
        asset.durationSec ? formatDuration(asset.durationSec) : undefined,
        asset.width && asset.height ? `${asset.width} × ${asset.height}` : undefined,
    ].filter(Boolean).join(" · ");

    return <Screen>
        <Stack.Screen options={{ title }} />
        {asset.kind === "image" ? <Pressable accessibilityRole="button" accessibilityLabel={t("image.tapToInspect")} onPress={() => setZoom(true)}>
            <AssetPreview asset={asset} />
        </Pressable> : <AssetPreview asset={asset} sound />}
        {zoom ? <ImageLightbox items={[asset]} initialIndex={0} onClose={() => setZoom(false)} /> : null}
        <MediaActions asset={asset} />
        <LineageActions asset={asset} />
        <View style={{ gap: space.xs }}>
            {asset.prompt ? <Text selectable style={{ color: theme.text, fontSize: 16, lineHeight: 22 }}>{asset.prompt}</Text> : null}
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>{details}</Text>
        </View>
        {asset.parentAssetIds.length ? <View style={{ gap: space.xs }}>
            <SectionLabel>{t("lineage.madeFrom")}</SectionLabel>
            <Row>
                {asset.parentAssetIds.map((parentId, index) => <Pressable key={parentId} accessibilityRole="button" accessibilityLabel={`${t("lineage.madeFrom")} ${index + 1}`} onPress={() => router.push({ pathname: "/asset/[id]", params: { id: parentId } })}>
                    <RefThumb assetId={parentId} size={56} />
                </Pressable>)}
            </Row>
        </View> : null}
        {asset.source === "generated" ? <ReportContent key={asset.id} assetId={asset.id} /> : null}
        <DeleteAsset key={`delete-${asset.id}`} asset={asset} />
    </Screen>;
}
