import { renderSize } from "@fantasmai/contracts";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { BookmarkPlus, Download, Image as ImageIcon, Loader2, Upload } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { readFile, saveFile, videoFrameAt } from "../../stories/files";
import { libraryAsset } from "../../stories/local-store";
import { COVER_THEMES, drawCoverToCanvas, renderCoverBlob, type CoverTheme } from "../branding";
import { problemMessage } from "../pipeline";
import type { ShortProject } from "../store";
import { ShotThumb } from "./script-panel";

export function CoverDialog({ project, busy }: { project: ShortProject; busy: boolean }) {
    const { t } = useTranslation("workbench");
    const [open, setOpen] = useState(false);

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
                <Button type="button" size="sm" variant="outline" disabled={busy}>
                    <ImageIcon className="size-3.5" aria-hidden />
                    {t("cloud.shorts.cover.button")}
                </Button>
            </DialogTrigger>
            <DialogContent className="workbench-dialog max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle>{t("cloud.shorts.cover.title")}</DialogTitle>
                    <DialogDescription>{t("cloud.shorts.cover.hint")}</DialogDescription>
                </DialogHeader>
                {open ? <CoverSession project={project} /> : null}
            </DialogContent>
        </Dialog>
    );
}

function loadHtmlImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("Cover background image failed to load"));
        img.src = url;
    });
}

function CoverSession({ project }: { project: ShortProject }) {
    const { t } = useTranslation(["workbench", "common"]);
    const readyShots = useMemo(
        () => project.shots.filter((shot) => Boolean(shot.localAssetId)),
        [project.shots],
    );
    const [sourceId, setSourceId] = useState<string>(() => readyShots[0]?.localAssetId ?? "");
    const [customFileUrl, setCustomFileUrl] = useState<string | null>(null);
    const [loadedImage, setLoadedImage] = useState<{ img: HTMLImageElement; width: number; height: number } | null>(null);
    const [loadingImage, setLoadingImage] = useState(false);
    const [headline, setHeadline] = useState(() => (project.title || project.topic || "").trim());
    const [badge, setBadge] = useState(() =>
        project.episodeNumber ? t("cloud.shorts.series.episodeBadge", { number: project.episodeNumber }) : "",
    );
    const [subtitle, setSubtitle] = useState(() => project.branding?.watermark ?? "");
    const [theme, setTheme] = useState<CoverTheme>("drama");
    const [showGridGuide, setShowGridGuide] = useState(() => project.aspectRatio === "9:16");
    const [exporting, setExporting] = useState(false);

    const canvasRef = useRef<HTMLCanvasElement>(null);
    const uploadRef = useRef<HTMLInputElement>(null);
    const gridGuideId = useId();
    const previewSize = useMemo(() => renderSize(project.aspectRatio, "720p"), [project.aspectRatio]);

    useEffect(() => {
        return () => {
            if (customFileUrl) URL.revokeObjectURL(customFileUrl);
        };
    }, [customFileUrl]);

    useEffect(() => {
        let canceled = false;
        let tempUrl: string | null = null;
        async function loadSource() {
            if (customFileUrl) {
                setLoadingImage(true);
                try {
                    const img = await loadHtmlImage(customFileUrl);
                    if (!canceled) setLoadedImage({ img, width: img.naturalWidth, height: img.naturalHeight });
                } catch {
                    if (!canceled) setLoadedImage(null);
                } finally {
                    if (!canceled) setLoadingImage(false);
                }
                return;
            }
            if (!sourceId) {
                setLoadedImage(null);
                return;
            }
            setLoadingImage(true);
            try {
                const asset = libraryAsset(sourceId);
                const blob = asset?.kind === "video"
                    ? await videoFrameAt(sourceId, 0.2)
                    : await readFile(sourceId);
                if (canceled) return;
                tempUrl = URL.createObjectURL(blob);
                const img = await loadHtmlImage(tempUrl);
                if (!canceled) setLoadedImage({ img, width: img.naturalWidth, height: img.naturalHeight });
            } catch {
                if (!canceled) setLoadedImage(null);
            } finally {
                if (tempUrl) URL.revokeObjectURL(tempUrl);
                if (!canceled) setLoadingImage(false);
            }
        }
        void loadSource();
        return () => {
            canceled = true;
            if (tempUrl) URL.revokeObjectURL(tempUrl);
        };
    }, [sourceId, customFileUrl]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        drawCoverToCanvas(canvas, {
            image: loadedImage?.img ?? null,
            imageWidth: loadedImage?.width ?? 0,
            imageHeight: loadedImage?.height ?? 0,
            aspectRatio: project.aspectRatio,
            title: headline || t("cloud.shorts.defaultTitle"),
            badge,
            subtitle,
            theme,
        });
    }, [loadedImage, project.aspectRatio, headline, badge, subtitle, theme, t]);

    const cleanBaseName = () => {
        const clean = (headline || project.title || project.topic).trim().replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").slice(0, 60).trim();
        return clean || "short";
    };

    const renderHighRes = () => renderCoverBlob({
        image: loadedImage?.img ?? null,
        imageWidth: loadedImage?.width ?? 0,
        imageHeight: loadedImage?.height ?? 0,
        aspectRatio: project.aspectRatio,
        title: headline || t("cloud.shorts.defaultTitle"),
        badge,
        subtitle,
        theme,
        resolution: "1080p",
    });

    const handleDownload = async () => {
        if (exporting) return;
        setExporting(true);
        try {
            const { blob } = await renderHighRes();
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = `${cleanBaseName()}-cover.png`;
            anchor.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (error) {
            toast.error(problemMessage(error, t("common:status.error")), workbenchMessageOptions.error);
        } finally {
            setExporting(false);
        }
    };

    const handleSaveAsset = async () => {
        if (exporting) return;
        setExporting(true);
        try {
            const { blob, width, height } = await renderHighRes();
            await saveFile(blob, {
                kind: "image",
                width,
                height,
                title: `${cleanBaseName()} · ${t("cloud.shorts.cover.button")}`,
                source: t("cloud.shorts.source"),
                metadata: { shortId: project.id, cover: true },
            });
            toast.success(t("cloud.shorts.cover.savedToast"), workbenchMessageOptions.success);
        } catch (error) {
            toast.error(problemMessage(error, t("common:status.error")), workbenchMessageOptions.error);
        } finally {
            setExporting(false);
        }
    };

    return (
        <div className="grid gap-4 sm:grid-cols-[minmax(0,220px)_1fr]">
            <div className="flex flex-col items-center gap-2">
                <div className="relative inline-block overflow-hidden rounded-xl border border-border bg-black shadow-md">
                    <canvas
                        ref={canvasRef}
                        width={previewSize.width}
                        height={previewSize.height}
                        className="block max-h-[24rem] w-auto max-w-full"
                    />
                    {loadingImage ? (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/40 text-white">
                            <Loader2 className="size-6 animate-spin" aria-hidden />
                        </div>
                    ) : null}
                    {showGridGuide && project.aspectRatio === "9:16" ? <>
                        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[12.5%] border-b border-dashed border-amber-400/90 bg-black/45" />
                        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-[12.5%] border-t border-dashed border-amber-400/90 bg-black/45" />
                    </> : null}
                </div>
                {project.aspectRatio === "9:16" ? (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Switch id={gridGuideId} checked={showGridGuide} onCheckedChange={setShowGridGuide} />
                        <label htmlFor={gridGuideId}>{t("cloud.shorts.cover.gridGuide")}</label>
                    </div>
                ) : null}
                {showGridGuide && project.aspectRatio === "9:16" ? (
                    <p className="text-center text-[11px] text-muted-foreground">{t("cloud.shorts.cover.gridGuideHint")}</p>
                ) : null}
            </div>

            <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.cover.sourceLabel")}</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                        {readyShots.map((shot) => {
                            const selected = !customFileUrl && sourceId === shot.localAssetId;
                            return (
                                <button
                                    key={shot.id}
                                    type="button"
                                    aria-pressed={selected}
                                    onClick={() => {
                                        setCustomFileUrl(null);
                                        setSourceId(shot.localAssetId ?? "");
                                    }}
                                    className={`overflow-hidden rounded-md border p-0.5 transition-all ${selected ? "border-primary ring-2 ring-primary/40" : "border-border opacity-80 hover:opacity-100"}`}
                                >
                                    <ShotThumb shot={shot} aspect="1:1" running={false} />
                                </button>
                            );
                        })}
                        <input
                            ref={uploadRef}
                            type="file"
                            accept="image/*"
                            hidden
                            onChange={(event) => {
                                const file = event.target.files?.[0];
                                event.target.value = "";
                                if (file) setCustomFileUrl(URL.createObjectURL(file));
                            }}
                        />
                        <Button type="button" size="sm" variant="outline" onClick={() => uploadRef.current?.click()}>
                            <Upload className="size-3.5" aria-hidden />
                            {t("cloud.shorts.cover.uploadPhoto")}
                        </Button>
                    </div>
                </div>

                <label className="flex flex-col gap-1 text-xs">
                    <span className="font-medium text-muted-foreground">{t("cloud.shorts.cover.headlineLabel")}</span>
                    <Input
                        maxLength={80}
                        value={headline}
                        placeholder={t("cloud.shorts.cover.headlinePlaceholder")}
                        onChange={(event) => setHeadline(event.target.value)}
                    />
                </label>

                <div className="grid gap-2.5 sm:grid-cols-2">
                    <label className="flex flex-col gap-1 text-xs">
                        <span className="font-medium text-muted-foreground">{t("cloud.shorts.cover.badgeLabel")}</span>
                        <Input
                            maxLength={24}
                            value={badge}
                            placeholder={t("cloud.shorts.cover.badgePlaceholder")}
                            onChange={(event) => setBadge(event.target.value)}
                        />
                    </label>
                    <label className="flex flex-col gap-1 text-xs">
                        <span className="font-medium text-muted-foreground">{t("cloud.shorts.cover.subtitleLabel")}</span>
                        <Input
                            maxLength={60}
                            value={subtitle}
                            placeholder={t("cloud.shorts.branding.watermarkPlaceholder")}
                            onChange={(event) => setSubtitle(event.target.value)}
                        />
                    </label>
                </div>

                <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.cover.themeLabel")}</span>
                    <div className="flex flex-wrap gap-1.5">
                        {COVER_THEMES.map((option) => (
                            <button
                                key={option}
                                type="button"
                                aria-pressed={theme === option}
                                onClick={() => setTheme(option)}
                                className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${theme === option ? "border-primary bg-primary/15 text-primary" : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"}`}
                            >
                                {t(`cloud.shorts.cover.theme_${option}`)}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="mt-1 flex flex-wrap justify-end gap-2 border-t border-border pt-3">
                    <Button type="button" variant="outline" size="sm" disabled={exporting} onClick={() => void handleSaveAsset()}>
                        {exporting ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <BookmarkPlus className="size-3.5" aria-hidden />}
                        {t("cloud.shorts.cover.saveAsset")}
                    </Button>
                    <Button type="button" size="sm" disabled={exporting} onClick={() => void handleDownload()}>
                        {exporting ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Download className="size-3.5" aria-hidden />}
                        {t("cloud.shorts.cover.downloadPng")}
                    </Button>
                </div>
            </div>
        </div>
    );
}
