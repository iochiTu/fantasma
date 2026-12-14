import Ionicons from "@expo/vector-icons/Ionicons";
import { ASPECT_RATIO_KEYS, SHORT_TARGETS_SEC, aspectRatioSchema, estimateCredits, type AspectRatio, type GenerationRequest, type ModelTier } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Platform, Pressable, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { api, errorCode } from "../api";
import { useAuth } from "../auth";
import { registerForPush, useWatchedJobs } from "../push";
import { startShortStory, useShortStory } from "../shortStory";
import { durationsOf, resolutionLabel, resolutionsOf } from "../video";
import { AiConsentGate } from "../components/aiConsent";
import { AssetPreview, MediaActions } from "../components/media";
import { BuyCreditsLink } from "../components/credits";
import { ImagePickerSheet, RefThumb } from "../components/storyRefs";
import { Card, Chip, EmptyState, PrimaryButton, Row, Screen, SectionLabel, TextButton } from "../components/ui";
import { useGeneration, useMe, useModels } from "../queries";
import { radius, space, useTheme } from "../theme";

type Mode = "quickClip" | "shortStory";

const ASPECT_VALUES: Record<AspectRatio, number> = { "1:1": 1, "16:9": 16 / 9, "9:16": 9 / 16 };
/** Phone-first: vertical clips and a short length unless the model can't do them. */
const PREFERRED_ASPECT: AspectRatio = "9:16";
const PREFERRED_SECONDS = 6;
/** Short video (PLAN.md §6.2): one quick clip (text or photo-to-video), or a 3–8 shot short assembled on the server. */
export default function ShortVideoScreen() {
    return <AiConsentGate><ShortVideo /></AiConsentGate>;
}

function ShortVideo() {
    const { t, i18n } = useTranslation(["mobile", "common", "story", "errors"]);
    const theme = useTheme();
    const router = useRouter();
    const params = useLocalSearchParams<{ firstFrameAssetId?: string; prompt?: string }>();
    const auth = useAuth();
    const signedOut = auth.status === "signedOut";
    const [prompt, setPrompt] = useState(() => (typeof params.prompt === "string" ? params.prompt : ""));
    const [targetSec, setTargetSec] = useState<number>(30);
    const { story } = useShortStory();
    // Opens on Quick Clip when arriving via "Animate" from a card; otherwise Short Story while one is in progress.
    const [pickedMode, setMode] = useState<Mode>(() => (params.firstFrameAssetId ? "quickClip" : undefined) as Mode);
    const mode: Mode = pickedMode ?? (story ? "shortStory" : "quickClip");
    const [tier, setTier] = useState<ModelTier>("fast");
    const [aspect, setAspect] = useState<AspectRatio>(PREFERRED_ASPECT);
    const [seconds, setSeconds] = useState(PREFERRED_SECONDS);
    const [resolution, setResolution] = useState<string>();
    const [firstFrameAssetId, setFirstFrameAssetId] = useState<string | undefined>(() =>
        typeof params.firstFrameAssetId === "string" && params.firstFrameAssetId ? params.firstFrameAssetId : undefined);
    const [lastFrameAssetId, setLastFrameAssetId] = useState<string | undefined>();
    const [pickingFrame, setPickingFrame] = useState<"first" | "last" | null>(null);

    useEffect(() => {
        if (typeof params.firstFrameAssetId === "string" && params.firstFrameAssetId) {
            setFirstFrameAssetId(params.firstFrameAssetId);
            setMode("quickClip");
        }
    }, [params.firstFrameAssetId]);

    const models = useModels();
    const me = useMe();
    const allVideoModels = (models.data?.models ?? []).filter((entry) => entry.enabled);
    const hasFirstFrameModels = allVideoModels.some((entry) => entry.capabilities.includes("image_to_video_first"));
    const hasLastFrameModels = allVideoModels.some((entry) => entry.capabilities.includes("image_to_video_first_last"));
    const requiredCapability = firstFrameAssetId
        ? (lastFrameAssetId ? "image_to_video_first_last" : "image_to_video_first")
        : "text_to_video";
    const videoModels = allVideoModels.filter((entry) => entry.capabilities.includes(requiredCapability));
    const tiers = [...new Set(videoModels.map((entry) => entry.tier))];
    const activeTier = tiers.includes(tier) ? tier : tiers[0];
    const model = videoModels.find((entry) => entry.tier === activeTier);

    // Keep the user's picks while the model supports them; otherwise fall back to what it offers.
    const aspects = aspectRatioSchema.options.filter((value) => !model?.aspectRatios || model.aspectRatios.includes(value));
    const activeAspect = aspects.includes(aspect) ? aspect : aspects[0] ?? PREFERRED_ASPECT;
    const durations = model ? durationsOf(model) : [];
    const activeSeconds = durations.includes(seconds) ? seconds : durations.find((value) => value >= PREFERRED_SECONDS) ?? durations[0];
    const resolutions = model ? resolutionsOf(model) : [];
    const activeResolution = resolution && resolutions.includes(resolution) ? resolution : resolutions[0];

    const frameFields = {
        ...(firstFrameAssetId ? { firstFrameAssetId } : {}),
        ...(firstFrameAssetId && lastFrameAssetId ? { lastFrameAssetId } : {}),
    };
    const settings = model && activeSeconds !== undefined && activeResolution !== undefined
        ? { modelId: model.id, aspectRatio: activeAspect, durationSec: activeSeconds, resolution: activeResolution }
        : undefined;
    const request: GenerationRequest | undefined = settings && prompt.trim()
        ? { kind: "video", ...settings, ...frameFields, prompt: prompt.trim(), referenceAssetIds: [], generateAudio: false }
        : undefined;
    const cost = model && settings ? estimateCredits(model, request ?? { kind: "video", ...settings, ...frameFields, prompt: "-", referenceAssetIds: [], generateAudio: false }) : null;
    const available = me.data?.credits.available;
    const affordable = cost === null || available === undefined || available >= cost;

    const generation = useGeneration();
    const { job, running } = generation;
    useWatchedJobs([job?.id]);
    const failure = generation.failure ?? (models.error ? errorCode(models.error) : undefined);
    const result = job?.status === "succeeded" ? job.results[0] : undefined;
    const quickClip = mode === "quickClip";

    // Short story: the server drafts the shots, then the shot board takes over (short-story.tsx).
    const t2vModels = allVideoModels.filter((entry) => entry.capabilities.includes("text_to_video"));
    const storyModel = t2vModels.find((entry) => entry.tier === "fast") ?? t2vModels[0];
    const draft = useMutation({
        mutationFn: () => api.draftShort({ idea: prompt.trim(), targetSec, aspectRatio: PREFERRED_ASPECT, contentLocale: i18n.language, videoModelId: storyModel?.id }),
        onSuccess: ({ draft: drafted }) => {
            if (auth.status !== "signedIn" || !storyModel) return;
            startShortStory(auth.userId, prompt.trim(), drafted, { aspectRatio: PREFERRED_ASPECT, modelId: storyModel.id, resolution: resolutionsOf(storyModel)[0] ?? "768p" });
            setPrompt("");
            router.push("/short-story");
        },
    });

    const handleDraftPress = () => {
        if (!story) return draft.mutate();
        if (Platform.OS === "web") {
            if (typeof window !== "undefined" && window.confirm(t("shortStory.overwriteBody"))) draft.mutate();
            return;
        }
        Alert.alert(t("shortStory.overwriteTitle"), t("shortStory.overwriteBody"), [
            { text: t("common:actions.cancel"), style: "cancel" },
            { text: t("shortStory.overwriteConfirm"), style: "destructive", onPress: () => draft.mutate() },
        ]);
    };

    const options: { value: Mode; icon: "flash-outline" | "albums-outline"; description: string }[] = [
        { value: "quickClip", icon: "flash-outline", description: t("short.quickClipDescription") },
        { value: "shortStory", icon: "albums-outline", description: t("short.shortStoryDescription") },
    ];
    const secondsLabel = (value: number) => formatNumber(i18n.language, value, { style: "unit", unit: "second", unitDisplay: "short" });

    return <Screen>
        {options.map(({ value, icon, description }) => {
            const selected = mode === value;
            return <Card key={value} onPress={() => setMode(value)} accessibilityLabel={t(`short.${value}`)}>
                <View style={{ flexDirection: "row", gap: space.md, alignItems: "center" }}>
                    <Ionicons name={icon} size={22} color={selected ? theme.accentShort : theme.textMuted} />
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{t(`short.${value}`)}</Text>
                        <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 19 }}>{description}</Text>
                    </View>
                    <Ionicons name={selected ? "radio-button-on" : "radio-button-off"} size={20} color={selected ? theme.accentShort : theme.textMuted} />
                </View>
            </Card>;
        })}

        {quickClip ? result ? <View style={{ gap: space.sm }}>
            <AssetPreview asset={result} fallbackAspect={ASPECT_VALUES[activeAspect]} />
            <MediaActions asset={result} />
        </View> : running ? <View style={{ alignItems: "center", gap: space.sm, paddingVertical: space.xl }} accessibilityLiveRegion="polite">
            <ActivityIndicator color={theme.text} />
            <Text style={{ color: theme.text, fontSize: 15 }}>{job ? t(`story:status.${job.status}`) : t("short.generating")}</Text>
            <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>{t("short.waitHint")}</Text>
            {job ? <TextButton label={generation.stopping ? t("short.stopping") : t("short.stop")} disabled={generation.stopping} onPress={generation.stop} /> : null}
        </View> : job?.status === "canceled" ? <EmptyState icon="stop-circle-outline" title={t("short.stopped")} hint={t("short.stoppedHint")} />
            : <EmptyState icon="film-outline" title={t("short.quickClip")} hint={t("short.empty")} />
            : story ? <Card onPress={() => router.push("/short-story")} accessibilityLabel={t("shortStory.continue")}>
                <View style={{ flexDirection: "row", gap: space.md, alignItems: "center" }}>
                    <Ionicons name="albums-outline" size={22} color={theme.accentShort} />
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{t("shortStory.continue")}</Text>
                        <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 14 }}>{story.title || story.idea}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
                </View>
            </Card> : null}

        <Card>
            <TextInput
                value={prompt}
                onChangeText={setPrompt}
                placeholder={t("short.placeholder")}
                placeholderTextColor={theme.textMuted}
                multiline
                accessibilityLabel={t("short.placeholder")}
                style={{ minHeight: 96, color: theme.text, fontSize: 16, textAlignVertical: "top", backgroundColor: theme.surfaceMuted, borderRadius: radius.md, padding: space.md }}
            />
            {quickClip && !signedOut && hasFirstFrameModels ? <View style={{ gap: space.xs }}>
                <SectionLabel>{t("short.frames")}</SectionLabel>
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.md }}>
                    <View style={{ alignItems: "center", gap: 4 }}>
                        {firstFrameAssetId
                            ? <RefThumb assetId={firstFrameAssetId} size={64} onRemove={() => { setFirstFrameAssetId(undefined); setLastFrameAssetId(undefined); }} />
                            : <Pressable accessibilityRole="button" accessibilityLabel={t("short.firstFrame")} onPress={() => setPickingFrame("first")}
                                style={({ pressed }) => ({ width: 64, height: 64, borderRadius: radius.sm, borderWidth: 1, borderStyle: "dashed", borderColor: theme.textMuted, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.6 : 1 })}>
                                <Ionicons name="image-outline" size={22} color={theme.textMuted} />
                            </Pressable>}
                        <Text style={{ color: theme.textMuted, fontSize: 11 }}>{t("short.firstFrame")}</Text>
                    </View>
                    {firstFrameAssetId && hasLastFrameModels ? <View style={{ alignItems: "center", gap: 4 }}>
                        {lastFrameAssetId
                            ? <RefThumb assetId={lastFrameAssetId} size={64} onRemove={() => setLastFrameAssetId(undefined)} />
                            : <Pressable accessibilityRole="button" accessibilityLabel={t("short.lastFrame")} onPress={() => setPickingFrame("last")}
                                style={({ pressed }) => ({ width: 64, height: 64, borderRadius: radius.sm, borderWidth: 1, borderStyle: "dashed", borderColor: theme.textMuted, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.6 : 1 })}>
                                <Ionicons name="flag-outline" size={20} color={theme.textMuted} />
                            </Pressable>}
                        <Text style={{ color: theme.textMuted, fontSize: 11 }}>{t("short.lastFrame")}</Text>
                    </View> : null}
                </View>
            </View> : null}
            {quickClip && model ? <>
                <SectionLabel>{t("image.aspect")}</SectionLabel>
                <Row>
                    {aspects.map((value) => <Chip key={value} label={t(`story:aspect.${ASPECT_RATIO_KEYS[value]}`)} selected={activeAspect === value} onPress={() => setAspect(value)} />)}
                </Row>
                <SectionLabel>{t("short.length")}</SectionLabel>
                <Row>
                    {durations.map((value) => <Chip key={value} label={secondsLabel(value)} selected={activeSeconds === value} onPress={() => setSeconds(value)} />)}
                </Row>
                {resolutions.length > 1 ? <>
                    <SectionLabel>{t("short.resolution")}</SectionLabel>
                    <Row>
                        {resolutions.map((value) => <Chip key={value} label={resolutionLabel(value)} selected={activeResolution === value} onPress={() => setResolution(value)} />)}
                    </Row>
                </> : null}
                {tiers.length > 1 ? <Row>
                    {(["fast", "quality"] as const).filter((value) => tiers.includes(value)).map((value) =>
                        <Chip key={value} label={t(`image.${value}`)} selected={activeTier === value} onPress={() => setTier(value)} />)}
                </Row> : null}
            </> : null}
            {!quickClip ? <>
                <SectionLabel>{t("shortStory.targetLength")}</SectionLabel>
                <Row>
                    {SHORT_TARGETS_SEC.map((value) => <Chip key={value} label={secondsLabel(value)} selected={targetSec === value} onPress={() => setTargetSec(value)} />)}
                </Row>
                <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>{t("shortStory.draftHint")}</Text>
            </> : null}
            {models.isSuccess && !(quickClip ? model : storyModel) ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("short.noModel")}</Text> : null}

            {signedOut ? <PrimaryButton label={t("auth.signInToGenerate")} onPress={() => router.push("/sign-in")} />
                : !quickClip ? <PrimaryButton
                    label={draft.isPending ? t("shortStory.drafting") : t("shortStory.draft")}
                    disabled={!prompt.trim() || draft.isPending || !storyModel}
                    onPress={handleDraftPress}
                />
                    : <PrimaryButton
                        label={running ? t("short.generating") : cost !== null ? t("image.generateCost", { credits: t("common:credits.amount", { count: cost }) }) : t("image.generate")}
                        disabled={!request || running || !affordable}
                        onPress={() => {
                            if (!request || auth.status !== "signedIn") return;
                            // A clip takes a minute or two: offer a notification for when it's done.
                            void registerForPush({ account: auth.userId, ask: true });
                            generation.start({ ...request, notify: true });
                        }}
                    />}
            {!quickClip && draft.error ? <View style={{ gap: space.xs }}>
                <Text accessibilityLiveRegion="polite" style={{ color: theme.danger, fontSize: 14, textAlign: "center" }}>{t(`errors:${errorCode(draft.error)}`)}</Text>
                {errorCode(draft.error) === "INSUFFICIENT_CREDITS" ? <BuyCreditsLink /> : null}
            </View> : null}
            {quickClip && available !== undefined ? <Text style={{ color: affordable ? theme.textMuted : theme.danger, fontSize: 13, textAlign: "center" }}>
                {affordable ? t("common:credits.available", { credits: t("common:credits.amount", { count: available }) }) : t("errors:INSUFFICIENT_CREDITS")}
            </Text> : null}
            {quickClip && available !== undefined && !affordable ? <BuyCreditsLink /> : null}
            {quickClip && failure ? <View style={{ gap: space.xs }}>
                <Text accessibilityLiveRegion="polite" style={{ color: theme.danger, fontSize: 14, textAlign: "center" }}>{t(`errors:${failure}`)}</Text>
                {failure === "INSUFFICIENT_CREDITS" ? <BuyCreditsLink /> : null}
            </View> : null}
        </Card>
        {pickingFrame ? <ImagePickerSheet
            selected={pickingFrame === "first" ? (firstFrameAssetId ? [firstFrameAssetId] : []) : (lastFrameAssetId ? [lastFrameAssetId] : [])}
            max={1}
            onClose={() => setPickingFrame(null)}
            onDone={(ids) => {
                if (pickingFrame === "first") {
                    setFirstFrameAssetId(ids[0]);
                    if (!ids[0]) setLastFrameAssetId(undefined);
                } else {
                    setLastFrameAssetId(ids[0]);
                }
                setPickingFrame(null);
            }}
        /> : null}
    </Screen>;
}
