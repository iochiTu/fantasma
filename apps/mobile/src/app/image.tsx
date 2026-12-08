import { ASPECT_RATIO_KEYS, aspectRatioSchema, estimateCredits, type AspectRatio, type GenerationRequest, type ModelTier } from "@fantasmai/contracts";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { errorCode } from "../api";
import { useAuth } from "../auth";
import { AiConsentGate } from "../components/aiConsent";
import { AssetPreview, MediaActions } from "../components/media";
import { BuyCreditsLink } from "../components/credits";
import { Card, Chip, EmptyState, PrimaryButton, Row, Screen, SectionLabel } from "../components/ui";
import { useGeneration, useMe, useModels } from "../queries";
import { radius, space, useTheme } from "../theme";

const ASPECT_VALUES: Record<AspectRatio, number> = { "1:1": 1, "16:9": 16 / 9, "9:16": 9 / 16 };

/** Image Studio (PLAN.md §6.1): prompt, aspect ratio, Fast/Quality, then generate and wait for the result. */
export default function ImageStudioScreen() {
    return <AiConsentGate><ImageStudio /></AiConsentGate>;
}

function ImageStudio() {
    const { t } = useTranslation(["mobile", "common", "story", "errors"]);
    const theme = useTheme();
    const [prompt, setPrompt] = useState("");
    const [tier, setTier] = useState<ModelTier>("fast");
    const [aspect, setAspect] = useState<AspectRatio>("1:1");
    const [notice, setNotice] = useState(false);

    const router = useRouter();
    const signedOut = useAuth().status === "signedOut";
    const models = useModels();
    const me = useMe();
    const imageModels = (models.data?.models ?? []).filter((model) => model.enabled && model.capabilities.includes("text_to_image"));
    const tiers = [...new Set(imageModels.map((model) => model.tier))];
    const activeTier = tiers.includes(tier) ? tier : tiers[0];
    const model = imageModels.find((entry) => entry.tier === activeTier);

    const request: GenerationRequest | undefined = model && prompt.trim()
        ? { kind: "image", modelId: model.id, prompt: prompt.trim(), aspectRatio: aspect, count: 1, referenceAssetIds: [] }
        : undefined;
    const cost = model ? estimateCredits(model, request ?? { kind: "image", modelId: model.id, prompt: "-", aspectRatio: aspect, count: 1, referenceAssetIds: [] }) : null;
    const available = me.data?.credits.available;
    const affordable = cost === null || available === undefined || available >= cost;

    const generation = useGeneration();
    const { job, running } = generation;
    const failure = generation.failure ?? (models.error ? errorCode(models.error) : undefined);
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
                placeholder={t("image.placeholder")}
                placeholderTextColor={theme.textMuted}
                multiline
                accessibilityLabel={t("image.placeholder")}
                style={{ minHeight: 88, color: theme.text, fontSize: 16, textAlignVertical: "top", backgroundColor: theme.surfaceMuted, borderRadius: radius.md, padding: space.md }}
            />
            <Row>
                <Chip icon="sparkles-outline" label={t("image.enhance")} onPress={() => setNotice(true)} />
                <Chip icon="add-circle-outline" label={t("image.addReference")} onPress={() => setNotice(true)} />
                <Chip icon="scan-outline" label={t("image.fromImage")} onPress={() => setNotice(true)} />
            </Row>
            {notice ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("common:status.comingSoon")}</Text> : null}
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
                disabled={!request || running || !affordable}
                onPress={() => request && generation.start(request)}
            />}
            {available !== undefined ? <Text style={{ color: affordable ? theme.textMuted : theme.text, fontSize: 13, textAlign: "center" }}>
                {affordable ? t("common:credits.available", { credits: t("common:credits.amount", { count: available }) }) : t("errors:INSUFFICIENT_CREDITS")}
            </Text> : null}
            {available !== undefined && !affordable ? <BuyCreditsLink /> : null}
            {failure ? <Text accessibilityLiveRegion="polite" style={{ color: theme.text, fontSize: 14, textAlign: "center" }}>{t(`errors:${failure}`)}</Text> : null}
        </Card>
    </Screen>;
}
