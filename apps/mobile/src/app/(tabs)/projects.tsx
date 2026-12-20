import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { StorySummary } from "@fantasmai/contracts";
import { formatDuration, formatRelativeTime } from "@fantasmai/i18n";
import { useRouter } from "expo-router";
import { useDeferredValue, useState } from "react";
import { FlatList, RefreshControl, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { errorCode } from "../../api";
import { useAuth } from "../../auth";
import { Card, Chip, EmptyState, LoadingCards, PrimaryButton, Screen, SearchField } from "../../components/ui";
import { usePullToRefresh, useStories } from "../../queries";
import { useShortStory } from "../../shortStory";
import { radius, space, useTheme } from "../../theme";

function StoryRow({ story }: { story: StorySummary }) {
    const { t, i18n } = useTranslation(["mobile", "story"]);
    const theme = useTheme();
    const router = useRouter();
    const name = story.title || story.idea;
    const meta = [
        story.aspect,
        t(`story:steps.${story.step}`),
        story.sceneCount ? t("story.sceneCount", { count: story.sceneCount }) : "",
        story.durationSec ? formatDuration(story.durationSec) : t("story.minutes", { count: Math.round(story.targetSec / 60) }),
    ].filter(Boolean).join(" · ");
    return <Card onPress={() => router.push({ pathname: "/story/[id]", params: { id: story.id } })}>
        {story.coverUrl ? <Image source={story.coverUrl} style={{ width: "100%", aspectRatio: 2.2, borderRadius: radius.md, backgroundColor: theme.surfaceMuted }} contentFit="cover" /> : null}
        <View style={{ flexDirection: "row", gap: space.md, alignItems: "center" }}>
            {!story.coverUrl && <View style={{ borderRadius: radius.md, backgroundColor: theme.selected, padding: space.md }}>
                <Ionicons name="film-outline" size={22} color={theme.primary} />
            </View>}
            <View style={{ flex: 1, gap: space.xs }}>
                <Text numberOfLines={2} style={{ color: theme.text, fontSize: 18, fontWeight: "600", letterSpacing: -0.3 }}>{name}</Text>
                <Text style={{ color: theme.primary, fontWeight: "500", fontSize: 13 }}>{meta}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>{t("projects.edited", { when: formatRelativeTime(i18n.language, story.updatedAt) })}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
        </View>
    </Card>;
}

/** Projects: active Short Story, Long-form Stories with covers, and search. (Web canvases stay in the browser that made them.) */
export default function ProjectsScreen() {
    const { t } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const router = useRouter();
    const auth = useAuth();
    const [query, setQuery] = useState("");
    const search = useDeferredValue(query.trim());
    const stories = useStories(search);
    const { story: activeShort } = useShortStory();
    const pull = usePullToRefresh(async () => {
        await stories.refetch();
    });

    const filteredStories = stories.data?.pages.flatMap((page) => page.stories) ?? [];
    const showShort = activeShort && [activeShort.title, activeShort.idea].some((text) => text?.toLowerCase().includes(search.toLowerCase()));

    const newActions = (
        <View style={{ flexDirection: "row", gap: space.sm }}>
            <View style={{ flex: 1 }}>
                <PrimaryButton label={t("projects.newShort")} onPress={() => router.push("/short")} />
            </View>
            <View style={{ flex: 1 }}>
                <PrimaryButton variant="secondary" label={t("projects.newStory")} onPress={() => router.push("/story")} />
            </View>
        </View>
    );
    const empty = <EmptyState icon="albums-outline" title={t("projects.empty")} hint={t("projects.emptyHint")} />;

    if (auth.status !== "signedIn") return <Screen>
        <EmptyState icon="albums-outline" title={t("projects.title")} hint={t("auth.signInForProjects")} />
        <PrimaryButton label={t("profile.signIn")} onPress={() => router.push("/sign-in")} />
    </Screen>;

    const header = <View style={{ gap: space.md }}>
        {activeShort && showShort ? <Card onPress={() => router.push("/short-story")}>
            <View style={{ flexDirection: "row", gap: space.md, alignItems: "center" }}>
                <Ionicons name="albums-outline" size={22} color={theme.accentShort} />
                <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>{t("shortStory.continue")}</Text>
                    <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 13 }}>{activeShort.title || activeShort.idea}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
            </View>
        </Card> : null}
        <SearchField label={t("projects.searchPlaceholder")} value={query} onChange={setQuery} />
        {stories.error ? <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, padding: space.sm, borderRadius: radius.md, backgroundColor: theme.surfaceMuted }}>
            <Text style={{ flex: 1, color: theme.danger, fontSize: 13 }}>{t(`errors:${errorCode(stories.error)}`)}</Text>
            <Chip icon="refresh" label={t("common:actions.retry")} onPress={() => void (stories.isFetchNextPageError ? stories.fetchNextPage() : stories.refetch())} />
        </View> : null}
        {newActions}
    </View>;

    return <FlatList keyboardShouldPersistTaps="handled"
        style={{ flex: 1, backgroundColor: theme.background }}
        contentContainerStyle={{ padding: space.lg, gap: space.md, maxWidth: 640, width: "100%", alignSelf: "center" }}
        data={filteredStories}
        onEndReached={() => { if (stories.hasNextPage && !stories.isFetching && !stories.isError) void stories.fetchNextPage(); }}
        keyExtractor={(story) => story.id}
        renderItem={({ item }) => <StoryRow story={item} />}
        ListHeaderComponent={header}
        ListEmptyComponent={stories.isPending ? <LoadingCards />
            : stories.error || showShort ? undefined
                : search ? <EmptyState icon="search-outline" title={t("library.noMatches")} hint="" /> : empty}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={theme.text} />}
    />;
}
