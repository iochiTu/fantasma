import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { ShortStory } from "../shortStory";
import { radius, space, useTheme } from "../theme";
import { detectMobileCaptionPreset } from "./safeZone";
import { Card, Chip, Row } from "./ui";

export type RetentionIssueKey = "missingHook" | "longHook" | "fastPace" | "duration" | "staticCaptions";

export type RetentionIssue = {
    key: RetentionIssueKey;
    fix?: "viralCaptions";
};

const CJK_RE = /[\u3400-\u9fff\u3040-\u30ff]/g;

/** Lightweight pure client-side pacing, hook, duration and subtitle check before spending clip credits. */
export function analyzeShortRetention(story: ShortStory): { score: number; issues: RetentionIssue[] } {
    let score = 100;
    const issues: RetentionIssue[] = [];

    const hook = story.shots[0];
    const hookCaption = hook?.caption.trim() ?? "";
    if (!hookCaption) {
        score -= 25;
        issues.push({ key: "missingHook" });
    } else {
        const words = hookCaption.split(/\s+/).filter(Boolean).length;
        const cjk = (hookCaption.match(CJK_RE) ?? []).length;
        if ((hook && hook.durationSec > 5) || words > 14 || cjk > 28) {
            score -= 15;
            issues.push({ key: "longHook" });
        }
    }

    const tooFast = story.shots.some((shot) => {
        const text = shot.caption.trim();
        if (!text) return false;
        const cjk = (text.match(CJK_RE) ?? []).length;
        const nonCjkWords = text.replace(CJK_RE, " ").split(/\s+/).filter(Boolean).length;
        const readableUnits = cjk / 4.5 + nonCjkWords / 2.8;
        return readableUnits > shot.durationSec * 1.15;
    });
    if (tooFast) {
        score -= 15;
        issues.push({ key: "fastPace" });
    }

    const totalSec = story.shots.reduce((sum, shot) => sum + shot.durationSec, 0);
    if (totalSec < 12 || totalSec > 65) {
        score -= 15;
        issues.push({ key: "duration" });
    }

    if (!story.captions || detectMobileCaptionPreset(story.captionStyle) === "classic") {
        score -= 15;
        issues.push({ key: "staticCaptions", fix: "viralCaptions" });
    }

    return { score: Math.max(20, Math.min(100, score)), issues };
}

/** Collapsible retention coach summary for Short Story drafts. */
export function RetentionCheckCard({ story, onApplyViralCaptions }: {
    story: ShortStory;
    onApplyViralCaptions: () => void;
}) {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    const { score, issues } = analyzeShortRetention(story);
    const [open, setOpen] = useState(() => score < 85);

    const scoreColor = score >= 80 ? theme.primary : score >= 60 ? theme.accentShort : theme.danger;
    const scoreBg = score >= 80 ? theme.selected : theme.surfaceMuted;
    const hasCaptionsFix = issues.some((issue) => issue.fix === "viralCaptions");

    return (
        <Card>
            <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                onPress={() => setOpen((value) => !value)}
                style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}
            >
                <Ionicons name="pulse-outline" size={18} color={scoreColor} />
                <Text style={{ flex: 1, color: theme.text, fontSize: 15, fontWeight: "700" }}>
                    {t("shortStory.retention.title")}
                </Text>
                <View style={{ backgroundColor: scoreBg, borderRadius: radius.pill, paddingHorizontal: space.sm, paddingVertical: 3 }}>
                    <Text style={{ color: scoreColor, fontSize: 12, fontWeight: "700", fontVariant: ["tabular-nums"] }}>
                        {`${score}/100`}
                    </Text>
                </View>
                <Ionicons name={open ? "chevron-up" : "chevron-down"} size={16} color={theme.textMuted} />
            </Pressable>
            {open ? (
                <View style={{ gap: space.sm, paddingTop: space.xs }}>
                    {issues.length === 0 ? (
                        <Text style={{ color: theme.primary, fontSize: 13, lineHeight: 18 }}>
                            {t("shortStory.retention.allGood")}
                        </Text>
                    ) : (
                        <View style={{ gap: space.xs }}>
                            {issues.map((issue) => (
                                <Text key={issue.key} style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>
                                    {`• ${t(`shortStory.retention.issues.${issue.key}`)}`}
                                </Text>
                            ))}
                        </View>
                    )}
                    {hasCaptionsFix ? (
                        <Row>
                            <Chip
                                icon="sparkles-outline"
                                label={t("shortStory.retention.fixCaptions")}
                                selected
                                onPress={onApplyViralCaptions}
                            />
                        </Row>
                    ) : null}
                </View>
            ) : null}
        </Card>
    );
}
