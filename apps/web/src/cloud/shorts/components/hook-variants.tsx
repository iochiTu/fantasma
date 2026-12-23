import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { Check, CopyPlus, Loader2, RefreshCw, Sparkles, Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { isOwnScene } from "../footage";
import { isShortsOwnKey, problemMessage } from "../pipeline";
import { draftHookVariants, resolveShortTextModel, type HookAngle, type HookVariant } from "../publish";
import { newShortShot, saveShortProject, type ShortProject } from "../store";

type AngleKey = `cloud.shorts.hooks.angle_${HookAngle}`;

export function HookVariantsDialog({
    project,
    busy,
    onUpdate,
    onCreatedVariant,
}: {
    project: ShortProject;
    busy: boolean;
    onUpdate: (updater: (current: ShortProject) => ShortProject) => void;
    onCreatedVariant?: (id: string) => void;
}) {
    const { t } = useTranslation(["workbench", "common", "errors"]);
    const navigate = useNavigate();
    const config = useConfigStore((state) => state.config);
    const ownKey = isShortsOwnKey();
    const { textModel } = resolveShortTextModel(config, ownKey, project.textModelId);

    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [savingIdx, setSavingIdx] = useState<number | null>(null);
    const [variants, setVariants] = useState<HookVariant[]>();
    const [error, setError] = useState("");
    const controller = useRef<AbortController | null>(null);

    useEffect(() => () => controller.current?.abort(), []);

    const generate = async () => {
        if (!textModel || loading) return;
        controller.current?.abort();
        const task = new AbortController();
        controller.current = task;
        setLoading(true);
        setError("");
        try {
            const list = await draftHookVariants(project, textModel, task.signal);
            if (task.signal.aborted) return;
            if (!list?.length) {
                setError(t("cloud.shorts.hooks.invalid"));
                return;
            }
            setVariants(list);
        } catch (cause) {
            if (!task.signal.aborted) setError(problemMessage(cause, t("errors:PROVIDER_FAILED")));
        } finally {
            if (controller.current === task) controller.current = null;
            setLoading(false);
        }
    };

    useEffect(() => {
        if (open && !variants && !loading && !error && textModel) {
            void generate();
        }
    });

    const angleLabelKey = (angle: HookAngle): AngleKey => `cloud.shorts.hooks.angle_${angle}`;

    const applyToScene1 = (item: HookVariant) => {
        onUpdate((current) => {
            if (!current.shots.length) return current;
            const first = current.shots[0]!;
            // The user's own opening stays: the hook goes before it.
            if (isOwnScene(first)) {
                return { ...current, shots: [newShortShot(current.visualSource === "ai-image" ? "image" : "video", 4, { prompt: item.prompt, caption: item.caption }), ...current.shots] };
            }
            const nextFirst = {
                ...first,
                prompt: item.prompt,
                caption: item.caption,
                durationSec: Math.min(first.durationSec, 4),
                localAssetId: undefined,
                serverAssetId: undefined,
                approvedFrame: undefined,
                visualStatus: "idle" as const,
                visualError: undefined,
                voiceLocalAssetId: undefined,
                voiceServerAssetId: undefined,
                voiceDurationSec: undefined,
                voiceText: undefined,
                voiceStatus: "idle" as const,
                voiceError: undefined,
            };
            return { ...current, shots: [nextFirst, ...current.shots.slice(1)] };
        });
        toast.success(t("cloud.shorts.hooks.appliedToast"), workbenchMessageOptions.success);
        setOpen(false);
    };

    const cloneVariant = async (item: HookVariant, idx: number) => {
        if (savingIdx !== null || !project.shots.length) return;
        setSavingIdx(idx);
        try {
            const first = project.shots[0]!;
            const angleName = t(angleLabelKey(item.angle));
            const baseTitle = (project.title || project.topic || t("cloud.shorts.defaultTitle")).trim();
            const ownOpening = isOwnScene(first);
            const clonedHook = newShortShot(ownOpening ? (project.visualSource === "ai-image" ? "image" : "video") : first.visualKind, Math.min(first.durationSec, 4), {
                prompt: item.prompt,
                caption: item.caption,
                speakerId: first.speakerId,
                voiceProfile: first.voiceProfile,
                speaking: first.speaking,
            });
            const variantProject: ShortProject = {
                ...project,
                id: `short_${crypto.randomUUID()}`,
                title: `${baseTitle} (${angleName})`.slice(0, 120),
                renders: [],
                cloudStoryId: undefined,
                cloudSyncedAt: undefined,
                shots: [clonedHook, ...(ownOpening ? project.shots : project.shots.slice(1))],
            };
            const saved = await saveShortProject(variantProject);
            toast.success(t("cloud.shorts.hooks.variantToast"), workbenchMessageOptions.success);
            setOpen(false);
            if (onCreatedVariant) onCreatedVariant(saved.id);
            else navigate(`/shorts/${encodeURIComponent(saved.id)}`);
        } catch {
            toast.error(t("cloud.stories.saveFailed"), workbenchMessageOptions.error);
        } finally {
            setSavingIdx(null);
        }
    };

    return <Dialog open={open} onOpenChange={(next) => {
        if (!next) controller.current?.abort();
        if (savingIdx === null) setOpen(next);
    }}>
        <DialogTrigger asChild>
            <Button type="button" size="sm" variant="outline" disabled={busy || !project.shots.length}>
                <Zap className="size-3.5" aria-hidden />
                {t("cloud.shorts.hooks.button")}
            </Button>
        </DialogTrigger>
        <DialogContent className="workbench-dialog max-h-[90dvh] overflow-y-auto sm:max-w-xl">
            <DialogHeader>
                <DialogTitle>{t("cloud.shorts.hooks.title")}</DialogTitle>
                <DialogDescription>{t("cloud.shorts.hooks.hint")}</DialogDescription>
            </DialogHeader>

            <div className="flex flex-col gap-3">
                {!textModel ? (
                    <p className="text-xs text-destructive">{t(ownKey ? "cloud.ownKey.needModel" : "errors:MODEL_UNAVAILABLE")}</p>
                ) : null}

                {loading ? (
                    <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                        {t("common:status.loading")}
                    </div>
                ) : variants?.length ? (
                    <ul className="flex flex-col gap-3">
                        {variants.map((item, idx) => (
                            <li key={`${item.angle}-${idx}`} className="flex flex-col gap-2 rounded-xl border border-border bg-muted/30 p-3.5">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="inline-flex items-center rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-semibold text-primary">
                                        {t(angleLabelKey(item.angle))}
                                    </span>
                                </div>
                                <p className="text-sm font-medium text-foreground">“{item.caption}”</p>
                                <p className="text-xs text-muted-foreground">{item.prompt}</p>
                                <div className="flex flex-wrap gap-2 pt-1">
                                    <Button type="button" size="xs" variant="secondary" disabled={savingIdx !== null}
                                        onClick={() => applyToScene1(item)}>
                                        <Check className="size-3" aria-hidden />
                                        {t("cloud.shorts.hooks.useScene1")}
                                    </Button>
                                    <Button type="button" size="xs" variant="outline" disabled={savingIdx !== null}
                                        onClick={() => void cloneVariant(item, idx)}>
                                        {savingIdx === idx ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <CopyPlus className="size-3" aria-hidden />}
                                        {t("cloud.shorts.hooks.saveVariant")}
                                    </Button>
                                </div>
                            </li>
                        ))}
                    </ul>
                ) : null}

                {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}

                <div className="flex justify-end gap-2 pt-1">
                    <Button type="button" variant="outline" disabled={!textModel || loading || savingIdx !== null} onClick={() => void generate()}>
                        {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : variants ? <RefreshCw className="size-4" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
                        {t(variants ? "cloud.shorts.hooks.regenerate" : "cloud.shorts.hooks.generate")}
                    </Button>
                </div>
            </div>
        </DialogContent>
    </Dialog>;
}
