import type { StorySummary } from "@fantasmai/contracts";
import { formatDuration, formatRelativeTime } from "@fantasmai/i18n";
import { useRouter } from "expo-router";
import { ActivityIndicator, FlatList, RefreshControl, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { errorCode } from "../../api";
import { useAuth } from "../../auth";
import { Card, Chip, EmptyState, PrimaryButton } from "../../components/ui";
import { usePullToRefresh, useStories } from "../../queries";
import { space, useTheme } from "../../theme";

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
        <Text numberOfLines={2} style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{name}</Text>
        <Text style={{ color: theme.textMuted, fontSize: 13 }}>{meta}</Text>
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>{t("projects.edited", { when: formatRelativeTime(i18n.language, story.updatedAt) })}</Text>
    </Card>;
}

/** The user's stories, newest change first. Projects from the web canvas join them later. */
export default function ProjectsScreen() {
    const { t } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const router = useRouter();
    const auth = useAuth();
    const stories = useStories();
    const pull = usePullToRefresh(stories.refetch);
    const newStory = <PrimaryButton label={t("projects.newStory")} onPress={() => router.push("/story")} />;
    const empty = <EmptyState icon="albums-outline" title={t("projects.empty")} hint={t("projects.emptyHint")} />;
    if (auth.status !== "signedIn") return <View style={{ flex: 1, backgroundColor: theme.background, padding: space.lg, gap: space.lg }}>
        {empty}
        <PrimaryButton label={t("auth.signInToGenerate")} onPress={() => router.push("/sign-in")} />
    </View>;
    if (!stories.data) return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: theme.background, padding: space.lg, gap: space.md }}>
        {stories.error ? <>
            <Text style={{ color: theme.danger, fontSize: 14, textAlign: "center" }}>{t(`errors:${errorCode(stories.error)}`)}</Text>
            <Chip icon="refresh" label={t("common:actions.retry")} onPress={() => void stories.refetch()} />
        </> : <ActivityIndicator color={theme.text} />}
    </View>;
    // One list for both states, so "No projects yet" can be pulled to refresh too.
    return <FlatList
        style={{ flex: 1, backgroundColor: theme.background }}
        contentContainerStyle={{ padding: space.lg, gap: space.md }}
        data={stories.data.stories}
        keyExtractor={(story) => story.id}
        renderItem={({ item }) => <StoryRow story={item} />}
        ListHeaderComponent={stories.data.stories.length ? newStory : undefined}
        ListEmptyComponent={<View style={{ gap: space.lg }}>{empty}{newStory}</View>}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={theme.text} />}
    />;
}
