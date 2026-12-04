import { ASPECT_RATIO_KEYS, aspectRatioSchema, type AspectRatio, type ModelTier } from "@fantasmai/contracts";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Card, Chip, EmptyState, PrimaryButton, Row, Screen, SectionLabel } from "../components/ui";
import { radius, space, useTheme } from "../theme";

/** Image Studio (PLAN.md §6.1). Generation is wired up once the API's gateway lands in Phase 1. */
export default function ImageStudioScreen() {
    const { t } = useTranslation(["mobile", "common", "story"]);
    const theme = useTheme();
    const [prompt, setPrompt] = useState("");
    const [tier, setTier] = useState<ModelTier>("fast");
    const [aspect, setAspect] = useState<AspectRatio>("1:1");
    const [notice, setNotice] = useState(false);
    return <Screen>
        <EmptyState icon="image-outline" title={t("image.title")} hint={t("image.empty")} />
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
            <SectionLabel>{t("image.aspect")}</SectionLabel>
            <Row>
                {aspectRatioSchema.options.map((value) => <Chip key={value} label={t(`story:aspect.${ASPECT_RATIO_KEYS[value]}`)} selected={aspect === value} onPress={() => setAspect(value)} />)}
            </Row>
            <Row>
                <Chip label={t("image.fast")} selected={tier === "fast"} onPress={() => setTier("fast")} />
                <Chip label={t("image.quality")} selected={tier === "quality"} onPress={() => setTier("quality")} />
            </Row>
            <PrimaryButton label={t("image.generate")} disabled={!prompt.trim()} onPress={() => setNotice(true)} />
            {notice ? <View accessibilityLiveRegion="polite"><Text style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>{t("common:status.comingSoon")}</Text></View> : null}
        </Card>
    </Screen>;
}
