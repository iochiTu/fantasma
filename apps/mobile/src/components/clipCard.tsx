import Ionicons from "@expo/vector-icons/Ionicons";
import type { ClippingEdits, ClippingProject } from "@fantasmai/contracts";
import { formatDuration } from "@fantasmai/i18n";
import { cutsBySecond, sentencesInside, trimmed } from "@fantasmai/transcribe";
import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { clock } from "../clipLines";
import { radius, space, useTheme } from "../theme";
import { Card, TextButton, confirmDestructive, type IconName } from "./ui";

type Clip = ClippingProject["clips"][number];
const LINES_SHOWN = 3;

function Step({ icon, label, disabled, onPress }: { icon: IconName; label: string; disabled: boolean; onPress: () => void }) {
    const theme = useTheme();
    return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
        style={({ pressed }) => ({ width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: radius.md, opacity: disabled ? 0.3 : pressed ? 0.6 : 1 })}>
        <Ionicons name={icon} size={20} color={theme.primary} />
    </Pressable>;
}

/** One clip of a long video: its title, where it starts and ends, why it is worth watching and what is said in it. */
export function ClipCard({ clip, project, busy, onEdit }: { clip: Clip; project: ClippingProject; busy: boolean; onEdit: (edit: NonNullable<ClippingEdits["clips"]>[number]) => void }) {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const [title, setTitle] = useState(clip.title), [all, setAll] = useState(false);
    // Changed elsewhere, or refused.
    useEffect(() => setTitle(clip.title), [clip.title, clip.id]);
    const { sentences } = project, inside = sentencesInside(sentences, clip), bySecond = cutsBySecond(clip, sentences);
    const said = inside ? sentences.slice(inside.from, inside.to + 1).map(({ text }) => text).join(" ") : "";
    const save = () => {
        const next = title.trim();
        if (next && next !== clip.title) onEdit({ id: clip.id, title: next });
        else setTitle(clip.title);
    };
    const step = (edge: "from" | "to", by: -1 | 1) => {
        const range = trimmed(project, clip, edge, by);
        return <Step icon={by < 0 ? "chevron-back" : "chevron-forward"} label={t(`clips.${bySecond ? "bySecond." : ""}${edge}${by < 0 ? "Earlier" : "Later"}`)} disabled={busy || !range}
            onPress={() => { if (range) onEdit({ id: clip.id, ...range, exactTimes: true }); }} />;
    };
    const time = (seconds: number) => <Text style={{ color: theme.text, fontSize: 15, fontVariant: ["tabular-nums"], minWidth: 40, textAlign: "center" }}>{clock(seconds)}</Text>;
    return <Card>
        <TextInput value={title} onChangeText={setTitle} onBlur={save} onSubmitEditing={save} submitBehavior="blurAndSubmit" returnKeyType="done" maxLength={100}
            accessibilityLabel={t("clips.clipTitle")} placeholder={t("clips.titlePlaceholder")} placeholderTextColor={theme.textMuted} multiline
            style={{ color: theme.text, fontSize: 17, fontWeight: "600", backgroundColor: theme.surfaceMuted, borderRadius: radius.md, padding: space.md }} />
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
            {step("from", -1)}{time(clip.startSec)}{step("from", 1)}
            <Text style={{ color: theme.textMuted }}>–</Text>
            {step("to", -1)}{time(clip.endSec)}{step("to", 1)}
        </View>
        <Text style={{ color: theme.primary, fontSize: 13, fontWeight: "500" }}>{[formatDuration(clip.endSec - clip.startSec), clip.made ? t("clips.made") : ""].filter(Boolean).join(" · ")}</Text>
        {clip.reason ? <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>{clip.reason}</Text> : null}
        {said ? <Pressable accessibilityRole="button" accessibilityHint={t(all ? "clips.less" : "clips.more")} onPress={() => setAll(!all)}>
            <Text numberOfLines={all ? undefined : LINES_SHOWN} style={{ color: theme.text, fontSize: 15, lineHeight: 21 }}>{said}</Text>
        </Pressable> : null}
        <View style={{ alignItems: "flex-end" }}>
            <TextButton tone="danger" label={t("clips.remove")} disabled={busy} onPress={() => confirmDestructive(t("clips.remove"), t("clips.removeBody", { name: clip.title || clock(clip.startSec) }), t("clips.remove"), () => onEdit({ id: clip.id, remove: true }))} />
        </View>
    </Card>;
}
