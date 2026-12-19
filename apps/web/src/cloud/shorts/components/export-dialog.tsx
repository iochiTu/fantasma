import {
    ASPECT_RATIO_KEYS, FRAME_MODES, RENDER_RESOLUTIONS,
    type AspectRatio, type FrameMode, type RenderResolution,
} from "@fantasmai/contracts";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Clapperboard, Ratio } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { openBuyCredits } from "../../billing";
import { useCredits } from "../../credits";
import { isShortsOwnKey, plannedSeconds } from "../pipeline";
import { shortRenderCredits, useShortRenderSupport } from "../render-price";
import type { ShortProject } from "../store";

const ALL_ASPECTS: readonly AspectRatio[] = ["9:16", "16:9", "1:1"];
const ASPECT_BOX: Record<AspectRatio, string> = {
    "9:16": "h-7 w-4",
    "16:9": "h-4 w-7",
    "1:1": "h-5 w-5",
};

type ExportOptions = {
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
            <Button type="button" size="sm" variant="outline" disabled={busy || !hasVisuals}>
                <Ratio className="size-3.5" aria-hidden />
                {t("cloud.shorts.export.button")}
            </Button>
        </DialogTrigger>
        <DialogContent className="workbench-dialog max-h-[92dvh] overflow-y-auto sm:max-w-lg">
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
    const [aspects, setAspects] = useState<AspectRatio[]>([...ALL_ASPECTS]);
    const [resolution, setResolution] = useState<RenderResolution>(project.resolution);
    const [frameMode, setFrameMode] = useState<FrameMode>("fill");

    const toggleAspect = (ratio: AspectRatio) => {
        setAspects((current) => current.includes(ratio) ? current.filter((item) => item !== ratio) : [...current, ratio]);
    };

    useShortRenderSupport();
    const seconds = plannedSeconds(project);
    const totalCredits = ownKey ? null : aspects.reduce((sum, ratio) => sum + shortRenderCredits(seconds, ratio, resolution), 0);
    const insufficient = !ownKey && totalCredits !== null && credits !== undefined && totalCredits > credits.available;
    const chipClass = (selected: boolean) =>
        `inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs transition-colors ${selected ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`;

    return <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.export.aspectsLabel")}</span>
            <div className="grid gap-2 sm:grid-cols-3">
                {ALL_ASPECTS.map((ratio) => {
                    const selected = aspects.includes(ratio);
                    return <button
                        key={ratio}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleAspect(ratio)}
                        className={`flex flex-col items-center gap-1.5 rounded-lg border p-3 text-center transition-colors ${selected ? "border-primary bg-primary/10" : "border-border hover:bg-accent/40"}`}
                    >
                        <span className={`rounded-sm border-2 ${selected ? "border-primary" : "border-muted-foreground/60"} ${ASPECT_BOX[ratio]}`} aria-hidden />
                        <span className="text-xs font-semibold">{ratio} · {t(`story:aspect.${ASPECT_RATIO_KEYS[ratio]}`)}</span>
                        <span className="text-[11px] leading-tight text-muted-foreground">{t(`cloud.shorts.export.use_${ASPECT_RATIO_KEYS[ratio]}`)}</span>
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
            <div className="flex flex-wrap gap-1.5">
                {RENDER_RESOLUTIONS.map((res) => (
                    <button key={res} type="button" aria-pressed={resolution === res}
                        onClick={() => setResolution(res)} className={chipClass(resolution === res)}>
                        {t(`cloud.stories.render.quality_${res}`)}
                    </button>
                ))}
            </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs">
            <span className="text-muted-foreground">
                {!aspects.length
                    ? t("cloud.shorts.export.selectOne")
                    : ownKey
                        ? t("cloud.shorts.export.ownKeyNote")
                        : t("cloud.shorts.estimatedCost", { credits: t("common:credits.amount", { count: totalCredits ?? 0 }) })}
            </span>
            {insufficient ? (
                <Button type="button" size="sm" variant="outline" onClick={() => openBuyCredits("buy")}>
                    {t("common:credits.buyAction")}
                </Button>
            ) : (
                <Button type="button" size="sm" disabled={!aspects.length} onClick={() => onExport({ aspects, resolution, frameMode })}>
                    <Clapperboard className="size-3.5" aria-hidden />
                    {t("cloud.shorts.export.start", { count: aspects.length })}
                </Button>
            )}
        </div>
    </div>;
}
