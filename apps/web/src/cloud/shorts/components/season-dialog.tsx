import { formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { modelOptionLabel, useConfigStore } from "@workbench/stores/use-config-store";
import { Layers, Loader2, Scissors, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { formatModelPrices } from "../../model-settings";
import { isShortsOwnKey, problemMessage } from "../pipeline";
import { resolveShortTextModel } from "../publish";
import {
    MAX_SEASON_SOURCE_CHARS, SEASON_EPISODE_COUNTS, createSeasonProjects, splitStoryFallback, splitStoryIntoSeason,
    type SeasonEpisodePlan, type SeasonPlan,
} from "../season";
import type { ShortProject } from "../store";

export function SeasonSplitterDialog({
    project,
    busy,
    onCreated,
}: {
    project: ShortProject;
    busy: boolean;
    onCreated: (firstEpisodeId: string) => void;
}) {
    const { t } = useTranslation("workbench");
    const [open, setOpen] = useState(false);

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
                <Button type="button" size="sm" variant="outline" disabled={busy}>
                    <Layers className="size-3.5" aria-hidden />
                    {t("cloud.shorts.season.button")}
                </Button>
            </DialogTrigger>
            <DialogContent className="workbench-dialog max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle>{t("cloud.shorts.season.title")}</DialogTitle>
                    <DialogDescription>{t("cloud.shorts.season.hint")}</DialogDescription>
                </DialogHeader>
                {open ? (
                    <SeasonSession
                        project={project}
                        onCreated={(firstId) => {
                            setOpen(false);
                            onCreated(firstId);
                        }}
                    />
                ) : null}
            </DialogContent>
        </Dialog>
    );
}

function SeasonSession({
    project,
    onCreated,
}: {
    project: ShortProject;
    onCreated: (firstEpisodeId: string) => void;
}) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const [sourceText, setSourceText] = useState(() => project.scriptText?.trim() || project.topic.trim());
    const [episodeCount, setEpisodeCount] = useState<number>(3);
    const [plan, setPlan] = useState<SeasonPlan | null>(null);
    const [splitting, setSplitting] = useState(false);
    const [creating, setCreating] = useState(false);
    const [error, setError] = useState("");
    const controller = useRef<AbortController | null>(null);
    useEffect(() => () => controller.current?.abort(), []);

    const config = useConfigStore((state) => state.config);
    const ownKey = isShortsOwnKey();
    const { hostedText, textModel } = resolveShortTextModel(config, ownKey, project.textModelId);

    async function handleSplitAi() {
        if (!textModel || !sourceText.trim() || splitting || creating) return;
        const task = new AbortController();
        controller.current = task;
        setSplitting(true);
        setError("");
        try {
            const nextPlan = await splitStoryIntoSeason({
                sourceText: sourceText.trim(),
                episodeCount,
                locale: project.contentLocale,
                model: textModel,
                signal: task.signal,
            });
            if (task.signal.aborted) return;
            if (!nextPlan) {
                setError(t("cloud.shorts.season.invalid"));
                return;
            }
            setPlan(nextPlan);
        } catch (cause) {
            if (!task.signal.aborted) setError(problemMessage(cause, t("errors:PROVIDER_FAILED")));
        } finally {
            controller.current = null;
            setSplitting(false);
        }
    }

    function handleSplitQuick() {
        if (!sourceText.trim() || splitting || creating) return;
        setError("");
        setPlan(splitStoryFallback(sourceText, episodeCount));
    }

    function updateEpisode(index: number, patch: Partial<SeasonEpisodePlan>) {
        setPlan((current) => current ? {
            ...current,
            episodes: current.episodes.map((ep, i) => (i === index ? { ...ep, ...patch } : ep)),
        } : current);
    }

    async function handleCreateSeason() {
        if (!plan || !plan.episodes.length || creating || splitting) return;
        setCreating(true);
        setError("");
        try {
            const created = await createSeasonProjects({ baseProject: project, plan });
            toast.success(t("cloud.shorts.season.createdToast", { count: created.length }), workbenchMessageOptions.success);
            if (created[0]) onCreated(created[0].id);
        } catch (cause) {
            setError(problemMessage(cause, t("cloud.stories.saveFailed")));
            setCreating(false);
        }
    }

    const chipClass = (active: boolean) =>
        `inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors disabled:opacity-60 ${active ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`;

    return (
        <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1.5 text-xs">
                <span className="flex justify-between font-medium text-muted-foreground">
                    {t("cloud.shorts.season.sourceLabel")}
                    <span className="font-normal tabular-nums">
                        {formatNumber(i18n.language, sourceText.length)}/{formatNumber(i18n.language, MAX_SEASON_SOURCE_CHARS)}
                    </span>
                </span>
                <Textarea
                    rows={5}
                    disabled={splitting || creating}
                    maxLength={MAX_SEASON_SOURCE_CHARS}
                    value={sourceText}
                    placeholder={t("cloud.shorts.season.sourcePlaceholder")}
                    onChange={(event) => setSourceText(event.target.value)}
                    className="min-h-28 text-xs md:text-sm"
                />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-xs font-medium text-muted-foreground">{t("cloud.shorts.season.countLabel")}</span>
                    {SEASON_EPISODE_COUNTS.map((count) => (
                        <button
                            key={count}
                            type="button"
                            disabled={splitting || creating}
                            aria-pressed={episodeCount === count}
                            onClick={() => setEpisodeCount(count)}
                            className={chipClass(episodeCount === count)}
                        >
                            {t("cloud.shorts.season.episodesOption", { count })}
                        </button>
                    ))}
                </div>
                <span className="text-[11px] text-muted-foreground">
                    {hostedText
                        ? [hostedText.displayName, ...formatModelPrices(hostedText, i18n.language)].join(" · ")
                        : textModel
                            ? modelOptionLabel(config, textModel)
                            : t(ownKey ? "cloud.ownKey.needModel" : "errors:MODEL_UNAVAILABLE")}
                </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
                {splitting ? (
                    <Button type="button" size="sm" variant="outline" onClick={() => controller.current?.abort()}>
                        <Loader2 className="animate-spin" aria-hidden />
                        {t("common:actions.cancel")}
                    </Button>
                ) : (
                    <>
                        <Button type="button" size="sm" disabled={!textModel || !sourceText.trim() || creating} onClick={() => void handleSplitAi()}>
                            <Sparkles className="size-3.5" aria-hidden />
                            {t("cloud.shorts.season.splitAi")}
                        </Button>
                        <Button type="button" size="sm" variant="outline" disabled={!sourceText.trim() || creating} onClick={handleSplitQuick}>
                            <Scissors className="size-3.5" aria-hidden />
                            {t("cloud.shorts.season.splitQuick")}
                        </Button>
                    </>
                )}
            </div>

            {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}

            {plan ? (
                <div className="flex flex-col gap-3 border-t border-border pt-3">
                    <label className="flex flex-col gap-1 text-xs">
                        <span className="font-medium text-muted-foreground">{t("cloud.shorts.season.seriesTitleLabel")}</span>
                        <Input
                            maxLength={100}
                            disabled={creating || splitting}
                            value={plan.seriesTitle}
                            onChange={(event) => setPlan((current) => current ? { ...current, seriesTitle: event.target.value } : current)}
                        />
                    </label>

                    <div className="max-h-[34dvh] space-y-2.5 overflow-y-auto pr-1">
                        {plan.episodes.map((ep, index) => (
                            <div key={ep.episodeNumber} className="space-y-2 rounded-lg border border-border bg-muted/20 p-3 text-xs">
                                <div className="flex items-center gap-2">
                                    <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-semibold text-primary">
                                        {t("cloud.shorts.series.episodeBadge", { number: ep.episodeNumber })}
                                    </span>
                                    <Input
                                        maxLength={80}
                                        disabled={creating || splitting}
                                        value={ep.title}
                                        onChange={(event) => updateEpisode(index, { title: event.target.value })}
                                        className="h-7 flex-1 text-xs md:text-xs"
                                    />
                                </div>
                                <div className="grid gap-1.5">
                                    <Input
                                        maxLength={180}
                                        disabled={creating || splitting}
                                        value={ep.hook}
                                        aria-label={t("cloud.shorts.season.epHook")}
                                        placeholder={t("cloud.shorts.season.epHook")}
                                        onChange={(event) => updateEpisode(index, { hook: event.target.value })}
                                        className="h-7 text-xs md:text-xs"
                                    />
                                    <Textarea
                                        rows={2}
                                        maxLength={500}
                                        disabled={creating || splitting}
                                        value={ep.premise}
                                        aria-label={t("cloud.shorts.season.epPremise")}
                                        placeholder={t("cloud.shorts.season.epPremise")}
                                        onChange={(event) => updateEpisode(index, { premise: event.target.value })}
                                        className="min-h-12 text-xs md:text-xs"
                                    />
                                    <Input
                                        maxLength={180}
                                        disabled={creating || splitting}
                                        value={ep.cliffhanger}
                                        aria-label={t("cloud.shorts.season.epCliffhanger")}
                                        placeholder={t("cloud.shorts.season.epCliffhanger")}
                                        onChange={(event) => updateEpisode(index, { cliffhanger: event.target.value })}
                                        className="h-7 text-xs md:text-xs"
                                    />
                                </div>
                            </div>
                        ))}
                    </div>

                    <div className="flex justify-end">
                        <Button type="button" disabled={creating || splitting || !plan.episodes.length} onClick={() => void handleCreateSeason()}>
                            {creating ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Layers className="size-4" aria-hidden />}
                            {t("cloud.shorts.season.createButton", { count: plan.episodes.length })}
                        </Button>
                    </div>
                </div>
            ) : null}
        </div>
    );
}
