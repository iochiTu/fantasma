import { FALLBACK_CLIP_SECONDS } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { modelOptionLabel, useConfigStore } from "@workbench/stores/use-config-store";
import { Clapperboard, Loader2, Sparkles, WandSparkles, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { openBuyCredits } from "../../billing";
import { useCredits } from "../../credits";
import { useAsset } from "../../stories/api";
import { videoFrameAt } from "../../stories/files";
import { fileDurationSec, libraryAsset } from "../../stories/local-store";
import { AssetVideo } from "../../stories/media";
import { pickOwnKeyModel } from "../../stories/own-key";
import {
    animateEditedShortFrame, cloudShortModels, editShortVisual, isShortsOwnKey, planSelectiveEdit, problemMessage, visualCredits,
    type SelectiveEditMode, type SelectiveEditRegion,
} from "../pipeline";
import { SHOT_PROMPT_CHARS } from "../script";
import { recordShotMedia } from "../shot-takes";
import { patchShortProject, type ShortProject, type ShortProjectShot } from "../store";

const EDIT_MODES: readonly SelectiveEditMode[] = ["swap", "add", "remove", "restyle"];

type EditedResult = {
    assetId: string;
    serverAssetId?: string;
    prompt: string;
    sourceFrameId: string;
};

type AnimatedResult = {
    assetId: string;
    serverAssetId?: string;
    durationSec: number;
    prompt: string;
};

export function SelectiveEdit({ project, shot, busy }: { project: ShortProject; shot: ShortProjectShot; busy: boolean }) {
    const { t } = useTranslation("workbench");
    const [open, setOpen] = useState(false);
    return <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
            <Button type="button" size="sm" variant="outline" disabled={busy || Boolean(shot.approvedFrame)}>
                <WandSparkles aria-hidden />{t("cloud.shorts.edit.title")}
            </Button>
        </DialogTrigger>
        <DialogContent className="workbench-dialog max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
                <DialogTitle>{t("cloud.shorts.edit.title")}</DialogTitle>
                <DialogDescription>{t("cloud.shorts.edit.hint")}</DialogDescription>
            </DialogHeader>
            {open && <SelectiveEditSession project={project} shot={shot} close={() => setOpen(false)} />}
        </DialogContent>
    </Dialog>;
}

function SelectiveEditSession({ project, shot: source, close }: { project: ShortProject; shot: ShortProjectShot; close: () => void }) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const [shot] = useState(source);
    const config = useConfigStore((state) => state.config);
    const credits = useCredits();
    const ownKey = isShortsOwnKey();
    const cloud = ownKey ? undefined : cloudShortModels(project);
    const isVideo = shot.visualKind === "video";
    const sourceAsset = useAsset(shot.localAssetId);

    const trimStart = shot.clipTrim?.startSec ?? 0;
    const clipEnd = shot.clipTrim?.endSec ?? fileDurationSec(shot.localAssetId ? libraryAsset(shot.localAssetId) : undefined) ?? shot.durationSec;
    const [frameAtSec, setFrameAtSec] = useState(trimStart);
    const [previewUrl, setPreviewUrl] = useState<string>();
    const [mode, setMode] = useState<SelectiveEditMode>("swap");
    const [elementIds, setElementIds] = useState<string[]>([]);
    const [instruction, setInstruction] = useState("");
    const [region, setRegion] = useState<SelectiveEditRegion>();
    const [dragStart, setDragStart] = useState<{ x: number; y: number }>();
    const [edited, setEdited] = useState<EditedResult>();
    const [animated, setAnimated] = useState<AnimatedResult>();
    const [camera, setCamera] = useState(shot.camera ?? "");
    const durations = cloud?.animation?.durationsSec?.length ? cloud.animation.durationsSec : FALLBACK_CLIP_SECONDS;
    const [seconds, setSeconds] = useState(durations[0]!);
    const [running, setRunning] = useState<"edit" | "animate" | null>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const controller = useRef<AbortController | null>(null);
    const stageRef = useRef<HTMLDivElement>(null);

    useEffect(() => () => controller.current?.abort(), []);

    // Extract preview frame for video shots and clean up previous object URLs.
    useEffect(() => {
        if (!isVideo || !shot.localAssetId) return;
        let active = true;
        let createdUrl: string | undefined;
        void videoFrameAt(shot.localAssetId, frameAtSec).then((blob) => {
            if (!active) return;
            createdUrl = URL.createObjectURL(blob);
            setPreviewUrl(createdUrl);
        }).catch(() => undefined);
        return () => {
            active = false;
            if (createdUrl) URL.revokeObjectURL(createdUrl);
        };
    }, [isVideo, shot.localAssetId, frameAtSec]);

    const beforeAsset = useAsset(edited?.sourceFrameId ?? (!isVideo ? shot.localAssetId : undefined));
    const afterAsset = useAsset(edited?.assetId);
    const displayFrameUrl = isVideo ? previewUrl : sourceAsset?.url;

    const editPlan = useMemo(
        () => planSelectiveEdit(project, shot, { mode, instruction, region, elementIds }),
        [project, shot, mode, instruction, region, elementIds],
    );
    const editInsufficient = !ownKey && editPlan.cost !== null && credits !== undefined && editPlan.cost > credits.available;
    const editBlocked = (!ownKey && !editPlan.model) || (ownKey && !editPlan.ownModelId)
        ? t(ownKey ? "cloud.ownKey.needModel" : "errors:MODEL_UNAVAILABLE")
        : editPlan.unsupported
            ? t("cloud.shorts.edit.unsupported", { max: editPlan.model?.maxReferenceImages ?? 0 })
            : "";

    const animationModel = ownKey ? pickOwnKeyModel(config, "video", project.animationModelId) : cloud?.animation?.id;
    const animShot = edited ? {
        ...shot,
        camera,
        durationSec: seconds,
        approvedFrame: { assetId: edited.assetId, serverAssetId: edited.serverAssetId, durationSec: seconds },
    } : undefined;
    const animCost = animShot && cloud ? visualCredits(project, animShot, "animate", cloud) : null;
    const animInsufficient = !ownKey && animCost !== null && credits !== undefined && animCost > credits.available;

    const castWithRefs = (project.cast ?? []).filter((member) => member.refAssetIds.length > 0);
    const pct = (value: number) => `${Math.round(value * 100)}%`;
    const secondsText = (value: number) =>
        formatNumber(i18n.language, Math.round(value * 10) / 10, { style: "unit", unit: "second", unitDisplay: "short" });

    function pointInStage(event: PointerEvent<HTMLDivElement>) {
        const rect = stageRef.current?.getBoundingClientRect();
        if (!rect || !rect.width || !rect.height) return { x: 0, y: 0 };
        return {
            x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
            y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
        };
    }

    function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
        if (running || edited) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const start = pointInStage(event);
        setDragStart(start);
        setRegion({ x: start.x, y: start.y, width: 0, height: 0 });
    }

    function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
        if (!dragStart) return;
        const point = pointInStage(event);
        setRegion({
            x: Math.min(dragStart.x, point.x),
            y: Math.min(dragStart.y, point.y),
            width: Math.abs(point.x - dragStart.x),
            height: Math.abs(point.y - dragStart.y),
        });
    }

    function handlePointerUp() {
        if (!dragStart) return;
        setDragStart(undefined);
        setRegion((current) => (current && current.width > 0.02 && current.height > 0.02 ? current : undefined));
    }

    async function runEdit() {
        if (running || editBlocked || !instruction.trim()) return;
        const task = new AbortController();
        controller.current = task;
        setRunning("edit");
        setError("");
        try {
            const result = await editShortVisual(
                project,
                shot,
                { mode, instruction: instruction.trim(), region, elementIds, frameAtSec: isVideo ? frameAtSec : undefined },
                task.signal,
            );
            if (!task.signal.aborted) {
                setEdited(result);
                setAnimated(undefined);
            }
        } catch (cause) {
            if (!task.signal.aborted) setError(problemMessage(cause, t("errors:PROVIDER_FAILED")));
        } finally {
            controller.current = null;
            setRunning(null);
        }
    }

    async function runAnimate() {
        if (!edited || running || !animationModel) return;
        const task = new AbortController();
        controller.current = task;
        setRunning("animate");
        setError("");
        try {
            const result = await animateEditedShortFrame(project, shot, edited, camera.trim(), seconds, task.signal);
            if (!task.signal.aborted) setAnimated(result);
        } catch (cause) {
            if (!task.signal.aborted) setError(problemMessage(cause, t("errors:PROVIDER_FAILED")));
        } finally {
            controller.current = null;
            setRunning(null);
        }
    }

    async function applyResult(kind: "image" | "video") {
        if (saving) return;
        const next = kind === "video" ? animated : edited;
        if (!next) return;
        setSaving(true);
        setError("");
        try {
            const saved = await patchShortProject(project.id, (current) => {
                const index = current.shots.findIndex((item) => item.id === shot.id);
                if (current.shots[index] !== shot) throw new Error(t("cloud.shorts.director.stale"));
                const shots = [...current.shots];
                shots[index] = recordShotMedia(shot, {
                    ...shot,
                    visualKind: kind,
                    localAssetId: next.assetId,
                    serverAssetId: next.serverAssetId,
                    ...(kind === "video" && animated ? { durationSec: animated.durationSec, clipTrim: undefined } : {}),
                    visualStatus: "done",
                    visualError: undefined,
                    visualJobId: undefined,
                }, next.prompt);
                return { ...current, shots };
            });
            if (!saved) throw new Error(t("errors:NOT_FOUND"));
            close();
        } catch (cause) {
            setError(problemMessage(cause, t("cloud.stories.saveFailed")));
            setSaving(false);
        }
    }

    return <div className="flex flex-col gap-3">
        {!edited ? <>
            <div className="space-y-2">
                <div
                    ref={stageRef}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    className="relative mx-auto flex max-h-[36dvh] w-fit max-w-full touch-none select-none items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/40"
                >
                    {displayFrameUrl ? (
                        <img src={displayFrameUrl} alt={t("cloud.shorts.edit.sourceFrame")} draggable={false} className="max-h-[36dvh] w-auto max-w-full object-contain" />
                    ) : (
                        <div className="flex h-40 w-64 items-center justify-center text-xs text-muted-foreground">
                            <Loader2 className="size-4 animate-spin" aria-hidden />
                        </div>
                    )}
                    {region && region.width > 0 && region.height > 0 && (
                        <div
                            aria-hidden
                            className="pointer-events-none absolute border-2 border-primary bg-primary/15"
                            style={{
                                left: `${region.x * 100}%`,
                                top: `${region.y * 100}%`,
                                width: `${region.width * 100}%`,
                                height: `${region.height * 100}%`,
                            }}
                        />
                    )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                        {region
                            ? t("cloud.shorts.edit.regionSelected", {
                                x1: pct(region.x), x2: pct(region.x + region.width),
                                y1: pct(region.y), y2: pct(region.y + region.height),
                            })
                            : t("cloud.shorts.edit.regionHint")}
                    </span>
                    {region && (
                        <Button type="button" size="xs" variant="ghost" disabled={Boolean(running)} onClick={() => setRegion(undefined)}>
                            <X aria-hidden />{t("cloud.shorts.edit.clearRegion")}
                        </Button>
                    )}
                </div>
                {isVideo && clipEnd > trimStart && (
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="shrink-0">{t("cloud.shorts.edit.frameAt")}</span>
                        <input
                            type="range"
                            min={trimStart}
                            max={clipEnd}
                            step={0.1}
                            disabled={Boolean(running)}
                            value={Math.min(clipEnd, Math.max(trimStart, frameAtSec))}
                            onChange={(event) => setFrameAtSec(Number(event.target.value))}
                            className="min-w-0 flex-1 accent-primary"
                        />
                        <span className="w-12 text-right tabular-nums">{secondsText(frameAtSec)}</span>
                    </label>
                )}
            </div>

            <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.edit.modeLabel")}</span>
                <div role="group" aria-label={t("cloud.shorts.edit.modeLabel")} className="flex flex-wrap gap-1.5">
                    {EDIT_MODES.map((option) => (
                        <Button key={option} type="button" size="xs" disabled={Boolean(running)}
                            variant={mode === option ? "secondary" : "outline"} aria-pressed={mode === option}
                            onClick={() => setMode(option)}>
                            {t(`cloud.shorts.edit.mode_${option}`)}
                        </Button>
                    ))}
                </div>
            </div>

            {mode !== "remove" && castWithRefs.length > 0 && (
                <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">
                        {t("cloud.shorts.edit.elementsLabel")}
                        {editPlan.model?.maxReferenceImages ? ` · ${editPlan.totalRefs}/${editPlan.model.maxReferenceImages}` : ""}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                        {castWithRefs.map((member) => {
                            const active = elementIds.includes(member.id);
                            return (
                                <Button key={member.id} type="button" size="xs" disabled={Boolean(running)}
                                    variant={active ? "secondary" : "outline"} aria-pressed={active}
                                    onClick={() => setElementIds(active ? elementIds.filter((id) => id !== member.id) : [...elementIds, member.id])}>
                                    {member.name}
                                </Button>
                            );
                        })}
                    </div>
                </div>
            )}

            <Textarea
                rows={2}
                disabled={Boolean(running)}
                maxLength={SHOT_PROMPT_CHARS}
                value={instruction}
                onChange={(event) => setInstruction(event.target.value)}
                aria-label={t("cloud.shorts.edit.instruction")}
                placeholder={t(`cloud.shorts.edit.placeholder_${mode}`)}
            />

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                    {editBlocked || (ownKey
                        ? `${editPlan.ownModelId ? modelOptionLabel(config, editPlan.ownModelId) : ""} · ${t("cloud.shorts.board.channelCost")}`
                        : editPlan.cost !== null
                            ? `${editPlan.model?.displayName ?? ""} · ${t("cloud.shorts.estimatedCost", { credits: t("common:credits.amount", { count: editPlan.cost }) })}`
                            : t("cloud.shorts.board.unpriced"))}
                </span>
                {editInsufficient && (
                    <Button type="button" size="xs" variant="outline" onClick={() => openBuyCredits("buy")}>
                        {t("common:credits.buyAction")}
                    </Button>
                )}
            </div>

            <div className="flex justify-end gap-2">
                {running === "edit" ? (
                    <Button type="button" size="sm" variant="outline" onClick={() => controller.current?.abort()}>
                        <Loader2 className="animate-spin" aria-hidden />{t("common:jobs.stop")}
                    </Button>
                ) : (
                    <Button type="button" size="sm" disabled={Boolean(editBlocked) || !instruction.trim() || Boolean(editInsufficient)} onClick={() => void runEdit()}>
                        <Sparkles aria-hidden />{t("cloud.shorts.edit.generate")}
                    </Button>
                )}
            </div>
        </> : (
            <div className="flex flex-col gap-3">
                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                        <p className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.edit.before")}</p>
                        <div className="flex h-48 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/40">
                            {beforeAsset && <img src={beforeAsset.url} alt={t("cloud.shorts.edit.before")} className="max-h-full max-w-full object-contain" />}
                        </div>
                    </div>
                    <div className="space-y-1.5">
                        <p className="text-xs font-medium text-muted-foreground">{t("cloud.shorts.edit.after")}</p>
                        <div className="flex h-48 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/40">
                            {afterAsset && <img src={afterAsset.url} alt={t("cloud.shorts.edit.after")} className="max-h-full max-w-full object-contain" />}
                        </div>
                    </div>
                </div>
                <p className="text-xs text-muted-foreground">{t("cloud.shorts.clip.saved")}</p>

                <div className="flex flex-wrap justify-end gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={Boolean(running) || saving} onClick={() => { setEdited(undefined); setAnimated(undefined); }}>
                        {t("cloud.shorts.edit.editAgain")}
                    </Button>
                    <Button type="button" size="sm" disabled={Boolean(running) || saving} onClick={() => void applyResult("image")}>
                        {saving && <Loader2 className="animate-spin" aria-hidden />}
                        {t("cloud.shorts.edit.useFrame")}
                    </Button>
                </div>

                {isVideo && animationModel && (
                    <div className="space-y-2 border-t border-border pt-3">
                        <p className="text-xs font-semibold">{t("cloud.shorts.edit.animateTitle")}</p>
                        {animated ? (
                            <div className="space-y-2">
                                <AssetVideo assetId={animated.assetId} aspect={project.aspectRatio}
                                    label={t("cloud.shorts.edit.animateTitle")} className="max-h-[30dvh] object-contain" />
                                <div className="flex justify-end">
                                    <Button type="button" size="sm" disabled={saving} onClick={() => void applyResult("video")}>
                                        {saving && <Loader2 className="animate-spin" aria-hidden />}
                                        {t("cloud.shorts.edit.useVideo")}
                                    </Button>
                                </div>
                            </div>
                        ) : (
                            <>
                                <Input
                                    value={camera}
                                    disabled={Boolean(running)}
                                    maxLength={200}
                                    onChange={(event) => setCamera(event.target.value)}
                                    placeholder={t("cloud.shorts.board.camera")}
                                    aria-label={t("cloud.shorts.board.camera")}
                                    className="h-8 text-xs md:text-xs"
                                />
                                <div className="flex flex-wrap items-center gap-1.5">
                                    {durations.map((value) => (
                                        <Button key={value} type="button" size="xs" disabled={Boolean(running)}
                                            variant={value === seconds ? "secondary" : "outline"} aria-pressed={value === seconds}
                                            onClick={() => setSeconds(value)}>
                                            {secondsText(value)}
                                        </Button>
                                    ))}
                                    <span className="ml-auto text-xs text-muted-foreground">
                                        {ownKey
                                            ? t("cloud.shorts.board.channelCost")
                                            : animCost !== null
                                                ? t("cloud.shorts.estimatedCost", { credits: t("common:credits.amount", { count: animCost }) })
                                                : t("cloud.shorts.board.unpriced")}
                                    </span>
                                </div>
                                {animInsufficient && (
                                    <div className="flex flex-wrap items-center gap-2 text-xs text-destructive">
                                        <span>{t("errors:INSUFFICIENT_CREDITS")}</span>
                                        <Button type="button" size="xs" variant="outline" onClick={() => openBuyCredits("buy")}>
                                            {t("common:credits.buyAction")}
                                        </Button>
                                    </div>
                                )}
                                <div className="flex justify-end">
                                    {running === "animate" ? (
                                        <Button type="button" size="sm" variant="outline" onClick={() => controller.current?.abort()}>
                                            <Loader2 className="animate-spin" aria-hidden />{t("common:jobs.stop")}
                                        </Button>
                                    ) : (
                                        <Button type="button" size="sm" variant="secondary" disabled={Boolean(running) || Boolean(animInsufficient)} onClick={() => void runAnimate()}>
                                            <Clapperboard aria-hidden />{t("cloud.shorts.edit.animateButton")}
                                        </Button>
                                    )}
                                </div>
                            </>
                        )}
                    </div>
                )}
            </div>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>;
}
