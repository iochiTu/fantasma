import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { encodeGroupModel, modelOptionLabel, useConfigStore } from "@workbench/stores/use-config-store";
import { useAssetStore } from "@workbench/stores/use-asset-store";
import { ArrowRight, Clapperboard, Loader2, Lock, Send, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { catalogEntries, CLOUD_GROUP_ID } from "../../channels";
import { useCredits } from "../../credits";
import { formatModelPrices } from "../../model-settings";
import { pickOwnKeyModel } from "../../stories/own-key";
import { isOwnScene } from "../footage";
import { directedShots, proposeDirection, type DirectorTurn } from "../director";
import { cloudShortModels, estimateShortCredits, isShortsOwnKey, lineCredits, needsSpeech, plannedSeconds, problemMessage, scriptProblemMessage, visualCredits } from "../pipeline";
import { useShortRenderSupport } from "../render-price";
import { scriptProblem, voiceForShot } from "../script";
import { VOICE_KEYS } from "./voice-profiles";
import { recordShotMedia } from "../shot-takes";
import { patchShortProject, type ShortProject, type ShortProjectShot } from "../store";

type DirectorProps = {
    project: ShortProject;
    busy: boolean;
    onGenerate: (shots: ShortProjectShot[], lines: ShortProjectShot[]) => void;
};

export function AiDirector({ project, busy, onGenerate }: DirectorProps) {
    const { t } = useTranslation("workbench");
    const [open, setOpen] = useState(false);
    return <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
            <Button type="button" variant="outline" size="sm" disabled={busy}>
                <Clapperboard aria-hidden />{t("cloud.shorts.director.title")}
            </Button>
        </DialogTrigger>
        <DialogContent className="workbench-dialog flex max-h-[92dvh] flex-col gap-3 overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
                <DialogTitle>{t("cloud.shorts.director.title")}</DialogTitle>
                <DialogDescription>{t("cloud.shorts.director.hint")}</DialogDescription>
            </DialogHeader>
            {open && <DirectionSession project={project} busy={busy} onGenerate={(shots, lines) => {
                setOpen(false);
                onGenerate(shots, lines);
            }} />}
        </DialogContent>
    </Dialog>;
}

function DirectionSession({ project, busy, onGenerate }: DirectorProps) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const [original] = useState(project);
    const [scope, setScope] = useState(() => original.shots.filter((shot) => !shot.approvedFrame && !isOwnScene(shot)).map((shot) => shot.id));
    const [request, setRequest] = useState("");
    const [target, setTarget] = useState("");
    const [turns, setTurns] = useState<DirectorTurn[]>([]);
    const [excluded, setExcluded] = useState<string[]>([]);
    const [planning, setPlanning] = useState(false);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    const [error, setError] = useState("");
    const controller = useRef<AbortController | null>(null);
    const review = useRef<HTMLDivElement>(null);
    useEffect(() => () => controller.current?.abort(), []);

    const config = useConfigStore((state) => state.config);
    const credits = useCredits();
    const ownKey = isShortsOwnKey();
    const catalog = ownKey ? null : cloudShortModels(original);
    const textModels = ownKey ? [] : catalogEntries().filter((item) => item.enabled && item.capabilities.includes("llm"));
    const hosted = textModels.find((item) => encodeGroupModel(CLOUD_GROUP_ID, item.id) === config.textModel) ?? textModels[0];
    const model = hosted ? encodeGroupModel(CLOUD_GROUP_ID, hosted.id)
        : ownKey ? pickOwnKeyModel(config, "text", original.textModelId) : undefined;
    const last = turns.at(-1);
    const edits = useMemo(() => directedShots(original, last), [original, last]);
    const selected = edits.filter(({ before }) => !excluded.includes(before.id));
    const next = { ...original, shots: original.shots.map((shot) => selected.find(({ before }) => before.id === shot.id)?.after ?? shot) };
    const pending = selected.filter((edit) => edit.visualChanged && !edit.after.localAssetId).map((edit) => edit.after);
    const lines = selected.filter((edit) => edit.speechChanged && needsSpeech(next, edit.after)).map((edit) => edit.after);
    const budget = target === "" ? undefined : Number(target);
    const invalidBudget = budget !== undefined && (!Number.isFinite(budget) || budget < 0);
    const assets = useAssetStore((state) => state.assets);
    const renderSupport = useShortRenderSupport();
    const baseline = useMemo(() => estimateShortCredits(original), [original, assets, renderSupport]);
    const estimate = estimateShortCredits(next);
    const problem = scriptProblem(next);
    const stale = selected.some(({ number, before, after }) => {
        const current = project.shots[number - 1];
        const expected = saved ? after : before;
        return !current || current.approvedFrame || current.id !== expected.id || current.prompt !== expected.prompt
            || current.caption !== expected.caption || current.speakerId !== expected.speakerId
            || current.voiceProfile?.voice !== expected.voiceProfile?.voice || current.voiceProfile?.language !== expected.voiceProfile?.language
            || current.durationSec !== expected.durationSec || current.visualKind !== expected.visualKind || current.localAssetId !== expected.localAssetId;
    });
    const disabled = busy || planning || saving || stale;
    const price = (shot: ShortProjectShot) => shot.localAssetId ? 0 : catalog && visualCredits(next, shot, "generate", catalog);
    const costs = [...pending.map(price), ...lines.map((shot) => lineCredits(next, shot, catalog?.speech))];
    const total = costs.reduce<number | null>((sum, cost) => sum === null || cost === null ? null : sum + cost, 0);
    const insufficient = total !== null && credits && total > credits.available;
    const mediaModels = [...new Set(pending.map(({ visualKind }) => {
        if (catalog) return catalog[visualKind]?.displayName;
        const id = pickOwnKeyModel(config, visualKind, visualKind === "video" ? original.videoModelId : original.imageModelId);
        return id && modelOptionLabel(config, id);
    }))];
    if (lines.length) {
        const id = ownKey && pickOwnKeyModel(config, "audio", original.speechModelId);
        mediaModels.push(id ? modelOptionLabel(config, id) : catalog?.speech?.displayName);
    }
    const missingModel = mediaModels.some((label) => !label);
    const amount = (cost: number | null) => cost === null
        ? t(ownKey ? "cloud.shorts.board.channelCost" : "cloud.shorts.board.unpriced")
        : t("common:credits.amount", { count: cost });
    const seconds = (value: number) => formatNumber(i18n.language, value, { style: "unit", unit: "second", unitDisplay: "short" });
    const describe = (shot: ShortProjectShot) => [t(`cloud.shorts.shots.kind_${shot.visualKind}`), seconds(shot.durationSec)].join(" · ");
    const speaker = (shot: ShortProjectShot) => {
        const voice = voiceForShot(original, shot);
        const character = original.cast?.find((item) => item.id === shot.speakerId);
        const name = character?.name ?? (shot.voiceProfile ? undefined : t("cloud.shorts.voiceProfiles.narrator"));
        return [name, voice.name, t(VOICE_KEYS[voice.voice]), voice.language].filter(Boolean).join(" · ");
    };

    async function ask() {
        if (!model || disabled || !scope.length || !request.trim()) return;
        const task = new AbortController();
        controller.current = task;
        setPlanning(true);
        setError("");
        try {
            const turn = await proposeDirection(original, scope, turns, request.trim(), i18n.language, model, task.signal, budget);
            if (!turn) return setError(t("cloud.shorts.director.invalid"));
            setTurns([...turns, turn]);
            setRequest("");
            requestAnimationFrame(() => review.current?.focus());
        } catch (cause) {
            if (!task.signal.aborted) setError(problemMessage(cause, t("common:status.error")));
        } finally {
            setPlanning(false);
        }
    }

    async function apply() {
        setSaving(true);
        setError("");
        try {
            const result = await patchShortProject(original.id, (current) => {
                const shots = [...current.shots];
                for (const { number, before, fields } of selected) {
                    const shot = shots[number - 1];
                    if (!shot || shot.id !== before.id || shot.approvedFrame) throw new Error(t("cloud.shorts.director.stale"));
                    shots[number - 1] = recordShotMedia(shot, { ...shot, ...fields });
                }
                return { ...current, shots };
            });
            if (!result) throw new Error(t("errors:NOT_FOUND"));
            setSaved(true);
            requestAnimationFrame(() => review.current?.focus());
        } catch (cause) {
            setError(problemMessage(cause, t("cloud.stories.saveFailed")));
        } finally {
            setSaving(false);
        }
    }

    return <>
        {!last && <div className="space-y-2">
            <p className="text-xs font-medium">{t("cloud.shorts.board.selection", { number: scope.length })}</p>
            <div className="flex flex-wrap gap-1.5">
                {original.shots.map((shot, i) => {
                    const active = scope.includes(shot.id);
                    return <button key={shot.id} type="button" aria-pressed={active} disabled={disabled || Boolean(shot.approvedFrame) || isOwnScene(shot)}
                        aria-label={t("cloud.shorts.shots.shotNumber", { number: i + 1 })} title={shot.prompt || shot.caption}
                        className="flex min-h-8 min-w-10 items-center justify-center gap-1 rounded border border-border px-2 text-xs tabular-nums hover:bg-accent aria-pressed:border-primary aria-pressed:bg-primary/10 disabled:opacity-50"
                        onClick={() => setScope(active ? scope.filter((id) => id !== shot.id) : [...scope, shot.id])}>
                        {(shot.approvedFrame || isOwnScene(shot)) && <Lock className="size-3" aria-hidden />}{String(i + 1).padStart(2, "0")}
                    </button>;
                })}
            </div>
        </div>}
        {last && <div ref={review} tabIndex={-1} className="space-y-3 outline-none">
            {turns.map((turn, index) => <div key={index} className="space-y-1 text-sm">
                <p className="ml-auto w-fit max-w-[90%] whitespace-pre-wrap break-words rounded-lg bg-muted px-3 py-2">{turn.request}</p>
                <p className="break-words border-l-2 border-primary py-1 pl-3">{turn.plan.summary}</p>
            </div>)}
            {!edits.length && <p className="text-sm text-muted-foreground">{t("cloud.shorts.director.unchanged")}</p>}
            {(saved ? selected : edits).map(({ before, after, number, visualChanged, speechChanged }) => <div key={before.id} className="space-y-2 border-t border-border pt-3 text-xs">
                <div className="flex items-center gap-2 font-medium">
                    {!saved && <Switch checked={!excluded.includes(before.id)} disabled={disabled}
                        aria-label={t("cloud.shorts.shots.shotNumber", { number })}
                        onCheckedChange={(checked) => setExcluded(checked ? excluded.filter((id) => id !== before.id) : [...excluded, before.id])} />}
                    {t("cloud.shorts.shots.shotNumber", { number })}
                    {visualChanged && <span className="ml-auto inline-flex items-center gap-1 tabular-nums text-muted-foreground">{after.localAssetId
                        ? t("cloud.shorts.director.reuse") : catalog && <>
                            {amount(price(before))}<ArrowRight className="size-3" aria-hidden />{amount(price(after))}
                        </>}</span>}
                </div>
                {visualChanged && <div className="grid gap-2 sm:grid-cols-[1fr_auto_1fr]">
                    <div className="min-w-0 space-y-1 text-muted-foreground">
                        <p className="font-semibold">{describe(before)}</p>
                        <p className="whitespace-pre-wrap break-words">{before.prompt || before.caption}</p>
                    </div>
                    <ArrowRight aria-hidden className="size-4 rotate-90 text-muted-foreground sm:rotate-0" />
                    <div className="min-w-0 space-y-1">
                        <p className="font-semibold">{describe(after)}</p>
                        <p className="whitespace-pre-wrap break-words">{after.prompt || after.caption}</p>
                    </div>
                </div>}
                {speechChanged && <div className="grid gap-2 rounded-md bg-muted/50 p-3 sm:grid-cols-2">
                    {[before, after].map((shot, i) => <div key={i} className={i ? "space-y-1" : "space-y-1 text-muted-foreground"}>
                        <p className="font-medium">{t(i ? "cloud.shorts.mix.proposed" : "cloud.shorts.mix.current")}</p>
                        <p className="break-words text-sm">{shot.caption || t("cloud.shorts.mix.silence")}</p>
                        {original.voiceoverEnabled && shot.caption && <p className="break-words">{speaker(shot)}
                            {catalog && " · " + amount(lineCredits(next, shot, catalog.speech))}</p>}
                    </div>)}
                </div>}
            </div>)}
        </div>}
        {!ownKey && <section className="space-y-2 rounded-lg border border-border p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>{t("cloud.shorts.mix.remaining")}</strong>
                <label className="flex items-center gap-2">{t("cloud.shorts.mix.target")}
                    <Input type="number" min={0} step="any" className="h-8 w-28 tabular-nums" disabled={disabled || saved}
                        value={target} aria-invalid={invalidBudget} onChange={(event) => setTarget(event.target.value)} />
                </label>
            </div>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(["visuals", "voices", "render", "total"] as const).map((key) => <div key={key} className="space-y-1">
                    <dt className="text-muted-foreground">{t(`cloud.shorts.mix.${key}`)}</dt>
                    <dd className="font-medium tabular-nums">
                        {baseline && estimate && baseline[key] !== estimate[key] &&
                            <del className="mr-1 text-muted-foreground">{formatNumber(i18n.language, baseline[key])}</del>}
                        {estimate ? amount(estimate[key]) : t("cloud.shorts.board.unpriced")}
                    </dd>
                </div>)}
            </dl>
            {estimate && budget !== undefined && !invalidBudget && <p role="status"
                className={estimate.total > budget ? "font-medium text-destructive" : "font-medium text-primary"}>
                {t(estimate.total > budget ? "cloud.shorts.mix.over" : "cloud.shorts.mix.left", {
                    amount: amount(Math.abs(budget - estimate.total)),
                })}
            </p>}
            <p className="text-muted-foreground">{t("cloud.shorts.mix.note")}</p>
        </section>}
        {!saved && <div className="space-y-2">
            {!last && <div className="flex flex-wrap gap-1.5">
                {(["pace", "frame", "budget", "narrate"] as const).map((key) => <Button type="button" key={key} size="sm" variant="outline"
                    disabled={disabled || !scope.length} onClick={() => setRequest(t(`cloud.shorts.director.${key}`))}>
                    {t(`cloud.shorts.director.${key}`)}
                </Button>)}
            </div>}
            <Textarea rows={2} disabled={disabled || !scope.length} value={request} onChange={(event) => setRequest(event.target.value)}
                aria-label={t("cloud.shorts.director.title")} placeholder={t(last ? "cloud.shorts.director.refine" : "cloud.shorts.director.prompt")} />
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 flex-1 basis-48 break-words text-xs text-muted-foreground">
                    {hosted ? [hosted.displayName, ...formatModelPrices(hosted, i18n.language)].join(" · ")
                        : model ? modelOptionLabel(config, model) + " · " + t("cloud.shorts.board.channelCost")
                            : t(ownKey ? "cloud.ownKey.needModel" : "errors:MODEL_UNAVAILABLE")}
                </p>
                {planning ? <Button type="button" size="sm" variant="outline" onClick={() => controller.current?.abort()}>
                    <Loader2 className="animate-spin" aria-hidden />{t("common:actions.cancel")}
                </Button> : <Button type="button" size="sm" variant={last ? "outline" : "default"} onClick={() => void ask()}
                    disabled={disabled || invalidBudget || !scope.length || !model || !request.trim()}>
                    <Send aria-hidden />{t(last ? "cloud.shorts.director.revise" : "cloud.shorts.director.ask")}
                </Button>}
            </div>
        </div>}
        {(error || (stale && !saving)) && <p role="alert" className="text-sm text-destructive">{error || t("cloud.shorts.director.stale")}</p>}
        {edits.length > 0 && <div className="space-y-2 border-t border-border pt-3">
            <div className="flex items-center gap-2 text-sm font-medium tabular-nums">
                {t("cloud.shorts.board.title")}
                <span className="text-muted-foreground">{seconds(plannedSeconds(original))}</span>
                <ArrowRight className="size-3" aria-hidden />{seconds(plannedSeconds(next))}
            </div>
            <p role="status" className="text-xs text-muted-foreground">{t(saved ? "cloud.shorts.director.applied" : "cloud.shorts.director.history")}</p>
            {problem && <p className="text-xs text-destructive">{scriptProblemMessage(problem)}</p>}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1 basis-48 text-xs">
                    <p className="font-semibold">{t("cloud.shorts.mix.jobs", { visuals: pending.length, lines: lines.length })}</p>
                    <p className="break-words text-muted-foreground">{mediaModels.filter(Boolean).join(" · ")}</p>
                    <p className="tabular-nums">{amount(total)}</p>
                </div>
                {!saved ? <Button type="button" size="sm" disabled={disabled || !selected.length || Boolean(problem)} onClick={() => void apply()}>
                    {saving && <Loader2 className="animate-spin" aria-hidden />}{t("cloud.shorts.director.apply", { number: selected.length })}
                </Button> : costs.length > 0 && <Button type="button" size="sm"
                    disabled={disabled || missingModel || Boolean(insufficient) || (!ownKey && total === null)} onClick={() => onGenerate(pending, lines)}>
                    <Sparkles aria-hidden />{t("cloud.shorts.director.generate")}
                </Button>}
            </div>
            {insufficient && <p className="text-xs text-destructive">{t("errors:INSUFFICIENT_CREDITS")}</p>}
            {missingModel && <p className="text-xs text-destructive">{t(ownKey ? "cloud.ownKey.needModel" : "errors:MODEL_UNAVAILABLE")}</p>}
        </div>}
    </>;
}
