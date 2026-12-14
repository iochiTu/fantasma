import Ionicons from "@expo/vector-icons/Ionicons";
import { ASPECT_RATIO_KEYS, RENDER_LIMITS, STORY_LIMITS, STORY_STEPS, STORY_TARGETS_SEC, aspectRatioSchema, type AspectRatio } from "@fantasmai/contracts";
import { Pressable, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { errorCode } from "../api";
import { BuyCreditsLink, CreditsPill } from "./credits";
import { Chip, PrimaryButton, Row, SectionLabel, TextButton } from "./ui";
import { radius, space, useTheme } from "../theme";

/**
 * Style presets offered for a story. The value is what the story stores (and later prompts read), so it is
 * plain English; the key names its label under story:stylePresets.
 */
export const STYLE_PRESETS = [
    { value: "cinematic", key: "cinematic" },
    { value: "3d animation", key: "animation3d" },
    { value: "anime", key: "anime" },
    { value: "watercolor", key: "watercolor" },
    { value: "documentary", key: "documentary" },
    { value: "film noir", key: "noir" },
] as const;

export type IdeaValues = { idea: string; targetSec: number; aspect: AspectRatio; preset: string };

export const DEFAULT_IDEA: IdeaValues = { idea: "", targetSec: 180, aspect: "16:9", preset: "cinematic" };

/** "Step 2 of 5", a bar per step (tappable when `onSelect` is given) and the step's name. */
export function StepHeader({ step, onSelect }: { step: number; onSelect?: (index: number) => void }) {
    const { t } = useTranslation(["mobile", "story"]);
    const theme = useTheme();
    return <View accessibilityRole="progressbar" accessibilityValue={{ min: 1, max: STORY_STEPS.length, now: step + 1 }} style={{ gap: space.sm }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm }}>
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.stepOf", { current: step + 1, total: STORY_STEPS.length })}</Text>
            <CreditsPill />
        </View>
        <View style={{ flexDirection: "row", gap: 4 }}>
            {STORY_STEPS.map((key, index) => onSelect ? (
                <Pressable
                    key={key}
                    accessibilityRole="button"
                    accessibilityLabel={t(`story:steps.${key}`)}
                    accessibilityState={{ selected: index === step }}
                    onPress={() => onSelect(index)}
                    hitSlop={{ top: 10, bottom: 10 }}
                    style={({ pressed }) => ({ flex: 1, paddingVertical: 6, opacity: pressed ? 0.65 : 1 })}
                >
                    <View style={{ height: 5, borderRadius: 3, backgroundColor: index <= step ? theme.accentStory : theme.border }} />
                </Pressable>
            ) : <View key={key} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: index <= step ? theme.accentStory : theme.border }} />)}
        </View>
        {onSelect ? <Row>
            {STORY_STEPS.map((key, index) => (
                <Chip key={key} label={`${index + 1}. ${t(`story:steps.${key}`)}`} selected={index === step} onPress={() => onSelect(index)} />
            ))}
        </Row> : null}
        <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 22, fontWeight: "700" }}>{t(`story:steps.${STORY_STEPS[step]}`)}</Text>
    </View>;
}

export function useFieldStyle() {
    const theme = useTheme();
    return { color: theme.text, fontSize: 15, backgroundColor: theme.surfaceMuted, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm };
}

/** The idea, its length, aspect and look: the Idea step for a new story and for one being edited. */
export function IdeaFields({ value, onChange, editable = true }: { value: IdeaValues; onChange: (next: IdeaValues) => void; editable?: boolean }) {
    const { t } = useTranslation(["mobile", "story"]);
    const theme = useTheme();
    const field = useFieldStyle();
    const set = (patch: Partial<IdeaValues>) => editable && onChange({ ...value, ...patch });
    return <>
        <TextInput
            value={value.idea}
            onChangeText={(idea) => set({ idea })}
            editable={editable}
            placeholder={t("story.ideaPlaceholder")}
            placeholderTextColor={theme.textMuted}
            multiline
            maxLength={STORY_LIMITS.ideaChars}
            accessibilityLabel={t("story.ideaPlaceholder")}
            style={[field, { minHeight: 110, fontSize: 16, textAlignVertical: "top", padding: space.md }]}
        />
        <SectionLabel>{t("story.length")}</SectionLabel>
        <Row>
            {STORY_TARGETS_SEC.filter((seconds) => seconds <= RENDER_LIMITS.maxDurationSec || seconds === value.targetSec).map((seconds) =>
                <Chip key={seconds} label={t("story.minutes", { count: seconds / 60 })} selected={value.targetSec === seconds} onPress={() => set({ targetSec: seconds })} />)}
        </Row>
        <SectionLabel>{t("image.aspect")}</SectionLabel>
        <Row>
            {aspectRatioSchema.options.map((aspect) => <Chip key={aspect} label={t(`story:aspect.${ASPECT_RATIO_KEYS[aspect]}`)} selected={value.aspect === aspect} onPress={() => set({ aspect })} />)}
        </Row>
        <SectionLabel>{t("story.style")}</SectionLabel>
        <Row>
            {STYLE_PRESETS.map((preset) => <Chip key={preset.value} label={t(`story:stylePresets.${preset.key}`)} selected={value.preset === preset.value} onPress={() => set({ preset: preset.value })} />)}
        </Row>
    </>;
}

export function IconButton({ icon, label, onPress, disabled }: { icon: "chevron-up" | "chevron-down" | "trash-outline"; label: string; onPress: () => void; disabled?: boolean }) {
    const theme = useTheme();
    return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: Boolean(disabled) }} disabled={disabled} onPress={onPress} hitSlop={8}
        style={({ pressed }) => ({ padding: 4, opacity: disabled ? 0.3 : pressed ? 0.6 : 1 })}>
        <Ionicons name={icon} size={20} color={theme.text} />
    </Pressable>;
}

export function StepNav({ onBack, nextLabel, onNext, nextDisabled }: { onBack?: () => void; nextLabel: string; onNext: () => void; nextDisabled?: boolean }) {
    const { t } = useTranslation(["common"]);
    return <View style={{ gap: space.sm }}>
        {onBack ? <View style={{ flexDirection: "row" }}><Chip label={t("common:actions.back")} icon="chevron-back" onPress={onBack} /></View> : null}
        <PrimaryButton label={nextLabel} disabled={nextDisabled} onPress={onNext} />
    </View>;
}

/** An error to show under a step. A stale story offers to reload it; running out of credits, to buy more. */
export function Failure({ error, reload }: { error: unknown; reload: () => void }) {
    const { t } = useTranslation(["mobile", "errors"]);
    const theme = useTheme();
    const code = errorCode(error);
    return <View style={{ gap: space.xs }} accessibilityLiveRegion="polite">
        <Text style={{ color: theme.danger, fontSize: 14, textAlign: "center" }}>{t(`errors:${code}`)}</Text>
        {code === "STORY_CHANGED" ? <TextButton label={t("story.reload")} onPress={reload} /> : code === "INSUFFICIENT_CREDITS" ? <BuyCreditsLink /> : null}
    </View>;
}
