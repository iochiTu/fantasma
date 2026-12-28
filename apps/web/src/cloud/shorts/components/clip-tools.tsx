import { FALLBACK_CLIP_SECONDS, SERVER_RENDER_LIMITS } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { findGroupModel, useConfigStore } from "@workbench/stores/use-config-store";
import { AudioLines, Film, Loader2, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AssetAudio, AssetVideo } from "../../stories/media";
import { pickOwnKeyModel, useOwnKeyStoryModels } from "../../stories/own-key";
import { ownFootage } from "../footage";
import { cloudShortModels, extendShortClip, isShortsOwnKey, lipSyncShortClip, problemMessage, scriptProblemMessage, visualCredits } from "../pipeline";
import { SHOT_PROMPT_CHARS, scriptProblem, shotVoiceId } from "../script";
import { patchShortProject, type ShortProject, type ShortProjectShot } from "../store";

type ClipProps = { project: ShortProject; shot: ShortProjectShot };
type Operation = "sync" | "extend";

export function ClipTools({ project, shot, busy }: ClipProps & { busy: boolean }) {
    const { t } = useTranslation("workbench");
    // A video that keeps its own sound already has the right lips.
    const operations: readonly Operation[] = ownFootage(shot)?.sound ? ["extend"] : ["sync", "extend"];
    return operations.map((operation) => <ClipDialog key={operation} project={project} shot={shot}
        operation={operation} disabled={busy} label={t(`cloud.shorts.clip.${operation}`)} />);
}

function ClipDialog({ project, shot, operation, label, disabled }: ClipProps & { operation: Operation; label: string; disabled: boolean }) {
    const { t } = useTranslation("workbench");
    const [open, setOpen] = useState(false);
    return <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
            <Button type="button" size="sm" variant="outline" disabled={disabled}>
                {operation === "sync" ? <AudioLines aria-hidden /> : <Film aria-hidden />}{label}
            </Button>
        </DialogTrigger>
        <DialogContent className="workbench-dialog max-h-[92dvh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
                <DialogTitle>{label}</DialogTitle>
                <DialogDescription>{t(operation === "sync" ? "cloud.shorts.clip.syncHint" : "cloud.shorts.clip.extendHint")}</DialogDescription>
            </DialogHeader>
            {open && <ClipSession project={project} shot={shot} operation={operation} close={() => setOpen(false)} />}
        </DialogContent>
    </Dialog>;
}

function ClipSession({ project, shot: source, operation, close }: ClipProps & { operation: Operation; close: () => void }) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const [shot] = useState(source);
    const config = useConfigStore((state) => state.config);
    const { videoModels } = useOwnKeyStoryModels();
    const own = isShortsOwnKey();
    const cloud = own ? undefined : cloudShortModels(project);
    const sync = operation === "sync";
    const channels = videoModels.filter((model) => findGroupModel(config, model.id)?.model?.scriptId === "vidu-video");
    const [channel, setChannel] = useState(channels[0]?.id ?? "");
    const animation = own ? pickOwnKeyModel(config, "video", project.animationModelId) : cloud?.animation?.id;
    const durations = cloud?.animation?.durationsSec?.length ? cloud.animation.durationsSec : FALLBACK_CLIP_SECONDS;
    const [seconds, setSeconds] = useState(durations[0]!);
    const [prompt, setPrompt] = useState("");
    const [result, setResult] = useState<ShortProjectShot>();
    const [running, setRunning] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const controller = useRef<AbortController | null>(null);
    useEffect(() => () => controller.current?.abort(), []);
    const voice = shotVoiceId(shot, project);
    const proposed = { ...shot, prompt, camera: undefined, caption: "", durationSec: seconds, clipTrim: undefined,
        approvedFrame: { assetId: shot.localAssetId!, durationSec: seconds }, crossfade: false };
    const cost = !sync && cloud ? visualCredits(project, proposed, "animate", cloud) : null;
    const problem = !sync && scriptProblem({ ...project, shots: [...project.shots, proposed] });
    let blocked = "";
    if (sync) {
        if (!own || !channels.some((item) => item.id === channel)) blocked = t("cloud.shorts.clip.channel");
        else if (!project.voiceoverEnabled || !voice) blocked = t("cloud.shorts.clip.voice");
    } else if (!animation || (cloud && cost === null)) blocked = t("cloud.shorts.board.noModel");
    else if (project.shots.length >= SERVER_RENDER_LIMITS.clips) {
        blocked = t("cloud.shorts.script.tooManyShots", { count: project.shots.length + 1, max: SERVER_RENDER_LIMITS.clips });
    } else if (problem) blocked = scriptProblemMessage(problem);

    async function generate() {
        if (running || blocked) return;
        const task = new AbortController();
        controller.current = task;
        setRunning(true);
        setError("");
        try {
            const take = sync ? await lipSyncShortClip(project, shot, channel, task.signal)
                : await extendShortClip(project, shot, prompt.trim(), seconds, task.signal);
            if (!task.signal.aborted) setResult(take);
        } catch (cause) {
            if (!task.signal.aborted) setError(problemMessage(cause, t("errors:PROVIDER_FAILED")));
        } finally {
            controller.current = null;
            setRunning(false);
        }
    }

    async function apply() {
        if (!result || saving) return;
        setSaving(true);
        try {
            const saved = await patchShortProject(project.id, (current) => {
                const index = current.shots.findIndex((item) => item.id === shot.id);
                if (current.shots[index] !== shot) throw new Error(t("cloud.shorts.director.stale"));
                const shots = [...current.shots];
                if (sync) shots[index] = result;
                else shots.splice(index + 1, 0, result);
                return { ...current, shots };
            });
            if (!saved) throw new Error(t("errors:NOT_FOUND"));
            close();
        } catch (cause) {
            setError(problemMessage(cause, t("cloud.stories.saveFailed")));
            setSaving(false);
        }
    }

    return <>
        <AssetVideo assetId={result?.localAssetId ?? shot.localAssetId!} aspect={project.aspectRatio}
            label={t(`cloud.shorts.clip.${operation}`)} className="max-h-[32dvh] object-contain" />
        {result ? <>
            <p className="text-sm text-muted-foreground">{t("cloud.shorts.clip.saved")}</p>
            <Button type="button" disabled={saving} onClick={() => void apply()}>
                {t(sync ? "cloud.stories.useTake" : "cloud.shorts.clip.insert")}
            </Button>
        </> : <>
            {sync ? <>
                {voice && <AssetAudio assetId={voice} label={t("cloud.shorts.voiceLabel")} />}
                {own && channels.length > 0 && <Select value={channel} onValueChange={setChannel} disabled={running}>
                    <SelectTrigger aria-label={t("cloud.shorts.settings.videoModelLabel")}><SelectValue /></SelectTrigger>
                    <SelectContent>{channels.map((model) => <SelectItem key={model.id} value={model.id}>{model.badge} · {model.label}</SelectItem>)}</SelectContent>
                </Select>}
            </> : <>
                <Textarea value={prompt} disabled={running} onChange={(event) => setPrompt(event.target.value)}
                    maxLength={SHOT_PROMPT_CHARS} placeholder={t("cloud.shorts.clip.prompt")} aria-label={t("cloud.shorts.clip.prompt")} />
                <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-auto text-xs text-muted-foreground">{videoModels.find((item) => item.id === animation)?.label ?? animation}</span>
                    {durations.map((value) => <Button key={value} type="button" disabled={running} size="xs" variant={value === seconds ? "secondary" : "outline"}
                        aria-pressed={value === seconds} onClick={() => setSeconds(value)}>
                        {formatNumber(i18n.language, value, { style: "unit", unit: "second", unitDisplay: "short" })}
                    </Button>)}
                </div>
            </>}
            <p className="text-sm text-muted-foreground">{blocked || (cost === null ? t("cloud.shorts.board.channelCost")
                : t("cloud.shorts.estimatedCost", { credits: t("common:credits.amount", { count: cost }) }))}</p>
            {running ? <Button type="button" variant="outline" onClick={() => controller.current?.abort()}>
                <Loader2 className="animate-spin" aria-hidden />{t("common:jobs.stop")}
            </Button> : <Button type="button" disabled={Boolean(blocked) || (!sync && !prompt.trim())} onClick={() => void generate()}>
                <Sparkles aria-hidden />{t(`cloud.shorts.clip.${operation}`)}
            </Button>}
        </>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </>;
}
