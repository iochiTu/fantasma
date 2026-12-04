import { ASPECT_RATIO_KEYS, STORY_STEPS, aspectRatioSchema, type AspectRatio } from "@fantasmai/contracts";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Card, Chip, PrimaryButton, Row, Screen, SectionLabel } from "../components/ui";
import { radius, space, useTheme } from "../theme";

const LENGTHS_MIN = [1, 3, 5, 10] as const;

/** Story (PLAN.md §6.3): a five-step flow; only the Idea step is interactive so far. */
export default function StoryScreen() {
    const { t } = useTranslation(["mobile", "story", "common"]);
    const theme = useTheme();
    const [step, setStep] = useState(0);
    const [idea, setIdea] = useState("");
    const [minutes, setMinutes] = useState<number>(3);
    const [aspect, setAspect] = useState<AspectRatio>("16:9");
    const current = STORY_STEPS[step];
    return <Screen>
        <View accessibilityRole="progressbar" accessibilityValue={{ min: 1, max: STORY_STEPS.length, now: step + 1 }} style={{ gap: space.sm }}>
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.stepOf", { current: step + 1, total: STORY_STEPS.length })}</Text>
            <View style={{ flexDirection: "row", gap: 4 }}>
                {STORY_STEPS.map((key, index) => <View key={key} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: index <= step ? theme.accentStory : theme.border }} />)}
            </View>
            <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 22, fontWeight: "700" }}>{t(`story:steps.${current}`)}</Text>
        </View>

        {current === "idea" ? <Card>
            <TextInput
                value={idea}
                onChangeText={setIdea}
                placeholder={t("story.ideaPlaceholder")}
                placeholderTextColor={theme.textMuted}
                multiline
                accessibilityLabel={t("story.ideaPlaceholder")}
                style={{ minHeight: 110, color: theme.text, fontSize: 16, textAlignVertical: "top", backgroundColor: theme.surfaceMuted, borderRadius: radius.md, padding: space.md }}
            />
            <SectionLabel>{t("story.length")}</SectionLabel>
            <Row>
                {LENGTHS_MIN.map((value) => <Chip key={value} label={t("story.minutes", { count: value })} selected={minutes === value} onPress={() => setMinutes(value)} />)}
            </Row>
            <SectionLabel>{t("image.aspect")}</SectionLabel>
            <Row>
                {aspectRatioSchema.options.map((value) => <Chip key={value} label={t(`story:aspect.${ASPECT_RATIO_KEYS[value]}`)} selected={aspect === value} onPress={() => setAspect(value)} />)}
            </Row>
        </Card> : <Card>
            <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21 }}>{t("story.stepComingSoon")}</Text>
        </Card>}

        <View style={{ flexDirection: "row", gap: space.sm }}>
            {step > 0 ? <View style={{ flex: 1 }}><Chip label={t("common:actions.back")} icon="chevron-back" onPress={() => setStep(step - 1)} /></View> : null}
        </View>
        <PrimaryButton
            label={step === STORY_STEPS.length - 1 ? t("common:actions.done") : t("common:actions.next")}
            disabled={(current === "idea" && !idea.trim()) || step === STORY_STEPS.length - 1}
            onPress={() => setStep(Math.min(step + 1, STORY_STEPS.length - 1))}
        />
    </Screen>;
}
