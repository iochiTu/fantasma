import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { Asset, AssetKind } from "@fantasmai/contracts";
import { formatDuration } from "@fantasmai/i18n";
import { useMutation } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import { ActivityIndicator, FlatList, Platform, Pressable, RefreshControl, Text, TextInput, View, useWindowDimensions } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { api, errorCode } from "../../api";
import { useAuth } from "../../auth";
import { LocalRenderCard } from "../../components/deviceRender";
import { assetLabel } from "../../components/media";
import { Chip, confirmDestructive, EmptyState, LoadingCards, PrimaryButton, Row, TextButton } from "../../components/ui";
import { useLocalRenders } from "../../deviceRender/localRenders";
import { assetsDeleted, useAssets, usePullToRefresh } from "../../queries";
import { radius, space, useTheme } from "../../theme";

const COLUMNS = 3;
/** "phone": the videos rendered on this phone (not in the cloud Library until the user uploads them). */
type FilterKind = "all" | AssetKind | "phone";
const FILTERS: readonly FilterKind[] = Platform.OS === "web" ? ["all", "image", "video", "audio"] : ["all", "image", "video", "audio", "phone"];

function Tile({ asset, size, selecting, selected, onPress }: { asset: Asset; size: number; selecting: boolean; selected: boolean; onPress: () => void }) {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    const label = assetLabel(t, asset);
    const thumb = asset.thumbnailUrl ?? (asset.kind === "image" ? asset.url : undefined);
    return <Pressable
        accessibilityRole={selecting ? "checkbox" : "button"}
        accessibilityState={selecting ? { checked: selected } : undefined}
        accessibilityLabel={label}
        onPress={onPress}
        style={({ pressed }) => ({
            width: size, height: size, borderRadius: radius.sm, overflow: "hidden", backgroundColor: theme.surfaceMuted,
            opacity: pressed ? 0.7 : 1, borderWidth: selected ? 3 : 0, borderColor: selected ? theme.primary : "transparent",
        })}
    >
        {thumb
            ? <Image source={{ uri: thumb }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
            : <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name={asset.kind === "audio" ? "musical-notes-outline" : "play-circle-outline"} size={32} color={theme.textMuted} />
            </View>}
        {asset.kind === "video" && thumb ? <View style={{ position: "absolute", left: space.xs, top: space.xs, width: 22, height: 22, borderRadius: 11, backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="play" size={12} color="#ffffff" />
        </View> : null}
        {asset.durationSec ? <Text style={{
            position: "absolute", right: space.xs, bottom: space.xs,
            color: thumb ? "#ffffff" : theme.textMuted,
            backgroundColor: thumb ? "rgba(0,0,0,0.55)" : undefined,
            paddingHorizontal: thumb ? 4 : 0, borderRadius: 4, fontSize: 11, fontVariant: ["tabular-nums"],
        }}>
            {formatDuration(asset.durationSec)}
        </Text> : null}
        {selecting ? <View style={{
            position: "absolute", right: space.xs, top: space.xs, width: 22, height: 22, borderRadius: 11,
            backgroundColor: selected ? theme.primary : "rgba(0,0,0,0.45)", borderWidth: 1.5, borderColor: "#ffffff",
            alignItems: "center", justifyContent: "center",
        }}>
            {selected ? <Ionicons name="checkmark" size={14} color={theme.primaryText} /> : null}
        </View> : null}
    </Pressable>;
}

/**
 * Library: filter by kind, search prompts, hide intermediate takes, and multi-select bulk delete. "On this phone" lists
 * the videos rendered here, with their own actions (upload, save, share, delete from the phone).
 */
export default function LibraryScreen() {
    const { t } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const { width } = useWindowDimensions();
    const router = useRouter();
    const auth = useAuth();
    const [kind, setKind] = useState<FilterKind>("all");
    const [query, setQuery] = useState("");
    const [hideIntermediates, setHideIntermediates] = useState(true);
    const [selecting, setSelecting] = useState(false);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [bulkError, setBulkError] = useState<string>();

    const search = useDeferredValue(query.trim());
    const assets = useAssets(kind === "all" || kind === "phone" ? undefined : kind, search, hideIntermediates && kind === "all");
    const localRenders = useLocalRenders();
    const pull = usePullToRefresh(assets.refetch);
    const items = assets.data?.pages.flatMap((page) => page.assets) ?? [];

    const bulkDelete = useMutation({
        mutationFn: async (ids: string[]) => {
            const deleted: string[] = [];
            const failed: string[] = [];
            for (const id of ids) {
                try {
                    await api.deleteAsset(id);
                    deleted.push(id);
                } catch {
                    failed.push(id);
                }
            }
            if (deleted.length) assetsDeleted(deleted);
            return failed;
        },
        onSuccess: (failed) => {
            setSelectedIds(failed);
            setSelecting(failed.length > 0);
            setBulkError(failed.length ? t("library.deletePartial", { count: failed.length }) : undefined);
        },
    });

    const confirmBulkDelete = () => {
        if (!selectedIds.length || bulkDelete.isPending) return;
        const message = t("library.bulkDeleteBody", { count: selectedIds.length });
        confirmDestructive(t("library.bulkDeleteTitle"), message, t("common:actions.delete"), () => bulkDelete.mutate(selectedIds));
    };

    const toggleSelect = (id: string) => {
        setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
    };

    const size = Math.floor((Math.min(width, 640) - space.lg * 2 - space.xs * (COLUMNS - 1)) / COLUMNS);

    if (auth.status === "signedOut") return <View style={{ flex: 1, backgroundColor: theme.background, padding: space.lg }}>
        <EmptyState icon="images-outline" title={t("library.empty")} hint={t("auth.signInForLibrary")} />
        <PrimaryButton label={t("profile.signIn")} onPress={() => router.push("/sign-in")} />
    </View>;

    const filters = <Row>
        {FILTERS.map((item) => <Chip key={item} label={t(`library.filters.${item}`)} selected={kind === item}
            onPress={bulkDelete.isPending ? undefined : () => { setKind(item); setSelecting(false); setSelectedIds([]); setBulkError(undefined); }} />)}
    </Row>;

    if (kind === "phone") return <FlatList
        key="phone"
        style={{ backgroundColor: theme.background }}
        contentContainerStyle={{ padding: space.lg, gap: space.sm, maxWidth: 640, width: "100%", alignSelf: "center" }}
        data={localRenders}
        keyExtractor={(render) => render.id}
        ListHeaderComponent={<View style={{ paddingBottom: space.sm }}>{filters}</View>}
        renderItem={({ item }) => <LocalRenderCard render={item} />}
        ListEmptyComponent={<EmptyState icon="phone-portrait-outline" title={t("library.phoneEmpty")} hint={t("library.phoneEmptyHint")} />}
    />;

    const header = <View style={{ gap: space.sm, paddingBottom: space.sm }}>
        <TextInput
            value={query}
            editable={!bulkDelete.isPending}
            onChangeText={(text) => { setQuery(text); setSelectedIds([]); setBulkError(undefined); }}
            placeholder={t("library.searchPlaceholder")}
            placeholderTextColor={theme.textMuted}
            accessibilityLabel={t("library.searchPlaceholder")}
            style={{ color: theme.text, fontSize: 15, backgroundColor: theme.surfaceMuted, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm }}
        />
        {filters}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: space.xs }}>
            {kind === "all" ? <Chip icon={hideIntermediates ? "eye-off-outline" : "eye-outline"} label={t("library.hideIntermediates")}
                selected={hideIntermediates} onPress={bulkDelete.isPending ? undefined : () => { setSelectedIds([]); setHideIntermediates((value) => !value); }} /> : <View />}
            <Row>
                {selecting ? <>
                    <TextButton label={t("common:actions.cancel")} disabled={bulkDelete.isPending} onPress={() => { setSelecting(false); setSelectedIds([]); }} />
                    <Chip icon="trash-outline" label={bulkDelete.isPending ? t("common:actions.deleting") : t("library.deleteSelected", { count: selectedIds.length })}
                        selected={selectedIds.length > 0} onPress={!selectedIds.length || bulkDelete.isPending ? undefined : confirmBulkDelete} />
                </> : items.length ? <TextButton label={t("library.select")} onPress={() => setSelecting(true)} /> : null}
            </Row>
        </View>
        {assets.isError ? <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, padding: space.sm, borderRadius: radius.md, backgroundColor: theme.surfaceMuted }}>
            <Text style={{ flex: 1, color: theme.danger, fontSize: 13 }}>{t(`errors:${errorCode(assets.error)}`)}</Text>
            <Chip icon="refresh" label={t("common:actions.retry")} onPress={() => void (assets.isFetchNextPageError ? assets.fetchNextPage() : assets.refetch())} />
        </View> : null}
        {bulkError ? <Text style={{ color: theme.danger, fontSize: 13 }}>{bulkError}</Text> : null}
    </View>;

    return <FlatList
        key="cloud"
        style={{ backgroundColor: theme.background }}
        contentContainerStyle={{ padding: space.lg, gap: space.xs, maxWidth: 640, width: "100%", alignSelf: "center" }}
        columnWrapperStyle={{ gap: space.xs }}
        data={items}
        numColumns={COLUMNS}
        keyExtractor={(asset) => asset.id}
        ListHeaderComponent={header}
        renderItem={({ item }) => <Tile asset={item} size={size} selecting={selecting} selected={selectedIds.includes(item.id)}
            onPress={() => selecting ? !bulkDelete.isPending && toggleSelect(item.id) : router.push({ pathname: "/asset/[id]", params: { id: item.id } })} />}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={theme.text} />}
        onEndReached={() => { if (assets.hasNextPage && !assets.isFetching && !assets.isError) void assets.fetchNextPage(); }}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={assets.isPending
            ? <LoadingCards />
            : assets.isError ? undefined
                : <EmptyState icon="images-outline" title={query.trim() ? t("library.noMatches") : t("library.empty")} hint={query.trim() ? "" : t("library.emptyHint")} />}
        ListFooterComponent={assets.isFetchingNextPage ? <ActivityIndicator color={theme.text} style={{ marginTop: space.lg }} /> : undefined}
    />;
}
