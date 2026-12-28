import {
    ASPECT_RATIO_KEYS, SERVER_RENDER_LIMITS, SHORT_LIMITS, SHORT_TARGETS_SEC, type AspectRatio, type StillMotion,
} from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import type { CanvasAssetInput } from "@infinite-canvas/plugin-sdk";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { AssetPickerModal } from "@workbench/components/canvas/asset-picker-modal";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import {
    ArrowDown, ArrowUp, AudioLines, Clapperboard, FolderOpen, ImageIcon, Images, Link2, Loader2, Lock, Mic, PenLine, Play, Plus, RefreshCw,
    PanelsTopLeft, RotateCcw, Scissors, Sparkles, Trash2, Unlock, Upload, Video,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAsset } from "../../stories/api";
import { Card } from "../../stories/cards";
import { fileDurationSec } from "../../stories/local-store";
import { AssetAudio, Frame } from "../../stories/media";
import { useCredits } from "../../credits";
import { openBuyCredits } from "../../billing";
import { isOwnScene, keepOwnScenes, ownFootage, voiceReads, withFootage } from "../footage";
import { cloudShortModels, isShortsOwnKey, problemMessage, resolvePickedAsset, saveUploadedShortAsset, visualCredits, type VisualAction } from "../pipeline";
import { SHOT_DURATIONS, projectShots, scriptProblem, shotVoiceId, splitScript } from "../script";
import { newShortShot, type ScriptMode, type ShortProject, type ShortProjectShot, type StylePresetId } from "../store";
import type { Question } from "./ask-dialog";
import { StoryboardPreview } from "./storyboard-preview";
import { TimelineEditor } from "./timeline-editor";
import { ClipTools } from "./clip-tools";
import { SelectiveEdit } from "./selective-edit";
import { ShortCast, ShotCast } from "./short-cast";
import { VoiceProfileSelect } from "./voice-profiles";
import { MentionTextarea } from "./mention-textarea";
import { recordShotMedia, selectTake } from "../shot-takes";
import { ShotHistory } from "./shot-history";
import { AiDirector } from "./ai-director";
import { DubbingDialog } from "./dubbing-dialog";
import { HookVariantsDialog } from "./hook-variants";
import { AddFootageButton, KeepSoundSwitch } from "./own-footage";
import { RetentionCoach } from "./retention-coach";
import { CONTENT_LOCALES } from "../dubbing";

const STYLE_PRESETS: readonly StylePresetId[] = ["cinematic", "energetic", "documentary", "minimal", "anime", "custom"];
const SCRIPT_MODES: readonly { mode: ScriptMode; icon: typeof Sparkles }[] = [{ mode: "ai", icon: Sparkles }, { mode: "manual", icon: PenLine }];
const STARTER_TOPIC_KEYS = ["morningCoffee", "nightCity", "productivity", "cosmos"] as const;

type ScriptPanelProps = {
    project: ShortProject;
    busy: boolean;
    onUpdate: (updater: (current: ShortProject) => ShortProject) => void;
    onAsk: (question: Question) => void;
    onFillTopic: (text: string) => void;
    onDraftScript: () => void;
    onGenerateVisual: (shots: ShortProjectShot[], action: VisualAction, lines?: ShortProjectShot[]) => void;
    onGenerateVoice: (shotId: string) => void;
    onDubbed: (projectId: string, voiceShotIds: string[]) => void;
};

export function ShotThumb({ shot, aspect, running }: { shot: ShortProjectShot; aspect: AspectRatio; running: boolean }) {
    const { t } = useTranslation("workbench");
    const asset = useAsset(shot.localAssetId);
    if (running) {
        return <Frame aspect={aspect} className="w-24 shrink-0">
            <Loader2 className="size-5 animate-spin" aria-hidden />
        </Frame>;
    }
    if (asset && (asset.kind === "image" || asset.kind === "video")) {
        const label = shot.prompt || shot.caption || t("cloud.shorts.shots.title");
        return <Dialog>
            <DialogTrigger className="w-24 shrink-0 rounded-md hover:ring-2 hover:ring-primary" aria-label={label}>
                <Frame aspect={aspect}>
                    {asset.thumbnailUrl || asset.kind === "image"
                        ? <img src={asset.thumbnailUrl ?? asset.url} alt="" draggable={false} className="size-full object-cover" />
                        : <video src={`${asset.url}#t=0.1`} muted playsInline preload="metadata" className="size-full object-cover" />}
                </Frame>
            </DialogTrigger>
            <DialogContent className="workbench-dialog sm:max-w-3xl" aria-describedby={undefined}>
                <DialogTitle className="line-clamp-2 pr-6 text-sm">{label}</DialogTitle>
                {asset.kind === "image" ? <img src={asset.url} alt={label} className="max-h-[70dvh] w-full object-contain" />
                    : <video src={asset.url} controls playsInline className="max-h-[70dvh] w-full" />}
            </DialogContent>
        </Dialog>;
    }
    return <Frame aspect={aspect} className="w-24 shrink-0">
        {shot.visualKind === "image" ? <ImageIcon className="size-5" aria-hidden /> : <Video className="size-5" aria-hidden />}
    </Frame>;
}

/** Lets the page bring the field into view when a suggestion fills it. */
export const TOPIC_FIELD_ID = "shorts-topic";

export function ScriptPanel({
    project,
    busy,
    onUpdate,
    onAsk,
    onFillTopic,
    onDraftScript,
    onGenerateVisual,
    onGenerateVoice,
    onDubbed,
}: ScriptPanelProps) {
    const { t, i18n } = useTranslation(["workbench", "common", "story", "errors"]);
    const [pickerShotId, setPickerShotId] = useState<string | null>(null);
    const uploadTargetRef = useRef<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const manual = project.scriptMode === "manual";
    const split = useMemo(() => splitScript(manual ? project.scriptText ?? "" : ""), [manual, project.scriptText]);
    const credits = useCredits();
    const models = isShortsOwnKey() ? null : cloudShortModels(project);
    const missing = project.shots.filter((shot) => !shot.localAssetId);
    const approved = project.shots.filter((shot) => shot.approvedFrame && shot.visualKind === "image");
    const canAnimate = !models || Boolean(models.animation);

    const price = (shots: ShortProjectShot[], action: VisualAction) => {
        if (!models) return null;
        let total = 0;
        for (const shot of shots) {
            const cost = visualCredits(project, shot, action, models);
            if (cost === null) return null;
            total += cost;
        }
        return total;
    };
    const priceText = (total: number | null) => total === null
        ? t(models ? "cloud.shorts.board.unpriced" : "cloud.shorts.board.channelCost")
        : t("cloud.shorts.estimatedCost", { credits: t("common:credits.amount", { count: total }) });

    const review = (shots: ShortProjectShot[], action: "still" | "animate") => {
        const label = t(action === "still" ? "cloud.shorts.board.fill" : "cloud.shorts.board.animate");
        const cost = price(shots, action);
        const model = action === "still" ? models?.image : models?.animation;
        if (models && !model) {
            toast.warning(t("errors:MODEL_UNAVAILABLE"), workbenchMessageOptions.warning);
            return;
        }
        const insufficient = credits && cost !== null && cost > credits.available;
        onAsk({
            title: label,
            body: [
                t("cloud.shorts.board.selection", { number: shots.length }),
                model?.displayName,
                priceText(cost),
                insufficient && t("errors:INSUFFICIENT_CREDITS"),
            ].filter(Boolean).join(" · "),
            actions: [insufficient ? { label: t("common:credits.buyAction"), run: () => openBuyCredits("buy") }
                : { label, run: () => onGenerateVisual(shots, action) }],
        });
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

    const applySplit = (keep: boolean) => onUpdate((current) => ({
        ...current,
        // Named after its first line when nothing else says what it is, so the list of shorts can be told apart.
        title: current.title || split.title || (current.topic.trim() ? "" : split.shots[0]!.caption.slice(0, 60)),
        shots: keep ? [...current.shots, ...projectShots(current, split.shots)] : keepOwnScenes(current.shots, projectShots(current, split.shots)),
    }));

    // The user's own scenes stay when the script is replaced.
    const replaced = project.shots.filter((shot) => !isOwnScene(shot)).length;
    const keptNote = replaced < project.shots.length && t("cloud.shorts.footage.kept");

    const handleSplit = () => {
        if (!replaced) return applySplit(false);
        const fits = project.shots.length + split.shots.length <= SERVER_RENDER_LIMITS.clips;
        onAsk({
            title: t("cloud.shorts.script.replaceTitle"),
            body: [t("cloud.shorts.script.replaceBody", { count: replaced }), keptNote].filter(Boolean).join(" "),
            actions: [
                ...(fits ? [{ label: t("cloud.shorts.script.appendAction"), secondary: true, run: () => applySplit(true) }] : []),
                { label: t("cloud.shorts.script.replaceAction"), run: () => applySplit(false) },
            ],
        });
    };

    const handleDraft = () => {
        if (!replaced) return onDraftScript();
        onAsk({
            title: t("cloud.shorts.script.redraftTitle"),
            body: [t("cloud.shorts.script.redraftBody", { count: replaced }), keptNote].filter(Boolean).join(" "),
            actions: [{ label: t("cloud.shorts.script.redraftButton"), run: onDraftScript }],
        });
    };

    const putInShot = (shotId: string, assetId: string, visualKind: "image" | "video", durationSec?: number) => updateShot(shotId, (shot) => (
        visualKind === "video" ? withFootage(project, shot, { assetId, durationSec }) : {
            ...shot, localAssetId: assetId, serverAssetId: undefined, visualKind, visualStatus: "done", visualError: undefined,
        }
    ));

    const handlePickedAsset = async (payload: CanvasAssetInput): Promise<boolean> => {
        if (!pickerShotId) return true;
        if (payload.kind !== "image" && payload.kind !== "video") {
            toast.warning(t("cloud.shorts.errors.pickVisualOnly"), workbenchMessageOptions.warning);
            return false;
        }
        const asset = resolvePickedAsset(payload);
        if (!asset) {
            toast.warning(t("cloud.shorts.errors.assetUnavailable"), workbenchMessageOptions.warning);
            return false;
        }
        putInShot(pickerShotId, asset.id, asset.kind === "image" ? "image" : "video", fileDurationSec(asset));
        return true;
    };

    const handleUploadFile = async (file: File) => {
        const shotId = uploadTargetRef.current;
        uploadTargetRef.current = null;
        if (!shotId) return;
        try {
            const saved = await saveUploadedShortAsset(file, ["image", "video"]);
            putInShot(shotId, saved.assetId, saved.kind === "image" ? "image" : "video", saved.durationSec);
        } catch (error) {
            toast.error(problemMessage(error, t("common:status.error")), workbenchMessageOptions.error);
        }
    };

    const secondsText = (value: number) => formatNumber(i18n.language, value, { style: "unit", unit: "second", unitDisplay: "short" });

    return <div className="flex flex-col gap-4">
        <Card title={t("cloud.shorts.script.cardTitle")} hint={t(manual ? "cloud.shorts.script.manualHint" : "cloud.shorts.script.cardHint")}>
            <div role="group" aria-label={t("cloud.shorts.script.modeLabel")} className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
                {SCRIPT_MODES.map(({ mode, icon: Icon }) => {
                    const active = (mode === "manual") === manual;
                    return <button key={mode} type="button" disabled={busy} aria-pressed={active}
                        onClick={() => onUpdate((current) => ({ ...current, scriptMode: mode }))}
                        className={`inline-flex min-h-8 items-center justify-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-colors disabled:opacity-60 ${active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
                        <Icon className="size-3.5 shrink-0" aria-hidden />
                        {t(`cloud.shorts.script.mode_${mode}`)}
                    </button>;
                })}
            </div>

            <label className="flex flex-col gap-1.5 text-sm">
                <span className="text-xs font-medium text-muted-foreground">{t(manual ? "cloud.shorts.script.topicOptionalLabel" : "cloud.shorts.script.topicLabel")}</span>
                <Textarea
                    id={TOPIC_FIELD_ID}
                    rows={manual ? 1 : 3}
                    disabled={busy}
                    maxLength={SHORT_LIMITS.ideaChars}
                    value={project.topic}
                    placeholder={t("cloud.shorts.script.topicPlaceholder")}
                    onChange={(event) => onUpdate((current) => ({ ...current, topic: event.target.value }))}
                    className={manual ? "min-h-9 scroll-mt-16" : "scroll-mt-16"}
                />
            </label>

            {manual ? <div className="flex flex-col gap-1.5">
                <MentionTextarea manual value={project.scriptText ?? ""} disabled={busy}
                    cast={project.visualSource === "library" ? undefined : project.cast ?? []}
                    onChange={(scriptText) => onUpdate((current) => ({ ...current, scriptText }))} />
                <p className="text-xs text-muted-foreground">{t("cloud.shorts.script.manualRules")}</p>
            </div> : <div className="flex flex-wrap gap-1.5">
                {STARTER_TOPIC_KEYS.map((key) => {
                    const text = t(`cloud.shorts.script.starters.${key}`);
                    return <button key={key} type="button" disabled={busy}
                        onClick={() => onFillTopic(text)}
                        className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50">
                        {text}
                    </button>;
                })}
            </div>}

            <div className="grid gap-3 sm:grid-cols-2">
                {manual ? null : <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.script.durationLabel")}</span>
                    <div className="flex flex-wrap gap-1.5">
                        {SHORT_TARGETS_SEC.map((sec) => <button key={sec} type="button" disabled={busy}
                            aria-pressed={project.targetSec === sec}
                            onClick={() => onUpdate((current) => ({ ...current, targetSec: sec }))}
                            className={`inline-flex h-8 items-center rounded-full border px-3 text-xs transition-colors disabled:opacity-60 ${project.targetSec === sec ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`}>
                            {secondsText(sec)}
                        </button>)}
                    </div>
                </div>}

                <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.script.languageLabel")}</span>
                    <Select value={project.contentLocale} disabled={busy}
                        onValueChange={(value) => onUpdate((current) => ({ ...current, contentLocale: value }))}>
                        <SelectTrigger className="h-8 text-xs">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {CONTENT_LOCALES.map((locale) => <SelectItem key={locale} value={locale}>
                                {t(`cloud.shorts.languages.${locale}`)}
                            </SelectItem>)}
                        </SelectContent>
                    </Select>
                </div>
            </div>

            <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.script.styleLabel")}</span>
                <div className="flex flex-wrap gap-1.5">
                    {STYLE_PRESETS.map((preset) => <button key={preset} type="button" disabled={busy}
                        aria-pressed={project.stylePreset === preset}
                        onClick={() => onUpdate((current) => ({ ...current, stylePreset: preset }))}
                        className={`inline-flex h-8 items-center rounded-full border px-3 text-xs transition-colors disabled:opacity-60 ${project.stylePreset === preset ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`}>
                        {t(`cloud.shorts.styles.${preset}`)}
                    </button>)}
                </div>
                {project.stylePreset === "custom" ? <Input
                    disabled={busy}
                    maxLength={200}
                    value={project.customStyle}
                    placeholder={t("cloud.shorts.script.customStylePlaceholder")}
                    onChange={(event) => onUpdate((current) => ({ ...current, customStyle: event.target.value }))}
                /> : null}
                {manual ? <p className="text-xs text-muted-foreground">{t("cloud.shorts.script.styleManualHint")}</p> : null}
            </div>

            {manual ? <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className={`text-xs ${split.shots.length > SERVER_RENDER_LIMITS.clips ? "text-destructive" : "text-muted-foreground"}`} aria-live="polite">
                    {split.shots.length > SERVER_RENDER_LIMITS.clips
                        ? t("cloud.shorts.script.tooManyShots", { count: split.shots.length, max: SERVER_RENDER_LIMITS.clips })
                        : split.shots.length ? t("cloud.shorts.script.splitSummary", {
                            count: split.shots.length,
                            duration: secondsText(split.shots.reduce((sum, shot) => sum + shot.durationSec, 0)),
                        }) : null}
                </span>
                <span className="flex flex-wrap items-center gap-2">
                    {project.shots.length ? null : <Button type="button" variant="outline" size="sm" disabled={busy} onClick={addShot}>
                        <Plus className="size-4" aria-hidden />
                        {t("cloud.shorts.script.blankButton")}
                    </Button>}
                    <Button type="button" size="sm" disabled={busy || !split.shots.length || split.shots.length > SERVER_RENDER_LIMITS.clips} onClick={handleSplit}>
                        <Scissors className="size-4" aria-hidden />
                        {t("cloud.shorts.script.splitButton")}
                    </Button>
                </span>
            </div> : <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-xs text-muted-foreground">
                    {t(`story:aspect.${ASPECT_RATIO_KEYS[project.aspectRatio]}`)} · {project.resolution}
                </span>
                <Button type="button" variant="secondary" size="sm" disabled={busy || !project.topic.trim()} onClick={handleDraft}>
                    <Sparkles className="size-4" aria-hidden />
                    {t(project.shots.length ? "cloud.shorts.script.redraftButton" : "cloud.shorts.script.draftButton")}
                </Button>
            </div>}
        </Card>

        {project.visualSource !== "library" && <ShortCast key={project.id} project={project} busy={busy} onUpdate={onUpdate} onAsk={onAsk} />}

        <Card title={t("cloud.shorts.shots.title")} hint={t("cloud.shorts.shots.hint")}>
            <label className="flex flex-col gap-1.5 text-sm">
                <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.shots.videoTitleLabel")}</span>
                <Input
                    disabled={busy}
                    maxLength={120}
                    value={project.title}
                    placeholder={t("cloud.shorts.shots.videoTitlePlaceholder")}
                    onChange={(event) => onUpdate((current) => ({ ...current, title: event.target.value }))}
                />
            </label>

            {project.shots.length > 0 && <div className="space-y-2 border-y border-border py-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-1.5 font-semibold">
                        <Images className="size-4" aria-hidden />{t("cloud.shorts.board.title")}
                    </span>
                    <span className="tabular-nums text-muted-foreground" aria-live="polite">
                        {t("cloud.shorts.board.ready", { ready: project.shots.length - missing.length, total: project.shots.length })}
                    </span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                    {t("cloud.shorts.board.hint")} {missing.length > 0 && t("cloud.shorts.tracks.needsMedia")}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                    {project.visualSource !== "library" && <AiDirector key={project.id} project={project} busy={busy}
                        onGenerate={(shots, lines) => onGenerateVisual(shots, "generate", lines)} />}
                    <HookVariantsDialog key={`hooks:${project.id}`} project={project} busy={busy} onUpdate={onUpdate} />
                    <DubbingDialog key={`dub:${project.id}`} project={project} busy={busy} onDubbed={onDubbed} />
                    <Dialog>
                        <DialogTrigger asChild>
                            <Button type="button" size="sm" variant="outline" disabled={busy || Boolean(missing.length)}>
                                <PanelsTopLeft aria-hidden />{t("cloud.stories.timeline.title")}
                            </Button>
                        </DialogTrigger>
                        <DialogContent className="workbench-dialog max-h-[94dvh] overflow-y-auto sm:max-w-5xl" aria-describedby={undefined}>
                            <DialogTitle className="pr-6">{t("cloud.stories.timeline.title")}</DialogTitle>
                            <TimelineEditor key={project.id} project={project} onUpdate={onUpdate} />
                        </DialogContent>
                    </Dialog>
                    {!missing.length && <Dialog>
                        <DialogTrigger asChild>
                            <Button type="button" size="sm" variant="secondary" disabled={busy}>
                                <Play aria-hidden />{t("cloud.shorts.board.play")}
                            </Button>
                        </DialogTrigger>
                        <DialogContent className="workbench-dialog max-h-[90dvh] overflow-y-auto sm:max-w-2xl" aria-describedby={undefined}>
                            <DialogTitle className="pr-6">{t("cloud.shorts.board.play")}</DialogTitle>
                            <StoryboardPreview project={project} />
                        </DialogContent>
                    </Dialog>}
                    {missing.length > 0 && project.visualSource !== "library" && <Button type="button" size="sm" variant="secondary"
                        disabled={busy || Boolean(scriptProblem(project))} onClick={() => review(missing, "still")}>
                        <Images aria-hidden />{t("cloud.shorts.board.fill")}
                    </Button>}
                    {approved.length > 1 && canAnimate && <Button type="button" size="sm" disabled={busy || approved.some((shot) => !shot.prompt.trim() && !shot.caption.trim() && !shot.camera?.trim())}
                        onClick={() => review(approved, "animate")}>
                        <Clapperboard aria-hidden />{t("cloud.shorts.board.animateAll", { number: approved.length })}
                    </Button>}
                </div>
            </div>}

            <input ref={fileInputRef} type="file" accept="image/*,video/*" className="hidden" onChange={(event) => {
                const picked = event.target.files?.[0];
                event.target.value = "";
                if (picked) void handleUploadFile(picked);
            }} />

            <RetentionCoach project={project} busy={busy} onUpdate={onUpdate} />

            {project.shots.length > 0 ? <div>
                <AddFootageButton project={project} busy={busy} onUpdate={onUpdate} at="start" />
            </div> : null}

            {!project.shots.length ? <div className="rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
                {t(manual ? "cloud.shorts.shots.emptyManual" : "cloud.shorts.shots.empty")}
            </div> : <ul className="flex flex-col gap-3">
                {project.shots.map((shot, index) => {
                    // "running" left by a closed tab must not lock the shot: only this page's own run does.
                    const visualRunning = busy && shot.visualStatus === "running";
                    const voiceRunning = busy && shot.voiceStatus === "running";
                    const canAddCaption = Boolean(shot.caption.trim());
                    const voiceId = shotVoiceId(shot, project);
                    const durations = [...new Set<number>([...SHOT_DURATIONS, shot.durationSec])].sort((a, b) => a - b);
                    const frame = shot.approvedFrame;
                    const footage = ownFootage(shot);
                    const ownScene = isOwnScene(shot);
                    const voiced = voiceReads(project, shot) && canAddCaption;
                    const animated = shot.visualKind === "video";
                    const hasPrompt = Boolean(shot.prompt.trim() || shot.caption.trim());
                    return <li key={shot.id} className={`flex flex-col gap-2.5 rounded-lg border bg-background/50 p-3 ${frame ? "border-primary/50" : "border-border"}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-muted-foreground">
                                {t("cloud.shorts.shots.shotNumber", { number: index + 1 })}
                                {footage && <> · {t("cloud.shorts.footage.badge")}</>}
                                {shot.clipTrim && <> · {secondsText(shot.clipTrim.endSec - shot.clipTrim.startSec)}</>}
                                {!footage?.sound && shot.voiceMuted && <> · {t("cloud.shorts.tracks.muted")}</>}
                            </span>
                            <div className="flex flex-wrap items-center gap-1">
                                <button type="button" disabled={busy || Boolean(frame)}
                                    onClick={() => updateShot(shot.id, (current) => ({
                                        ...current,
                                        visualKind: current.visualKind === "video" ? "image" : "video",
                                        localAssetId: undefined,
                                        serverAssetId: undefined,
                                        visualStatus: "idle",
                                    }))}
                                    className="inline-flex h-6 items-center gap-1 rounded border border-border px-2 text-[11px] hover:bg-accent disabled:opacity-50">
                                    {shot.visualKind === "image" ? <ImageIcon className="size-3" aria-hidden /> : <Video className="size-3" aria-hidden />}
                                    {t(`cloud.shorts.shots.kind_${shot.visualKind}`)}
                                </button>
                                {footage ? <span className="px-1 text-[11px] tabular-nums text-muted-foreground">{secondsText(shot.durationSec)}</span> : <Select value={String(shot.durationSec)} disabled={busy}
                                    onValueChange={(val) => updateShot(shot.id, (current) => ({ ...current, durationSec: Number(val) }))}>
                                    <SelectTrigger className="h-6 w-16 px-2 text-[11px]" aria-label={t("cloud.shorts.shots.lengthLabel")}>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {durations.map((sec) => <SelectItem key={sec} value={String(sec)}>{secondsText(sec)}</SelectItem>)}
                                    </SelectContent>
                                </Select>}
                                {shot.visualKind === "image" ? <Select value={shot.motion} disabled={busy}
                                    onValueChange={(val) => updateShot(shot.id, (current) => ({ ...current, motion: val as StillMotion }))}>
                                    <SelectTrigger className="h-6 w-24 px-2 text-[11px]">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="zoom_in">{t("cloud.shorts.shots.motionZoom")}</SelectItem>
                                        <SelectItem value="none">{t("cloud.shorts.shots.motionNone")}</SelectItem>
                                    </SelectContent>
                                </Select> : null}
                                <Button type="button" size="icon-sm" variant="ghost" disabled={busy || index === 0}
                                    aria-label={t("cloud.shorts.shots.moveUp")} onClick={() => moveShot(index, -1)}>
                                    <ArrowUp className="size-3.5" aria-hidden />
                                </Button>
                                <Button type="button" size="icon-sm" variant="ghost" disabled={busy || index === project.shots.length - 1}
                                    aria-label={t("cloud.shorts.shots.moveDown")} onClick={() => moveShot(index, 1)}>
                                    <ArrowDown className="size-3.5" aria-hidden />
                                </Button>
                                <Button type="button" size="icon-sm" variant="ghost" disabled={busy || Boolean(frame)}
                                    aria-label={t("cloud.shorts.shots.remove")} onClick={() => removeShot(shot.id)}>
                                    <Trash2 className="size-3.5" aria-hidden />
                                </Button>
                            </div>
                        </div>

                        <div className="flex items-start gap-3">
                            <ShotThumb shot={shot} aspect={project.aspectRatio} running={visualRunning} />
                            <div className="flex min-w-0 flex-1 flex-col gap-2">
                                {footage && !shot.prompt.trim() ? null : <MentionTextarea value={shot.prompt} disabled={busy}
                                    cast={frame || project.visualSource === "library" ? undefined : project.cast ?? []}
                                    onChange={(prompt) => updateShot(shot.id, (current) => ({ ...current, prompt }))} />}
                                <label className="flex flex-col gap-1">
                                    <span className="flex justify-between gap-2 text-[11px] font-medium text-muted-foreground">
                                        {t(footage?.sound ? "cloud.shorts.footage.subtitleLabel" : "cloud.shorts.shots.captionLabel")}
                                        <span className="font-normal tabular-nums" aria-hidden>{formatNumber(i18n.language, shot.caption.length)}/{formatNumber(i18n.language, SHORT_LIMITS.captionChars)}</span>
                                    </span>
                                    <Textarea
                                        rows={2}
                                        disabled={busy}
                                        maxLength={SHORT_LIMITS.captionChars}
                                        value={shot.caption}
                                        placeholder={t(footage?.sound ? "cloud.shorts.footage.subtitlePlaceholder" : "cloud.shorts.shots.captionPlaceholder")}
                                        onChange={(event) => updateShot(shot.id, (current) => ({ ...current, caption: event.target.value.replace(/\n/g, " ") }))}
                                        className="min-h-[44px] text-xs md:text-xs"
                                    />
                                </label>
                            </div>
                        </div>

                        {shot.subtitle !== undefined && <p className="break-words text-xs text-muted-foreground">
                            {t("cloud.shorts.subtitles.title")} · {shot.subtitle || t("cloud.stories.timeline.captionsOff")}
                        </p>}
                        <KeepSoundSwitch shot={shot} busy={busy} onChange={(updater) => updateShot(shot.id, updater)} />
                        {voiced && <div className="flex min-w-0 items-center gap-2">
                            <span className="shrink-0 text-xs text-muted-foreground">{t("cloud.shorts.voiceProfiles.speaker")}</span>
                            <VoiceProfileSelect cast={project.cast ?? []} value={shot.voiceProfile} speakerId={shot.speakerId} disabled={busy}
                                onChange={(voiceProfile, speakerId) => updateShot(shot.id, (current) => ({ ...current, voiceProfile, speakerId }))} />
                        </div>}
                        {!footage && project.visualSource !== "library" && project.cast?.length ? <ShotCast cast={project.cast} shot={shot} busy={busy}
                            onToggle={(id, selected) => updateShot(shot.id, (current) => ({
                                ...current, castOverrides: { ...current.castOverrides, [id]: selected },
                            }))} /> : null}
                        {frame && <Input className="h-8 text-xs md:text-xs" disabled={busy} value={shot.camera ?? ""}
                            aria-label={t("cloud.shorts.board.camera")} placeholder={t("cloud.shorts.board.camera")}
                            onChange={(event) => updateShot(shot.id, (current) => ({ ...current, camera: event.target.value }))} />}

                        <div className="flex flex-wrap items-center gap-1.5">
                            {shot.takes?.length ? <ShotHistory shot={shot} voiceId={voiceId} busy={busy} onAsk={onAsk}
                                onSelect={(take) => updateShot(shot.id, (current) => selectTake(current, take))} /> : null}
                            {shot.localAssetId && <SelectiveEdit project={project} shot={shot} busy={busy} />}
                            {!footage && shot.visualKind === "video" && canAddCaption && <Button type="button" variant={shot.speaking ? "secondary" : "outline"} size="sm"
                                aria-pressed={Boolean(shot.speaking)} disabled={busy}
                                onClick={() => updateShot(shot.id, (current) => ({ ...current, speaking: !current.speaking }))}>
                                <AudioLines aria-hidden />{t("cloud.shorts.lipSync.toggle")}
                            </Button>}
                            {!footage && shot.visualKind === "video" && index > 0 && !frame && <Button type="button" variant={shot.continueFromPrev ? "secondary" : "outline"} size="sm"
                                aria-pressed={Boolean(shot.continueFromPrev)} disabled={busy}
                                onClick={() => updateShot(shot.id, (current) => ({
                                    ...current,
                                    continueFromPrev: !current.continueFromPrev,
                                    ...(!current.continueFromPrev ? { crossfade: false } : {}),
                                }))}>
                                <Link2 aria-hidden />{t("cloud.shorts.continuity.toggle")}
                            </Button>}
                            {animated && shot.localAssetId && <ClipTools project={project} shot={shot} busy={busy} />}
                            {shot.visualKind === "image" && shot.localAssetId && <Button type="button" variant="outline" size="sm"
                                aria-pressed={Boolean(frame)} disabled={busy} onClick={() => updateShot(shot.id, (current) => ({
                                    ...current,
                                    approvedFrame: current.approvedFrame || !current.localAssetId ? undefined : {
                                        assetId: current.localAssetId, serverAssetId: current.serverAssetId, durationSec: current.durationSec,
                                    },
                                }))}>
                                {frame ? <Unlock aria-hidden /> : <Lock aria-hidden />}
                                {t(frame ? "cloud.shorts.board.unlock" : "cloud.shorts.board.approve")}
                            </Button>}
                            {frame && animated && <Button type="button" variant="outline" size="sm" disabled={busy}
                                onClick={() => updateShot(shot.id, (current) => ({
                                    ...current, visualKind: "image", localAssetId: frame.assetId, serverAssetId: frame.serverAssetId,
                                    durationSec: frame.durationSec, visualStatus: "done", visualError: undefined,
                                }))}>
                                <RotateCcw aria-hidden />{t("cloud.shorts.board.restore")}
                            </Button>}
                            {frame && (canAnimate ? <Button type="button" size="sm" disabled={busy || (!hasPrompt && !shot.camera?.trim())}
                                onClick={() => review([shot], "animate")}>
                                <Clapperboard aria-hidden />{t(animated ? "cloud.shorts.board.redo" : "cloud.shorts.board.animate")}
                            </Button> : <span className="text-xs text-muted-foreground">{t("cloud.shorts.board.noModel")}</span>)}
                            {!frame && !ownScene && project.visualSource !== "library" ? <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs"
                                disabled={busy || !hasPrompt} onClick={() => onGenerateVisual([shot], "generate")}>
                                <RefreshCw className={`size-3 ${visualRunning ? "animate-spin" : ""}`} aria-hidden />
                                {t(shot.localAssetId ? "cloud.shorts.shots.regenVisual" : "cloud.shorts.shots.makeVisual")}
                            </Button> : null}
                            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs"
                                disabled={busy || Boolean(frame)} onClick={() => setPickerShotId(shot.id)}>
                                <FolderOpen className="size-3" aria-hidden />
                                {t("cloud.shorts.shots.pickLibrary")}
                            </Button>
                            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs"
                                disabled={busy || Boolean(frame)} onClick={() => { uploadTargetRef.current = shot.id; fileInputRef.current?.click(); }}>
                                <Upload className="size-3" aria-hidden />
                                {t("cloud.shorts.shots.upload")}
                            </Button>
                            {voiced ? <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs"
                                disabled={busy} onClick={() => onGenerateVoice(shot.id)}>
                                <Mic className={`size-3 ${voiceRunning ? "animate-spin" : ""}`} aria-hidden />
                                {t(voiceId ? "cloud.shorts.shots.regenVoice" : "cloud.shorts.shots.makeVoice")}
                            </Button> : null}
                        </div>

                        {models && (frame ? canAnimate : !ownScene && project.visualSource !== "library") && <span className="text-xs tabular-nums text-muted-foreground">
                            {t(frame ? "cloud.shorts.board.animate" : shot.localAssetId ? "cloud.shorts.shots.regenVisual" : "cloud.shorts.shots.makeVisual")}
                            {" · "}{priceText(price([shot], frame ? "animate" : "generate"))}
                        </span>}
                        {voiceId && voiced ? <AssetAudio assetId={voiceId} label={t("cloud.shorts.voiceLabel")} /> : null}
                        {shot.visualError ? <p className="text-xs text-destructive">{shot.visualError}</p> : null}
                        {shot.voiceError ? <p className="text-xs text-destructive">{shot.voiceError}</p> : null}
                    </li>;
                })}
            </ul>}

            {project.shots.length < SERVER_RENDER_LIMITS.clips ? <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={addShot}>
                    <Plus className="size-4" aria-hidden />
                    {t("cloud.shorts.shots.add")}
                </Button>
                <AddFootageButton project={project} busy={busy} onUpdate={onUpdate} at="end" />
            </div> : null}
        </Card>

        <AssetPickerModal
            open={Boolean(pickerShotId)}
            onInsert={handlePickedAsset}
            onClose={() => setPickerShotId(null)}
        />
    </div>;
}
