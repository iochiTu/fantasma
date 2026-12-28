import type { ClippingEdits, ClippingProject } from "@fantasmai/contracts";
import { formatDuration, formatRelativeTime } from "@fantasmai/i18n";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useDeferredValue, useMemo, useState, type ReactElement } from "react";
import { ActivityIndicator, FlatList, Modal, Platform, Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { errorCode } from "../../api";
import { clock, isTooLong, isTooShort, linesInClips, rangeOf, tapped, type Lines } from "../../clipLines";
import { useAuth } from "../../auth";
import { ClipCard } from "../../components/clipCard";
import { Card, Chip, EmptyState, ErrorBanner, PrimaryButton, Row, Screen, SearchField, TextButton, confirmDestructive } from "../../components/ui";
import { useClippingEdit, useClippingProject } from "../../queries";
import { radius, space, useTheme } from "../../theme";

type View_ = "clips" | "words";

/** A long video of the web app: its words, and the clips chosen from it. The video itself stays on the computer, and the clips are made there. */
export default function ClipsScreen() {
    const { t } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const { id = "" } = useLocalSearchParams<{ id: string }>();
    const auth = useAuth(), router = useRouter();
    const query = useClippingProject(id), project = query.data?.project;
    const [view, setView] = useState<View_>("clips");
    if (auth.status === "signedOut") return <Screen>
        <Stack.Screen options={{ title: t("clips.title") }} />
        <EmptyState icon="cut-outline" title={t("clips.title")} hint={t("auth.signInForProjects")} />
        <PrimaryButton label={t("profile.signIn")} onPress={() => router.push("/sign-in")} />
    </Screen>;
    if (!project) return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: space.md, backgroundColor: theme.background, padding: space.lg }}>
        <Stack.Screen options={{ title: t("clips.title") }} />
        {query.isError ? <>
            <Text style={{ color: theme.text, fontSize: 15, textAlign: "center" }}>{t(`errors:${errorCode(query.error)}`)}</Text>
            <Chip icon="refresh" label={t("common:actions.retry")} onPress={() => void query.refetch()} />
        </> : <ActivityIndicator color={theme.text} />}
    </View>;
    return <Project key={id} project={project} view={view} onView={setView} />;
}

function Project({ project, view, onView }: { project: ClippingProject; view: View_; onView: (view: View_) => void }) {
    const { t, i18n } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const router = useRouter();
    const { edit, remove } = useClippingEdit(project.id), busy = edit.isPending, failure = edit.error ?? remove.error;
    const { clips, sentences, changedBy } = project;
    const change = (edits: Omit<ClippingEdits, "version">, done?: () => void) => edit.mutate(edits, { onSuccess: done });

    const header = <View style={{ gap: space.md }}>
        <Stack.Screen options={{ title: t("clips.title") }} />
        <View style={{ gap: space.xs }}>
            <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 22, fontWeight: "700", letterSpacing: -0.4 }}>{project.title}</Text>
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>{[formatDuration(project.durationSec), t("clips.count", { count: clips.length }), t("projects.edited", { when: formatRelativeTime(i18n.language, project.updatedAt) })].join(" · ")}</Text>
        </View>
        {changedBy ? <Card>
            <Text style={{ color: theme.text, fontSize: 15 }}>{t("clips.changedBy", { name: changedBy.name || t("clips.assistant"), when: formatRelativeTime(i18n.language, changedBy.at) })}</Text>
            <TextButton label={t("clips.undo")} disabled={busy} onPress={() => edit.mutate("undo")} />
        </Card> : null}
        {failure ? <ErrorBanner>{t(`errors:${errorCode(failure)}`)}</ErrorBanner> : null}
        <Row>
            <Chip label={t("clips.tabClips")} selected={view === "clips"} onPress={() => onView("clips")} />
            <Chip label={t("clips.tabWords")} selected={view === "words"} onPress={() => onView("words")} />
        </Row>
    </View>;

    if (view === "words") return <Words header={header} project={project} busy={busy} onChange={change} onClips={() => onView("clips")} />;
    return <Screen>
        {header}
        {clips.length ? clips.map((clip) => <ClipCard key={clip.id} clip={clip} project={project} busy={busy} onEdit={(one) => change({ clips: [one] })} />)
            : <EmptyState icon="cut-outline" title={t("clips.none")} hint={t(sentences.length ? "clips.noneHint" : "clips.noWords")} />}
        <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 19 }}>{t("clips.onComputer")}</Text>
        <TextButton tone="danger" label={t("clips.delete")} disabled={remove.isPending}
            onPress={() => confirmDestructive(t("clips.delete"), t("clips.deleteBody", { name: project.title }), t("common:actions.confirmDelete"), () => remove.mutate(undefined, { onSuccess: () => { if (router.canGoBack()) router.back(); else router.replace("/projects"); } }))} />
    </Screen>;
}

function Words({ header, project, busy, onChange, onClips }: { header: ReactElement; project: ClippingProject; busy: boolean; onChange: (edits: Omit<ClippingEdits, "version">, done?: () => void) => void; onClips: () => void }) {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme(), insets = useSafeAreaInsets();
    const { sentences, clips } = project;
    const [chosen, setChosen] = useState<Lines>(), [correcting, setCorrecting] = useState<number>(), [search, setSearch] = useState("");
    const words = useDeferredValue(search.trim().toLowerCase()), marked = useMemo(() => linesInClips(sentences, clips), [sentences, clips]);
    const lines = useMemo(() => sentences.map((sentence, line) => ({ ...sentence, line })).filter(({ text }) => !words || text.toLowerCase().includes(words)), [sentences, words]);
    // The lines may be others now: an assistant or the web app heard them again.
    const selected = chosen && chosen.to < sentences.length ? chosen : undefined, range = selected && rangeOf(sentences, selected);
    const problem = range && (isTooLong(range) ? t("clips.tooLong") : isTooShort(range) ? t("clips.tooShort") : undefined);
    return <View style={{ flex: 1, backgroundColor: theme.background }}>
        <FlatList data={lines} keyExtractor={({ line }) => String(line)} keyboardShouldPersistTaps="handled" extraData={[selected, marked]} initialNumToRender={20}
            contentContainerStyle={{ padding: space.lg, paddingBottom: space.xxl + insets.bottom, maxWidth: 640, width: "100%", alignSelf: "center" }}
            ListHeaderComponent={<View style={{ gap: space.md, paddingBottom: space.md }}>
                {header}
                <SearchField label={t("clips.search")} value={search} onChange={setSearch} />
                {sentences.length ? <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 19 }}>{t("clips.wordsHint")}</Text> : null}
            </View>}
            ListEmptyComponent={<EmptyState icon="search-outline" title={t(sentences.length ? "library.noMatches" : "clips.noWords")} hint="" />}
            renderItem={({ item: { line, text, startSec } }) => {
                const on = selected !== undefined && line >= selected.from && line <= selected.to;
                return <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`${clock(startSec)} ${text}`} onPress={() => setChosen(tapped(selected, line))}
                    style={({ pressed }) => ({ flexDirection: "row", gap: space.md, paddingVertical: space.sm + 2, paddingHorizontal: space.sm, borderRadius: radius.sm, backgroundColor: on ? theme.selected : "transparent", opacity: pressed ? 0.7 : 1 })}>
                    <Text style={{ color: marked.has(line) ? theme.primary : theme.textMuted, fontWeight: marked.has(line) ? "700" : "400", fontSize: 13, lineHeight: 22, minWidth: 44, fontVariant: ["tabular-nums"] }}>{clock(startSec)}</Text>
                    <Text style={{ flex: 1, color: theme.text, fontSize: 16, lineHeight: 22 }}>{text}</Text>
                </Pressable>;
            }} />
        {selected && range ? <View style={{ borderTopWidth: 1, borderTopColor: theme.border, backgroundColor: theme.surface, padding: space.md, paddingBottom: space.md + insets.bottom, gap: space.sm }}>
            {problem ? <Text accessibilityLiveRegion="polite" style={{ color: theme.danger, fontSize: 13, textAlign: "center" }}>{problem}</Text> : null}
            <PrimaryButton label={t("clips.make", { duration: formatDuration(range.endSec - range.startSec) })} disabled={busy || Boolean(problem)} loading={busy} onPress={() => onChange({ clips: [range] }, () => { setChosen(undefined); onClips(); })} />
            <View style={{ flexDirection: "row", justifyContent: "center", gap: space.xl }}>
                {selected.from === selected.to ? <TextButton label={t("clips.correct")} disabled={busy} onPress={() => setCorrecting(selected.from)} /> : null}
                <TextButton label={t("common:actions.cancel")} onPress={() => setChosen(undefined)} />
            </View>
        </View> : null}
        {correcting !== undefined && sentences[correcting] ? <Correct text={sentences[correcting].text} onClose={() => setCorrecting(undefined)}
            onSave={(text) => { onChange({ corrections: [{ line: correcting, text }] }, () => setChosen(undefined)); setCorrecting(undefined); }} /> : null}
    </View>;
}

function Correct({ text, onClose, onSave }: { text: string; onClose: () => void; onSave: (text: string) => void }) {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme(), insets = useSafeAreaInsets();
    const [value, setValue] = useState(text), next = value.trim();
    return <Modal visible animationType="slide" presentationStyle="pageSheet" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
        <View style={{ flex: 1, backgroundColor: theme.background, paddingTop: Platform.OS === "ios" ? space.sm : insets.top }}>
            <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: space.md }}>
                <View style={{ flex: 1, alignItems: "flex-start" }}><TextButton label={t("common:actions.cancel")} onPress={onClose} /></View>
                <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 17, fontWeight: "600" }}>{t("clips.correct")}</Text>
                <View style={{ flex: 1, alignItems: "flex-end" }}><TextButton label={t("common:actions.save")} disabled={!next || next === text} onPress={() => onSave(next)} /></View>
            </View>
            <KeyboardAwareScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: space.lg, gap: space.md, width: "100%", maxWidth: 640, alignSelf: "center" }}>
                <TextInput value={value} onChangeText={setValue} multiline autoFocus maxLength={1000} accessibilityLabel={t("clips.correct")}
                    style={{ minHeight: 120, color: theme.text, backgroundColor: theme.surfaceMuted, borderRadius: radius.md, padding: space.md, fontSize: 17, lineHeight: 24, textAlignVertical: "top" }} />
                <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 19 }}>{t("clips.correctHint")}</Text>
            </KeyboardAwareScrollView>
        </View>
    </Modal>;
}
