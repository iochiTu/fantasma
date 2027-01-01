import {
    ASPECT_RATIO_KEYS, CAPTION_LOOKS, SERVER_RENDER_LIMITS, SHORT_LIMITS, SPEECH_VOICES, defaultHighlightColor, languageName,
    type AspectRatio, type CaptionStyle, type SpeechVoice,
} from "@fantasmai/contracts";
import { formatDuration, formatNumber, isLocale } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import {
    AlertCircle, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, AudioLines, Bot, Check, CheckCircle2, ChevronDown, ChevronRight,
    CloudUpload, Copy, Download, ExternalLink, Film, Link2, Loader2, Play, Plus, RefreshCw, SlidersHorizontal, Sparkles, Trash2, Users,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { openAgentsDialog } from "../../agents";
import { openBuyCredits } from "../../billing";
import { copyText } from "../../clipboard";
import { useCredits } from "../../credits";
import { useAsset } from "../../stories/api";
import { Card } from "../../stories/cards";
import { AssetVideo } from "../../stories/media";
import { CONTENT_LOCALES } from "../dubbing";
import { isOwnScene, ownFootage, voiceReads } from "../footage";
import { estimateShortCredits, isShortsOwnKey, needsSpeech, plannedSeconds, problemMessage, scriptProblemMessage, type PipelinePhase, type PipelineProgress } from "../pipeline";
import { sendToTikTokDraft } from "../publish";
import { browserRendersShort, useShortRenderSupport } from "../render-price";
import { SHOT_DURATIONS, scriptProblem, shotSeconds } from "../script";
import { recordShotMedia } from "../shot-takes";
import { newShortShot, type ShortProject, type ShortProjectShot, type StylePresetId } from "../store";
import type { Question } from "./ask-dialog";
import { useBuiltinAudioId } from "../audio-library";
import { BrandingControls } from "./branding-controls";
import { BuiltinBgmPicker } from "./builtin-audio-picker";
import { ClipTools } from "./clip-tools";
import { QuickTemplateChips } from "./commercial-templates";
import { CoverDialog } from "./cover-dialog";
import { DubbingDialog } from "./dubbing-dialog";
import { HookVariantsDialog } from "./hook-variants";
import { AddFootageButton, KeepSoundSwitch } from "./own-footage";
import { RetentionCoach } from "./retention-coach";
import { ExportFormatsDialog, type ExportOptions } from "./export-dialog";
import { useRenderSelection } from "./preview-panel";
import { StoryboardPreview } from "./storyboard-preview";
import { TimelineDialog } from "./timeline-editor";
import { SafeZoneOverlay, SafeZoneToggleButton } from "./safe-zone-overlay";
import { SeasonSplitterDialog } from "./season-dialog";
import { NextEpisodeButton } from "./series-controls";
import { ShotThumb } from "./script-panel";
import { ShortCast } from "./short-cast";
import { VOICE_KEYS, VoiceProfileSelect } from "./voice-profiles";

export type CaptionPresetId = "viral" | "karaoke" | "drama" | "minimal" | "off";

export const CAPTION_PRESETS: Record<CaptionPresetId, { enabled: true; style: CaptionStyle } | { enabled: false }> = {
    viral: { enabled: true, style: CAPTION_LOOKS.viral },
    karaoke: { enabled: true, style: CAPTION_LOOKS.karaoke },
    drama: { enabled: true, style: CAPTION_LOOKS.drama },
    minimal: { enabled: true, style: CAPTION_LOOKS.minimal },
    off: { enabled: false },
};

const CAPTION_PRESET_IDS: readonly CaptionPresetId[] = ["viral", "karaoke", "drama", "minimal", "off"];

export function detectCaptionPreset(project: Pick<ShortProject, "captionsEnabled" | "captionStyle">): CaptionPresetId | "custom" {
    if (!project.captionsEnabled) return "off";
    const s = project.captionStyle;
    const sAnim = s.animation ?? "none";
    const sHighlight = (s.highlightColor ?? defaultHighlightColor(s.color)).toUpperCase();
    for (const id of ["viral", "karaoke", "drama", "minimal"] as const) {
        const entry = CAPTION_PRESETS[id];
        if (!entry.enabled) continue;
        const p = entry.style;
        const pAnim = p.animation ?? "none";
        const pHighlight = (p.highlightColor ?? defaultHighlightColor(p.color)).toUpperCase();
        if (
            s.position === p.position
            && s.size === p.size
            && s.color.toUpperCase() === p.color
            && s.outlineColor.toUpperCase() === p.outlineColor
            && sAnim === pAnim
            && (pAnim === "none" || sHighlight === pHighlight)
        ) {
            return id;
        }
    }
    return "custom";
}

const EASY_ASPECTS: readonly AspectRatio[] = ["9:16", "16:9", "1:1"];
const EASY_DURATIONS = [15, 30, 60] as const;
const EASY_STYLES: readonly Exclude<StylePresetId, "custom">[] = ["cinematic", "energetic", "documentary", "minimal", "anime"];
const STARTER_TOPIC_KEYS = ["morningCoffee", "nightCity", "productivity", "cosmos"] as const;
const PIPELINE_STEPS: readonly Exclude<PipelinePhase, "idle" | "done" | "failed" | "canceled">[] = [
    "script", "visuals", "voiceover", "render",
];

type EasyStep = 1 | 2 | 3;

function initialStepFor(project: ShortProject, busy: boolean): EasyStep {
    if (busy || project.renders.length > 0) return 3;
    if (project.shots.length > 0) return 2;
    return 1;
}

export type EasyStudioProps = {
    project: ShortProject;
    projects: ShortProject[];
    progress: PipelineProgress;
    busy: boolean;
    onUpdate: (updater: (current: ShortProject) => ShortProject) => void;
    onAsk: (question: Question) => void;
    onFillTopic: (text: string) => void;
    onSelectProject: (id: string) => void;
    onDraftScript: () => Promise<boolean>;
    onRunFull: () => void;
    onExportAspects: (options: ExportOptions) => void;
    onNew: () => void;
    onSelectEpisode?: (id: string, autodraft: boolean) => void;
    onDubbed?: (projectId: string, voiceShotIds: string[]) => void;
    onSyncCloud?: () => void;
    syncingCloud?: boolean;
    onSwitchToPro: () => void;
};

export function EasyStudio({
    project,
    projects,
    progress,
    busy,
    onUpdate,
    onAsk,
    onFillTopic,
    onSelectProject,
    onDraftScript,
    onRunFull,
    onExportAspects,
    onNew,
    onSelectEpisode,
    onDubbed,
    onSyncCloud,
    syncingCloud,
    onSwitchToPro,
}: EasyStudioProps) {
    const { t, i18n } = useTranslation(["workbench", "common", "story", "errors"]);
    const ownKey = isShortsOwnKey();
    const credits = useCredits();
    useShortRenderSupport();
    const checkingPrice = !ownKey && browserRendersShort(project.aspectRatio, project.resolution) === undefined;
    const estimate = checkingPrice ? null : estimateShortCredits(project);
    const shortOfCredits = Boolean(!ownKey && estimate && credits !== undefined && credits.available < estimate.total);

    const [step, setStep] = useState<EasyStep>(() => initialStepFor(project, busy));
    const steps = useRef<HTMLElement>(null);
    useEffect(() => {
        steps.current?.scrollIntoView({ block: "nearest" });
    }, [step]);
    const [templatesOpen, setTemplatesOpen] = useState(false);
    const [castOpen, setCastOpen] = useState(() => Boolean(project.cast?.length));
    const [openPrompts, setOpenPrompts] = useState<Record<string, boolean>>({});
    const [copiedPost, setCopiedPost] = useState(false);
    const [showSafeZone, setShowSafeZone] = useState(false);
    const builtinBgmId = useBuiltinAudioId(project.bgm?.assetId);

    const prevProjectIdRef = useRef(project.id);
    const prevShotsLenRef = useRef(project.shots.length);

    useEffect(() => {
        if (prevProjectIdRef.current !== project.id) {
            prevProjectIdRef.current = project.id;
            prevShotsLenRef.current = project.shots.length;
            setStep(initialStepFor(project, busy));
            setTemplatesOpen(false);
            setCastOpen(Boolean(project.cast?.length));
            setOpenPrompts({});
            return;
        }
        // Auto-advance from Step 1 to Step 2 once a freshly drafted script populates shots. They arrive while the draft is
        // still busy, so the count from before it is kept until it's done.
        if (busy) return;
        if (prevShotsLenRef.current === 0 && project.shots.length > 0 && step === 1) {
            setStep(2);
        }
        prevShotsLenRef.current = project.shots.length;
    }, [project, busy, step]);

    useEffect(() => {
        if (!copiedPost) return;
        const timer = setTimeout(() => setCopiedPost(false), 2000);
        return () => clearTimeout(timer);
    }, [copiedPost]);

    const chipClass = (selected: boolean) =>
        `inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors disabled:opacity-60 ${selected ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`;

    const secondsText = (value: number) => formatNumber(i18n.language, value, { style: "unit", unit: "second", unitDisplay: "short" });
    const captionPreset = detectCaptionPreset(project);
    const applyCaptionPreset = (presetId: CaptionPresetId) => {
        const preset = CAPTION_PRESETS[presetId];
        onUpdate((current) => (preset.enabled
            ? { ...current, captionsEnabled: true, captionStyle: { ...preset.style } }
            : { ...current, captionsEnabled: false }));
    };

    const updateShot = (shotId: string, updater: (shot: ShortProjectShot) => ShortProjectShot) => {
        onUpdate((current) => ({
            ...current,
            shots: current.shots.map((shot) => (shot.id === shotId ? recordShotMedia(shot, updater(shot)) : shot)),
        }));
    };

    const moveShot = (index: number, delta: number) => {
        onUpdate((current) => {
            const target = index + delta;
            if (target < 0 || target >= current.shots.length) return current;
            const shots = [...current.shots];
            const [item] = shots.splice(index, 1);
            shots.splice(target, 0, item!);
            return { ...current, shots };
        });
    };

    const removeShot = (shotId: string) => {
        onUpdate((current) => ({
            ...current,
            shots: current.shots.filter((shot) => shot.id !== shotId),
        }));
    };

    const addShot = () => {
        if (project.shots.length >= SERVER_RENDER_LIMITS.clips) return;
        const kind = project.visualSource === "ai-image" ? "image" : "video";
        onUpdate((current) => ({
            ...current,
            shots: [...current.shots, newShortShot(kind, 5)],
        }));
    };

    const handleWriteScript = async () => {
        if (!project.topic.trim() || busy) return;
        const replaced = project.shots.filter((shot) => !isOwnScene(shot)).length;
        if (!replaced) {
            if (await onDraftScript()) setStep(2);
            return;
        }
        onAsk({
            title: t("cloud.shorts.script.redraftTitle"),
            body: [
                t("cloud.shorts.script.redraftBody", { count: replaced }),
                replaced < project.shots.length && t("cloud.shorts.footage.kept"),
            ].filter(Boolean).join(" "),
            actions: [{
                label: t("cloud.shorts.script.redraftButton"),
                run: () => void onDraftScript().then((ok) => { if (ok) setStep(2); }),
            }],
        });
    };

    const problem = scriptProblem(project);
    const hasVisuals = project.shots.some((shot) => Boolean(shot.localAssetId));
    const allVisuals = hasVisuals && project.shots.every((shot) => shot.localAssetId);
    const needsGeneration = !allVisuals || project.shots.some((shot) => needsSpeech(project, shot));
    const { latestRender, chooseSize, filename } = useRenderSelection(project);
    const renderAsset = useAsset(latestRender?.assetId);
    // A new export should replace the draft preview as soon as it is ready.
    const [previewBefore, setPreviewBefore] = useState<string>();
    const showingEdits = allVisuals && latestRender && previewBefore === project.renders[0]?.id;
    const activePhaseIndex = PIPELINE_STEPS.indexOf(progress.phase as (typeof PIPELINE_STEPS)[number]);
    const percent = Math.max(0, Math.min(100, Math.round(progress.progress * 100)));

    const socialCaptionText = () => {
        const titleLine = (project.title || project.topic || t("cloud.shorts.defaultTitle")).trim();
        const lines = project.shots.map((s) => s.caption.trim()).filter(Boolean).slice(0, 3).join(" ");
        return [titleLine, lines, t("cloud.shorts.easy.defaultHashtags")].filter(Boolean).join("\n\n");
    };

    const copySocialCaption = () => {
        void copyText(socialCaptionText()).then((ok) => {
            if (!ok) return;
            setCopiedPost(true);
            toast.success(t("cloud.shorts.easy.copiedCaption"), workbenchMessageOptions.success);
        });
    };

    const postToTikTok = async () => {
        if (!latestRender) return;
        try {
            const outcome = await sendToTikTokDraft(project, latestRender, socialCaptionText());
            if (outcome === "notCopied") return;
            toast.success(
                t(outcome === "shared" ? "cloud.shorts.tiktok.sharedToast" : "cloud.shorts.tiktok.openedToast"),
                workbenchMessageOptions.success,
            );
        } catch (err) {
            toast.error(problemMessage(err, t("common:status.error")), workbenchMessageOptions.error);
        }
    };

    const stepLabels: readonly { id: EasyStep; label: string }[] = [
        { id: 1, label: t("cloud.shorts.easy.step1") },
        { id: 2, label: t("cloud.shorts.easy.step2") },
        { id: 3, label: t("cloud.shorts.easy.step3") },
    ];

    return <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
        <nav ref={steps} aria-label={t("cloud.shorts.easy.stepsLabel")} className="grid grid-cols-3 gap-2">
            {stepLabels.map(({ id, label }) => {
                const active = step === id;
                const completed = (id === 1 && project.shots.length > 0)
                    || (id === 2 && (allVisuals || Boolean(latestRender)))
                    || (id === 3 && Boolean(latestRender));
                return <button key={id} type="button" aria-current={active ? "step" : undefined} onClick={() => setStep(id)}
                    className={`flex min-w-0 flex-col items-center justify-center gap-1 rounded-xl border px-1 py-2.5 text-sm font-medium transition-colors sm:flex-row sm:gap-2 sm:px-3 ${active ? "border-primary bg-primary/10 text-foreground" : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground"}`}>
                    <span className={`flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${active ? "bg-primary text-primary-foreground" : completed ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground"}`}>
                        {completed && !active ? <Check className="size-3" aria-hidden /> : id}
                    </span>
                    <span className="max-w-full text-balance wrap-anywhere">{label}</span>
                </button>;
            })}
        </nav>

        {step === 1 ? <div className="flex flex-col gap-4">
            <Card title={t("cloud.shorts.easy.ideaTitle")} hint={t("cloud.shorts.easy.ideaHint")}>
                {projects.length > 1 ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2">
                    <span className="text-xs text-muted-foreground">{t("cloud.shorts.history.title")}</span>
                    <Select value={project.id} disabled={busy} onValueChange={onSelectProject}>
                        <SelectTrigger className="h-8 w-56 max-w-full text-xs">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {projects.slice(0, 12).map((item) => (
                                <SelectItem key={item.id} value={item.id}>
                                    {item.title || item.topic || t("cloud.shorts.defaultTitle")}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div> : null}

                <Textarea
                    rows={3}
                    disabled={busy}
                    maxLength={SHORT_LIMITS.ideaChars}
                    value={project.topic}
                    placeholder={t("cloud.shorts.home.ideaPlaceholder")}
                    aria-label={t("cloud.shorts.easy.ideaTitle")}
                    onChange={(event) => onUpdate((current) => ({ ...current, topic: event.target.value, scriptMode: "ai" }))}
                    className="min-h-24 text-base"
                />

                <div className="flex flex-wrap items-center gap-1.5">
                    {STARTER_TOPIC_KEYS.map((key) => {
                        const text = t(`cloud.shorts.script.starters.${key}`);
                        return <button key={key} type="button" disabled={busy} onClick={() => onFillTopic(text)}
                            className="min-h-10 rounded-lg border border-border px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50">
                            {text}
                        </button>;
                    })}
                    <SeasonSplitterDialog
                        project={project}
                        busy={busy}
                        onCreated={(firstId) => (onSelectEpisode ? onSelectEpisode(firstId, true) : onSelectProject(firstId))}
                    />
                </div>

                <div className="border-t border-border pt-1">
                    <button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm font-medium" aria-expanded={templatesOpen} onClick={() => setTemplatesOpen(!templatesOpen)}>
                        {t("cloud.shorts.home.templatesLabel")}<ChevronDown className={`size-4 shrink-0 ${templatesOpen ? "rotate-180" : ""}`} aria-hidden />
                    </button>
                    {templatesOpen && <QuickTemplateChips variant="cards" project={project} disabled={busy} onCreated={onSelectProject} />}
                </div>
            </Card>

            <details className="group space-y-4 rounded-xl border border-border bg-card p-4">
                <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3">
                    <span className="text-sm font-semibold">{t("cloud.shorts.easy.lookTitle")}
                        <span className="mt-1 block font-normal text-muted-foreground">{t(`story:aspect.${ASPECT_RATIO_KEYS[project.aspectRatio]}`)} · {secondsText(project.targetSec)} · {isLocale(project.contentLocale) ? t(`cloud.shorts.languages.${project.contentLocale}`) : languageName(project.contentLocale)}</span>
                    </span>
                    <ChevronDown aria-hidden className="size-5 shrink-0 group-open:rotate-180" />
                </summary>
                <p className="text-sm text-muted-foreground">{t("cloud.shorts.easy.lookHint")}</p>
                <div className="grid gap-4 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.settings.aspectLabel")}</span>
                        <div className="flex flex-wrap gap-1.5">
                            {EASY_ASPECTS.map((ratio) => (
                                <button key={ratio} type="button" disabled={busy} aria-pressed={project.aspectRatio === ratio}
                                    onClick={() => onUpdate((current) => ({ ...current, aspectRatio: ratio }))}
                                    className={chipClass(project.aspectRatio === ratio)}>
                                    {t(`story:aspect.${ASPECT_RATIO_KEYS[ratio]}`)}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.script.durationLabel")}</span>
                        <div className="flex flex-wrap gap-1.5">
                            {EASY_DURATIONS.map((sec) => (
                                <button key={sec} type="button" disabled={busy} aria-pressed={project.targetSec === sec}
                                    onClick={() => onUpdate((current) => ({ ...current, targetSec: sec }))}
                                    className={chipClass(project.targetSec === sec)}>
                                    {secondsText(sec)}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.script.languageLabel")}</span>
                        <Select value={project.contentLocale} disabled={busy}
                            onValueChange={(value) => onUpdate((current) => ({ ...current, contentLocale: value }))}>
                            <SelectTrigger className="h-8 text-xs" aria-label={t("cloud.shorts.script.languageLabel")}>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {CONTENT_LOCALES.map((locale) => (
                                    <SelectItem key={locale} value={locale}>{t(`cloud.shorts.languages.${locale}`)}</SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                </div>

                <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.script.styleLabel")}</span>
                    <div className="flex flex-wrap gap-1.5">
                        {EASY_STYLES.map((preset) => (
                            <button key={preset} type="button" disabled={busy} aria-pressed={project.stylePreset === preset}
                                onClick={() => onUpdate((current) => ({ ...current, stylePreset: preset }))}
                                className={chipClass(project.stylePreset === preset)}>
                                {t(`cloud.shorts.styles.${preset}`)}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="grid gap-4 border-t border-border pt-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.voiceover.enableLabel")}</span>
                            <Switch aria-label={t("cloud.shorts.voiceover.enableLabel")} checked={project.voiceoverEnabled} disabled={busy}
                                onCheckedChange={(voiceoverEnabled) => onUpdate((current) => ({ ...current, voiceoverEnabled }))} />
                        </div>
                        {project.voiceoverEnabled ? <Select value={project.voice} disabled={busy}
                            onValueChange={(value) => onUpdate((current) => ({ ...current, voice: value as SpeechVoice }))}>
                            <SelectTrigger className="h-8 text-xs" aria-label={t("cloud.shorts.voiceLabel")}>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {SPEECH_VOICES.map((voice) => (
                                    <SelectItem key={voice} value={voice}>{t(VOICE_KEYS[voice])}</SelectItem>
                                ))}
                            </SelectContent>
                        </Select> : null}
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.easy.captionStyleLabel")}</span>
                        <div className="flex flex-wrap gap-1.5">
                            {CAPTION_PRESET_IDS.map((presetId) => (
                                <button key={presetId} type="button" disabled={busy} aria-pressed={captionPreset === presetId}
                                    onClick={() => applyCaptionPreset(presetId)}
                                    className={chipClass(captionPreset === presetId)}>
                                    {t(`cloud.shorts.easy.caption_${presetId}`)}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>

                <div className="border-t border-border pt-3">
                    <BuiltinBgmPicker
                        compact
                        activeId={builtinBgmId}
                        hasBgm={Boolean(project.bgm)}
                        disabled={busy}
                        onPick={({ assetId, title, volume }) => onUpdate((current) => ({
                            ...current,
                            bgm: { assetId, title, volume, duck: current.bgm?.duck ?? true },
                        }))}
                        onClear={() => onUpdate(({ bgm: _bgm, ...rest }) => rest)}
                    />
                </div>
            </details>

            <div className="flex flex-wrap items-center justify-end gap-2 [&_button]:min-h-11 max-sm:[&_button]:w-full">
                {project.shots.length > 0 ? <Button type="button" variant="outline" disabled={busy} onClick={() => setStep(2)}>
                    {t("cloud.shorts.easy.reviewScript")}
                    <ArrowRight className="size-4" aria-hidden />
                </Button> : null}
                <Button type="button" disabled={busy || !project.topic.trim()} onClick={() => void handleWriteScript()}>
                    {busy && progress.phase === "script"
                        ? <Loader2 className="size-4 animate-spin" aria-hidden />
                        : <Sparkles className="size-4" aria-hidden />}
                    {t(busy && progress.phase === "script" ? "cloud.shorts.easy.writingScript" : "cloud.shorts.easy.writeScript")}
                    {!(busy && progress.phase === "script") ? <ArrowRight className="size-4" aria-hidden /> : null}
                </Button>
            </div>
        </div> : null}

        {step === 2 ? <div className="flex flex-col gap-4">
            <Card title={t("cloud.shorts.shots.title")}>
                <div className="flex flex-wrap items-end justify-between gap-3">
                    <label className="flex min-w-0 flex-1 basis-56 flex-col gap-1 text-sm">
                        <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.shots.videoTitleLabel")}</span>
                        <Input
                            disabled={busy}
                            maxLength={120}
                            value={project.title}
                            placeholder={t("cloud.shorts.shots.videoTitlePlaceholder")}
                            onChange={(event) => onUpdate((current) => ({ ...current, title: event.target.value }))}
                        />
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-muted-foreground">
                            {t("cloud.shorts.script.splitSummary", {
                                count: project.shots.length,
                                duration: secondsText(plannedSeconds(project)),
                            })}
                        </span>
                        {project.shots.length > 0 ? (
                            <HookVariantsDialog project={project} busy={busy} onUpdate={onUpdate} onCreatedVariant={onSelectProject} />
                        ) : null}
                        {project.topic.trim() ? <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleWriteScript()}>
                            <RefreshCw className="size-3.5" aria-hidden />
                            {t("cloud.shorts.script.redraftButton")}
                        </Button> : null}
                    </div>
                </div>
            </Card>

            {project.visualSource !== "library" ? <div className="rounded-xl border border-border bg-card">
                <button type="button" onClick={() => setCastOpen((open) => !open)}
                    className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-sm font-medium hover:bg-accent/40">
                    <span className="flex items-center gap-2">
                        <Users className="size-4 text-muted-foreground" aria-hidden />
                        {t("cloud.shorts.easy.castToggle")}
                        {project.cast?.length ? <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{project.cast.length}</span> : null}
                    </span>
                    {castOpen ? <ChevronDown className="size-4 text-muted-foreground" aria-hidden /> : <ChevronRight className="size-4 text-muted-foreground" aria-hidden />}
                </button>
                {castOpen ? <div className="border-t border-border p-4">
                    <ShortCast key={project.id} project={project} busy={busy} onUpdate={onUpdate} onAsk={onAsk} />
                </div> : null}
            </div> : null}

            <RetentionCoach project={project} busy={busy} onUpdate={onUpdate} />

            {project.shots.length > 0 ? <div>
                <AddFootageButton project={project} busy={busy} onUpdate={onUpdate} at="start" />
            </div> : null}

            {!project.shots.length ? <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
                <p>{t("cloud.shorts.easy.noScenes")}</p>
                <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => setStep(1)}>
                        <ArrowLeft className="size-4" aria-hidden />
                        {t("cloud.shorts.easy.backToIdea")}
                    </Button>
                    <Button type="button" size="sm" disabled={busy} onClick={addShot}>
                        <Plus className="size-4" aria-hidden />
                        {t("cloud.shorts.easy.addScene")}
                    </Button>
                    <AddFootageButton project={project} busy={busy} onUpdate={onUpdate} at="end" />
                </div>
            </div> : <ul className="flex flex-col gap-3">
                {project.shots.map((shot, index) => {
                    const durations = [...new Set<number>([...SHOT_DURATIONS, shot.durationSec])].sort((a, b) => a - b);
                    const visualRunning = busy && shot.visualStatus === "running";
                    const footage = ownFootage(shot);
                    const promptOpen = openPrompts[shot.id] ?? !shot.prompt.trim();
                    return <li key={shot.id} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <span className="inline-flex items-center rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold">
                                    {t("cloud.shorts.easy.sceneNumber", { number: index + 1 })}
                                </span>
                                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${visualRunning || footage ? "bg-primary/10 text-primary" : shot.localAssetId ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-muted/70 text-muted-foreground"}`}>
                                    {visualRunning ? t("cloud.shorts.easy.sceneRunning") : footage ? t("cloud.shorts.footage.badge") : shot.localAssetId ? t("cloud.shorts.easy.sceneReady") : t("cloud.shorts.easy.sceneDraft")}
                                </span>
                            </div>
                            <div className="flex items-center gap-1">
                                {footage ? <span className="px-2 text-xs tabular-nums text-muted-foreground">{secondsText(shotSeconds(shot))}</span> : <Select value={String(shot.durationSec)} disabled={busy}
                                    onValueChange={(val) => updateShot(shot.id, (current) => ({ ...current, durationSec: Number(val) }))}>
                                    <SelectTrigger className="h-7 w-18 px-2 text-xs" aria-label={t("cloud.shorts.shots.lengthLabel")}>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {durations.map((sec) => <SelectItem key={sec} value={String(sec)}>{secondsText(sec)}</SelectItem>)}
                                    </SelectContent>
                                </Select>}
                                <Button type="button" size="icon-sm" variant="ghost" disabled={busy || index === 0}
                                    aria-label={t("cloud.shorts.shots.moveUp")} onClick={() => moveShot(index, -1)}>
                                    <ArrowUp className="size-3.5" aria-hidden />
                                </Button>
                                <Button type="button" size="icon-sm" variant="ghost" disabled={busy || index === project.shots.length - 1}
                                    aria-label={t("cloud.shorts.shots.moveDown")} onClick={() => moveShot(index, 1)}>
                                    <ArrowDown className="size-3.5" aria-hidden />
                                </Button>
                                <Button type="button" size="icon-sm" variant="ghost" disabled={busy || Boolean(shot.approvedFrame)}
                                    aria-label={t("cloud.shorts.shots.remove")} onClick={() => removeShot(shot.id)}>
                                    <Trash2 className="size-3.5" aria-hidden />
                                </Button>
                            </div>
                        </div>

                        <div className="flex items-start gap-3">
                            <ShotThumb shot={shot} aspect={project.aspectRatio} running={visualRunning} />
                            <div className="flex min-w-0 flex-1 flex-col gap-2">
                                <label className="flex flex-col gap-1">
                                    <span className="flex justify-between gap-2 text-xs font-medium text-muted-foreground">
                                        {t(footage?.sound ? "cloud.shorts.footage.subtitleLabel" : "cloud.shorts.easy.spokenLineLabel")}
                                        <span className="font-normal tabular-nums" aria-hidden>
                                            {formatNumber(i18n.language, shot.caption.length)}/{formatNumber(i18n.language, SHORT_LIMITS.captionChars)}
                                        </span>
                                    </span>
                                    <Textarea
                                        rows={2}
                                        disabled={busy}
                                        maxLength={SHORT_LIMITS.captionChars}
                                        value={shot.caption}
                                        placeholder={t(footage?.sound ? "cloud.shorts.footage.subtitlePlaceholder" : "cloud.shorts.shots.captionPlaceholder")}
                                        onChange={(event) => updateShot(shot.id, (current) => ({ ...current, caption: event.target.value.replace(/\n/g, " ") }))}
                                        className="min-h-12 text-sm"
                                    />
                                </label>

                                <KeepSoundSwitch shot={shot} busy={busy} onChange={(updater) => updateShot(shot.id, updater)} />

                                {voiceReads(project, shot) && Boolean(shot.caption.trim()) && (project.cast?.some((item) => item.voiceProfile) || Boolean(shot.voiceProfile)) ? (
                                    <div className="flex items-center gap-2">
                                        <span className="shrink-0 text-xs text-muted-foreground">{t("cloud.shorts.voiceProfiles.speaker")}</span>
                                        <VoiceProfileSelect cast={project.cast} value={shot.voiceProfile} speakerId={shot.speakerId} disabled={busy}
                                            onChange={(voiceProfile, speakerId) => updateShot(shot.id, (current) => ({ ...current, voiceProfile, speakerId }))} />
                                    </div>
                                ) : null}

                                {(!footage && shot.visualKind === "video" && (Boolean(shot.caption.trim()) || (index > 0 && !shot.approvedFrame))) ? (
                                    <div className="flex flex-wrap items-center gap-2">
                                        {Boolean(shot.caption.trim()) ? <>
                                            <button
                                                type="button"
                                                disabled={busy}
                                                aria-pressed={Boolean(shot.speaking)}
                                                onClick={() => updateShot(shot.id, (current) => ({ ...current, speaking: !current.speaking }))}
                                                className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors disabled:opacity-60 ${shot.speaking ? "border-primary bg-primary/15 font-medium text-primary" : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"}`}
                                            >
                                                <AudioLines className="size-3.5" aria-hidden />
                                                {t("cloud.shorts.lipSync.toggle")}
                                            </button>
                                            {shot.speaking ? <span className="text-[11px] text-muted-foreground">{t("cloud.shorts.lipSync.activeHint")}</span> : null}
                                        </> : null}
                                        {index > 0 && !shot.approvedFrame ? <>
                                            <button
                                                type="button"
                                                disabled={busy}
                                                aria-pressed={Boolean(shot.continueFromPrev)}
                                                onClick={() => updateShot(shot.id, (current) => ({
                                                    ...current,
                                                    continueFromPrev: !current.continueFromPrev,
                                                    ...(!current.continueFromPrev ? { crossfade: false } : {}),
                                                }))}
                                                className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors disabled:opacity-60 ${shot.continueFromPrev ? "border-primary bg-primary/15 font-medium text-primary" : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"}`}
                                            >
                                                <Link2 className="size-3.5" aria-hidden />
                                                {t("cloud.shorts.continuity.toggle")}
                                            </button>
                                            {shot.continueFromPrev ? <span className="text-[11px] text-muted-foreground">{t("cloud.shorts.continuity.activeHint")}</span> : null}
                                        </> : null}
                                    </div>
                                ) : null}

                                {shot.visualKind === "video" && shot.localAssetId ? (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <ClipTools project={project} shot={shot} busy={busy} />
                                    </div>
                                ) : null}

                                {footage ? null : <div>
                                    <button type="button" onClick={() => setOpenPrompts((prev) => ({ ...prev, [shot.id]: !promptOpen }))}
                                        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                                        {promptOpen ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronRight className="size-3.5" aria-hidden />}
                                        {t("cloud.shorts.easy.customizeVisual")}
                                    </button>
                                    {promptOpen ? <Textarea
                                        rows={2}
                                        disabled={busy}
                                        value={shot.prompt}
                                        placeholder={t("cloud.shorts.shots.promptPlaceholder")}
                                        onChange={(event) => updateShot(shot.id, (current) => ({ ...current, prompt: event.target.value }))}
                                        className="mt-1.5 min-h-14 text-xs"
                                    /> : null}
                                </div>}
                            </div>
                        </div>
                    </li>;
                })}
            </ul>}

            {project.shots.length > 0 && project.shots.length < SERVER_RENDER_LIMITS.clips ? <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={addShot}>
                    <Plus className="size-4" aria-hidden />
                    {t("cloud.shorts.easy.addScene")}
                </Button>
                <AddFootageButton project={project} busy={busy} onUpdate={onUpdate} at="end" />
            </div> : null}

            <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background/95 p-3 shadow-lg backdrop-blur">
                {allVisuals ? <div className="flex flex-wrap items-center gap-2">
                    <TimelineDialog project={project} busy={busy} onUpdate={onUpdate} />
                    <Button type="button" className="min-h-10" onClick={() => { setPreviewBefore(project.renders[0]?.id); setStep(3); }}>
                        <Play className="size-4" aria-hidden />{t("cloud.shorts.easy.previewExport")}
                    </Button>
                </div> : <Button type="button" variant="ghost" size="sm" onClick={() => setStep(1)}>
                    <ArrowLeft className="size-3.5" aria-hidden />
                    {t("cloud.shorts.easy.backToIdea")}
                </Button>}
                {needsGeneration && <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {problem && <span className="text-destructive">{scriptProblemMessage(problem)}</span>}
                    {!ownKey && <span role="status">
                        {checkingPrice ? t("common:status.loading") : estimate
                            ? t("cloud.shorts.estimatedCost", { credits: t("common:credits.amount", { count: estimate.total }) })
                            : t("cloud.shorts.board.unpriced")}
                    </span>}
                    {shortOfCredits && <Button type="button" size="sm" variant="outline" onClick={() => openBuyCredits("buy")}>
                        {t("common:credits.buyAction")}
                    </Button>}
                    <Button type="button" variant={allVisuals ? "outline" : "default"} className="min-h-10" disabled={busy || checkingPrice || Boolean(problem) || shortOfCredits} onClick={() => {
                        setStep(3);
                        onRunFull();
                    }}>
                        <Sparkles className="size-4" aria-hidden />
                        {t(allVisuals ? "cloud.shorts.easy.generateVoice" : "cloud.shorts.easy.generateVideo")}
                    </Button>
                </div>}
            </div>
        </div> : null}

        {step === 3 ? <div className="flex flex-col gap-4">
            {(busy || progress.phase === "failed" || progress.phase === "canceled") ? <Card title={t("cloud.shorts.easy.progressTitle")}>
                <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {PIPELINE_STEPS.map((stage, index) => {
                        const skipped = stage === "voiceover" && !project.voiceoverEnabled;
                        const done = progress.phase === "done"
                            || (stage === "script" && project.shots.length > 0 && progress.phase !== "script")
                            || (stage === "visuals" && hasVisuals && activePhaseIndex > 1)
                            || (stage === "voiceover" && project.voiceoverEnabled && activePhaseIndex > 2);
                        const active = busy && progress.phase === stage;
                        return <li key={stage} className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs ${active ? "border-primary bg-primary/10 font-medium" : "border-border"}`}>
                            {active ? <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
                                : done ? <CheckCircle2 className="size-3.5 shrink-0 text-primary" aria-hidden />
                                    : <span className="flex size-3.5 shrink-0 items-center justify-center rounded-full border border-muted-foreground/40 text-[10px] text-muted-foreground">{index + 1}</span>}
                            <span className="truncate">{skipped ? t("cloud.shorts.steps.voiceoverSkipped") : t(`cloud.shorts.easy.stage_${stage}`)}</span>
                        </li>;
                    })}
                </ol>

                {busy ? <div className="flex flex-col gap-1.5 rounded-lg bg-muted/60 p-3">
                    <span className="text-xs font-medium">{progress.stepLabel}</span>
                    <div role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}
                        className="h-2 w-full overflow-hidden rounded-full bg-muted">
                        <div className="h-full bg-primary transition-[width] duration-200" style={{ width: `${percent}%` }} />
                    </div>
                </div> : null}

                {progress.phase === "failed" && progress.error ? <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                    <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>{progress.error}</span>
                </div> : null}
                {progress.phase === "canceled" ? <p className="text-xs text-muted-foreground">{t("cloud.shorts.preview.canceled")}</p> : null}
            </Card> : null}

            <Card title={t(latestRender && !showingEdits ? "cloud.shorts.preview.lastExport" : "cloud.shorts.preview.outputTitle")}>
                {latestRender && allVisuals && !busy && <Button type="button" className="min-h-10 self-center" variant="outline"
                    onClick={() => setPreviewBefore(showingEdits ? undefined : project.renders[0]?.id)}>
                    {t(showingEdits ? "cloud.shorts.preview.showExport" : "cloud.shorts.preview.showEdits")}
                </Button>}
                {latestRender && !showingEdits ? <div className="flex flex-col items-center gap-4">
                    {chooseSize}
                    <div className="overflow-hidden rounded-2xl border border-border bg-black/90 p-1 shadow-md">
                        <div className="relative inline-block max-w-full overflow-hidden rounded-xl">
                            <AssetVideo
                                key={latestRender.id}
                                assetId={latestRender.assetId}
                                aspect={latestRender.aspectRatio}
                                label={project.title || project.topic || t("cloud.shorts.defaultTitle")}
                                className="max-h-[30rem] w-auto max-w-full"
                            />
                            {showSafeZone && latestRender.aspectRatio === "9:16" ? <SafeZoneOverlay /> : null}
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
                        <span>{latestRender.aspectRatio} · {latestRender.resolution} · {formatDuration(latestRender.durationSec)}</span>
                        {latestRender.aspectRatio === "9:16" ? (
                            <SafeZoneToggleButton active={showSafeZone} onToggle={() => setShowSafeZone((value) => !value)} />
                        ) : null}
                    </div>

                    <div className="flex w-full flex-col items-center gap-3 border-t border-border pt-4">
                        <BrandingControls compact project={project} busy={busy} onUpdate={onUpdate} />

                        <div className="flex flex-wrap items-center justify-center gap-2">
                            <span className="text-xs text-muted-foreground">{t("cloud.shorts.easy.captionStyleLabel")}:</span>
                            {CAPTION_PRESET_IDS.map((presetId) => (
                                <button key={presetId} type="button" disabled={busy} aria-pressed={captionPreset === presetId}
                                    onClick={() => applyCaptionPreset(presetId)}
                                    className={chipClass(captionPreset === presetId)}>
                                    {t(`cloud.shorts.easy.caption_${presetId}`)}
                                </button>
                            ))}
                            <ExportFormatsDialog project={project} busy={busy} hasVisuals={hasVisuals} onExport={onExportAspects} />
                        </div>

                        <div className="flex flex-wrap items-center justify-center gap-2">
                            {renderAsset ? <a
                                href={renderAsset.url}
                                download={filename}
                                className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">
                                <Download className="size-4" aria-hidden />
                                {t("cloud.shorts.easy.downloadMp4")}
                            </a> : null}
                            <CoverDialog project={project} busy={busy} />
                            <Button type="button" variant="outline" onClick={copySocialCaption}>
                                {copiedPost ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
                                {t("cloud.shorts.easy.copySocialCaption")}
                            </Button>
                            <Button type="button" variant="secondary" disabled={busy} onClick={() => void postToTikTok()}>
                                <ExternalLink className="size-4" aria-hidden />
                                {t("cloud.shorts.tiktok.postButton")}
                            </Button>
                        </div>
                    </div>
                </div> : allVisuals && !busy ? <div className="mx-auto flex w-full max-w-lg flex-col gap-4">
                    <StoryboardPreview project={project} />
                    <div className="flex flex-wrap items-center justify-center gap-2">
                        <Button type="button" variant="outline" className="min-h-11" onClick={() => setStep(2)}>
                            <ArrowLeft className="size-4" aria-hidden />{t("cloud.shorts.easy.backToScript")}
                        </Button>
                        <ExportFormatsDialog project={project} busy={busy} hasVisuals={hasVisuals} onExport={onExportAspects} />
                    </div>
                </div> : <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                    <Film className="size-8 opacity-50" aria-hidden />
                    <p>{t("cloud.shorts.preview.empty")}</p>
                    {!busy && project.shots.length > 0 ? <Button type="button" onClick={() => setStep(2)}>
                        <ArrowLeft className="size-4" aria-hidden />
                        {t("cloud.shorts.easy.backToScript")}
                    </Button> : !busy ? <Button type="button" variant="outline" onClick={() => setStep(1)}>
                        <ArrowLeft className="size-4" aria-hidden />
                        {t("cloud.shorts.easy.backToIdea")}
                    </Button> : null}
                </div>}
            </Card>

            <div className="flex flex-wrap items-center justify-between gap-2">
                {latestRender && !showingEdits && <Button type="button" variant="ghost" size="sm" onClick={() => setStep(2)}>
                    <ArrowLeft className="size-3.5" aria-hidden />
                    {t("cloud.shorts.easy.backToScript")}
                </Button>}
                <div className="flex flex-wrap items-center gap-2">
                    {!ownKey && onSyncCloud ? <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onSyncCloud}>
                        {syncingCloud ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <CloudUpload className="size-3.5" aria-hidden />}
                        {t(syncingCloud ? "cloud.cloudSync.syncing" : "cloud.cloudSync.syncToCloud")}
                    </Button> : null}
                    {!ownKey ? <Button type="button" variant="outline" size="sm" onClick={() => openAgentsDialog()}>
                        <Bot className="size-3.5" aria-hidden />
                        {t("cloud.shorts.easy.useWithAgent")}
                    </Button> : null}
                    <Button type="button" variant="outline" size="sm" onClick={onSwitchToPro}>
                        <SlidersHorizontal className="size-3.5" aria-hidden />
                        {t("cloud.shorts.easy.openProStudio")}
                    </Button>
                    <NextEpisodeButton
                        project={project}
                        projects={projects}
                        busy={busy}
                        onCreated={(createdId, autodraft) => (onSelectEpisode ? onSelectEpisode(createdId, autodraft) : onSelectProject(createdId))}
                    />
                    {onDubbed && project.shots.length > 0 ? <DubbingDialog key={`dub:${project.id}`} project={project} busy={busy} onDubbed={onDubbed} /> : null}
                    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onNew}>
                        <Plus className="size-3.5" aria-hidden />
                        {t("cloud.shorts.easy.newVideo")}
                    </Button>
                </div>
            </div>
        </div> : null}
    </div>;
}
