import { SHORT_LIMITS } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { encodeGroupModel, modelOptionLabel, useConfigStore } from "@workbench/stores/use-config-store";
import { Languages, Loader2, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { openBuyCredits } from "../../billing";
import { CLOUD_GROUP_ID, catalogEntries } from "../../channels";
import { useCredits } from "../../credits";
import { formatModelPrices } from "../../model-settings";
import { pickOwnKeyModel, useOwnKeyStoryModels } from "../../stories/own-key";
import { CONTENT_LOCALES, buildDubbedProject, initialDubDraft, translateShortForDubbing, type DubDraft } from "../dubbing";
import { cloudShortModels, isShortsOwnKey, lineCredits, needsSpeech, problemMessage } from "../pipeline";
import { shotSeconds, voiceForShot } from "../script";
import { patchShortProject, saveShortProject, type ShortProject } from "../store";
import { VOICE_KEYS } from "./voice-profiles";

type DubbingDialogProps = {
    project: ShortProject;
    busy: boolean;
    onDubbed: (projectId: string, voiceShotIds: string[]) => void;
};

export function DubbingDialog({ project, busy, onDubbed }: DubbingDialogProps) {
    const { t } = useTranslation("workbench");
    const [open, setOpen] = useState(false);
    return <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
            <Button type="button" size="sm" variant="outline" disabled={busy || !project.shots.length}>
                <Languages aria-hidden />{t("cloud.shorts.dub.title")}
            </Button>
        </DialogTrigger>
        <DialogContent className="workbench-dialog max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
                <DialogTitle>{t("cloud.shorts.dub.title")}</DialogTitle>
                <DialogDescription>{t("cloud.shorts.dub.hint")}</DialogDescription>
            </DialogHeader>
            {open && <DubbingSession project={project} onDubbed={(projectId, voiceShotIds) => {
                setOpen(false);
                onDubbed(projectId, voiceShotIds);
            }} />}
        </DialogContent>
    </Dialog>;
}

function DubbingSession({ project, onDubbed }: {
    project: ShortProject;
    onDubbed: (projectId: string, voiceShotIds: string[]) => void;
}) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const [original] = useState(project);
    const defaultTarget = CONTENT_LOCALES.find((locale) => locale !== original.contentLocale) ?? "en";
    const [targetLocale, setTargetLocale] = useState<string>(defaultTarget);
    const [mode, setMode] = useState<"copy" | "replace">("copy");
    const [draft, setDraft] = useState<DubDraft>(() => initialDubDraft(original));
    const [translating, setTranslating] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const controller = useRef<AbortController | null>(null);
    useEffect(() => () => controller.current?.abort(), []);

    const config = useConfigStore((state) => state.config);
    const ownKeyModels = useOwnKeyStoryModels();
    const credits = useCredits();
    const ownKey = isShortsOwnKey();
    const catalog = ownKey ? null : cloudShortModels(original);
    const textModels = ownKey ? [] : catalogEntries().filter((item) => item.enabled && item.capabilities.includes("llm"));
    const hostedText = textModels.find((item) => encodeGroupModel(CLOUD_GROUP_ID, item.id) === config.textModel) ?? textModels[0];
    const textModel = hostedText ? encodeGroupModel(CLOUD_GROUP_ID, hostedText.id)
        : ownKey ? pickOwnKeyModel(config, "text", original.textModelId) : undefined;
    const hasSpeechModel = ownKey ? ownKeyModels.speechModels.length > 0 : Boolean(catalog?.speech);

    const previewProject = useMemo(
        () => buildDubbedProject(original, targetLocale, draft, mode),
        [original, targetLocale, draft, mode],
    );
    const voiceTargets = useMemo(
        () => previewProject.shots.filter((shot) => needsSpeech(previewProject, shot)),
        [previewProject],
    );
    const speechTotal = useMemo(() => {
        if (!catalog) return null;
        let total = 0;
        for (const shot of voiceTargets) {
            const cost = lineCredits(previewProject, shot, catalog.speech);
            if (cost === null) return null;
            total += cost;
        }
        return total;
    }, [catalog, previewProject, voiceTargets]);
    const insufficient = !ownKey && speechTotal !== null && credits !== undefined && speechTotal > credits.available;
    const stale = mode === "replace" && (
        project.shots.length !== original.shots.length
        || original.shots.some((shot, index) => project.shots[index]?.id !== shot.id)
    );

    const secondsText = (value: number) =>
        formatNumber(i18n.language, Math.round(value * 10) / 10, { style: "unit", unit: "second", unitDisplay: "short" });

    async function runTranslate() {
        if (!textModel || translating || saving) return;
        const task = new AbortController();
        controller.current = task;
        setTranslating(true);
        setError("");
        try {
            const translated = await translateShortForDubbing(original, targetLocale, textModel, task.signal);
            if (task.signal.aborted) return;
            if (!translated) {
                setError(t("cloud.shorts.dub.invalidTranslation"));
                return;
            }
            setDraft(translated);
        } catch (cause) {
            if (!task.signal.aborted) setError(problemMessage(cause, t("errors:PROVIDER_FAILED")));
        } finally {
            controller.current = null;
            setTranslating(false);
        }
    }

    function updateLine(shotId: string, field: "caption" | "subtitle", value: string) {
        const clean = value.replace(/[\r\n]+/g, " ");
        setDraft((current) => ({
            ...current,
            lines: {
                ...current.lines,
                [shotId]: {
                    caption: current.lines[shotId]?.caption ?? "",
                    ...(current.lines[shotId]?.subtitle !== undefined ? { subtitle: current.lines[shotId]!.subtitle } : {}),
                    [field]: clean,
                },
            },
        }));
    }

    async function save(generateVoices: boolean) {
        if (translating || saving || stale) return;
        setSaving(true);
        setError("");
        try {
            let targetId: string;
            if (mode === "copy") {
                const copy = buildDubbedProject(original, targetLocale, draft, "copy");
                await saveShortProject(copy);
                targetId = copy.id;
            } else {
                const updated = await patchShortProject(original.id, (current) => {
                    if (
                        current.shots.length !== original.shots.length
                        || original.shots.some((shot, index) => current.shots[index]?.id !== shot.id)
                    ) {
                        throw new Error(t("cloud.shorts.director.stale"));
                    }
                    return buildDubbedProject(current, targetLocale, draft, "replace");
                });
                if (!updated) throw new Error(t("errors:NOT_FOUND"));
                targetId = updated.id;
            }
            onDubbed(targetId, generateVoices ? voiceTargets.map((shot) => shot.id) : []);
        } catch (cause) {
            setError(problemMessage(cause, t("cloud.stories.saveFailed")));
            setSaving(false);
        }
    }

    return <div className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.dub.targetLanguage")}</span>
                <Select value={targetLocale} disabled={translating || saving} onValueChange={setTargetLocale}>
                    <SelectTrigger className="h-9 text-xs" aria-label={t("cloud.shorts.dub.targetLanguage")}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {CONTENT_LOCALES.map((locale) => (
                            <SelectItem key={locale} value={locale}>
                                {t(`cloud.shorts.languages.${locale}`)}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
            <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.dub.modeLabel")}</span>
                <div role="group" aria-label={t("cloud.shorts.dub.modeLabel")} className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
                    {(["copy", "replace"] as const).map((option) => (
                        <button key={option} type="button" disabled={translating || saving} aria-pressed={mode === option}
                            onClick={() => setMode(option)}
                            className={`inline-flex min-h-7 items-center justify-center rounded-md px-2 py-1 text-xs font-medium transition-colors disabled:opacity-60 ${mode === option ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
                            {t(`cloud.shorts.dub.mode_${option}`)}
                        </button>
                    ))}
                </div>
            </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 p-3">
            <div className="min-w-0 flex-1 basis-48 text-xs text-muted-foreground">
                <p>{hostedText
                    ? [hostedText.displayName, ...formatModelPrices(hostedText, i18n.language)].join(" · ")
                    : textModel
                        ? `${modelOptionLabel(config, textModel)} · ${t("cloud.shorts.board.channelCost")}`
                        : t(ownKey ? "cloud.ownKey.needModel" : "errors:MODEL_UNAVAILABLE")}</p>
                <p className="mt-0.5">{t("cloud.shorts.dub.manualHint")}</p>
            </div>
            {translating ? (
                <Button type="button" size="sm" variant="outline" onClick={() => controller.current?.abort()}>
                    <Loader2 className="animate-spin" aria-hidden />{t("common:actions.cancel")}
                </Button>
            ) : (
                <Button type="button" size="sm" variant="secondary" disabled={!textModel || saving} onClick={() => void runTranslate()}>
                    <Sparkles aria-hidden />{t("cloud.shorts.dub.translate")}
                </Button>
            )}
        </div>

        <label className="flex flex-col gap-1.5 text-xs">
            <span className="font-medium text-muted-foreground">{t("cloud.shorts.shots.videoTitleLabel")}</span>
            <Input
                maxLength={120}
                disabled={translating || saving}
                value={draft.title}
                onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value.replace(/[\r\n]+/g, " ") }))}
            />
        </label>

        <div className="max-h-[38dvh] space-y-2.5 overflow-y-auto pr-1">
            {original.shots.map((shot, index) => {
                const line = draft.lines[shot.id] ?? { caption: shot.caption };
                const voice = voiceForShot(previewProject, shot);
                const character = original.cast?.find((item) => item.id === shot.speakerId);
                const speakerLabel = [character?.name ?? (shot.voiceProfile ? undefined : t("cloud.shorts.voiceProfiles.narrator")), t(VOICE_KEYS[voice.voice]), voice.language]
                    .filter(Boolean)
                    .join(" · ");
                return <div key={shot.id} className="space-y-1.5 rounded-lg border border-border bg-background/50 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="font-semibold text-foreground">
                            {t("cloud.shorts.shots.shotNumber", { number: index + 1 })} · {secondsText(shotSeconds(shot))}
                        </span>
                        {original.voiceoverEnabled && <span className="truncate">{speakerLabel}</span>}
                    </div>
                    {shot.caption.trim() ? (
                        <p className="break-words text-xs text-muted-foreground">{shot.caption}</p>
                    ) : null}
                    <Input
                        maxLength={SHORT_LIMITS.captionChars}
                        disabled={translating || saving}
                        value={line.caption}
                        aria-label={t("cloud.shorts.dub.lineLabel", { number: index + 1 })}
                        placeholder={t("cloud.shorts.shots.captionPlaceholder")}
                        onChange={(event) => updateLine(shot.id, "caption", event.target.value)}
                        className="h-8 text-xs md:text-xs"
                    />
                    {shot.subtitle !== undefined && (
                        <Input
                            maxLength={SHORT_LIMITS.captionChars}
                            disabled={translating || saving}
                            value={line.subtitle ?? ""}
                            aria-label={t("cloud.shorts.dub.subtitleLabel", { number: index + 1 })}
                            placeholder={t("cloud.stories.timeline.captionsOff")}
                            onChange={(event) => updateLine(shot.id, "subtitle", event.target.value)}
                            className="h-8 text-xs md:text-xs"
                        />
                    )}
                </div>;
            })}
        </div>

        <div className="space-y-1.5 border-t border-border pt-3 text-xs">
            <p className="text-muted-foreground">
                {t(mode === "copy" ? "cloud.shorts.dub.copyNote" : "cloud.shorts.dub.replaceNote")}
            </p>
            {original.voiceoverEnabled && voiceTargets.length > 0 && (
                <p className="text-muted-foreground">
                    {t("cloud.shorts.dub.voiceCount", { count: voiceTargets.length })}
                    {" · "}
                    {ownKey
                        ? t(hasSpeechModel ? "cloud.shorts.board.channelCost" : "cloud.ownKey.needModel")
                        : speechTotal !== null
                            ? t("cloud.shorts.estimatedCost", { credits: t("common:credits.amount", { count: speechTotal }) })
                            : t("cloud.shorts.board.unpriced")}
                </p>
            )}
            {insufficient && <div className="flex flex-wrap items-center gap-2 text-destructive">
                <span>{t("errors:INSUFFICIENT_CREDITS")}</span>
                <Button type="button" size="xs" variant="outline" onClick={() => openBuyCredits("buy")}>
                    {t("common:credits.buyAction")}
                </Button>
            </div>}
            {(error || stale) && <p role="alert" className="text-sm text-destructive">{error || t("cloud.shorts.director.stale")}</p>}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" size="sm" variant="outline" disabled={translating || saving || stale} onClick={() => void save(false)}>
                {saving && <Loader2 className="animate-spin" aria-hidden />}
                {t(mode === "copy" ? "cloud.shorts.dub.saveCopy" : "cloud.shorts.dub.applyReplace")}
            </Button>
            {original.voiceoverEnabled && voiceTargets.length > 0 && (
                <Button
                    type="button"
                    size="sm"
                    disabled={translating || saving || stale || !hasSpeechModel || Boolean(insufficient) || (!ownKey && speechTotal === null)}
                    onClick={() => void save(true)}
                >
                    {saving && <Loader2 className="animate-spin" aria-hidden />}
                    {t("cloud.shorts.dub.saveAndVoice")}
                </Button>
            )}
        </div>
    </div>;
}
