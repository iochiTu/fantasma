import {
    ASPECT_RATIO_KEYS, CAPTION_ANIMATIONS, CAPTION_POSITIONS, CAPTION_SIZES, RENDER_RESOLUTIONS, SPEECH_VOICES,
    captionWordSpans, defaultHighlightColor,
    type AspectRatio, type CaptionAnimation, type CaptionPosition, type CaptionSize, type ModelCatalogEntry, type RenderResolution,
} from "@fantasmai/contracts";
import type { CanvasAssetInput } from "@infinite-canvas/plugin-sdk";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { AssetPickerModal } from "@workbench/components/canvas/asset-picker-modal";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { FolderOpen, Music, Upload, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Card, ModelSelect } from "../../stories/cards";
import { ASPECT_CLASS, AssetAudio } from "../../stories/media";
import { AnimatedCaptionText } from "../../stories/preview";
import { openChannelSettings, useOwnKeyStoryModels, type StoryModelOption } from "../../stories/own-key";
import { isLocalModel } from "../../this-computer/models";
import { useThisComputer } from "../../this-computer/state";
import { cloudShortModels, isShortsOwnKey, problemMessage, resolvePickedAsset, saveUploadedShortAsset } from "../pipeline";
import type { ShortProject, VisualSourceMode } from "../store";
import { useBuiltinAudioId } from "../audio-library";
import { BrandingControls } from "./branding-controls";
import { BuiltinBgmPicker } from "./builtin-audio-picker";
import { ProjectVoices, VOICE_KEYS } from "./voice-profiles";
import type { Question } from "./ask-dialog";

const ASPECTS: readonly AspectRatio[] = ["9:16", "16:9", "1:1"];
const VISUAL_SOURCES: readonly VisualSourceMode[] = ["ai-video", "ai-image", "library"];
const TEXT_COLOR_SWATCHES = ["#FFFFFF", "#FFE600", "#5EEAD4", "#FCA5A5"] as const;
const OUTLINE_COLOR_SWATCHES = ["#101010", "#1E293B", "#7C2D12", "#312E81"] as const;
const HIGHLIGHT_COLOR_SWATCHES = ["#FFE600", "#38BDF8", "#4ADE80", "#FB7185"] as const;

const PREVIEW_SIZE_CLASS: Record<CaptionSize, string> = {
    small: "text-[10px]",
    medium: "text-xs",
    large: "text-sm",
};

const PREVIEW_POS_CLASS: Record<CaptionPosition, string> = {
    top: "items-start pt-3",
    center: "items-center",
    bottom: "items-end pb-4",
};

type SettingsPanelProps = {
    onAsk: (question: Question) => void;
    project: ShortProject;
    busy: boolean;
    onUpdate: (updater: (current: ShortProject) => ShortProject) => void;
};

export function SettingsPanel({ project, busy, onUpdate, onAsk }: SettingsPanelProps) {
    const { t } = useTranslation(["workbench", "common", "story"]);
    const ownKey = isShortsOwnKey();
    const ownKeyModels = useOwnKeyStoryModels();
    const [bgmPickerOpen, setBgmPickerOpen] = useState(false);
    const bgmFileRef = useRef<HTMLInputElement>(null);
    const builtinBgmId = useBuiltinAudioId(project.bgm?.assetId);
    const sampleText = t("cloud.shorts.subtitles.sample");
    const sampleSpans = useMemo(() => captionWordSpans({ text: sampleText, startSec: 0, endSec: 2 }), [sampleText]);
    const captionAnimation = project.captionStyle.animation ?? "none";
    const highlightHex = (project.captionStyle.highlightColor ?? defaultHighlightColor(project.captionStyle.color)).toUpperCase();
    const [sampleWordIdx, setSampleWordIdx] = useState(0);

    useEffect(() => {
        if (!project.captionsEnabled || captionAnimation === "none" || !sampleSpans.length) {
            setSampleWordIdx(0);
            return;
        }
        const reduced = typeof window !== "undefined" && typeof window.matchMedia === "function"
            && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (reduced) {
            setSampleWordIdx(0);
            return;
        }
        const timer = setInterval(() => {
            setSampleWordIdx((prev) => (prev + 1) % sampleSpans.length);
        }, 550);
        return () => clearInterval(timer);
    }, [project.captionsEnabled, captionAnimation, sampleSpans.length]);

    const toCatalogOption = useMemo(() => (entry: ModelCatalogEntry): StoryModelOption => ({
        id: entry.id,
        label: entry.displayName,
        badge: isLocalModel(entry.id) ? t("cloud.thisComputer.title") : t(`cloud.modelsPage.tiers.${entry.tier}`),
        catalog: entry,
    }), [t]);

    // Read again when its models change.
    useThisComputer();
    const cloud = ownKey ? undefined : cloudShortModels(project);
    const videoModels = cloud ? cloud.videoModels.map(toCatalogOption) : ownKeyModels.videoModels;
    const imageModels = cloud ? cloud.imageModels.map(toCatalogOption) : ownKeyModels.imageModels;
    const animationModels = cloud ? cloud.animationModels.map(toCatalogOption) : ownKeyModels.videoModels;
    const speechModels = cloud ? cloud.speechModels.map(toCatalogOption) : ownKeyModels.speechModels;
    const textModels = ownKey ? ownKeyModels.textModels : [];
    const activeVideoId = cloud?.video?.id ?? videoModels.find((m) => m.id === project.videoModelId)?.id ?? ownKeyModels.defaultVideo?.id;
    const activeImageId = cloud?.image?.id ?? imageModels.find((m) => m.id === project.imageModelId)?.id ?? ownKeyModels.defaultImage?.id;
    const activeAnimationId = cloud?.animation?.id ?? animationModels.find((m) => m.id === project.animationModelId)?.id ?? ownKeyModels.defaultVideo?.id;
    const activeSpeechId = cloud?.speech?.id ?? speechModels.find((m) => m.id === project.speechModelId)?.id ?? ownKeyModels.defaultSpeech?.id;
    const hasFrames = project.shots.some((shot) => (shot.visualKind === "image" && shot.localAssetId) || shot.approvedFrame);
    const activeTextId = textModels.find((m) => m.id === project.textModelId)?.id ?? textModels[0]?.id;

    const setVisualSource = (visualSource: VisualSourceMode) => {
        onUpdate((current) => ({
            ...current,
            visualSource,
            shots: current.shots.map((shot) => {
                if (shot.localAssetId || visualSource === "library") return shot;
                return { ...shot, visualKind: visualSource === "ai-image" ? "image" : "video" };
            }),
        }));
    };

    const handlePickBgm = async (payload: CanvasAssetInput): Promise<boolean> => {
        if (payload.kind !== "audio") {
            toast.warning(t("cloud.shorts.errors.pickAudioOnly"), workbenchMessageOptions.warning);
            return false;
        }
        const asset = resolvePickedAsset(payload);
        if (!asset) {
            toast.warning(t("cloud.shorts.errors.assetUnavailable"), workbenchMessageOptions.warning);
            return false;
        }
        onUpdate((current) => ({
            ...current,
            bgm: {
                assetId: asset.id,
                title: asset.title || t("assetSources.untitled.audio"),
                volume: current.bgm?.volume ?? 0.25,
                duck: current.bgm?.duck ?? true,
            },
        }));
        return true;
    };

    const handleUploadBgm = async (file: File) => {
        try {
            const saved = await saveUploadedShortAsset(file, ["audio"]);
            onUpdate((current) => ({
                ...current,
                bgm: {
                    assetId: saved.assetId,
                    title: file.name || t("assetSources.untitled.audio"),
                    volume: current.bgm?.volume ?? 0.25,
                    duck: current.bgm?.duck ?? true,
                },
            }));
        } catch (error) {
            toast.error(problemMessage(error, t("common:status.error")), workbenchMessageOptions.error);
        }
    };

    const chipClass = (selected: boolean) =>
        `inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs transition-colors disabled:opacity-60 ${selected ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`;

    return <div className="flex flex-col gap-4">
        <Card title={t("cloud.shorts.settings.visualsTitle")} hint={t("cloud.shorts.settings.visualsHint")}>
            <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.settings.aspectLabel")}</span>
                    <div className="flex flex-wrap gap-1.5">
                        {ASPECTS.map((ratio) => <button key={ratio} type="button" disabled={busy} aria-pressed={project.aspectRatio === ratio}
                            onClick={() => onUpdate((current) => ({ ...current, aspectRatio: ratio }))} className={chipClass(project.aspectRatio === ratio)}>
                            {t(`story:aspect.${ASPECT_RATIO_KEYS[ratio]}`)}
                        </button>)}
                    </div>
                </div>

                <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.settings.resolutionLabel")}</span>
                    <div className="flex flex-wrap gap-1.5">
                        {RENDER_RESOLUTIONS.map((res: RenderResolution) => <button key={res} type="button" disabled={busy} aria-pressed={project.resolution === res}
                            onClick={() => onUpdate((current) => ({ ...current, resolution: res }))} className={chipClass(project.resolution === res)}>
                            {t(`cloud.stories.render.quality_${res}`)}
                        </button>)}
                    </div>
                </div>
            </div>

            <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.settings.sourceLabel")}</span>
                <div className="flex flex-wrap gap-1.5">
                    {VISUAL_SOURCES.map((source) => <button key={source} type="button" disabled={busy} aria-pressed={project.visualSource === source}
                        onClick={() => setVisualSource(source)} className={chipClass(project.visualSource === source)}>
                        {t(`cloud.shorts.sources.${source}`)}
                    </button>)}
                </div>
            </div>

            {project.visualSource === "ai-video" && videoModels.length ? (
                <ModelSelect label={t("cloud.shorts.settings.videoModelLabel")} models={videoModels} selected={activeVideoId} disabled={busy}
                    onChange={(id) => onUpdate((current) => ({ ...current, videoModelId: id }))} />
            ) : null}
            {project.visualSource !== "library" && imageModels.length ? (
                <ModelSelect label={t("cloud.shorts.settings.imageModelLabel")} models={imageModels} selected={activeImageId} disabled={busy}
                    onChange={(id) => onUpdate((current) => ({ ...current, imageModelId: id }))} />
            ) : null}
            {hasFrames && animationModels.length ? (
                <ModelSelect label={t("cloud.shorts.board.animationModel")} models={animationModels} selected={activeAnimationId} disabled={busy}
                    onChange={(id) => onUpdate((current) => ({ ...current, animationModelId: id }))} />
            ) : null}
            {ownKey && textModels.length > 1 ? (
                <ModelSelect label={t("cloud.shorts.settings.textModelLabel")} models={textModels} selected={activeTextId} disabled={busy}
                    onChange={(id) => onUpdate((current) => ({ ...current, textModelId: id }))} />
            ) : null}
            {ownKey && (((project.visualSource === "ai-video" || hasFrames) && !videoModels.length) || (project.visualSource !== "library" && !imageModels.length) || (project.scriptMode !== "manual" && !textModels.length)) ? (
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>{t("cloud.ownKey.needModel")}</span>
                    <Button type="button" size="sm" variant="outline" onClick={openChannelSettings}>{t("cloud.ownKey.configureKeys")}</Button>
                </div>
            ) : null}

            <div className="flex items-center justify-between gap-3 pt-1">
                <Label htmlFor="shorts-crossfade" className="text-sm font-normal">{t("cloud.shorts.settings.crossfadeLabel")}</Label>
                <Switch id="shorts-crossfade" checked={project.crossfadeEnabled} disabled={busy}
                    onCheckedChange={(checked) => onUpdate((current) => ({ ...current, crossfadeEnabled: checked }))} />
            </div>
        </Card>

        <Card title={t("cloud.shorts.voiceover.title")} hint={t("cloud.shorts.voiceover.hint")}>
            <div className="flex items-center justify-between gap-3">
                <Label htmlFor="shorts-voiceover" className="text-sm font-medium">{t("cloud.shorts.voiceover.enableLabel")}</Label>
                <Switch id="shorts-voiceover" checked={project.voiceoverEnabled} disabled={busy}
                    onCheckedChange={(checked) => onUpdate((current) => ({ ...current, voiceoverEnabled: checked }))} />
            </div>

            {project.voiceoverEnabled ? <>
                <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">{t("cloud.stories.voice.label")}</span>
                    <div className="flex flex-wrap gap-1.5">
                        {SPEECH_VOICES.map((voice) => <button key={voice} type="button" disabled={busy} aria-pressed={project.voice === voice}
                            onClick={() => onUpdate((current) => ({ ...current, voice, voiceProfile: undefined }))} className={chipClass(project.voice === voice)}>
                            {t(VOICE_KEYS[voice])}
                        </button>)}
                    </div>
                </div>
                <ProjectVoices key={project.id} project={project} disabled={busy} onAsk={onAsk}
                    onChange={(voiceProfile) => onUpdate((current) => ({
                        ...current, voice: voiceProfile?.voice ?? current.voice, voiceProfile,
                    }))} />
                {speechModels.length > 1 ? (
                    <ModelSelect label={t("cloud.shorts.settings.speechModelLabel")} models={speechModels} selected={activeSpeechId} disabled={busy}
                        onChange={(id) => onUpdate((current) => ({ ...current, speechModelId: id }))} />
                ) : null}
                {ownKey && !speechModels.length ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span>{t("cloud.ownKey.needModel")}</span>
                        <Button type="button" size="sm" variant="outline" onClick={openChannelSettings}>{t("cloud.ownKey.configureKeys")}</Button>
                    </div>
                ) : null}
            </> : null}
        </Card>

        <Card title={t("cloud.shorts.bgm.title")} hint={t("cloud.shorts.bgm.hint")}>
            <input ref={bgmFileRef} type="file" accept="audio/*" className="hidden" onChange={(event) => {
                const picked = event.target.files?.[0];
                event.target.value = "";
                if (picked) void handleUploadBgm(picked);
            }} />

            <BuiltinBgmPicker
                activeId={builtinBgmId}
                hasBgm={Boolean(project.bgm)}
                disabled={busy}
                onPick={({ assetId, title, volume }) => onUpdate((current) => ({
                    ...current,
                    bgm: { assetId, title, volume, duck: current.bgm?.duck ?? true },
                }))}
            />

            {project.bgm ? <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2">
                    <span className="flex min-w-0 items-center gap-2 text-sm">
                        <Music className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                        <span className="truncate">{project.bgm.title}</span>
                    </span>
                    <Button type="button" size="icon-sm" variant="ghost" disabled={busy} aria-label={t("cloud.shorts.bgm.remove")}
                        onClick={() => onUpdate(({ bgm: _bgm, ...rest }) => rest)}>
                        <X className="size-4" aria-hidden />
                    </Button>
                </div>
                <AssetAudio assetId={project.bgm.assetId} label={project.bgm.title} />
                <label className="flex flex-col gap-1.5 text-xs">
                    <span className="flex items-center justify-between text-muted-foreground">
                        <span>{t("cloud.shorts.bgm.volumeLabel")}</span>
                        <span className="tabular-nums">{Math.round(project.bgm.volume * 100)}%</span>
                    </span>
                    <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        disabled={busy}
                        value={Math.round(project.bgm.volume * 100)}
                        onChange={(event) => {
                            const volume = Number(event.target.value) / 100;
                            onUpdate((current) => (current.bgm ? { ...current, bgm: { ...current.bgm, volume } } : current));
                        }}
                        className="accent-primary"
                    />
                </label>
                <div className="flex items-center justify-between gap-3">
                    <Label htmlFor="shorts-duck" className="text-sm font-normal">{t("cloud.shorts.bgm.duckLabel")}</Label>
                    <Switch id="shorts-duck" checked={project.bgm.duck} disabled={busy}
                        onCheckedChange={(duck) => onUpdate((current) => (current.bgm ? { ...current, bgm: { ...current.bgm, duck } } : current))} />
                </div>
            </div> : <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setBgmPickerOpen(true)}>
                    <FolderOpen className="size-4" aria-hidden />
                    {t("cloud.shorts.bgm.pickLibrary")}
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => bgmFileRef.current?.click()}>
                    <Upload className="size-4" aria-hidden />
                    {t("cloud.shorts.bgm.upload")}
                </Button>
            </div>}
        </Card>

        <Card title={t("cloud.shorts.subtitles.title")} hint={t("cloud.shorts.subtitles.hint")}>
            <div className="flex items-center justify-between gap-3">
                <Label htmlFor="shorts-captions" className="text-sm font-medium">{t("cloud.shorts.subtitles.enableLabel")}</Label>
                <Switch id="shorts-captions" checked={project.captionsEnabled} disabled={busy}
                    onCheckedChange={(checked) => onUpdate((current) => ({ ...current, captionsEnabled: checked }))} />
            </div>

            {project.captionsEnabled ? <>
                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.subtitles.positionLabel")}</span>
                        <div className="flex flex-wrap gap-1.5">
                            {CAPTION_POSITIONS.map((position) => <button key={position} type="button" disabled={busy}
                                aria-pressed={project.captionStyle.position === position}
                                onClick={() => onUpdate((current) => ({ ...current, captionStyle: { ...current.captionStyle, position } }))}
                                className={chipClass(project.captionStyle.position === position)}>
                                {t(`cloud.shorts.subtitles.pos_${position}`)}
                            </button>)}
                        </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.subtitles.sizeLabel")}</span>
                        <div className="flex flex-wrap gap-1.5">
                            {CAPTION_SIZES.map((size) => <button key={size} type="button" disabled={busy}
                                aria-pressed={project.captionStyle.size === size}
                                onClick={() => onUpdate((current) => ({ ...current, captionStyle: { ...current.captionStyle, size } }))}
                                className={chipClass(project.captionStyle.size === size)}>
                                {t(`cloud.shorts.subtitles.size_${size}`)}
                            </button>)}
                        </div>
                    </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.subtitles.colorLabel")}</span>
                        <div className="flex items-center gap-1.5">
                            {TEXT_COLOR_SWATCHES.map((hex) => <button key={hex} type="button" disabled={busy} aria-label={hex}
                                onClick={() => onUpdate((current) => ({ ...current, captionStyle: { ...current.captionStyle, color: hex } }))}
                                className={`size-6 rounded-full border ${project.captionStyle.color.toUpperCase() === hex ? "ring-2 ring-primary ring-offset-1" : "border-border"}`}
                                style={{ backgroundColor: hex }} />)}
                            <input type="color" disabled={busy} aria-label={t("cloud.shorts.subtitles.colorLabel")}
                                value={project.captionStyle.color}
                                onChange={(event) => onUpdate((current) => ({ ...current, captionStyle: { ...current.captionStyle, color: event.target.value.toUpperCase() } }))}
                                className="h-6 w-8 cursor-pointer rounded border border-border bg-transparent p-0" />
                        </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.subtitles.outlineLabel")}</span>
                        <div className="flex items-center gap-1.5">
                            {OUTLINE_COLOR_SWATCHES.map((hex) => <button key={hex} type="button" disabled={busy} aria-label={hex}
                                onClick={() => onUpdate((current) => ({ ...current, captionStyle: { ...current.captionStyle, outlineColor: hex } }))}
                                className={`size-6 rounded-full border ${project.captionStyle.outlineColor.toUpperCase() === hex ? "ring-2 ring-primary ring-offset-1" : "border-border"}`}
                                style={{ backgroundColor: hex }} />)}
                            <input type="color" disabled={busy} aria-label={t("cloud.shorts.subtitles.outlineLabel")}
                                value={project.captionStyle.outlineColor}
                                onChange={(event) => onUpdate((current) => ({ ...current, captionStyle: { ...current.captionStyle, outlineColor: event.target.value.toUpperCase() } }))}
                                className="h-6 w-8 cursor-pointer rounded border border-border bg-transparent p-0" />
                        </div>
                    </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.subtitles.animationLabel")}</span>
                        <div className="flex flex-wrap gap-1.5">
                            {CAPTION_ANIMATIONS.map((anim: CaptionAnimation) => <button key={anim} type="button" disabled={busy}
                                aria-pressed={captionAnimation === anim}
                                onClick={() => onUpdate((current) => ({ ...current, captionStyle: { ...current.captionStyle, animation: anim } }))}
                                className={chipClass(captionAnimation === anim)}>
                                {t(`cloud.shorts.subtitles.anim_${anim}`)}
                            </button>)}
                        </div>
                    </div>

                    {captionAnimation !== "none" ? <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.subtitles.highlightLabel")}</span>
                        <div className="flex items-center gap-1.5">
                            {HIGHLIGHT_COLOR_SWATCHES.map((hex) => <button key={hex} type="button" disabled={busy} aria-label={hex}
                                onClick={() => onUpdate((current) => ({ ...current, captionStyle: { ...current.captionStyle, highlightColor: hex } }))}
                                className={`size-6 rounded-full border ${highlightHex === hex ? "ring-2 ring-primary ring-offset-1" : "border-border"}`}
                                style={{ backgroundColor: hex }} />)}
                            <input type="color" disabled={busy} aria-label={t("cloud.shorts.subtitles.highlightLabel")}
                                value={highlightHex}
                                onChange={(event) => onUpdate((current) => ({ ...current, captionStyle: { ...current.captionStyle, highlightColor: event.target.value.toUpperCase() } }))}
                                className="h-6 w-8 cursor-pointer rounded border border-border bg-transparent p-0" />
                        </div>
                    </div> : null}
                </div>

                <div className="flex justify-center pt-1">
                    <div className={`relative flex w-28 justify-center overflow-hidden rounded-md border border-border bg-gradient-to-b from-primary/20 via-muted to-accent/30 px-2 ${ASPECT_CLASS[project.aspectRatio]} ${PREVIEW_POS_CLASS[project.captionStyle.position]}`}>
                        {project.aspectRatio === "9:16" ? <>
                            <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[11%] border-b border-dashed border-rose-400/70 bg-rose-500/15" />
                            <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-[22%] border-t border-dashed border-rose-400/70 bg-rose-500/15" />
                        </> : null}
                        <div className="relative z-10 text-center">
                            <AnimatedCaptionText
                                spans={sampleSpans}
                                activeIndex={captionAnimation === "none" ? -1 : sampleWordIdx}
                                style={project.captionStyle}
                                sizeClass={PREVIEW_SIZE_CLASS[project.captionStyle.size]}
                            />
                        </div>
                    </div>
                </div>
            </> : null}
        </Card>

        <Card title={t("cloud.shorts.branding.title")} hint={t("cloud.shorts.branding.hint")}>
            <BrandingControls project={project} busy={busy} onUpdate={onUpdate} />
        </Card>

        <AssetPickerModal open={bgmPickerOpen} onInsert={handlePickBgm} onClose={() => setBgmPickerOpen(false)} />
    </div>;
}
