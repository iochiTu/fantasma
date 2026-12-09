import Ionicons from "@expo/vector-icons/Ionicons";
import type { Asset } from "@fantasmai/contracts";
import { formatDuration } from "@fantasmai/i18n";
import { ActivityIndicator, FlatList, Image, Pressable, RefreshControl, Text, View, useWindowDimensions } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { errorCode } from "../../api";
import { useAuth } from "../../auth";
import { assetLabel } from "../../components/media";
import { Chip, EmptyState, PrimaryButton } from "../../components/ui";
import { useAssets, usePullToRefresh } from "../../queries";
import { radius, space, useTheme } from "../../theme";

const COLUMNS = 3;

function Tile({ asset, size }: { asset: Asset; size: number }) {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    const router = useRouter();
    const label = assetLabel(t, asset);
    return <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => router.push({ pathname: "/asset/[id]", params: { id: asset.id } })}
        style={({ pressed }) => ({ width: size, height: size, borderRadius: radius.sm, overflow: "hidden", backgroundColor: theme.surfaceMuted, opacity: pressed ? 0.7 : 1 })}
    >
        {asset.kind === "image"
            ? <Image source={{ uri: asset.url }} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
            : <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name={asset.kind === "audio" ? "musical-notes-outline" : "play-circle-outline"} size={32} color={theme.textMuted} />
                {asset.durationSec ? <Text style={{ position: "absolute", right: space.xs, bottom: space.xs, color: theme.textMuted, fontSize: 12, fontVariant: ["tabular-nums"] }}>
                    {formatDuration(asset.durationSec)}
                </Text> : null}
            </View>}
    </Pressable>;
}

/** Library: everything the user has generated, newest first. */
export default function LibraryScreen() {
    const { t } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const { width } = useWindowDimensions();
    const router = useRouter();
    const auth = useAuth();
    const assets = useAssets();
    const pull = usePullToRefresh(assets.refetch);
    const items = assets.data?.pages.flatMap((page) => page.assets) ?? [];
    const size = Math.floor((Math.min(width, 640) - space.lg * 2 - space.xs * (COLUMNS - 1)) / COLUMNS);

    if (auth.status === "signedOut") return <View style={{ flex: 1, backgroundColor: theme.background, padding: space.lg }}>
        <EmptyState icon="images-outline" title={t("library.empty")} hint={t("auth.signInForLibrary")} />
        <PrimaryButton label={t("profile.signIn")} onPress={() => router.push("/sign-in")} />
    </View>;
    if (assets.isPending) return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: theme.background }}><ActivityIndicator color={theme.text} /></View>;

    return <FlatList
        style={{ backgroundColor: theme.background }}
        contentContainerStyle={{ padding: space.lg, gap: space.xs }}
        columnWrapperStyle={{ gap: space.xs }}
        data={items}
        numColumns={COLUMNS}
        keyExtractor={(asset) => asset.id}
        renderItem={({ item }) => <Tile asset={item} size={size} />}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={theme.text} />}
        onEndReached={() => { if (assets.hasNextPage && !assets.isFetchingNextPage) void assets.fetchNextPage(); }}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={assets.isError
            ? <View style={{ alignItems: "center", gap: space.md, paddingVertical: 64 }}>
                <Text style={{ color: theme.text, fontSize: 15, textAlign: "center" }}>{t(`errors:${errorCode(assets.error)}`)}</Text>
                <Chip icon="refresh" label={t("common:actions.retry")} onPress={() => void assets.refetch()} />
            </View>
            : <EmptyState icon="images-outline" title={t("library.empty")} hint={t("library.emptyHint")} />}
        ListFooterComponent={assets.isFetchingNextPage ? <ActivityIndicator color={theme.text} style={{ marginTop: space.lg }} /> : undefined}
    />;
}
