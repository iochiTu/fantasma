import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { StorySummary } from "@fantasmai/contracts";
import { formatDuration, formatRelativeTime } from "@fantasmai/i18n";
import { useRouter } from "expo-router";
import { useDeferredValue, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, RefreshControl, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { errorCode, type CanvasOutline } from "../../api";
import { useAuth } from "../../auth";
import { Card, Chip, EmptyState, PrimaryButton, SectionLabel } from "../../components/ui";
import { useCanvasOutline, usePullToRefresh, useStories } from "../../queries";
import { useShortStory } from "../../shortStory";
import { radius, space, useTheme } from "../../theme";

function StoryRow({ story }: { story: StorySummary }) {
    const { t, i18n } = useTranslation(["mobile", "story"]);
    const theme = useTheme();
    const router = useRouter();
    const name = story.title || story.idea;
    const meta = [
        t(`story:steps.${story.step}`),
        story.sceneCount ? t("story.sceneCount", { count: story.sceneCount }) : "",
        story.durationSec ? formatDuration(story.durationSec) : t("story.minutes", { count: Math.round(story.targetSec / 60) }),
    ].filter(Boolean).join(" · ");
    return <Card accessibilityLabel={name} onPress={() => router.push({ pathname: "/story/[id]", params: { id: story.id } })}>
        <View style={{ flexDirection: "row", gap: space.md, alignItems: "center" }}>
            {story.coverUrl
                ? <Image source={{ uri: story.coverUrl }} style={{ width: 64, height: 64, borderRadius: radius.sm, backgroundColor: theme.surfaceMuted }} contentFit="cover" />
                : <View style={{ width: 64, height: 64, borderRadius: radius.sm, backgroundColor: theme.surfaceMuted, alignItems: "center", justifyContent: "center" }}>
                    <Ionicons name="film-outline" size={24} color={theme.textMuted} />
                </View>}
            <View style={{ flex: 1, gap: 3 }}>
                <Text numberOfLines={2} style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{name}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 13 }}>{meta}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>{t("projects.edited", { when: formatRelativeTime(i18n.language, story.updatedAt) })}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
        </View>
    </Card>;
}

function CanvasRow({ canvas }: { canvas: CanvasOutline }) {
    const { t, i18n } = useTranslation(["mobile"]);
    const theme = useTheme();
    const [open, setOpen] = useState(false);
    const groups = new Map(canvas.nodes.filter((node) => node.type === "group").map((node) => [node.id, node.title]));
    const stats = [
        t("projects.canvasNodes", { count: canvas.nodeCount }),
        canvas.imageCount ? t("story.imageCount", { count: canvas.imageCount }) : "",
        canvas.videoCount ? t("projects.canvasVideos", { count: canvas.videoCount }) : "",
    ].filter(Boolean).join(" · ");
    return <Card onPress={() => setOpen(!open)}>
        <View style={{ flexDirection: "row", gap: space.md, alignItems: "center" }}>
            <View style={{ width: 44, height: 44, borderRadius: radius.sm, backgroundColor: theme.surfaceMuted, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="grid-outline" size={20} color={theme.textMuted} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
                <Text numberOfLines={1} style={{ color: theme.text, fontSize: 15, fontWeight: "600" }}>{canvas.title || t("projects.untitledCanvas")}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 13 }}>{stats}</Text>
                {canvas.updatedAt ? <Text style={{ color: theme.textMuted, fontSize: 12 }}>{t("projects.edited", { when: formatRelativeTime(i18n.language, canvas.updatedAt) })}</Text> : null}
            </View>
            <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={theme.textMuted} />
        </View>
        {open ? canvas.nodes.map((node) => <View key={node.id} style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
            <Ionicons name={node.type === "image" ? "image-outline" : node.type === "video" ? "film-outline" : node.type === "group" ? "folder-outline" : node.type === "audio" ? "musical-notes-outline" : "document-text-outline"} size={16} color={theme.textMuted} />
            <Text numberOfLines={2} style={{ flex: 1, color: theme.text, fontSize: 14 }}>
                {node.groupId && groups.has(node.groupId) ? `${groups.get(node.groupId)} / ` : ""}{node.title || node.type}
            </Text>
        </View>) : null}
    </Card>;
}

/** Projects: active Short Story, Long-form Stories with covers, read-only synced Web Canvases outline, and search. */
export default function ProjectsScreen() {
    const { t } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const router = useRouter();
    const auth = useAuth();
    const [query, setQuery] = useState("");
    const search = useDeferredValue(query.trim());
    const stories = useStories(search);
    const canvases = useCanvasOutline();
    const { story: activeShort } = useShortStory();
    const pull = usePullToRefresh(async () => {
        await Promise.all([stories.refetch(), canvases.refetch()]);
    });

    const filteredStories = stories.data?.pages.flatMap((page) => page.stories) ?? [];
    const showShort = activeShort && [activeShort.title, activeShort.idea].some((text) => text?.toLowerCase().includes(search.toLowerCase()));
    const filteredCanvases = useMemo(() => {
        const list = canvases.data ?? [];
        const needle = query.trim().toLowerCase();
        if (!needle) return list;
        return list.filter((item) => item.title.toLowerCase().includes(needle));
    }, [canvases.data, query]);

    const newStory = <PrimaryButton label={t("projects.newStory")} onPress={() => router.push("/story")} />;
    const empty = <EmptyState icon="albums-outline" title={t("projects.empty")} hint={t("projects.emptyHint")} />;

    if (auth.status !== "signedIn") return <View style={{ flex: 1, backgroundColor: theme.background, padding: space.lg, gap: space.lg }}>
        {empty}
        <PrimaryButton label={t("auth.signInToGenerate")} onPress={() => router.push("/sign-in")} />
    </View>;

    const header = <View style={{ gap: space.md }}>
        {activeShort && showShort ? <Card onPress={() => router.push("/short-story")} accessibilityLabel={t("shortStory.continue")}>
            <View style={{ flexDirection: "row", gap: space.md, alignItems: "center" }}>
                <Ionicons name="albums-outline" size={22} color={theme.accentShort} />
                <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>{t("shortStory.continue")}</Text>
                    <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 13 }}>{activeShort.title || activeShort.idea}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
            </View>
        </Card> : null}
        <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t("projects.searchPlaceholder")}
            placeholderTextColor={theme.textMuted}
            accessibilityLabel={t("projects.searchPlaceholder")}
            style={{ color: theme.text, fontSize: 15, backgroundColor: theme.surfaceMuted, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm }}
        />
        {stories.error ? <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, padding: space.sm, borderRadius: radius.md, backgroundColor: theme.surfaceMuted }}>
            <Text style={{ flex: 1, color: theme.danger, fontSize: 13 }}>{t(`errors:${errorCode(stories.error)}`)}</Text>
            <Chip icon="refresh" label={t("common:actions.retry")} onPress={() => void (stories.isFetchNextPageError ? stories.fetchNextPage() : stories.refetch())} />
        </View> : null}
        {canvases.isError ? <View style={{ gap: space.xs }}>
            <Text style={{ color: theme.danger }}>{t("projects.webCanvases")} · {t(`errors:${errorCode(canvases.error)}`)}</Text>
            <Chip icon="refresh" label={t("common:actions.retry")} onPress={() => void canvases.refetch()} />
        </View> : null}
        {newStory}
    </View>;

    const footer = filteredCanvases.length ? <View style={{ gap: space.sm, paddingTop: space.md }}>
        <SectionLabel>{t("projects.webCanvases")}</SectionLabel>
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>{t("projects.webCanvasesHint")}</Text>
        {filteredCanvases.map((canvas) => <CanvasRow key={canvas.id} canvas={canvas} />)}
    </View> : null;

    return <FlatList
        style={{ flex: 1, backgroundColor: theme.background }}
        contentContainerStyle={{ padding: space.lg, gap: space.md, maxWidth: 640, width: "100%", alignSelf: "center" }}
        data={filteredStories}
        onEndReached={() => { if (stories.hasNextPage && !stories.isFetching && !stories.isError) void stories.fetchNextPage(); }}
        keyExtractor={(story) => story.id}
        renderItem={({ item }) => <StoryRow story={item} />}
        ListHeaderComponent={header}
        ListEmptyComponent={stories.isPending || canvases.isPending ? <ActivityIndicator color={theme.text} />
            : stories.error || canvases.error || showShort || filteredCanvases.length ? undefined
                : search ? <EmptyState icon="search-outline" title={t("library.noMatches")} hint="" /> : empty}
        ListFooterComponent={footer ?? undefined}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={theme.text} />}
    />;
}
