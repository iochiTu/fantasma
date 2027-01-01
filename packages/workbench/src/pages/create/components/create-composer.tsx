import { BookOpen, Bot, FolderOpen, ImageIcon, ImagePlus, LoaderCircle, AudioLines, Send, Video, SlidersHorizontal, Square, X } from "lucide-react";
import { useId, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { motion } from "motion/react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@infinite-canvas/plugin-sdk/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@infinite-canvas/plugin-sdk/ui/tooltip";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { AudioSettingsPanel } from "@workbench/components/audio-settings-panel";
import { CreateAgentSettings } from "./create-agent-settings";
import { ImageSettingsPanel, imageSizeLabel } from "@workbench/components/image-settings-panel";
import { ImageThumbnail } from "@workbench/components/image-thumbnail";
import { ModelPicker } from "@workbench/components/model-picker";
import { GenerationCost } from "@workbench/components/generation-cost";
import { VideoSettingsPanel, videoResolutionLabel, videoSecondsLabel, videoSizeLabel } from "@workbench/components/video-settings-panel";
import { audioFormatLabel, audioSpeedLabel, audioVoiceLabel } from "@workbench/lib/audio-generation";
import { inferMediaRatio } from "@workbench/lib/media-size";
import { canvasThemes } from "@workbench/lib/canvas-theme";
import { useHostFeatures } from "@workbench/services/host-features";
import { useThemeStore } from "@workbench/stores/use-theme-store";
import { selectableModelsByCapability, type AiConfig } from "@workbench/stores/use-config-store";
import type { ReferenceImage } from "@workbench/types/image";
import type { CreateMode } from "@workbench/services/create/logs";
import { CreationPromptEditor } from "./create-prompt-editor";

const createTypes = [
    ["agent", "composer.types.agentShort", Bot],
    ["image", "composer.types.imageShort", ImageIcon],
    ["video", "composer.types.videoShort", Video],
    ["audio", "composer.types.audioShort", AudioLines],
] as const;

type UpdateAiConfig = <K extends Exclude<keyof AiConfig, "channels">>(key: K, value: AiConfig[K]) => unknown;

export function CreateComposer({ type, onTypeChange, prompt, onPromptChange, references, running, config, updateConfig, onGenerate, onAddFiles, onRemoveReference, onPreviewReference, onOpenPrompts, onOpenAssets, openConfigDialog, onStop, inline = false }: {
    type: CreateMode;
    onTypeChange: (type: CreateMode) => void;
    prompt: string;
    onPromptChange: (prompt: string) => void;
    references: ReferenceImage[];
    running: boolean;
    config: AiConfig;
    updateConfig: UpdateAiConfig;
    onGenerate: () => void;
    onAddFiles: (files: File[]) => void;
    onRemoveReference: (id: string) => void;
    onPreviewReference: (reference: ReferenceImage, references?: ReferenceImage[]) => void;
    onOpenPrompts: () => void;
    onOpenAssets: () => void;
    openConfigDialog: (shouldPromptContinue?: boolean) => void;
    onStop?: () => void;
    inline?: boolean;
}) {
    const { t } = useTranslation(["workbench", "common"]);
    const features = useHostFeatures();
    const visibleCreateTypes = createTypes.filter(([value]) => value === "agent" || !features.hiddenCapabilities?.includes(value));
    const fileInput = useRef<HTMLInputElement>(null);
    // 输入框会在空白页和底部之间换位，按实例区分滑动指示条，避免跨位置飞入。
    const typeIndicatorId = useId();
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const modelKey = type === "agent" ? "textModel" : type === "image" ? "imageModel" : type === "video" ? "videoModel" : "audioModel";
    const activeModel = type === "agent" ? config.textModel : config[modelKey] || config.model;
    const capability = type === "agent" ? "text" : type;
    const models = useMemo(() => selectableModelsByCapability(config, capability), [config, capability]);
    const hasModel = models.includes(activeModel);
    const disabled = !prompt.trim() || running || !hasModel;
    const constraints = type === "agent" ? undefined : features.modelConstraints?.(type, activeModel);
    const effectiveImageCount = Math.max(1, Math.min(constraints?.maxImageCount ?? 10, Number(config.count) || 1));
    const effectiveImageRatio = (() => {
        const raw = inferMediaRatio(config.size || "auto");
        if (constraints?.aspectRatios?.length && !constraints.aspectRatios.includes(raw)) return constraints.aspectRatios.includes("1:1") ? "1:1" : constraints.aspectRatios[0];
        return imageSizeLabel(config.size).replace(/^(\d+)k/i, "$1K");
    })();
    const audioVoiceSummary = constraints?.audioVoices?.length
        ? (constraints.audioVoices.find((item) => item.value === config.audioVoice) ?? constraints.audioVoices[0]).label
        : audioVoiceLabel(config.audioVoice);
    // What will be made: the nearest the model can do, as in the panel and on the canvas.
    const nearest = (value: string, options?: readonly (string | number)[]) => {
        const number = (option: string | number) => Number.parseFloat(String(option)) || 0;
        return options?.length ? String(options.reduce((best, option) => Math.abs(number(option) - number(value)) < Math.abs(number(best) - number(value)) ? option : best)) : value;
    };
    const summary = type === "agent" ? "" : type === "image"
        ? `${effectiveImageRatio} · ${t("composer.imageCount", { count: effectiveImageCount })}`
        : type === "video"
            ? `${videoResolutionLabel(nearest(config.vquality, constraints?.resolutions))} · ${videoSizeLabel(config.videoSize)} · ${videoSecondsLabel(nearest(config.videoSeconds, constraints?.durationsSec))}`
            : constraints?.hideAudioExtras
                ? audioVoiceSummary
                : `${audioVoiceSummary} · ${audioFormatLabel(config.audioFormat)} · ${audioSpeedLabel(config.audioSpeed)}`;
    return (
        <div className={inline ? "relative w-full" : "relative shrink-0 px-3 [@media(max-height:600px)]:max-h-[75dvh] [@media(max-height:600px)]:overflow-y-auto pb-3 sm:px-6 sm:pb-5"}>
            <div className="mx-auto max-w-[1000px] rounded-2xl border border-border bg-card p-3 text-card-foreground shadow-[0_10px_35px_rgba(0,0,0,0.09)] transition-[border-color] focus-within:border-primary/60 sm:p-4"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                    event.preventDefault();
                    onAddFiles(Array.from(event.dataTransfer.files));
                }}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-2.5">
                    <div className="flex w-full items-center justify-between gap-0.5 sm:w-auto sm:gap-1" role="group" aria-label={t("composer.typeLabel")}>
                        {visibleCreateTypes.map(([value, label, Icon]) => (
                            <button key={value} type="button" aria-pressed={type === value}
                                className={cn("relative flex min-h-9 flex-1 items-center justify-center gap-1 rounded-lg px-1 text-xs font-medium transition-colors sm:flex-none sm:gap-2 sm:px-3 sm:text-sm",
                                    type === value ? "text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
                                onClick={() => onTypeChange(value)}>
                                {type === value && <motion.span layoutId={typeIndicatorId} className="absolute inset-0 rounded-lg bg-primary/10" transition={{ type: "spring", stiffness: 500, damping: 34 }} />}
                                <Icon className="relative hidden size-4 min-[380px]:block" />
                                <span className="relative">{t(label)}</span>
                            </button>
                        ))}
                    </div>
                    <div className="flex min-w-0 flex-wrap items-center gap-1 max-sm:w-full max-sm:justify-between [&_button]:min-h-10 [&_button]:gap-1 [&_button]:px-2 max-sm:[&_button]:px-1 max-sm:[&_button]:text-xs">
                        <Button type="button" variant="ghost" size="sm" title={t("composer.addReference")} onClick={() => fileInput.current?.click()}>
                            <ImagePlus />{t("composer.reference")}
                        </Button>
                        <Button type="button" variant="ghost" size="sm" onClick={onOpenAssets}><FolderOpen />{t("composer.myAssets")}</Button>
                        <Button type="button" variant="ghost" size="sm" onClick={onOpenPrompts}><BookOpen />{t("composer.examples")}</Button>
                    </div>
                </div>
                {references.length > 0 && <div className="mb-2 flex items-center gap-2 overflow-x-auto">
                    <TooltipProvider delayDuration={120}>
                        {references.map((item, index) => (
                            <Tooltip key={item.id}>
                                <TooltipTrigger asChild>
                                    <div className="group relative h-[72px] w-14 shrink-0 overflow-hidden rounded-lg border">
                                        <button type="button" className="block size-full cursor-zoom-in" aria-label={t("composer.viewReference", { name: item.name })} onClick={() => onPreviewReference(item, references)}>
                                            {item.storageKey
                                                ? <ImageThumbnail storageKey={item.storageKey} alt={item.name} className="size-full" />
                                                : item.url || item.dataUrl ? <img src={item.url || item.dataUrl} alt={item.name} className="size-full object-cover" /> : null}
                                        </button>
                                        <button type="button" className="absolute right-1 top-1 rounded-full bg-background/90 p-1 text-foreground shadow-sm sm:opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => onRemoveReference(item.id)}>
                                            <X className="size-3" />
                                            <span className="sr-only">{t("composer.removeReference")}</span>
                                        </button>
                                    </div>
                                </TooltipTrigger>
                                <TooltipContent side="top" sideOffset={8} className="border-0 bg-transparent p-0 text-inherit shadow-none [&>svg]:hidden">
                                    <div className="overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-xl">
                                        {item.storageKey
                                            ? <ImageThumbnail storageKey={item.storageKey} alt={item.name} className="size-32" />
                                            : item.url || item.dataUrl ? <img src={item.url || item.dataUrl} alt={item.name} className="size-32 object-cover" /> : null}
                                        <div className="max-w-32 truncate border-t px-2 py-1 text-[11px]">{t("composer.referenceCaption", { index: index + 1, name: item.name })}</div>
                                    </div>
                                </TooltipContent>
                            </Tooltip>
                        ))}
                    </TooltipProvider>
                </div>}
                <CreationPromptEditor
                    value={prompt}
                    references={references}
                    placeholder={t(`composer.placeholders.${type}`)}
                    onChange={onPromptChange}
                    submitOnEnter={type === "agent"}
                    onSubmit={() => { if (!disabled) onGenerate(); }}
                />
                <div className="mt-3 flex flex-wrap items-center gap-2">
                    {models.length ? <ModelPicker
                        config={config}
                        value={activeModel}
                        capability={capability}
                        onChange={(model) => updateConfig(modelKey, model)}
                        className="min-h-10 min-w-24 flex-1 rounded-lg sm:max-w-[240px]"
                    /> : <>
                        <span role="status" className="text-sm text-muted-foreground">{t("composer.unavailable", { mode: t(`composer.types.${type}Short`) })}</span>
                        <Button type="button" variant="outline" className="min-h-10" onClick={() => openConfigDialog(false)}>{t("actions.settings")}</Button>
                    </>}
                    {!models.length ? null : type === "agent" ? <CreateAgentSettings /> : <Popover>
                        <PopoverTrigger asChild>
                            <Button type="button" variant="outline" aria-label={t("composer.parameters")} className="min-h-10 shrink-0 rounded-lg px-2.5 font-normal sm:px-3">
                                <SlidersHorizontal data-icon="inline-start" />
                                <span className="md:hidden">{t("composer.options")}</span>
                                <span className="hidden truncate md:inline">{summary}</span>
                            </Button>
                        </PopoverTrigger>
                        <PopoverContent align="start" side="top" collisionPadding={12} onOpenAutoFocus={(event) => event.preventDefault()}
                            className={cn("thin-scrollbar overflow-y-auto overscroll-contain p-4", type === "image" ? "max-h-[min(680px,var(--radix-popover-content-available-height,70dvh))] w-[min(520px,calc(100vw-24px))]" : "max-h-[min(560px,var(--radix-popover-content-available-height,70dvh))] w-[min(340px,calc(100vw-24px))]")}>
                            {type === "image"
                                ? <ImageSettingsPanel config={config} onConfigChange={(key, value) => updateConfig(key, value)} theme={theme} showTitle={false} className="w-full space-y-4" />
                                : type === "video"
                                    ? <VideoSettingsPanel config={config} onConfigChange={(key, value) => updateConfig(key, value)} theme={theme} showTitle={false} className="w-full space-y-4" />
                                    : <AudioSettingsPanel config={config} onConfigChange={(key, value) => updateConfig(key, value)} theme={theme} showTitle={false} className="w-full space-y-4" />}
                        </PopoverContent>
                    </Popover>}
                    <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2 max-sm:w-full">
                        {type === "agent" || running || !hasModel ? null : <GenerationCost showLabel capability={type} model={activeModel} count={type === "image" ? effectiveImageCount : 1} prompt={prompt} config={config} />}
                        <Button type="button" className="min-h-11 shrink-0 rounded-lg px-3 sm:px-5" title={running || type === "agent" ? undefined : t("composer.shortcut")} aria-keyshortcuts={running ? undefined : type === "agent" ? "Enter" : "Control+Enter Meta+Enter"} disabled={running ? !onStop : disabled} aria-busy={running} onClick={running && onStop ? onStop : onGenerate}>
                            {running && onStop ? <Square className="size-4 fill-current" /> : running ? <LoaderCircle className="animate-spin" /> : <Send />}
                            <span>{running && onStop ? t("composer.stop") : type === "agent" ? t("composer.ask") : t("composer.generate")}</span>
                        </Button>
                    </div>
                </div>
            </div>
            <input
                ref={fileInput}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(event) => {
                    if (event.target.files) onAddFiles(Array.from(event.target.files));
                    event.target.value = "";
                }}
            />
        </div>
    );
}
