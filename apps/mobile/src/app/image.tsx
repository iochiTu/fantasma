import { Image } from "expo-image";
import { ASPECT_RATIO_KEYS, aspectRatioSchema, estimateCredits, type AspectRatio, type Asset, type GenerationRequest, type ModelTier } from "@fantasmai/contracts";
import { useMutation } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Keyboard, Pressable, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { api, errorCode } from "../api";
import { useAuth } from "../auth";
import { AiConsentGate } from "../components/aiConsent";
import { CopyPrompt, ImageLightbox, LineageActions } from "../components/imageActions";
import { AssetPreview, MediaActions } from "../components/media";
import { BuyCreditsLink } from "../components/credits";
import { STYLE_PRESETS } from "../components/story";
import { ImagePickerSheet, RefThumb } from "../components/storyRefs";
import { Card, Chip, EmptyState, PrimaryButton, Row, Screen, SectionLabel, type ScreenScroll } from "../components/ui";
import { queryClient, queryKeys, useGeneration, useMe, useModels } from "../queries";
import { radius, space, useTheme } from "../theme";

const ASPECT_VALUES: Record<AspectRatio, number> = { "1:1": 1, "16:9": 16 / 9, "9:16": 9 / 16 };
const COUNTS = [1, 2, 3, 4] as const;
const TEMPLATE_KEYS = ["cinematic", "product", "character", "landscape"] as const;
const ENHANCE_SYSTEM = "Rewrite the user's image prompt into one concise, vivid visual prompt for an AI image generator. Keep the original intent and language. Reply with the prompt text only, no quotes or preamble.";
const FROM_IMAGE_SYSTEM = "Describe this image as a concise, detailed prompt suitable for an AI image generator: subject, composition, lighting, colors, and style. Reply with the prompt text only, no quotes or preamble.";

type Turn = { id: string; prompt: string; aspect: AspectRatio; results: Asset[] };

/** Image Studio (PLAN.md §6.1): scrollable chat-style result stream, multi-image count (1–4), style presets, prompt templates, references, and swipeable lightbox. */
export default function ImageStudioScreen() {
    return <AiConsentGate><ImageStudio /></AiConsentGate>;
}

function ImageStudio() {
    const { t } = useTranslation(["mobile", "common", "story", "errors"]);
    const theme = useTheme();
    const router = useRouter();
    const params = useLocalSearchParams<{ refAssetId?: string; prompt?: string }>();
    const [prompt, setPrompt] = useState(() => (typeof params.prompt === "string" ? params.prompt : ""));
    const [tier, setTier] = useState<ModelTier>("fast");
    const [aspect, setAspect] = useState<AspectRatio>("1:1");
    const [count, setCount] = useState<number>(1);
    const [stylePreset, setStylePreset] = useState<string>("");
    const [referenceIds, setReferenceIds] = useState<string[]>(() =>
        typeof params.refAssetId === "string" && params.refAssetId ? [params.refAssetId] : []);
    const [pickerMode, setPickerMode] = useState<"references" | "fromImage" | null>(null);
    const [turns, setTurns] = useState<Turn[]>([]);
    const [lightbox, setLightbox] = useState<{ items: Asset[]; index: number } | null>(null);
    const scroll = useRef<ScreenScroll>(null);
    const composerTop = useRef(0);
    const insets = useSafeAreaInsets();
    const recordedJobId = useRef<string | undefined>(undefined);

    const signedOut = useAuth().status === "signedOut";
    const models = useModels();
    const me = useMe();
    const allModels = models.data?.models ?? [];
    const editors = allModels.filter((entry) => entry.enabled && entry.capabilities.includes("image_edit_multi_ref"));
    const maxReferences = Math.max(0, ...editors.map((entry) => entry.maxReferenceImages ?? 4));
    const imageModels = referenceIds.length
        ? editors.filter((entry) => (entry.maxReferenceImages ?? 4) >= referenceIds.length)
        : allModels.filter((entry) => entry.enabled && entry.capabilities.includes("text_to_image"));
    const tiers = [...new Set(imageModels.map((entry) => entry.tier))];
    const activeTier = tiers.includes(tier) ? tier : tiers[0];
    const model = imageModels.find((entry) => entry.tier === activeTier);
    const aspects = aspectRatioSchema.options.filter((value) => !model?.aspectRatios || model.aspectRatios.includes(value));
    const activeAspect = aspects.includes(aspect) ? aspect : aspects[0] ?? aspect;
    const textModel = allModels.find((entry) => entry.enabled && entry.capabilities.includes("llm") && entry.tier === "fast")
        ?? allModels.find((entry) => entry.enabled && entry.capabilities.includes("llm"));

    const enhance = useMutation({
        mutationFn: async () => {
            if (!textModel) throw new Error("MODEL_UNAVAILABLE");
            return api.chatCompletion({
                model: textModel.id,
                max_tokens: 300,
                messages: [
                    { role: "system", content: ENHANCE_SYSTEM },
                    { role: "user", content: prompt.trim() },
                ],
            });
        },
        onSuccess: (text) => {
            if (text) setPrompt(text);
            void queryClient.invalidateQueries({ queryKey: queryKeys.me });
        },
    });

    const fromImage = useMutation({
        mutationFn: async (assetId: string) => {
            if (!textModel) throw new Error("MODEL_UNAVAILABLE");
            const { asset } = await api.asset(assetId);
            return api.chatCompletion({
                model: textModel.id,
                max_tokens: 300,
                messages: [
                    { role: "system", content: FROM_IMAGE_SYSTEM },
                    { role: "user", content: [{ type: "image_url", image_url: { url: asset.url } }] },
                ],
            });
        },
        onSuccess: (text) => {
            if (text) setPrompt(text);
            void queryClient.invalidateQueries({ queryKey: queryKeys.me });
        },
    });

    const fullPrompt = prompt.trim() ? (stylePreset ? `${prompt.trim()}, ${stylePreset} style` : prompt.trim()) : "";
    const promptToolBusy = enhance.isPending || fromImage.isPending;
    const request: GenerationRequest | undefined = model && fullPrompt
        ? { kind: "image", modelId: model.id, prompt: fullPrompt, aspectRatio: activeAspect, count, referenceAssetIds: referenceIds }
        : undefined;
    const cost = model ? estimateCredits(model, request ?? { kind: "image", modelId: model.id, prompt: "-", aspectRatio: activeAspect, count, referenceAssetIds: referenceIds }) : null;
    const available = me.data?.credits.available;
    const affordable = cost === null || available === undefined || available >= cost;

    const generation = useGeneration();
    const { job, running } = generation;
    const pendingAspect = useRef<AspectRatio>(aspect);

    // Append each finished generation into the scrollable session stream so previous images remain accessible.
    useEffect(() => {
        if (!job || job.status === "queued" || job.status === "running" || !job.results.length || recordedJobId.current === job.id) return;
        recordedJobId.current = job.id;
        setTurns((current) => [
            { id: job.id, prompt: job.prompt, aspect: pendingAspect.current, results: job.results },
            ...current,
        ]);
    }, [job]);

    const toolError = enhance.error ?? fromImage.error;
    const failure = generation.failure ?? (toolError ? errorCode(toolError) : models.error ? errorCode(models.error) : undefined);

    const useAsRef = (asset: Asset, withPrompt: boolean) => {
        if (withPrompt) {
            setReferenceIds([asset.id]);
            setStylePreset("");
            setPrompt(asset.prompt ?? "");
        } else {
            setReferenceIds((current) => [asset.id, ...current.filter((id) => id !== asset.id)].slice(0, Math.max(1, maxReferences)));
        }
        scroll.current?.scrollTo({ y: composerTop.current, animated: true });
    };

    return <>
        <Screen scrollRef={scroll}>
            {running ? <Card>
                <View style={{ alignItems: "center", gap: space.sm, paddingVertical: space.lg }} accessibilityLiveRegion="polite">
                    <ActivityIndicator color={theme.text} />
                    <Text style={{ color: theme.textMuted, fontSize: 14 }}>{job ? t(`story:status.${job.status}`) : t("image.generating")}</Text>
                </View>
            </Card> : null}

            {turns.length ? turns.map((turn) => <Card key={turn.id}>
                <Text numberOfLines={2} style={{ color: theme.textMuted, fontSize: 13 }}>{turn.prompt}</Text>
                {turn.results.length === 1 ? <Pressable accessibilityRole="button" accessibilityLabel={t("image.tapToInspect")} onPress={() => setLightbox({ items: turn.results, index: 0 })}>
                    <AssetPreview asset={turn.results[0]!} fallbackAspect={ASPECT_VALUES[turn.aspect]} />
                </Pressable> : <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
                    {turn.results.map((asset, idx) => <Pressable key={asset.id} accessibilityRole="button" accessibilityLabel={`${t("image.tapToInspect")} ${idx + 1}`} onPress={() => setLightbox({ items: turn.results, index: idx })}
                        style={({ pressed }) => ({ width: "48.5%", aspectRatio: ASPECT_VALUES[turn.aspect], borderRadius: radius.md, overflow: "hidden", backgroundColor: theme.surfaceMuted, opacity: pressed ? 0.8 : 1 })}>
                        <Image source={{ uri: asset.thumbnailUrl ?? asset.url }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
                    </Pressable>)}
                </View>}
                {turn.results.length === 1 ? <>
                    <MediaActions asset={turn.results[0]!} />
                    <LineageActions asset={turn.results[0]!} onReuse={useAsRef} />
                </> : <View style={{ gap: space.xs }}>
                    <Text style={{ color: theme.textMuted, fontSize: 12, textAlign: "center" }}>{t("image.tapToInspect")}</Text>
                    <Row style={{ justifyContent: "center" }}>
                        <CopyPrompt prompt={turn.prompt} />
                    </Row>
                </View>}
            </Card>) : !running ? <EmptyState icon="image-outline" title={t("image.title")} hint={t("image.empty")} /> : null}

            <View onLayout={(event) => { composerTop.current = event.nativeEvent.layout.y; }}><Card>
                <TextInput
                    value={prompt}
                    onChangeText={setPrompt}
                    editable={!promptToolBusy}
                    placeholder={t("image.placeholder")}
                    placeholderTextColor={theme.textMuted}
                    multiline
                    accessibilityLabel={t("image.placeholder")}
                    style={{ minHeight: 88, color: theme.text, fontSize: 16, textAlignVertical: "top", backgroundColor: theme.surfaceMuted, borderRadius: radius.md, padding: space.md }}
                />
                {!prompt.trim() ? <View style={{ gap: space.xs }}>
                    <SectionLabel>{t("image.templatesLabel")}</SectionLabel>
                    <Row>
                        {TEMPLATE_KEYS.map((key) => <Chip key={key} label={t(`image.templates.${key}.label`)}
                            onPress={() => setPrompt(t(`image.templates.${key}.prompt`))} />)}
                    </Row>
                </View> : null}
                <Row>
                    {textModel ? <Chip
                        icon="sparkles-outline"
                        label={enhance.isPending ? t("image.enhancing") : t("image.enhance")}
                        onPress={signedOut || promptToolBusy || !prompt.trim() ? undefined : () => { fromImage.reset(); enhance.mutate(); }}
                    /> : null}
                    <Chip
                        icon="add-circle-outline"
                        label={referenceIds.length ? `${t("image.addReference")} (${referenceIds.length})` : t("image.addReference")}
                        selected={referenceIds.length > 0}
                        onPress={signedOut || running || !maxReferences ? undefined : () => setPickerMode("references")}
                    />
                    {textModel ? <Chip
                        icon="scan-outline"
                        label={fromImage.isPending ? t("image.readingImage") : t("image.fromImage")}
                        onPress={signedOut || promptToolBusy ? undefined : () => { enhance.reset(); setPickerMode("fromImage"); }}
                    /> : null}
                </Row>
                {referenceIds.length ? <View style={{ gap: space.xs }}>
                    <SectionLabel>{t("image.references")}</SectionLabel>
                    <Row>
                        {referenceIds.map((id) => (
                            <RefThumb key={id} assetId={id} size={56} onRemove={() => setReferenceIds((current) => current.filter((item) => item !== id))} />
                    ))}
                    </Row>
                </View> : null}
                <SectionLabel>{t("story.style")}</SectionLabel>
                <Row>
                    <Chip label={t("image.styleNone")} selected={!stylePreset} onPress={() => setStylePreset("")} />
                    {STYLE_PRESETS.map((item) => <Chip key={item.value} label={t(`story:stylePresets.${item.key}`)} selected={stylePreset === item.value}
                        onPress={() => setStylePreset(stylePreset === item.value ? "" : item.value)} />)}
                </Row>
                <SectionLabel>{t("image.aspect")}</SectionLabel>
                <Row>
                    {aspects.map((value) =>
                        <Chip key={value} label={t(`story:aspect.${ASPECT_RATIO_KEYS[value]}`)} selected={activeAspect === value} onPress={() => setAspect(value)} />)}
                </Row>
                <SectionLabel>{t("image.count")}</SectionLabel>
                <Row>
                    {COUNTS.map((value) => <Chip key={value} label={String(value)} selected={count === value} onPress={() => setCount(value)} />)}
                </Row>
                {tiers.length ? <Row>
                    {(["fast", "quality"] as const).filter((value) => tiers.includes(value)).map((value) =>
                        <Chip key={value} label={t(`image.${value}`)} selected={activeTier === value} onPress={() => setTier(value)} />)}
                </Row> : null}
                {models.isSuccess && !model ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("image.noModel")}</Text> : null}
                {available !== undefined ? <Text style={{ color: affordable ? theme.textMuted : theme.danger, fontSize: 13, textAlign: "center" }}>
                    {affordable ? t("common:credits.available", { credits: t("common:credits.amount", { count: available }) }) : t("errors:INSUFFICIENT_CREDITS")}
                </Text> : null}
                {available !== undefined && !affordable ? <BuyCreditsLink /> : null}
                {failure ? <Text accessibilityLiveRegion="polite" style={{ color: theme.danger, fontSize: 14, textAlign: "center" }}>{t(`errors:${failure}`)}</Text> : null}
            </Card></View>
        </Screen>
        <View style={{ backgroundColor: theme.background, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: insets.bottom + space.sm }}>
            {signedOut ? <PrimaryButton label={t("auth.signInToGenerate")} onPress={() => router.push("/sign-in")} /> : <PrimaryButton
                label={running ? t("image.generating") : cost !== null ? t("image.generateCost", { credits: t("common:credits.amount", { count: cost }) }) : t("image.generate")}
                disabled={!request || running || promptToolBusy || !affordable}
                onPress={() => {
                    if (!request) return;
                    Keyboard.dismiss();
                    scroll.current?.scrollTo({ y: 0, animated: true });
                    pendingAspect.current = activeAspect;
                    generation.start(request);
                }}
            />}
        </View>
        {pickerMode === "references" ? <ImagePickerSheet
            selected={referenceIds}
            max={maxReferences}
            onClose={() => setPickerMode(null)}
            onDone={(ids) => { setReferenceIds(ids); setPickerMode(null); }}
        /> : null}
        {pickerMode === "fromImage" ? <ImagePickerSheet
            selected={[]}
            max={1}
            onClose={() => setPickerMode(null)}
            onDone={(ids) => {
                setPickerMode(null);
                if (ids[0]) fromImage.mutate(ids[0]);
            }}
        /> : null}
        {lightbox ? <ImageLightbox
            items={lightbox.items}
            initialIndex={lightbox.index}
            onClose={() => setLightbox(null)}
            onReuse={useAsRef}
        /> : null}
    </>;
}
