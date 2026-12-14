import type { Asset, AssetList } from "@fantasmai/contracts";
import { formatDate, formatDuration } from "@fantasmai/i18n";
import type { InfiniteData } from "@tanstack/react-query";
import { Stack, useLocalSearchParams } from "expo-router";
import { ActivityIndicator, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { errorCode } from "../../api";
import { AssetPreview, MediaActions } from "../../components/media";
import { DeleteAsset } from "../../components/deleteAsset";
import { ReportContent } from "../../components/report";
import { Chip, Screen } from "../../components/ui";
import { queryClient, queryKeys, useAsset } from "../../queries";
import { space, useTheme } from "../../theme";

/** The library's copy of an item, so the viewer has something to show before its own fetch returns. */
function fromLibrary(id: string): Asset | undefined {
    const library = queryClient.getQueryData<InfiniteData<AssetList>>(queryKeys.assets);
    return library?.pages.flatMap((page) => page.assets).find((asset) => asset.id === id);
}

/** One library item: play or view it, save it to Photos, share it, report it, delete it. */
export default function AssetScreen() {
    const { t, i18n } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const { id = "" } = useLocalSearchParams<{ id: string }>();
    const query = useAsset(id, fromLibrary(id));
    const asset = query.data?.asset;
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
        <AssetPreview asset={asset} sound />
        <MediaActions asset={asset} />
        <View style={{ gap: space.xs }}>
            {asset.prompt ? <Text selectable style={{ color: theme.text, fontSize: 16, lineHeight: 22 }}>{asset.prompt}</Text> : null}
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>{details}</Text>
        </View>
        {asset.source === "generated" ? <ReportContent key={asset.id} assetId={asset.id} /> : null}
        <DeleteAsset key={`delete-${asset.id}`} asset={asset} />
    </Screen>;
}
