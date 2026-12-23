import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { AlertTriangle, CheckCircle2, Gauge, Loader2, Sparkles, Zap } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { isOwnScene } from "../footage";
import { isShortsOwnKey, problemMessage } from "../pipeline";
import { resolveShortTextModel } from "../publish";
import { analyzeShortRetention, tightenScriptForTikTok, type RetentionIssue } from "../retention";
import type { ShortProject } from "../store";

const GRADE_STYLE = {
    strong: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    good: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    needsWork: "bg-rose-500/15 text-rose-700 dark:text-rose-400",
} as const;

export function RetentionCoach({
    project,
    busy,
    onUpdate,
}: {
    project: ShortProject;
    busy: boolean;
    onUpdate: (updater: (current: ShortProject) => ShortProject) => void;
}) {
    const { t } = useTranslation(["workbench", "common", "errors"]);
    const config = useConfigStore((state) => state.config);
    const ownKey = isShortsOwnKey();
    const { textModel } = resolveShortTextModel(config, ownKey, project.textModelId);
    const [tightening, setTightening] = useState(false);
    const [error, setError] = useState("");
    const controller = useRef<AbortController | null>(null);
    useEffect(() => () => controller.current?.abort(), []);

    const report = useMemo(() => analyzeShortRetention(project), [project]);
    if (!project.shots.length) return null;

    const noCaptions = report.issues.some((issue) => issue.code === "noCaptions");

    function renderIssue(issue: RetentionIssue): string {
        const number = (issue.shotIndex ?? 0) + 1;
        switch (issue.code) {
            case "weakHook": return t("cloud.shorts.retention.issue_weakHook", { number });
            case "longHook": return t("cloud.shorts.retention.issue_longHook", { number });
            case "denseLine": return t("cloud.shorts.retention.issue_denseLine", { number });
            case "longShot": return t("cloud.shorts.retention.issue_longShot", { number });
            case "missingEnding": return t("cloud.shorts.retention.issue_missingEnding");
            case "noCaptions": return t("cloud.shorts.retention.issue_noCaptions");
            case "noMusic": return t("cloud.shorts.retention.issue_noMusic");
        }
    }

    async function handleTighten() {
        if (!textModel || tightening || busy) return;
        const task = new AbortController();
        controller.current = task;
        setTightening(true);
        setError("");
        try {
            const updates = await tightenScriptForTikTok(project, textModel, task.signal);
            if (task.signal.aborted) return;
            if (!updates?.length) {
                setError(t("cloud.shorts.retention.invalid"));
                return;
            }
            const byIndex = new Map(updates.map((entry) => [entry.index, entry]));
            onUpdate((current) => ({
                ...current,
                shots: current.shots.map((shot, idx) => {
                    const next = byIndex.get(idx);
                    if (!next || isOwnScene(shot)) return shot;
                    const lockedTiming = Boolean(shot.localAssetId || shot.approvedFrame);
                    return {
                        ...shot,
                        caption: next.caption,
                        ...(!lockedTiming ? { durationSec: next.durationSec } : {}),
                    };
                }),
            }));
            toast.success(t("cloud.shorts.retention.tightenedToast"), workbenchMessageOptions.success);
        } catch (cause) {
            if (!task.signal.aborted) setError(problemMessage(cause, t("errors:PROVIDER_FAILED")));
        } finally {
            controller.current = null;
            setTightening(false);
        }
    }

    return (
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-card/60 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                        <Gauge className="size-4 text-primary" aria-hidden />
                        {t("cloud.shorts.retention.title")}
                    </span>
                    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${GRADE_STYLE[report.grade]}`}>
                        {t("cloud.shorts.retention.scoreLabel", { score: report.score })} · {t(`cloud.shorts.retention.grade_${report.grade}`)}
                    </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                    {noCaptions ? (
                        <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={busy || tightening}
                            onClick={() => onUpdate((current) => ({
                                ...current,
                                captionsEnabled: true,
                                captionStyle: { position: "center", size: "large", color: "#FFFFFF", outlineColor: "#101010", animation: "pop", highlightColor: "#FFE600" },
                            }))}
                        >
                            <Zap className="size-3" aria-hidden />
                            {t("cloud.shorts.retention.enableCaptions")}
                        </Button>
                    ) : null}
                    {tightening ? (
                        <Button type="button" size="xs" variant="outline" onClick={() => controller.current?.abort()}>
                            <Loader2 className="size-3 animate-spin" aria-hidden />
                            {t("cloud.shorts.retention.tightening")}
                        </Button>
                    ) : (
                        <Button type="button" size="xs" variant="secondary" disabled={busy || !textModel} onClick={() => void handleTighten()}>
                            <Sparkles className="size-3" aria-hidden />
                            {t("cloud.shorts.retention.tighten")}
                        </Button>
                    )}
                </div>
            </div>

            {report.issues.length ? (
                <ul className="space-y-1 text-muted-foreground">
                    {report.issues.slice(0, 5).map((issue) => (
                        <li key={issue.id} className="flex items-start gap-1.5">
                            <AlertTriangle className={`mt-0.5 size-3.5 shrink-0 ${issue.severity === "warning" ? "text-amber-500" : "text-muted-foreground"}`} aria-hidden />
                            <span>{renderIssue(issue)}</span>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
                    {t("cloud.shorts.retention.allGood")}
                </p>
            )}

            {error ? <p role="alert" className="text-destructive">{error}</p> : null}
        </div>
    );
}
