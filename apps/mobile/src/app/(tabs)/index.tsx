import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import { STORY_LIMITS } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { router } from "expo-router";
import { FlatList, Keyboard, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { AgentPromptsModal, useMcpUrl } from "../../components/agentPrompts";
import { Card, Chip, confirmDestructive, PrimaryButton, Screen, SectionLabel, TextButton, type ScreenScroll } from "../../components/ui";
import { StudioBanner, StudioScenes } from "../../components/studio";
import { openStudio, type StudioMode } from "../../studioDraft";
import { useAuth } from "../../auth";
import { ImagePickerSheet, RefThumb } from "../../components/storyRefs";
import { assetLabel } from "../../components/media";
import { useAssets, useModels, useStories } from "../../queries";
import { useShortStory } from "../../shortStory";
import { radius, space, useTheme } from "../../theme";

const MODES = [
    ["short", "videocam-outline", "create.video"],
    ["image", "image-outline", "create.image.title"],
    ["story", "film-outline", "create.story.title"],
] as const;

const SHORT_TEMPLATES = [
    { key: "drama", icon: "videocam-outline", aspect: "9:16", sec: 30, caption: "viral" },
    { key: "storytime", icon: "chatbubble-ellipses-outline", aspect: "9:16", sec: 30, caption: "karaoke" },
    { key: "promo", icon: "megaphone-outline", aspect: "9:16", sec: 15, caption: "viral" },
    { key: "anime", icon: "sparkles-outline", aspect: "9:16", sec: 30, caption: "drama" },
] as const;

const HOW_IT_WORKS = ["step1", "step2", "step3"] as const;

export default function CreateScreen() {
    const { t, i18n } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const mcpUrl = useMcpUrl();
    const [agentsOpen, setAgentsOpen] = useState(false);
    const { story: short } = useShortStory();
    const latest = useStories().data?.pages[0]?.stories[0];
    const recent = useAssets(undefined, "", true).data?.pages[0]?.assets;
    const resume = short ? { href: "/short-story" as const, name: short.title || short.idea, cover: undefined }
        : latest ? { href: { pathname: "/story/[id]" as const, params: { id: latest.id } }, name: latest.title || latest.idea, cover: latest.coverUrl } : null;

    const auth = useAuth();
    const account = auth.status === "signedIn" ? auth.userId : undefined;
    const models = useModels(!!account).data?.models.filter((model) => model.enabled) ?? [];
    const [mode, setMode] = useState<StudioMode>("short");
    const [prompt, setPrompt] = useState("");
    const [edited, setEdited] = useState(false);
    const input = useRef<ComponentRef<typeof TextInput>>(null);
    const scroll = useRef<ScreenScroll>(null);
    const [images, setImages] = useState<string[]>([]);
    const [frames, setFrames] = useState<string[]>([]);
    const [picking, setPicking] = useState(false);
    const references = mode === "image" ? images : mode === "short" ? frames : [];
    const setReferences = mode === "image" ? setImages : setFrames;
    const maxReferences = mode === "image"
        ? Math.max(0, ...models.filter((model) => model.capabilities.includes("image_edit_multi_ref")).map((model) => model.maxReferenceImages ?? 4))
        : mode === "short" && models.some((model) => model.capabilities.includes("image_to_video_first")) ? 1 : 0;
    // Leave anonymous drafts intact at sign-in, but discard the old account’s private inputs at sign-out.
    useEffect(() => {
        if (!account) return;
        return () => {
            setImages([]);
            setFrames([]);
            setPicking(false);
            setPrompt("");
            setEdited(false);
        };
    }, [account]);
    const placeholder = t(mode === "image" ? "image.placeholder" : mode === "short" ? "short.placeholder" : "story.ideaPlaceholder");
    const tooLong = mode === "story" && prompt.length > STORY_LIMITS.ideaChars;
    const chooseScene = (nextMode: StudioMode, text: string) => {
        const apply = () => {
            setMode(nextMode);
            setPrompt(text);
            setEdited(false);
            scroll.current?.scrollTo({ y: 0, animated: false });
            input.current?.focus();
        };
        if (edited && prompt.trim() && prompt !== text) {
            confirmDestructive(t("common:studio.replace"), t("create.replaceHint"), t("common:studio.confirm"), apply);
        } else apply();
    };

    return <Screen scrollRef={scroll} contentStyle={{ paddingTop: 0, gap: space.xl }}>
        <View>
            <View style={{ marginHorizontal: -space.lg }}><StudioBanner /></View>
            <View style={{ marginTop: -36 }}>
                <Card>
                    <View style={{ flexDirection: "row", backgroundColor: theme.surfaceMuted, borderRadius: radius.md, padding: 3, gap: 3 }}>
                        {MODES.map(([key, icon, label]) => {
                            const selected = mode === key;
                            const color = selected ? theme.primary : theme.textMuted;
                            return (
                                <Pressable
                                    key={key}
                                    accessibilityRole="button"
                                    accessibilityState={{ selected }}
                                    onPress={() => setMode(key)}
                                    style={({ pressed }) => ({
                                        flex: 1,
                                        minHeight: 38,
                                        flexDirection: "row",
                                        alignItems: "center",
                                        justifyContent: "center",
                                        gap: 6,
                                        paddingHorizontal: space.xs,
                                        borderRadius: radius.sm,
                                        backgroundColor: selected ? theme.surface : "transparent",
                                        borderWidth: selected ? 1 : 0,
                                        borderColor: selected ? theme.border : "transparent",
                                        opacity: pressed ? 0.75 : 1,
                                    })}
                                >
                                    <Ionicons name={icon} size={15} color={color} />
                                    <Text numberOfLines={1} style={{ color, fontSize: 13, fontWeight: selected ? "600" : "500" }}>
                                        {t(label)}
                                    </Text>
                                </Pressable>
                            );
                        })}
                    </View>
                    <Text style={{ fontSize: 12, color: theme.textMuted, lineHeight: 16 }}>{t(`create.${mode}.description`)}</Text>
                    {references.length ? <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
                        {references.map((id) => <RefThumb key={id} assetId={id} size={56} onRemove={() => setReferences(references.filter((item) => item !== id))} />)}
                    </View> : null}
                    <TextInput ref={input} multiline value={prompt} onChangeText={(text) => { setPrompt(text); setEdited(true); }}
                        accessibilityLabel={placeholder} placeholder={placeholder} placeholderTextColor={theme.textMuted}
                        style={{ color: theme.text, borderRadius: radius.sm, minHeight: 104, maxHeight: 156, fontSize: 16, lineHeight: 23, paddingVertical: space.sm, textAlignVertical: "top" }} />
                    {tooLong ? <Text accessibilityRole="alert" style={{ color: theme.danger }}>{prompt.length} / {STORY_LIMITS.ideaChars}</Text> : null}
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: space.sm }}>
                        {account && maxReferences > 0 ? <Chip icon="image-outline" label={mode === "short" ? t("short.firstFrame") : t("image.addReference")}
                            onPress={() => { Keyboard.dismiss(); setPicking(true); }} />
                            : <Chip icon="images-outline" label={t("tabs.library")} onPress={() => { Keyboard.dismiss(); router.navigate("/library"); }} />}
                        <PrimaryButton
                            label={mode === "short" ? t("create.startShort") : mode === "image" ? t("create.startImage") : t("story.newTitle")}
                            disabled={tooLong}
                            onPress={() => { Keyboard.dismiss(); openStudio(mode, prompt, references); }}
                        />
                    </View>
                </Card>
            </View>
        </View>
        {picking && account && maxReferences > 0 ? <ImagePickerSheet selected={references} max={maxReferences} onClose={() => setPicking(false)}
            onDone={(ids) => { setReferences(ids); setPicking(false); }} /> : null}
        {resume ? <Card onPress={() => router.push(resume.href)}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
                {resume.cover ? <Image source={resume.cover} style={{ width: 64, height: 64, borderRadius: radius.sm }} />
                    : <Ionicons name="play-circle-outline" color={theme.primary} size={32} />}
                <View style={{ flex: 1, gap: space.xs }}>
                    <SectionLabel>{t("create.resume")}</SectionLabel>
                    <Text numberOfLines={2} style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{resume.name}</Text>
                </View>
                <Ionicons name="arrow-forward" size={18} color={theme.primary} />
            </View>
        </Card> : null}
        <View style={{
            flexDirection: "row",
            gap: space.xs,
            backgroundColor: theme.surface,
            borderRadius: radius.md,
            borderWidth: 1,
            borderColor: theme.border,
            padding: space.sm,
        }}>
            {HOW_IT_WORKS.map((step, index) => (
                <View key={step} style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 }}>
                    <View style={{
                        width: 20,
                        height: 20,
                        borderRadius: radius.pill,
                        backgroundColor: theme.selected,
                        alignItems: "center",
                        justifyContent: "center",
                    }}>
                        <Text style={{ color: theme.accentShort, fontSize: 11, fontWeight: "700" }}>{index + 1}</Text>
                    </View>
                    <Text numberOfLines={1} style={{ color: theme.text, fontSize: 12, fontWeight: "600", flexShrink: 1 }}>
                        {t(`create.howItWorks.${step}`)}
                    </Text>
                </View>
            ))}
        </View>
        <View style={{ gap: space.sm }}>
            <SectionLabel>{t("create.templates.title")}</SectionLabel>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
                {SHORT_TEMPLATES.map((item) => {
                    const secLabel = formatNumber(i18n.language, item.sec, { style: "unit", unit: "second", unitDisplay: "short" });
                    return (
                        <Pressable
                            key={item.key}
                            accessibilityRole="button"
                            onPress={() => { Keyboard.dismiss(); openStudio("short", t(`create.templates.${item.key}.prompt`), [], { shortMode: "shortStory" }); }}
                            style={({ pressed }) => ({
                                width: 184,
                                borderRadius: radius.lg,
                                overflow: "hidden",
                                borderWidth: 1,
                                borderColor: theme.border,
                                backgroundColor: theme.surface,
                                opacity: pressed ? 0.75 : 1,
                            })}
                        >
                            <View style={{
                                backgroundColor: theme.selected,
                                paddingHorizontal: space.md,
                                paddingVertical: space.sm,
                                flexDirection: "row",
                                alignItems: "center",
                                justifyContent: "space-between",
                            }}>
                                <Ionicons name={item.icon} size={18} color={theme.accentShort} />
                                <View style={{ backgroundColor: theme.surface, borderRadius: radius.pill, paddingHorizontal: space.sm, paddingVertical: 2 }}>
                                    <Text style={{ color: theme.text, fontSize: 11, fontWeight: "700", fontVariant: ["tabular-nums"] }}>
                                        {`${item.aspect} · ${secLabel}`}
                                    </Text>
                                </View>
                            </View>
                            <View style={{ padding: space.md, gap: space.xs, flex: 1, justifyContent: "space-between" }}>
                                <View style={{ gap: 2 }}>
                                    <Text numberOfLines={1} style={{ color: theme.text, fontSize: 14, fontWeight: "700" }}>
                                        {t(`create.templates.${item.key}.title`)}
                                    </Text>
                                    <Text numberOfLines={2} style={{ color: theme.textMuted, fontSize: 12, lineHeight: 16 }}>
                                        {t(`create.templates.${item.key}.description`)}
                                    </Text>
                                </View>
                                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: 2 }}>
                                    <Text numberOfLines={1} style={{ color: theme.accentShort, fontSize: 11, fontWeight: "600", flexShrink: 1 }}>
                                        {t(`shortStory.caption_${item.caption}`)}
                                    </Text>
                                    <Ionicons name="arrow-forward" size={14} color={theme.textMuted} />
                                </View>
                            </View>
                        </Pressable>
                    );
                })}
            </ScrollView>
        </View>
        {mcpUrl ? (
            <Card onPress={() => setAgentsOpen(true)}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
                    <View style={{ width: 38, height: 38, borderRadius: radius.md, backgroundColor: theme.selected, alignItems: "center", justifyContent: "center" }}>
                        <Ionicons name="sparkles-outline" size={20} color={theme.primary} />
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text numberOfLines={1} style={{ color: theme.text, fontSize: 15, fontWeight: "600" }}>{t("profile.agents.title")}</Text>
                        <Text numberOfLines={2} style={{ color: theme.textMuted, fontSize: 12, lineHeight: 16 }}>{t("create.agentsHint")}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
                </View>
            </Card>
        ) : null}
        <StudioScenes onSelect={chooseScene} />
        {recent?.length ? <>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <SectionLabel>{t("create.recent")}</SectionLabel>
                <TextButton label={t("common:actions.viewAll")} onPress={() => router.navigate("/library")} />
            </View>
            <FlatList horizontal data={recent} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}
                keyExtractor={(asset) => asset.id}
                renderItem={({ item }) => {
                    const preview = item.thumbnailUrl ?? (item.kind === "image" ? item.url : undefined);
                    return <Pressable accessibilityRole="button" accessibilityLabel={assetLabel(t, item)}
                        onPress={() => router.push({ pathname: "/asset/[id]", params: { id: item.id } })}
                        style={{ width: 104, height: 104, borderRadius: radius.md, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.surfaceMuted }}>
                        {preview ? <Image source={preview} style={{ width: "100%", height: "100%" }} />
                            : <Ionicons name={item.kind === "audio" ? "musical-notes-outline" : "film-outline"} size={24} color={theme.textMuted} />}
                    </Pressable>;
                }} />
        </> : null}
        <AgentPromptsModal visible={agentsOpen} onClose={() => setAgentsOpen(false)} />
    </Screen>;
}
