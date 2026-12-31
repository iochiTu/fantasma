import { formatDuration, formatNumber } from "@fantasmai/i18n";
import { mediaInfo } from "@fantasmai/story-render";
import { modelBytes } from "@fantasmai/transcribe";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { Check, ChevronDown, Circle, FileVideo, Loader2, Square, WandSparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { openBuyCredits } from "../billing";
import { useCredits } from "../credits";
import { isShortsOwnKey } from "../shorts/pipeline";
import { ProgressBar, SourcePicker, SpeechFields, lastWords, useLanguageName, useSpeech, useSpeechProgress, useTranscribe } from "../transcripts/page";
import { useRun, type Source } from "../transcripts/run";
import { canKeepInAccount, keepByDefault, setKeepByDefault } from "./account";
import { mostCredits } from "./auto";
import { makeMyClips, stopAuto, type AutoRun } from "./auto-run";
import { useExportRun } from "./exports";
import { clipModel, needsModel } from "./find";
import { LookFields, WishFields, exportOptions, useLook, useWish } from "./look";

/** Adds a long video. One button makes the clips; the other only writes down what is said, for users who pick the moments themselves. */
export function NewClips() {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const navigate = useNavigate(), languageName = useLanguageName(), transcribe = useTranscribe("/clipping");
    const [source, setSource] = useState<Source>();
    const [durationSec, setDurationSec] = useState<number>();
    const [wish, setWish] = useWish();
    const [speech, setSpeech] = useSpeech();
    const [look, changeLook] = useLook();
    const [improve, setImprove] = useState(false);
    const [hasAiMedia, setHasAiMedia] = useState(false);
    const [keep, setKeep] = useState(keepByDefault);
    const model = clipModel(useConfigStore((state) => state.config)), balance = useCredits();
    useEffect(() => {
        setDurationSec(undefined);
        if (!source) return;
        let live = true;
        // Without it the price is only less exact.
        mediaInfo(source.file, "video").then((info) => { if (live) setDurationSec(info.durationSec); }, (error: unknown) => console.warn("[clipping]", error));
        return () => { live = false; };
    }, [source]);
    // A file from the user's disk is taken for real footage; one from Assets may well be generated.
    const take = (next: Source) => { setSource(next); setHasAiMedia(Boolean(next.assetId)); };

    if (!source) return <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-6"><SourcePicker videoOnly onTake={take} /></section>;

    const needed = needsModel(wish), finding = !needed ? 0 : (wish.by === "speech" ? model?.guess?.(durationSec ?? 0) : model?.look?.(wish.count)) ?? 0, most = isShortsOwnKey() ? 0 : finding + mostCredits(wish, durationSec);
    // Enough to find the moments and make one clip.
    const poor = most > 0 && balance !== undefined && balance.available <= finding, short = most > 0 && balance !== undefined && balance.available < most;
    const amount = (count: number) => t("common:credits.amount", { count });
    /** What the switch says is remembered once a video is added with it in view. */
    const chosen = (): Source => { if (canKeepInAccount()) setKeepByDefault(keep); return { ...source, account: keep }; };
    const make = () => {
        if (needed && !model) return;
        void makeMyClips({ source: chosen(), speech }, {
            request: { ...wish, focus: wish.focus.trim(), language: languageName(i18n.language) }, model: model?.id,
            options: exportOptions(look, hasAiMedia), improve: improve && speech.quality === "fast",
        }, (id) => { if (location.pathname.endsWith("/clipping")) navigate(`/clipping/${encodeURIComponent(id)}`); });
    };
    return <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-3">
            <FileVideo className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            <p role="status" className="min-w-0 flex-1 basis-36 truncate text-sm font-medium" title={source.title}>{source.title}{durationSec ? <span className="font-normal text-muted-foreground"> · {formatDuration(durationSec)}</span> : null}</p>
            <Button type="button" variant="outline" className="h-auto min-h-11 max-w-full whitespace-normal" onClick={() => setSource(undefined)}>{t("cloud.clipping.another")}</Button>
        </div>
        <WishFields wish={wish} onChange={setWish} />
        <details className="group rounded-lg border border-border">
            <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-sm [&::-webkit-details-marker]:hidden">
                <span className="font-medium">{t("cloud.clipping.options")}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{[look.aspectRatio, t(`cloud.clipping.framing.${look.framing}`), t(`cloud.shorts.easy.caption_${look.preset}`), look.resolution].join(" · ")}</span>
                <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <div className="flex flex-col gap-4 border-t border-border p-3">
                <SpeechFields speech={speech} onChange={setSpeech} />
                {speech.quality === "fast" ? <div className="flex flex-col gap-1">
                    <label className="flex items-center gap-2 text-sm font-medium"><Switch size="sm" checked={improve} aria-describedby="clip-improve-hint" onCheckedChange={setImprove} />{t("cloud.clipping.recheck")}</label>
                    <p id="clip-improve-hint" className="text-xs text-muted-foreground">{t("cloud.clipping.improveHint", { size: formatNumber(i18n.language, Math.round(modelBytes("accurate") / 1e6), { style: "unit", unit: "megabyte" }) })}</p>
                </div> : null}
                <LookFields look={look} knowsPauses onChange={changeLook} />
                <label className="flex items-center gap-2 text-sm font-medium"><Switch size="sm" checked={hasAiMedia} onCheckedChange={setHasAiMedia} />{t("cloud.clipping.aiMedia")}</label>
            </div>
        </details>
        {canKeepInAccount() ? <div className="flex flex-col gap-1">
            <label className="flex items-center gap-2 text-sm font-medium"><Switch size="sm" checked={keep} aria-describedby="clip-account-hint" onCheckedChange={setKeep} />{t("cloud.clipping.account.keep")}</label>
            <p id="clip-account-hint" className="text-xs text-muted-foreground">{t(keep ? "cloud.clipping.account.keepHint" : "cloud.clipping.account.offHint")}</p>
        </div> : null}
        <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-3 [&_button]:h-auto [&_button]:min-h-11 [&_button]:max-w-full [&_button]:whitespace-normal max-sm:[&_button]:w-full">
                <Button type="button" disabled={(needed && !model) || poor} onClick={make}><WandSparkles className="size-4" aria-hidden />{t("cloud.clipping.make")}</Button>
                <Button type="button" variant="outline" onClick={() => void transcribe(chosen(), speech)}>{t("cloud.clipping.myself")}</Button>
                {poor ? <Button type="button" variant="outline" size="sm" onClick={() => openBuyCredits()}>{t("cloud.clipping.buyCredits")}</Button> : null}
            </div>
            <p className="text-xs text-muted-foreground">
                {needed && !model ? t(wish.by === "speech" ? "cloud.clipping.noModel" : "cloud.clipping.noPictureModel") : <>
                    {most ? <>{t("cloud.clipping.most", { credits: amount(most) })}{" "}</> : null}
                    {short && !poor ? <>{t("cloud.clipping.short", { credits: amount(balance.available) })}{" "}</> : null}{t(!needed ? "cloud.clipping.sendsNothing" : wish.by === "speech" ? "cloud.clipping.sendsText" : "cloud.clipping.sendsPictures")}
                </>}
            </p>
        </div>
    </section>;
}

/** Where "Make my clips" is, step by step. */
export function AutoProgress({ run }: { run: AutoRun }) {
    const { t, i18n } = useTranslation("workbench");
    const listening = useRun(), speech = useSpeechProgress(listening), exporting = useExportRun();
    const percentOf = (share: number) => formatNumber(i18n.language, share, { style: "percent", maximumFractionDigits: 0 });
    const at = run.steps.indexOf(run.step);
    const now = (): { text: string; share: number | undefined } => {
        if (run.step === "find") return { text: t("cloud.clipping.finding", { percent: percentOf(run.share ?? 0) }), share: run.share };
        if (run.step === "improve" && listening?.clip && listening.event?.type !== "download") {
            const { number, total } = listening.clip, share = (number - 1 + (speech.share ?? 0)) / total;
            return { share, text: t("cloud.clipping.improving", { number, total, percent: percentOf(share) }) };
        }
        if (run.step !== "make") return speech;
        if (!exporting) return { text: t("cloud.transcripts.preparing"), share: undefined };
        const share = (exporting.done + exporting.progress) / exporting.total, percent = percentOf(share);
        return { share, text: exporting.transcriptId === run.id ? t("cloud.clipping.exporting", { number: exporting.done + 1, total: exporting.total, percent }) : t("cloud.clipping.exportingOther", { percent }) };
    };
    const { text, share } = now(), heard = run.step === "listen" && listening ? lastWords(listening) : "";
    return <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4" aria-live="polite">
        <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1 truncate text-sm font-medium">{run.id ? <Link to={`/clipping/${encodeURIComponent(run.id)}`} className="underline-offset-2 hover:underline">{run.title}</Link> : run.title}</p>
            <Button type="button" variant="outline" size="sm" onClick={stopAuto}><Square className="size-3.5" aria-hidden />{t("cloud.transcripts.stop")}</Button>
        </div>
        <ol className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
            {run.steps.map((step, index) => <li key={step} aria-current={index === at ? "step" : undefined} className={cn("inline-flex items-center gap-1.5", index === at ? "font-medium" : "text-muted-foreground")}>
                {index < at ? <Check className="size-3.5 text-primary" aria-hidden /> : index === at ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Circle className="size-3.5" aria-hidden />}
                {t(`cloud.clipping.steps.${step}`)}
            </li>)}
        </ol>
        <ProgressBar share={share} label={text} />
        <p className="text-xs text-muted-foreground">{text}</p>
        {heard ? <p className="line-clamp-2 text-sm text-muted-foreground">{heard}</p> : null}
        <p className="text-xs text-muted-foreground">{t("cloud.transcripts.keepOpen")}</p>
    </section>;
}
