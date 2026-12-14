import { ASPECT_RATIO_KEYS, aspectRatioSchema, estimateCredits, type AspectRatio, type GenerationRequest, type ModelTier } from "@fantasmai/contracts";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { api, errorCode } from "../api";
import { useAuth } from "../auth";
import { AiConsentGate } from "../components/aiConsent";
import { AssetPreview, MediaActions } from "../components/media";
import { BuyCreditsLink } from "../components/credits";
import { ImagePickerSheet, RefThumb } from "../components/storyRefs";
import { Card, Chip, EmptyState, PrimaryButton, Row, Screen, SectionLabel } from "../components/ui";
import { queryClient, queryKeys, useGeneration, useMe, useModels } from "../queries";
import { radius, space, useTheme } from "../theme";

const ASPECT_VALUES: Record<AspectRatio, number> = { "1:1": 1, "16:9": 16 / 9, "9:16": 9 / 16 };
const ENHANCE_SYSTEM = "Rewrite the user's image prompt into one concise, vivid visual prompt for an AI image generator. Keep the original intent and language. Reply with the prompt text only, no quotes or preamble.";
const FROM_IMAGE_SYSTEM = "Describe this image as a concise, detailed prompt suitable for an AI image generator: subject, composition, lighting, colors, and style. Reply with the prompt text only, no quotes or preamble.";

/** Image Studio (PLAN.md §6.1): prompt, references, prompt tools, aspect ratio, Fast/Quality, then generate. */
export default function ImageStudioScreen() {
    return <AiConsentGate><ImageStudio /></AiConsentGate>;
}

function ImageStudio() {
    const { t } = useTranslation(["mobile", "common", "story", "errors"]);
    const theme = useTheme();
    const [prompt, setPrompt] = useState("");
    const [tier, setTier] = useState<ModelTier>("fast");
    const [aspect, setAspect] = useState<AspectRatio>("1:1");
    const [referenceIds, setReferenceIds] = useState<string[]>([]);
    const [pickerMode, setPickerMode] = useState<"references" | "fromImage" | null>(null);

    const router = useRouter();
    const signedOut = useAuth().status === "signedOut";
    const models = useModels();
    const me = useMe();
    const allModels = models.data?.models ?? [];
    const imageModels = allModels.filter((model) => model.enabled && (
        referenceIds.length ? model.capabilities.includes("image_edit_multi_ref") : model.capabilities.includes("text_to_image")
    ));
    const fallbackImageModels = imageModels.length ? imageModels : allModels.filter((model) => model.enabled && model.capabilities.includes("text_to_image"));
    const tiers = [...new Set(fallbackImageModels.map((model) => model.tier))];
    const activeTier = tiers.includes(tier) ? tier : tiers[0];
    const model = fallbackImageModels.find((entry) => entry.tier === activeTier);
    const maxReferences = model?.maxReferenceImages ?? 4;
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

    const promptToolBusy = enhance.isPending || fromImage.isPending;
    const request: GenerationRequest | undefined = model && prompt.trim()
        ? { kind: "image", modelId: model.id, prompt: prompt.trim(), aspectRatio: aspect, count: 1, referenceAssetIds: referenceIds.slice(0, maxReferences) }
        : undefined;
    const cost = model ? estimateCredits(model, request ?? { kind: "image", modelId: model.id, prompt: "-", aspectRatio: aspect, count: 1, referenceAssetIds: referenceIds.slice(0, maxReferences) }) : null;
    const available = me.data?.credits.available;
    const affordable = cost === null || available === undefined || available >= cost;

    const generation = useGeneration();
    const { job, running } = generation;
    const toolError = enhance.error ?? fromImage.error;
    const failure = generation.failure ?? (toolError ? errorCode(toolError) : models.error ? errorCode(models.error) : undefined);
    const result = job?.results[0];

    return <Screen>
        {result ? <View style={{ gap: space.sm }}>
            <AssetPreview asset={result} fallbackAspect={ASPECT_VALUES[aspect]} />
            <MediaActions asset={result} />
        </View> : running ? <View style={{ alignItems: "center", gap: space.sm, paddingVertical: 64 }} accessibilityLiveRegion="polite">
            <ActivityIndicator color={theme.text} />
            <Text style={{ color: theme.textMuted, fontSize: 14 }}>{job ? t(`story:status.${job.status}`) : t("image.generating")}</Text>
        </View> : <EmptyState icon="image-outline" title={t("image.title")} hint={t("image.empty")} />}

        <Card>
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
                    onPress={signedOut || running ? undefined : () => setPickerMode("references")}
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
            <SectionLabel>{t("image.aspect")}</SectionLabel>
            <Row>
                {aspectRatioSchema.options.filter((value) => !model?.aspectRatios || model.aspectRatios.includes(value)).map((value) =>
                    <Chip key={value} label={t(`story:aspect.${ASPECT_RATIO_KEYS[value]}`)} selected={aspect === value} onPress={() => setAspect(value)} />)}
            </Row>
            {tiers.length ? <Row>
                {(["fast", "quality"] as const).filter((value) => tiers.includes(value)).map((value) =>
                    <Chip key={value} label={t(`image.${value}`)} selected={activeTier === value} onPress={() => setTier(value)} />)}
            </Row> : null}
            {models.isSuccess && !model ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("image.noModel")}</Text> : null}
            {signedOut ? <PrimaryButton label={t("auth.signInToGenerate")} onPress={() => router.push("/sign-in")} /> : <PrimaryButton
                label={running ? t("image.generating") : cost !== null ? t("image.generateCost", { credits: t("common:credits.amount", { count: cost }) }) : t("image.generate")}
                disabled={!request || running || promptToolBusy || !affordable}
                onPress={() => request && generation.start(request)}
            />}
            {available !== undefined ? <Text style={{ color: affordable ? theme.textMuted : theme.danger, fontSize: 13, textAlign: "center" }}>
                {affordable ? t("common:credits.available", { credits: t("common:credits.amount", { count: available }) }) : t("errors:INSUFFICIENT_CREDITS")}
            </Text> : null}
            {available !== undefined && !affordable ? <BuyCreditsLink /> : null}
            {failure ? <Text accessibilityLiveRegion="polite" style={{ color: theme.danger, fontSize: 14, textAlign: "center" }}>{t(`errors:${failure}`)}</Text> : null}
        </Card>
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
    </Screen>;
}
