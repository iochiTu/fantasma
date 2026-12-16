import {
    ASPECT_RATIO_KEYS, RENDER_LIMITS, SHORT_LIMITS, SHORT_TARGETS_SEC, type AspectRatio, type StillMotion,
} from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import type { CanvasAssetInput } from "@infinite-canvas/plugin-sdk";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { AssetPickerModal } from "@workbench/components/canvas/asset-picker-modal";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import {
    ArrowDown, ArrowUp, FolderOpen, ImageIcon, Loader2, Mic, Plus, RefreshCw, Sparkles, Trash2, Upload, Video,
} from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAsset } from "../../stories/api";
import { Card } from "../../stories/cards";
import { AssetAudio, AssetImage, Frame } from "../../stories/media";
import { problemMessage, resolvePickedAsset, saveUploadedShortAsset } from "../pipeline";
import { newShortShot, type ShortProject, type ShortProjectShot, type StylePresetId } from "../store";

const STYLE_PRESETS: readonly StylePresetId[] = ["cinematic", "energetic", "documentary", "minimal", "anime", "custom"];
const CONTENT_LOCALES = ["en", "zh-CN", "es", "ja", "pt-BR"] as const;
const SHOT_DURATIONS = [3, 4, 5, 6, 8, 10, 12, 15] as const;
const STARTER_TOPIC_KEYS = ["morningCoffee", "nightCity", "productivity", "cosmos"] as const;

type ScriptPanelProps = {
    project: ShortProject;
    busy: boolean;
    onUpdate: (updater: (current: ShortProject) => ShortProject) => void;
    onDraftScript: () => void;
    onGenerateVisual: (shotId: string) => void;
    onGenerateVoice: (shotId: string) => void;
};

function ShotThumb({ shot, aspect }: { shot: ShortProjectShot; aspect: AspectRatio }) {
    const asset = useAsset(shot.localAssetId);
    const running = shot.visualStatus === "running";
    if (running) {
        return <Frame aspect={aspect} className="w-24 shrink-0">
            <Loader2 className="size-5 animate-spin" aria-hidden />
        </Frame>;
    }
    if (shot.localAssetId && asset?.kind === "image") {
        return <AssetImage assetId={shot.localAssetId} aspect={aspect} alt="" thumb className="w-24 shrink-0" />;
    }
    if (shot.localAssetId && asset?.kind === "video") {
        return <Frame aspect={aspect} className="w-24 shrink-0 bg-black">
            {asset.thumbnailUrl
                ? <img src={asset.thumbnailUrl} alt="" draggable={false} className="size-full object-cover" />
                : <video src={`${asset.url}#t=0.1`} muted playsInline preload="metadata" className="size-full object-cover" />}
        </Frame>;
    }
    return <Frame aspect={aspect} className="w-24 shrink-0">
        {shot.visualKind === "image" ? <ImageIcon className="size-5" aria-hidden /> : <Video className="size-5" aria-hidden />}
    </Frame>;
}

export function ScriptPanel({
    project,
    busy,
    onUpdate,
    onDraftScript,
    onGenerateVisual,
    onGenerateVoice,
}: ScriptPanelProps) {
    const { t, i18n } = useTranslation(["workbench", "common", "story"]);
    const [pickerShotId, setPickerShotId] = useState<string | null>(null);
    const uploadTargetRef = useRef<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const updateShot = (shotId: string, updater: (shot: ShortProjectShot) => ShortProjectShot) => {
        onUpdate((current) => ({
            ...current,
            shots: current.shots.map((shot) => (shot.id === shotId ? updater(shot) : shot)),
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
        if (project.shots.length >= RENDER_LIMITS.clips) return;
        const kind = project.visualSource === "ai-image" ? "image" : "video";
        onUpdate((current) => ({
            ...current,
            shots: [...current.shots, newShortShot(kind, 5)],
        }));
    };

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
        const durationSec = asset.kind === "video" && typeof asset.metadata?.durationSec === "number"
            ? Math.max(1, Math.round(asset.metadata.durationSec * 10) / 10)
            : undefined;
        updateShot(pickerShotId, (shot) => ({
            ...shot,
            localAssetId: asset.id,
            serverAssetId: undefined,
            visualKind: asset.kind === "image" ? "image" : "video",
            ...(durationSec ? { durationSec } : {}),
            visualStatus: "done",
            visualError: undefined,
        }));
        return true;
    };

    const handleUploadFile = async (file: File) => {
        const shotId = uploadTargetRef.current;
        uploadTargetRef.current = null;
        if (!shotId) return;
        try {
            const saved = await saveUploadedShortAsset(file, ["image", "video"]);
            updateShot(shotId, (shot) => ({
                ...shot,
                localAssetId: saved.assetId,
                serverAssetId: undefined,
                visualKind: saved.kind === "image" ? "image" : "video",
                ...(saved.durationSec ? { durationSec: Math.max(1, Math.round(saved.durationSec * 10) / 10) } : {}),
                visualStatus: "done",
                visualError: undefined,
            }));
        } catch (error) {
            toast.error(problemMessage(error, t("common:status.error")), workbenchMessageOptions.error);
        }
    };

    const secondsText = (value: number) => formatNumber(i18n.language, value, { style: "unit", unit: "second", unitDisplay: "short" });

    return <div className="flex flex-col gap-4">
        <Card title={t("cloud.shorts.script.cardTitle")} hint={t("cloud.shorts.script.cardHint")}>
            <label className="flex flex-col gap-1.5 text-sm">
                <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.script.topicLabel")}</span>
                <Textarea
                    rows={3}
                    disabled={busy}
                    maxLength={SHORT_LIMITS.ideaChars}
                    value={project.topic}
                    placeholder={t("cloud.shorts.script.topicPlaceholder")}
                    onChange={(event) => onUpdate((current) => ({ ...current, topic: event.target.value }))}
                />
            </label>

            <div className="flex flex-wrap gap-1.5">
                {STARTER_TOPIC_KEYS.map((key) => {
                    const text = t(`cloud.shorts.script.starters.${key}`);
                    return <button key={key} type="button" disabled={busy}
                        onClick={() => onUpdate((current) => ({ ...current, topic: text }))}
                        className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50">
                        {text}
                    </button>;
                })}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.script.durationLabel")}</span>
                    <div className="flex flex-wrap gap-1.5">
                        {SHORT_TARGETS_SEC.map((sec) => <button key={sec} type="button" disabled={busy}
                            aria-pressed={project.targetSec === sec}
                            onClick={() => onUpdate((current) => ({ ...current, targetSec: sec }))}
                            className={`inline-flex h-8 items-center rounded-full border px-3 text-xs transition-colors disabled:opacity-60 ${project.targetSec === sec ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`}>
                            {secondsText(sec)}
                        </button>)}
                    </div>
                </div>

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
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-xs text-muted-foreground">
                    {t(`story:aspect.${ASPECT_RATIO_KEYS[project.aspectRatio]}`)} · {project.resolution}
                </span>
                <Button type="button" variant="secondary" size="sm" disabled={busy || !project.topic.trim()} onClick={onDraftScript}>
                    <Sparkles className="size-4" aria-hidden />
                    {t(project.shots.length ? "cloud.shorts.script.redraftButton" : "cloud.shorts.script.draftButton")}
                </Button>
            </div>
        </Card>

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

            <input ref={fileInputRef} type="file" accept="image/*,video/*" className="hidden" onChange={(event) => {
                const picked = event.target.files?.[0];
                event.target.value = "";
                if (picked) void handleUploadFile(picked);
            }} />

            {!project.shots.length ? <div className="rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
                {t("cloud.shorts.shots.empty")}
            </div> : <ul className="flex flex-col gap-3">
                {project.shots.map((shot, index) => {
                    const shotBusy = busy || shot.visualStatus === "running" || shot.voiceStatus === "running";
                    const canAddCaption = Boolean(shot.caption.trim());
                    return <li key={shot.id} className="flex flex-col gap-2.5 rounded-lg border border-border bg-background/50 p-3">
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-muted-foreground">
                                {t("cloud.shorts.shots.shotNumber", { number: index + 1 })}
                            </span>
                            <div className="flex items-center gap-1">
                                <button type="button" disabled={shotBusy}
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
                                <Select value={String(shot.durationSec)} disabled={shotBusy}
                                    onValueChange={(val) => updateShot(shot.id, (current) => ({ ...current, durationSec: Number(val) }))}>
                                    <SelectTrigger className="h-6 w-16 px-2 text-[11px]">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {SHOT_DURATIONS.map((sec) => <SelectItem key={sec} value={String(sec)}>{secondsText(sec)}</SelectItem>)}
                                    </SelectContent>
                                </Select>
                                {shot.visualKind === "image" ? <Select value={shot.motion} disabled={shotBusy}
                                    onValueChange={(val) => updateShot(shot.id, (current) => ({ ...current, motion: val as StillMotion }))}>
                                    <SelectTrigger className="h-6 w-24 px-2 text-[11px]">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="zoom_in">{t("cloud.shorts.shots.motionZoom")}</SelectItem>
                                        <SelectItem value="none">{t("cloud.shorts.shots.motionNone")}</SelectItem>
                                    </SelectContent>
                                </Select> : null}
                                <Button type="button" size="icon-sm" variant="ghost" disabled={shotBusy || index === 0}
                                    aria-label={t("cloud.shorts.shots.moveUp")} onClick={() => moveShot(index, -1)}>
                                    <ArrowUp className="size-3.5" aria-hidden />
                                </Button>
                                <Button type="button" size="icon-sm" variant="ghost" disabled={shotBusy || index === project.shots.length - 1}
                                    aria-label={t("cloud.shorts.shots.moveDown")} onClick={() => moveShot(index, 1)}>
                                    <ArrowDown className="size-3.5" aria-hidden />
                                </Button>
                                <Button type="button" size="icon-sm" variant="ghost" disabled={shotBusy}
                                    aria-label={t("cloud.shorts.shots.remove")} onClick={() => removeShot(shot.id)}>
                                    <Trash2 className="size-3.5" aria-hidden />
                                </Button>
                            </div>
                        </div>

                        <div className="flex items-start gap-3">
                            <ShotThumb shot={shot} aspect={project.aspectRatio} />
                            <div className="flex min-w-0 flex-1 flex-col gap-2">
                                <Textarea
                                    rows={2}
                                    disabled={shotBusy}
                                    value={shot.prompt}
                                    placeholder={t("cloud.shorts.shots.promptPlaceholder")}
                                    aria-label={t("cloud.shorts.shots.promptLabel")}
                                    onChange={(event) => updateShot(shot.id, (current) => ({ ...current, prompt: event.target.value }))}
                                    className="min-h-[60px] text-xs"
                                />
                                <Input
                                    disabled={shotBusy}
                                    maxLength={SHORT_LIMITS.captionChars}
                                    value={shot.caption}
                                    placeholder={t("cloud.shorts.shots.captionPlaceholder")}
                                    aria-label={t("cloud.shorts.shots.captionLabel")}
                                    onChange={(event) => updateShot(shot.id, (current) => ({ ...current, caption: event.target.value }))}
                                    className="h-8 text-xs"
                                />
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                            {project.visualSource !== "library" ? <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs"
                                disabled={shotBusy || !shot.prompt.trim()} onClick={() => onGenerateVisual(shot.id)}>
                                <RefreshCw className={`size-3 ${shot.visualStatus === "running" ? "animate-spin" : ""}`} aria-hidden />
                                {t(shot.localAssetId ? "cloud.shorts.shots.regenVisual" : "cloud.shorts.shots.makeVisual")}
                            </Button> : null}
                            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs"
                                disabled={shotBusy} onClick={() => setPickerShotId(shot.id)}>
                                <FolderOpen className="size-3" aria-hidden />
                                {t("cloud.shorts.shots.pickLibrary")}
                            </Button>
                            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs"
                                disabled={shotBusy} onClick={() => { uploadTargetRef.current = shot.id; fileInputRef.current?.click(); }}>
                                <Upload className="size-3" aria-hidden />
                                {t("cloud.shorts.shots.upload")}
                            </Button>
                            {project.voiceoverEnabled && canAddCaption ? <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs"
                                disabled={shotBusy} onClick={() => onGenerateVoice(shot.id)}>
                                <Mic className={`size-3 ${shot.voiceStatus === "running" ? "animate-spin" : ""}`} aria-hidden />
                                {t(shot.voiceLocalAssetId ? "cloud.shorts.shots.regenVoice" : "cloud.shorts.shots.makeVoice")}
                            </Button> : null}
                        </div>

                        {shot.voiceLocalAssetId ? <AssetAudio assetId={shot.voiceLocalAssetId} label={t("cloud.shorts.voiceLabel")} /> : null}
                        {shot.visualError ? <p className="text-xs text-destructive">{shot.visualError}</p> : null}
                        {shot.voiceError ? <p className="text-xs text-destructive">{shot.voiceError}</p> : null}
                    </li>;
                })}
            </ul>}

            {project.shots.length < RENDER_LIMITS.clips ? <Button type="button" variant="outline" size="sm" disabled={busy} onClick={addShot}>
                <Plus className="size-4" aria-hidden />
                {t("cloud.shorts.shots.add")}
            </Button> : null}
        </Card>

        <AssetPickerModal
            open={Boolean(pickerShotId)}
            onInsert={handlePickedAsset}
            onClose={() => setPickerShotId(null)}
        />
    </div>;
}
