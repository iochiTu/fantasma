import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Haptics from "expo-haptics";
import Ionicons from "@expo/vector-icons/Ionicons";
import { feedFilters, matchesFeedFilter, unseenFeedItems, type FeedFilter, type FeedItem } from "@fantasmai/contracts";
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

/** Each type's and genre's icon and color, as on the web (feed-panel.tsx). The colors carry white text in either theme. */
const LOOKS: Record<FeedFilter, { icon: React.ComponentProps<typeof Ionicons>["name"]; color: string }> = {
    news: { icon: "newspaper", color: "#0369a1" },
    trend: { icon: "trending-up", color: "#c2410c" },
    idea: { icon: "bulb", color: "#6d28d9" },
    update: { icon: "megaphone", color: "#047857" },
    ai: { icon: "sparkles", color: "#1d4ed8" },
    funny: { icon: "happy", color: "#b45309" },
    beauty: { icon: "color-palette", color: "#be185d" },
    fashion: { icon: "shirt", color: "#a21caf" },
    food: { icon: "restaurant", color: "#b91c1c" },
    travel: { icon: "airplane", color: "#0e7490" },
    music: { icon: "musical-notes", color: "#7e22ce" },
    gaming: { icon: "game-controller", color: "#4338ca" },
    animals: { icon: "paw", color: "#15803d" },
    sports: { icon: "trophy", color: "#3f6212" },
    drama: { icon: "film", color: "#881337" },
    lifestyle: { icon: "cafe", color: "#0f766e" },
};

const lookOf = (item: FeedItem) => LOOKS[item.genre ?? item.kind];

function useFilterName() {
    const { t } = useTranslation(["mobile", "common"]);
    return (value: FeedFilter) => value === "news" || value === "trend" || value === "idea" || value === "update" ? t(`news.kinds.${value}`) : t(`common:feed.genres.${value}`);
}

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
                                <LookTile item={item} size={32} />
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
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const insets = useSafeAreaInsets();
    const feed = useFeed();
    const seen = useSeenTimestamp();
    const visible = useSyncExternalStore(subscribe, () => drawerOpen);
    const [filter, setFilter] = useState<FeedFilter>();

    const items = feed.data?.items ?? [];
    const newest = items[0]?.publishedAt;

    // Seen once the drawer closes (or newer items arrive), so what is new stays marked while it is open.
    useEffect(() => {
        if (visible && newest) return () => markSeen(newest);
    }, [visible, newest]);

    // Each visit starts with everything: a filter kept from before could be out of sight in its row.
    useEffect(() => {
        if (visible) setFilter(undefined);
    }, [visible]);

    const filters = feedFilters(items);
    // A filter whose last item ended shows everything rather than nothing.
    const active = filters.some(({ value }) => value === filter) ? filter : undefined;
    const [first, ...rest] = active ? items.filter((item) => matchesFeedFilter(item, active)) : items;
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
                        paddingBottom: space.sm,
                    }}>
                        <View style={{ width: 32, height: 32, borderRadius: radius.sm, backgroundColor: "#ea580c", alignItems: "center", justifyContent: "center" }}>
                            <Ionicons name="color-wand" size={18} color="#ffffff" />
                        </View>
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

                    {filters.length > 1 ? <FilterBar filters={filters} total={items.length} active={active} onFilter={setFilter} /> : null}
                    <View style={{ height: 1, backgroundColor: theme.border }} />

                    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: space.lg, gap: space.md }}>
                        <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>
                            {t("news.hint")}
                        </Text>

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
                            <>
                                {first ? <FeatureCard key={first.id} item={first} fresh={unseenIds.has(first.id)} /> : null}
                                {rest.map((item) => <NewsCard key={item.id} item={item} fresh={unseenIds.has(item.id)} />)}
                            </>
                        )}
                    </ScrollView>
                </View>
            </View>
        </Modal>
    );
}

/** One row to swipe through, above the list, so it stays in reach without taking up a small screen. */
function FilterBar({ filters, total, active, onFilter }: {
    filters: ReturnType<typeof feedFilters>;
    total: number;
    active: FeedFilter | undefined;
    onFilter: (filter: FeedFilter | undefined) => void;
}) {
    const { t } = useTranslation("mobile");
    const name = useFilterName();
    return (
        <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            accessibilityLabel={t("news.filter")}
            style={{ flexGrow: 0, flexShrink: 0 }}
            contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.md }}
        >
            <FilterChip label={t("news.all")} count={total} selected={!active} onPress={() => onFilter(undefined)} />
            {filters.map(({ value, count }) => (
                <FilterChip key={value} label={name(value)} count={count} look={LOOKS[value]} selected={value === active} onPress={() => onFilter(value === active ? undefined : value)} />
            ))}
        </ScrollView>
    );
}

function FilterChip({ label, count, look, selected, onPress }: { label: string; count: number; look?: typeof LOOKS[FeedFilter]; selected: boolean; onPress: () => void }) {
    const theme = useTheme();
    const fill = look?.color ?? theme.text;
    const color = !selected ? theme.text : look ? "#ffffff" : theme.background;
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${label}, ${count}`}
            accessibilityState={{ selected }}
            hitSlop={{ top: 6, bottom: 6 }}
            onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                onPress();
            }}
            style={({ pressed }) => ({
                minHeight: 36,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: space.md,
                borderRadius: radius.pill,
                borderWidth: 1,
                borderColor: selected ? fill : theme.border,
                backgroundColor: selected ? fill : theme.surface,
                opacity: pressed ? 0.7 : 1,
            })}
        >
            {look ? <Ionicons name={look.icon} size={15} color={selected ? "#ffffff" : theme.textMuted} /> : null}
            <Text style={{ color, fontSize: 13, fontWeight: selected ? "700" : "500" }}>{label}</Text>
            <Text style={{ color: selected ? color : theme.textMuted, fontSize: 12 }}>{count}</Text>
        </Pressable>
    );
}

function LookTile({ item, size }: { item: FeedItem; size: number }) {
    const { icon, color } = lookOf(item);
    return (
        <View style={{ width: size, height: size, borderRadius: radius.sm, backgroundColor: color, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name={icon} size={size / 2} color="#ffffff" />
        </View>
    );
}

/** Its genre, type and age, on one line. */
function Meta({ item, color }: { item: FeedItem; color: string }) {
    const { i18n } = useTranslation();
    const name = useFilterName();
    const parts = [...(item.genre ? [name(item.genre)] : []), name(item.kind), formatRelativeTime(i18n.language, item.publishedAt)];
    return <Text numberOfLines={1} style={{ flex: 1, color, fontSize: 12 }}>{parts.join(" · ")}</Text>;
}

function ReadMore({ url, color }: { url: string; color: string }) {
    const { t } = useTranslation("mobile");
    return (
        <Pressable
            accessibilityRole="link"
            hitSlop={10}
            onPress={() => void Linking.openURL(url).catch(() => undefined)}
            style={({ pressed }) => ({ marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: 4, opacity: pressed ? 0.6 : 1 })}
        >
            <Text style={{ color, fontSize: 12 }}>{t("news.readMore")}</Text>
            <Ionicons name="open-outline" size={13} color={color} />
        </Pressable>
    );
}

/** The newest item, as a poster in its genre's color. */
function FeatureCard({ item, fresh }: { item: FeedItem; fresh: boolean }) {
    const { t } = useTranslation("mobile");
    const { icon, color } = lookOf(item);
    return (
        <Pressable
            accessibilityRole="button"
            disabled={!item.topic && !item.url}
            onPress={() => pickNewsItem(item)}
            style={({ pressed }) => ({ minHeight: 190, gap: space.sm, padding: space.lg, borderRadius: radius.lg, backgroundColor: color, overflow: "hidden", opacity: pressed ? 0.85 : 1 })}
        >
            <View style={{ position: "absolute", top: -18, right: -18, opacity: 0.16, transform: [{ rotate: "12deg" }] }}>
                <Ionicons name={icon} size={136} color="#ffffff" />
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, marginBottom: "auto", paddingBottom: space.lg }}>
                <Meta item={item} color="#ffffff" />
                {fresh ? (
                    <View style={{ backgroundColor: "#ffffff", borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2 }}>
                        <Text style={{ color: "#1c1917", fontSize: 11, fontWeight: "700" }}>{t("news.newBadge")}</Text>
                    </View>
                ) : null}
            </View>
            <Text style={{ color: "#ffffff", fontSize: 18, fontWeight: "700", lineHeight: 24 }}>{item.title}</Text>
            {item.summary ? <Text numberOfLines={3} style={{ color: "#ffffff", fontSize: 13, lineHeight: 18 }}>{item.summary}</Text> : null}
            {item.topic || item.url ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, paddingTop: space.xs }}>
                    {item.topic ? (
                        <View style={{ minHeight: 32, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: space.md, borderRadius: radius.pill, backgroundColor: "#ffffff" }}>
                            <Ionicons name="color-wand" size={14} color="#1c1917" />
                            <Text style={{ color: "#1c1917", fontSize: 13, fontWeight: "700" }}>{t("news.useTopic")}</Text>
                        </View>
                    ) : null}
                    {item.url ? <ReadMore url={item.url} color="#ffffff" /> : null}
                </View>
            ) : null}
        </Pressable>
    );
}

function NewsCard({ item, fresh }: { item: FeedItem; fresh: boolean }) {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    return (
        <Card onPress={item.topic || item.url ? () => pickNewsItem(item) : undefined}>
            <View style={{ flexDirection: "row", gap: space.md }}>
                <LookTile item={item} size={40} />
                <View style={{ flex: 1, gap: space.xs }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
                        <Meta item={item} color={theme.textMuted} />
                        {fresh ? <View accessible accessibilityLabel={t("news.newBadge")} style={{ width: 8, height: 8, borderRadius: radius.pill, backgroundColor: "#f97316" }} /> : null}
                    </View>
                    <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700", lineHeight: 20 }}>{item.title}</Text>
                    {item.summary ? <Text numberOfLines={3} style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>{item.summary}</Text> : null}
                    {item.topic || item.url ? (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, paddingTop: 2 }}>
                            {item.topic ? <Text style={{ color: theme.primary, fontSize: 13, fontWeight: "600" }}>{t("news.useTopic")}</Text> : null}
                            {item.url ? <ReadMore url={item.url} color={theme.textMuted} /> : null}
                        </View>
                    ) : null}
                </View>
            </View>
        </Card>
    );
}

function PrimaryFallbackRetry({ label, onPress }: { label: string; onPress: () => void }) {
    return <Row><Chip icon="refresh" label={label} onPress={onPress} /></Row>;
}
