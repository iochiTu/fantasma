import AsyncStorage from "@react-native-async-storage/async-storage";
import Ionicons from "@expo/vector-icons/Ionicons";
import { FEED_KINDS, unseenFeedItems, type FeedItem, type FeedKind } from "@fantasmai/contracts";
import { formatRelativeTime } from "@fantasmai/i18n";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Linking, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth";
import { useFeed } from "../queries";
import { openStudio } from "../studioDraft";
import { radius, space, useTheme } from "../theme";
import { Card, Chip, Row, TextButton } from "./ui";

const SEEN_STORAGE_KEY = "fantasmai:mobile-feed-seen";

const KIND_ICONS: Record<FeedKind, React.ComponentProps<typeof Ionicons>["name"]> = {
    trend: "trending-up-outline",
    news: "newspaper-outline",
    idea: "bulb-outline",
    update: "megaphone-outline",
};

let drawerOpen = false;
let seenPublishedAt = "";
let seenLoaded = false;
const listeners = new Set<() => void>();

function emit() {
    listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function ensureSeenLoaded() {
    if (seenLoaded) return;
    seenLoaded = true;
    void AsyncStorage.getItem(SEEN_STORAGE_KEY).then((value) => {
        if (value) {
            seenPublishedAt = value;
            emit();
        }
    }).catch(() => undefined);
}

function markSeen(publishedAt: string | undefined) {
    if (!publishedAt) return;
    if ((Date.parse(publishedAt) || 0) <= (Date.parse(seenPublishedAt) || 0)) return;
    seenPublishedAt = publishedAt;
    emit();
    void AsyncStorage.setItem(SEEN_STORAGE_KEY, publishedAt).catch(() => undefined);
}

export function openNewsDrawer() {
    drawerOpen = true;
    emit();
}

export function closeNewsDrawer() {
    drawerOpen = false;
    emit();
}

function useSeenTimestamp(): string {
    useEffect(() => {
        ensureSeenLoaded();
    }, []);
    return useSyncExternalStore(subscribe, () => seenPublishedAt);
}

function pickNewsItem(item: FeedItem) {
    if (item.topic) {
        closeNewsDrawer();
        openStudio("short", item.topic, [], { shortMode: "shortStory" });
        return;
    }
    if (item.url) {
        void Linking.openURL(item.url).catch(() => undefined);
    }
}

/** Header button available across every mobile tab with a live unread count badge. */
export function NewsHeaderButton() {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    const auth = useAuth();
    const feed = useFeed();
    const seen = useSeenTimestamp();

    if (auth.status !== "signedIn") return null;

    const unseen = unseenFeedItems(feed.data?.items ?? [], seen).length;

    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("news.openFeed")}
            onPress={openNewsDrawer}
            hitSlop={6}
            style={({ pressed }) => ({
                minWidth: 36,
                height: 36,
                borderRadius: radius.pill,
                backgroundColor: theme.surface,
                borderWidth: 1,
                borderColor: theme.border,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.7 : 1,
            })}
        >
            <Ionicons name="newspaper-outline" size={18} color={theme.text} />
            {unseen > 0 ? (
                <View style={{
                    position: "absolute",
                    top: -4,
                    right: -4,
                    minWidth: 16,
                    height: 16,
                    paddingHorizontal: 4,
                    borderRadius: radius.pill,
                    backgroundColor: "#f97316",
                    alignItems: "center",
                    justifyContent: "center",
                }}>
                    <Text style={{ color: "#ffffff", fontSize: 10, fontWeight: "700" }}>
                        {unseen > 9 ? "9+" : String(unseen)}
                    </Text>
                </View>
            ) : null}
        </Pressable>
    );
}

/** Collapsible Trending News preview strip shown on Create Home with 1-tap short creation. */
export function CollapsibleNewsBanner() {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const auth = useAuth();
    const feed = useFeed();
    const seen = useSeenTimestamp();
    const [expanded, setExpanded] = useState(true);

    if (auth.status !== "signedIn") return null;

    const items = feed.data?.items ?? [];
    if (feed.isSuccess && items.length === 0) return null;

    const unseen = unseenFeedItems(items, seen).length;
    const topItems = items.slice(0, 2);

    return (
        <Card>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded }}
                    accessibilityLabel={t(expanded ? "news.collapse" : "news.expand")}
                    onPress={() => setExpanded((value) => !value)}
                    style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: space.sm }}
                >
                    <View style={{
                        width: 28,
                        height: 28,
                        borderRadius: radius.sm,
                        backgroundColor: theme.selected,
                        alignItems: "center",
                        justifyContent: "center",
                    }}>
                        <Ionicons name="newspaper-outline" size={16} color={theme.accentShort} />
                    </View>
                    <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.text, fontSize: 15, fontWeight: "700" }}>
                        {t("news.title")}
                    </Text>
                    {unseen > 0 ? (
                        <View style={{ backgroundColor: "#f97316", borderRadius: radius.pill, paddingHorizontal: 7, paddingVertical: 2 }}>
                            <Text style={{ color: "#ffffff", fontSize: 10, fontWeight: "700" }}>{t("news.newBadge")}</Text>
                        </View>
                    ) : null}
                    <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={16} color={theme.textMuted} />
                </Pressable>
                <TextButton label={t("common:actions.viewAll")} onPress={openNewsDrawer} />
            </View>
            {expanded ? (
                feed.isPending && items.length === 0 ? (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.xs }}>
                        <ActivityIndicator size="small" color={theme.textMuted} />
                        <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("common:status.loading")}</Text>
                    </View>
                ) : feed.isError ? (
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm }}>
                        <Text style={{ flex: 1, color: theme.textMuted, fontSize: 13 }}>{t("news.failed")}</Text>
                        <Chip icon="refresh" label={t("common:actions.retry")} onPress={() => void feed.refetch()} />
                    </View>
                ) : (
                    <View style={{ gap: space.xs }}>
                        {topItems.map((item) => (
                            <Pressable
                                key={item.id}
                                accessibilityRole="button"
                                onPress={() => pickNewsItem(item)}
                                style={({ pressed }) => ({
                                    flexDirection: "row",
                                    alignItems: "center",
                                    gap: space.sm,
                                    backgroundColor: theme.surfaceMuted,
                                    borderRadius: radius.md,
                                    padding: space.sm,
                                    opacity: pressed ? 0.72 : 1,
                                })}
                            >
                                <Ionicons name={KIND_ICONS[item.kind]} size={16} color={theme.accentShort} />
                                <View style={{ flex: 1, gap: 2 }}>
                                    <Text numberOfLines={1} style={{ color: theme.text, fontSize: 13, fontWeight: "600" }}>
                                        {item.title}
                                    </Text>
                                    {item.summary ? (
                                        <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 12 }}>
                                            {item.summary}
                                        </Text>
                                    ) : null}
                                </View>
                                {item.topic ? (
                                    <Text style={{ color: theme.primary, fontSize: 12, fontWeight: "600" }}>
                                        {t("news.useTopic")}
                                    </Text>
                                ) : item.url ? (
                                    <Ionicons name="open-outline" size={15} color={theme.textMuted} />
                                ) : null}
                            </Pressable>
                        ))}
                    </View>
                )
            ) : null}
        </Card>
    );
}

/** Global right-side slide-over News & Trends drawer mounted in TabsLayout across all mobile tabs. */
export function GlobalNewsDrawer() {
    const { t, i18n } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const insets = useSafeAreaInsets();
    const feed = useFeed();
    const seen = useSeenTimestamp();
    const visible = useSyncExternalStore(subscribe, () => drawerOpen);
    const [kind, setKind] = useState<FeedKind>();

    const items = feed.data?.items ?? [];
    const newest = items[0]?.publishedAt;

    useEffect(() => {
        if (visible && newest) markSeen(newest);
    }, [visible, newest]);

    const kinds = FEED_KINDS.filter((value) => items.some((item) => item.kind === value));
    const shown = kind && kinds.includes(kind) ? items.filter((item) => item.kind === kind) : items;
    const unseenIds = new Set(unseenFeedItems(items, seen).map((item) => item.id));

    return (
        <Modal visible={visible} transparent animationType="fade" onRequestClose={closeNewsDrawer}>
            <View style={{ flex: 1, flexDirection: "row", backgroundColor: "rgba(0,0,0,0.48)" }}>
                <Pressable style={{ flex: 1 }} accessibilityLabel={t("common:actions.close")} onPress={closeNewsDrawer} />
                <View style={{
                    width: "86%",
                    maxWidth: 380,
                    height: "100%",
                    backgroundColor: theme.background,
                    borderLeftWidth: 1,
                    borderLeftColor: theme.border,
                    paddingTop: Math.max(space.md, insets.top),
                    paddingBottom: Math.max(space.md, insets.bottom),
                }}>
                    <View style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: space.sm,
                        paddingHorizontal: space.lg,
                        paddingBottom: space.md,
                        borderBottomWidth: 1,
                        borderBottomColor: theme.border,
                    }}>
                        <Ionicons name="newspaper-outline" size={20} color={theme.accentShort} />
                        <Text accessibilityRole="header" style={{ flex: 1, color: theme.text, fontSize: 18, fontWeight: "700" }}>
                            {t("news.title")}
                        </Text>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t("news.refresh")}
                            disabled={feed.isFetching}
                            onPress={() => void feed.refetch()}
                            style={({ pressed }) => ({ width: 38, height: 38, alignItems: "center", justifyContent: "center", opacity: pressed || feed.isFetching ? 0.5 : 1 })}
                        >
                            <Ionicons name="refresh-outline" size={20} color={theme.text} />
                        </Pressable>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t("common:actions.close")}
                            onPress={closeNewsDrawer}
                            style={({ pressed }) => ({ width: 38, height: 38, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.6 : 1 })}
                        >
                            <Ionicons name="close" size={22} color={theme.text} />
                        </Pressable>
                    </View>

                    <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md }}>
                        <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>
                            {t("news.hint")}
                        </Text>

                        {kinds.length > 1 ? (
                            <Row>
                                <Chip label={t("common:actions.viewAll")} selected={kind === undefined} onPress={() => setKind(undefined)} />
                                {kinds.map((value) => (
                                    <Chip
                                        key={value}
                                        label={t(`news.kinds.${value}`)}
                                        selected={kind === value}
                                        onPress={() => setKind(value)}
                                    />
                                ))}
                            </Row>
                        ) : null}

                        {feed.isPending && items.length === 0 ? (
                            <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.xl }}>
                                <ActivityIndicator color={theme.textMuted} />
                                <Text style={{ color: theme.textMuted, fontSize: 14 }}>{t("common:status.loading")}</Text>
                            </View>
                        ) : feed.isError ? (
                            <Card>
                                <Text style={{ color: theme.danger, fontSize: 13 }}>{t("news.failed")}</Text>
                                <PrimaryFallbackRetry label={t("common:actions.retry")} onPress={() => void feed.refetch()} />
                            </Card>
                        ) : items.length === 0 ? (
                            <Card>
                                <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18, textAlign: "center" }}>
                                    {t("news.empty")}
                                </Text>
                            </Card>
                        ) : (
                            shown.map((item) => (
                                <Card key={item.id} onPress={item.topic || item.url ? () => pickNewsItem(item) : undefined}>
                                    <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
                                        <Ionicons name={KIND_ICONS[item.kind]} size={14} color={theme.textMuted} />
                                        <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                                            {t(`news.kinds.${item.kind}`)}
                                        </Text>
                                        <Text style={{ color: theme.textMuted, fontSize: 12 }}>·</Text>
                                        <Text style={{ flex: 1, color: theme.textMuted, fontSize: 12 }}>
                                            {formatRelativeTime(i18n.language, item.publishedAt)}
                                        </Text>
                                        {unseenIds.has(item.id) ? (
                                            <View style={{ backgroundColor: "#f97316", borderRadius: radius.pill, paddingHorizontal: 7, paddingVertical: 2 }}>
                                                <Text style={{ color: "#ffffff", fontSize: 10, fontWeight: "700" }}>{t("news.newBadge")}</Text>
                                            </View>
                                        ) : null}
                                    </View>
                                    <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700", lineHeight: 20 }}>
                                        {item.title}
                                    </Text>
                                    {item.summary ? (
                                        <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>
                                            {item.summary}
                                        </Text>
                                    ) : null}
                                    {item.topic || item.url ? (
                                        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: 2 }}>
                                            {item.topic ? (
                                                <Text style={{ color: theme.primary, fontSize: 13, fontWeight: "600" }}>
                                                    {t("news.useTopic")}
                                                </Text>
                                            ) : <View />}
                                            {item.url ? (
                                                <Pressable
                                                    accessibilityRole="link"
                                                    onPress={() => void Linking.openURL(item.url!).catch(() => undefined)}
                                                    style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
                                                >
                                                    <Text style={{ color: theme.textMuted, fontSize: 12 }}>{t("news.readMore")}</Text>
                                                    <Ionicons name="open-outline" size={13} color={theme.textMuted} />
                                                </Pressable>
                                            ) : null}
                                        </View>
                                    ) : null}
                                </Card>
                            ))
                        )}
                    </ScrollView>
                </View>
            </View>
        </Modal>
    );
}

function PrimaryFallbackRetry({ label, onPress }: { label: string; onPress: () => void }) {
    return <Row><Chip icon="refresh" label={label} onPress={onPress} /></Row>;
}
