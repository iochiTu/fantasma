import {
    ASPECT_RATIO_KEYS, FRAME_MODES, RENDER_RESOLUTIONS,
    type AspectRatio, type FrameMode, type RenderResolution,
} from "@fantasmai/contracts";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Check, Clapperboard, Ratio } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { openBuyCredits } from "../../billing";
import { useCredits } from "../../credits";
import { useAsset } from "../../stories/api";
import { isShortsOwnKey, needsSpeech, plannedSeconds, shortPlayback } from "../pipeline";
import { browserRendersShort, shortRenderCredits, useShortRenderSupport } from "../render-price";
import type { ShortProject } from "../store";

const ALL_ASPECTS: readonly AspectRatio[] = ["9:16", "16:9", "1:1"];
const ASPECT_BOX: Record<AspectRatio, string> = {
    "9:16": "h-16 w-9 sm:h-20 sm:w-[45px]",
    "16:9": "h-9 w-16 sm:h-[68px] sm:w-[121px]",
    "1:1": "size-14 sm:size-20",
};

export type ExportOptions = {
    aspects: AspectRatio[];
    resolution: RenderResolution;
    frameMode: FrameMode;
};

export function ExportFormatsDialog({ project, busy, hasVisuals, onExport }: {
    project: ShortProject;
    busy: boolean;
    hasVisuals: boolean;
    onExport: (options: ExportOptions) => void;
}) {
    const { t } = useTranslation("workbench");
    const [open, setOpen] = useState(false);
    return <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
            <Button type="button" className="min-h-11" variant={project.renders.length ? "outline" : "default"} disabled={busy || !hasVisuals}>
                <Ratio className="size-3.5" aria-hidden />
                {t("cloud.shorts.export.button")}
            </Button>
        </DialogTrigger>
        <DialogContent className="workbench-dialog max-h-[92dvh] overflow-y-auto gap-3 p-4 sm:max-w-xl sm:p-6">
            <DialogHeader>
                <DialogTitle>{t("cloud.shorts.export.title")}</DialogTitle>
                <DialogDescription>{t("cloud.shorts.export.hint")}</DialogDescription>
            </DialogHeader>
            {open && <ExportFormatsForm project={project} onExport={(options) => {
                setOpen(false);
                onExport(options);
            }} />}
        </DialogContent>
    </Dialog>;
}

function ExportFormatsForm({ project, onExport }: { project: ShortProject; onExport: (options: ExportOptions) => void }) {
    const { t } = useTranslation(["workbench", "common", "story", "errors"]);
    const ownKey = isShortsOwnKey();
    const credits = useCredits();
    const [aspects, setAspects] = useState<AspectRatio[]>([project.aspectRatio]);
    const [resolution, setResolution] = useState<RenderResolution>(project.resolution);
    const [frameMode, setFrameMode] = useState<FrameMode>("fit");
    const sample = project.shots.find((shot) => shot.localAssetId);
    const asset = useAsset(sample?.localAssetId);
    const thumbnail = asset?.thumbnailUrl ?? (sample?.visualKind === "image" ? asset?.url : undefined);

    const toggleAspect = (ratio: AspectRatio) => {
        setAspects((current) => current.includes(ratio) ? current.filter((item) => item !== ratio) : [...current, ratio]);
    };

    useShortRenderSupport();
    const seconds = plannedSeconds(project);
    const totalCredits = ownKey ? null : aspects.reduce((sum, ratio) => sum + shortRenderCredits(seconds, ratio, resolution), 0);
    const support = aspects.map((ratio) => browserRendersShort(ratio, resolution));
    const checking = support.includes(undefined);
    const unsupported = support.includes(false) && (ownKey || shortPlayback(project)?.canRenderOnServer === false);
    const insufficient = !checking && !unsupported && totalCredits !== null && credits !== undefined && totalCredits > credits.available;
    const chipClass = (selected: boolean) =>
        `inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-3 text-sm transition-colors ${selected ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`;

    return <div className="flex flex-col gap-3 sm:gap-4">
        <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.export.aspectsLabel")}</span>
            <div role="group" aria-label={t("cloud.shorts.export.aspectsLabel")} className="grid gap-2 sm:grid-cols-3">
                {ALL_ASPECTS.map((ratio) => {
                    const selected = aspects.includes(ratio);
                    return <button
                        key={ratio}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleAspect(ratio)}
                        className={`relative flex items-center gap-2 rounded-xl border px-2 py-1.5 text-left transition-colors sm:flex-col sm:py-3 sm:text-center ${selected ? "border-primary bg-primary/10" : "border-border hover:bg-accent/40"}`}
                    >
                        <span className="grid size-16 shrink-0 place-items-center sm:h-20 sm:w-full" aria-hidden>
                            <span className={`overflow-hidden rounded-sm ${ASPECT_BOX[ratio]} ${thumbnail ? "bg-black" : "border-2 border-current"}`}>
                                {thumbnail && <img src={thumbnail} alt="" className={`size-full ${frameMode === "fit" ? "object-contain" : "object-cover"}`} />}
                            </span>
                        </span>
                        <span className="pr-6 sm:pr-0">
                            <span className="block text-sm font-semibold">{t(`story:aspect.${ASPECT_RATIO_KEYS[ratio]}`)}</span>
                            <span className="block text-xs text-muted-foreground">{t(`cloud.shorts.export.use_${ASPECT_RATIO_KEYS[ratio]}`)}</span>
                        </span>
                        {selected && <Check aria-hidden className="absolute right-1.5 top-1.5 size-5 rounded-full bg-primary p-0.5 text-primary-foreground" />}
                    </button>;
                })}
            </div>
        </div>

        <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.export.framingLabel")}</span>
            <div role="group" aria-label={t("cloud.shorts.export.framingLabel")} className="flex flex-wrap gap-1.5">
                {FRAME_MODES.map((mode) => (
                    <button key={mode} type="button" aria-pressed={frameMode === mode}
                        onClick={() => setFrameMode(mode)} className={chipClass(frameMode === mode)}>
                        {t(`cloud.shorts.export.frame_${mode}`)}
                    </button>
                ))}
            </div>
            <p className="text-xs text-muted-foreground">{t(`cloud.shorts.export.frameHint_${frameMode}`)}</p>
        </div>

        <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.settings.resolutionLabel")}</span>
            <div role="group" aria-label={t("cloud.shorts.settings.resolutionLabel")} className="flex flex-wrap gap-1.5">
                {RENDER_RESOLUTIONS.map((res) => (
                    <button key={res} type="button" aria-pressed={resolution === res}
                        onClick={() => setResolution(res)} className={chipClass(resolution === res)}>
                        {t(`cloud.shorts.export.quality_${res}`)}
                    </button>
                ))}
            </div>
        </div>

        {unsupported ? <p role="alert" className="text-sm text-destructive">{t("cloud.shorts.export.unsupported")}</p>
            : project.shots.some((shot) => !shot.localAssetId || needsSpeech(project, shot)) &&
            <p className="rounded-lg bg-muted p-2.5 text-sm">{t("cloud.shorts.export.incomplete")}</p>}
        <div className="sticky -bottom-4 flex flex-wrap items-center justify-between gap-2 border-t border-border bg-background py-2 text-sm sm:-bottom-6">
            <div role="status" className="min-w-24 flex-1 font-medium">
                {!aspects.length ? t("cloud.shorts.export.selectOne")
                    : checking ? t("common:status.loading")
                    : unsupported ? null
                    : ownKey ? t("cloud.shorts.export.ownKeyNote")
                    : t("cloud.shorts.estimatedCost", { credits: t("common:credits.amount", { count: totalCredits ?? 0 }) })}
                {!unsupported && !ownKey && credits && <p className={`text-xs ${insufficient ? "text-destructive" : "text-muted-foreground"}`}>
                    {t("common:credits.available", { credits: t("common:credits.amount", { count: credits.available }) })}
                </p>}
            </div>
            {insufficient ? (
                <Button type="button" className="min-h-11" variant="outline" onClick={() => openBuyCredits("buy")}>
                    {t("common:credits.buyAction")}
                </Button>
            ) : (
                <Button type="button" className="min-h-11" disabled={!aspects.length || checking || unsupported} onClick={() => onExport({ aspects, resolution, frameMode })}>
                    <Clapperboard className="size-3.5" aria-hidden />
                    {aspects.length ? t("cloud.shorts.export.start", { count: aspects.length }) : t("cloud.shorts.export.button")}
                </Button>
            )}
        </div>
    </div>;
}
