import Ionicons from "@expo/vector-icons/Ionicons";
import { ASPECT_RATIO_KEYS, SERVER_RENDER_LIMITS, STORY_LIMITS, STORY_STEPS, STORY_TARGETS_SEC, aspectRatioSchema, type AspectRatio } from "@fantasmai/contracts";
import { createContext, useContext, type ReactNode } from "react";
import { Keyboard, Pressable, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { errorCode } from "../api";
import { BuyCreditsLink, CreditsPill } from "./credits";
import { Chip, confirmDestructive, ErrorBanner, PrimaryButton, Row, Screen, SectionLabel, TextButton } from "./ui";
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

export const DEFAULT_IDEA: IdeaValues = { idea: "", targetSec: 60, aspect: "9:16", preset: "cinematic" };

/** "Step 2 of 5", a progress bar and selectable steps and the step's name. */
export function StepHeader({ step, onSelect }: { step: number; onSelect?: (index: number) => void }) {
    const { t } = useTranslation(["mobile", "story"]);
    const theme = useTheme();
    return <View style={{ gap: space.sm }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm }}>
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.stepOf", { current: step + 1, total: STORY_STEPS.length })}</Text>
            <CreditsPill />
        </View>
        <View style={{ flexDirection: "row", gap: space.xs }}>
            {STORY_STEPS.map((key, index) => <View key={key}
                style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: index <= step ? theme.accentStory : theme.border }} />)}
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
            {STORY_TARGETS_SEC.filter((seconds) => seconds <= SERVER_RENDER_LIMITS.maxDurationSec || seconds === value.targetSec).map((seconds) =>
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

export function IconButton({ icon, label, onPress, disabled }: { icon: React.ComponentProps<typeof Ionicons>["name"]; label: string; onPress: () => void; disabled?: boolean }) {
    const theme = useTheme();
    return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: Boolean(disabled) }} disabled={disabled} onPress={onPress}
        style={({ pressed }) => ({ width: 44, height: 44, justifyContent: "center", alignItems: "center", opacity: disabled ? 0.3 : pressed ? 0.6 : 1 })}>
        <Ionicons name={icon} size={20} color={theme.text} />
    </Pressable>;
}

export const StoryFrame = createContext<{
    title: string; step: number; select: (step: number) => void; end: ReactNode; problem: ReactNode;
} | null>(null);

export function StoryStep({ children, error, reload, dirty, onBack, nextLabel, onNext, nextDisabled, loading }: {
    children: ReactNode; error: unknown; reload: () => void; dirty?: boolean; onBack?: () => void;
    nextLabel: string; onNext: () => void; nextDisabled?: boolean; loading?: boolean;
}) {
    const { t } = useTranslation(["mobile", "common"]);
    const frame = useContext(StoryFrame);
    const theme = useTheme();
    function leaveStep(proceed: () => void) {
        if (loading) return;
        Keyboard.dismiss();
        if (!dirty) return proceed();
        confirmDestructive(t("story.discardChanges"), t("story.confirmDiscard"), t("story.discardChanges"), proceed);
    }
    return <Screen banner={frame?.problem ?? (error ? <Failure error={error} reload={reload} /> : null)}
        footer={<View style={{ flexDirection: "row", gap: space.sm }}>
            {onBack && <PrimaryButton variant="secondary" disabled={loading} label={t("common:actions.back")} onPress={() => leaveStep(onBack)} />}
            <View style={{ flex: 1 }}>
                <PrimaryButton label={nextLabel} disabled={nextDisabled} loading={loading} onPress={() => { Keyboard.dismiss(); onNext(); }} />
            </View>
        </View>}>
        {frame && <>
            <Text numberOfLines={2} style={{ color: theme.textMuted, fontSize: 14 }}>{frame.title}</Text>
            <StepHeader step={frame.step} onSelect={(index) => {
                if (index !== frame.step) leaveStep(() => frame.select(index));
            }} />
        </>}
        {children}
        {frame?.end}
    </Screen>;
}

export function Failure({ error, reload }: { error: unknown; reload: () => void }) {
    const { t } = useTranslation(["mobile", "errors"]);
    const code = errorCode(error);
    return <View style={{ gap: space.xs }}>
        <ErrorBanner>{t(`errors:${code}`)}</ErrorBanner>
        {code === "STORY_CHANGED" ? <TextButton label={t("story.reload")} onPress={reload} /> : code === "INSUFFICIENT_CREDITS" ? <BuyCreditsLink /> : null}
    </View>;
}
