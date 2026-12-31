import { formatDate, formatDuration, formatNumber } from "@fantasmai/i18n";
import { SPEECH_LANGUAGES, SPEECH_QUALITIES, modelBytes, retimed, shortClock, toPlainText, toSrt, type SpeechLanguage, type SpeechQuality, type TranscriptSentence } from "@fantasmai/transcribe";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { AssetPickerModal } from "@workbench/components/canvas/asset-picker-modal";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { AudioLines, Copy, Download, FileText, FolderOpen, Loader2, Plus, Scissors, Square, Trash2, Upload } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { AskDialog, type Question } from "../shorts/components/ask-dialog";
import { resolvePickedAsset } from "../shorts/pipeline";
import { readFile, useFile } from "../stories/files";
import { keepFile, startRun, stopRun, useChosenFile, useRun, type Run, type Source } from "./run";
import { deleteTranscript, saveTranscript, useTranscripts, type Transcript } from "./store";

const VIDEO = "video/*,.mkv,.mov,.webm";
const MEDIA = `${VIDEO},audio/*,.m4a,.mp3,.wav,.ogg`;
const AUDIO_NAME = /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|weba)$/i;
const kindOf = (file: File) => (file.type.startsWith("audio/") || AUDIO_NAME.test(file.name) ? "audio" as const : "video" as const);
const QUALITY_KEY = "fantasmai:transcripts-quality";

export function useLanguageName() {
    const { i18n } = useTranslation();
    return useMemo(() => {
        const names = new Intl.DisplayNames([i18n.language], { type: "language" });
        return (code: string) => { try { return names.of(code) ?? code; } catch { return code; } };
    }, [i18n.language]);
}

export function TranscriptsRoute() {
    const { id } = useParams<{ id?: string }>();
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const languageName = useLanguageName();
    const transcripts = useTranscripts(), run = useRun();
    const open = id ? transcripts?.find((transcript) => transcript.id === id) : undefined;

    return <div className="studio-surface h-full overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-5 p-4 sm:p-6">
            <header className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h1 className="studio-title">{t("cloud.transcripts.title")}</h1>
                    <p className="text-sm text-muted-foreground">{t("cloud.transcripts.subtitle")}</p>
                </div>
                {id ? <Button variant="outline" size="sm" asChild><Link to="/transcripts"><Plus className="size-4" aria-hidden />{t("cloud.transcripts.new")}</Link></Button> : null}
            </header>
            {run ? <Progress run={run} /> : null}
            {id ? transcripts && !open ? <p className="text-sm text-muted-foreground">{t("cloud.transcripts.notFound")}</p>
                : open ? <Editor key={open.id} transcript={open} /> : <Loading />
                : run ? null : <NewTranscript />}
            {!id && transcripts?.length ? <section className="flex flex-col gap-2">
                <h2 className="text-sm font-medium">{t("cloud.transcripts.yours")}</h2>
                <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
                    {transcripts.map((transcript) => <li key={transcript.id}>
                        <Link to={`/transcripts/${encodeURIComponent(transcript.id)}`} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/50">
                            <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-medium">{transcript.title}</span>
                                <span className="block truncate text-xs text-muted-foreground">{transcript.sentences[0]?.text}</span>
                            </span>
                            <span className="shrink-0 text-right text-xs text-muted-foreground">
                                <span className="block">{formatDuration(transcript.durationSec)} · {languageName(transcript.language)}</span>
                                <span className="block">{formatDate(i18n.language, transcript.createdAt)}</span>
                            </span>
                        </Link>
                    </li>)}
                </ul>
            </section> : null}
        </div>
    </div>;
}

export function Loading() {
    const { t } = useTranslation("common");
    return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden />{t("status.loading")}</p>;
}

/** How to listen: the language, when the user names it, and which model. */
export type Speech = { quality: SpeechQuality; language?: SpeechLanguage };
export function useSpeech() {
    return useState<Speech>(() => ({ quality: localStorage.getItem(QUALITY_KEY) === "accurate" ? "accurate" : "fast" }));
}

/** Writes down what is said in a file and opens it under `base`, or says why it couldn't. */
export function useTranscribe(base: "/transcripts" | "/clipping") {
    const { t } = useTranslation(["workbench", "common"]), navigate = useNavigate();
    const alive = useRef(true);
    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
    return async (source: Source, speech: Speech) => {
        try {
            const outcome = await startRun(source, speech, undefined, base === "/clipping");
            if (!outcome) return;
            if ("error" in outcome) {
                toast.error(t(`cloud.transcripts.errors.${outcome.error}`, { name: source.title }), workbenchMessageOptions.error);
            } else if (outcome.empty) {
                toast.warning(t("cloud.transcripts.errors.empty", { name: source.title }), workbenchMessageOptions.warning);
            } else if (alive.current || location.pathname.endsWith(base)) {
                navigate(`${base}/${encodeURIComponent(outcome.id)}`);
            } else {
                toast.success(t("cloud.transcripts.ready", { name: source.title }), workbenchMessageOptions.success);
            }
        } catch (error) {
            console.error("[transcripts]", error);
            toast.error(t("common:status.error"), workbenchMessageOptions.error);
        }
    };
}

/** Adds a file and writes down what is said in it. */
function NewTranscript() {
    const { t } = useTranslation("workbench");
    const [source, setSource] = useState<Source>();
    const [speech, setSpeech] = useSpeech(), transcribe = useTranscribe("/transcripts");
    return <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-6">
        {!source ? <SourcePicker onTake={setSource} /> : <>
            <div className="flex flex-wrap items-center gap-3 border-b pb-3">
                <AudioLines className="size-5 text-muted-foreground" aria-hidden />
                <p role="status" className="min-w-0 flex-1 basis-32 truncate font-medium" title={source.title}>{source.title}</p>
                <Button type="button" variant="outline" className="min-h-11" autoFocus onClick={() => setSource(undefined)}>{t("cloud.transcripts.change")}</Button>
            </div>
            <SpeechFields speech={speech} onChange={setSpeech} />
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">{t("cloud.transcripts.private")}</p>
                <Button type="button" className="h-auto min-h-11 max-w-full whitespace-normal max-sm:w-full" onClick={() => void transcribe(source, speech)}>
                    <FileText aria-hidden />{t("cloud.transcripts.start")}
                </Button>
            </div>
        </>}
    </section>;
}

/** A place to drop a file, or to choose one from the computer or the Library. */
export function SourcePicker({ videoOnly = false, onTake }: { videoOnly?: boolean; onTake: (source: Source) => void }) {
    const { t } = useTranslation(["workbench", "common"]);
    const input = useRef<HTMLInputElement>(null);
    const [picking, setPicking] = useState(false);
    const [dragging, setDragging] = useState(false);
    const problem = (error: unknown) => { console.error("[transcripts]", error); toast.error(t("common:status.error"), workbenchMessageOptions.error); };
    const take = (file: File | undefined) => {
        if (!file) return;
        if (file.type.startsWith("image/") || file.type.startsWith("text/")) {
            toast.warning(t(videoOnly ? "cloud.clipping.videoOnly" : "cloud.transcripts.mediaOnly"), workbenchMessageOptions.warning);
            return;
        }
        if (videoOnly && kindOf(file) !== "video") { toast.warning(t("cloud.clipping.videoOnly"), workbenchMessageOptions.warning); return; }
        onTake({ file, title: file.name.replace(/\.[^.]+$/, "") || file.name, kind: kindOf(file) });
    };

    return <>
        <div className={cn("flex flex-col items-center gap-4 rounded-lg border border-dashed border-border px-3 py-6 text-center transition-colors sm:py-10", dragging && "border-primary bg-muted")}
            onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => { event.preventDefault(); setDragging(false); take(event.dataTransfer.files[0]); }}>
            {videoOnly ? <img src="/studio/clipping.webp" alt="" className="w-28 sm:w-36" /> : <AudioLines className="size-14 text-muted-foreground" strokeWidth={1.4} aria-hidden />}
            <h2 className="text-balance text-lg font-semibold">{t(videoOnly ? "cloud.clipping.drop" : "cloud.transcripts.drop")}</h2>
            <input ref={input} type="file" accept={videoOnly ? VIDEO : MEDIA} className="hidden" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; take(file); }} />
            <div className="flex w-full flex-wrap justify-center gap-2 [&_button]:h-auto [&_button]:min-h-11 [&_button]:max-w-full [&_button]:whitespace-normal max-sm:[&_button]:w-full">
                <Button type="button" onClick={() => input.current?.click()}><Upload className="size-4" aria-hidden />{t("cloud.transcripts.choose")}</Button>
                <Button type="button" variant="outline" onClick={() => setPicking(true)}><FolderOpen className="size-4" aria-hidden />{t("cloud.transcripts.fromAssets")}</Button>
            </div>
            <p className="max-w-lg text-pretty text-sm leading-relaxed text-muted-foreground">{t(videoOnly ? "cloud.clipping.private" : "cloud.transcripts.private")}</p>
        </div>
        <AssetPickerModal open={picking} media={videoOnly ? "video" : "recording"} onClose={() => setPicking(false)} onInsert={async (payload) => {
            const asset = payload.kind === "video" || (payload.kind === "audio" && !videoOnly) ? resolvePickedAsset(payload) : undefined;
            if (!asset || (asset.kind !== "video" && asset.kind !== "audio")) {
                toast.warning(t(videoOnly ? "cloud.clipping.videoOnly" : "cloud.transcripts.mediaOnly"), workbenchMessageOptions.warning);
                return false;
            }
            const { id: assetId, kind, title } = asset;
            void readFile(assetId).then((file) => onTake({ file, title: title || t("cloud.transcripts.untitled"), kind, assetId })).catch(problem);
            return true;
        }} />
    </>;
}

export function SpeechFields({ speech, onChange }: { speech: Speech; onChange: (speech: Speech) => void }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const languageName = useLanguageName(), { language, quality } = speech;
    const languages = useMemo(() => {
        const [common, others] = [SPEECH_LANGUAGES.slice(0, 6), SPEECH_LANGUAGES.slice(6)];
        return [...common, ...others.sort((a, b) => languageName(a).localeCompare(languageName(b), i18n.language))];
    }, [languageName, i18n.language]);
    return <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
            <Label htmlFor="transcript-language">{t("cloud.transcripts.language")}</Label>
            <Select value={language ?? "auto"} onValueChange={(value) => onChange({ quality, ...(value === "auto" ? {} : { language: value as SpeechLanguage }) })}>
                <SelectTrigger id="transcript-language" className="min-h-11 w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                    <SelectItem value="auto">{t("cloud.transcripts.detect")}</SelectItem>
                    {languages.map((code) => <SelectItem key={code} value={code}>{languageName(code)}</SelectItem>)}
                </SelectContent>
            </Select>
        </div>
        <div className="flex flex-col gap-1.5">
            <Label htmlFor="transcript-quality">{t("cloud.transcripts.quality")}</Label>
            <Select value={quality} onValueChange={(value) => { onChange({ ...speech, quality: value as SpeechQuality }); localStorage.setItem(QUALITY_KEY, value); }}>
                <SelectTrigger id="transcript-quality" className="min-h-11 w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{SPEECH_QUALITIES.map((value) => <SelectItem key={value} value={value}>{t(`cloud.transcripts.qualities.${value}`)}</SelectItem>)}</SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground">
                {t(`cloud.transcripts.qualityHints.${quality}`)} {t("cloud.transcripts.modelSize", { size: formatNumber(i18n.language, Math.round(modelBytes(quality) / 1e6), { style: "unit", unit: "megabyte" }) })}
            </p>
        </div>
    </div>;
}

/** How far the listening is, in words and as a share (undefined while that isn't known). */
export function useSpeechProgress(run: Run | null): { text: string; share: number | undefined } {
    const { t, i18n } = useTranslation("workbench");
    const event = run?.event;
    const started = useRef<number | null>(null);
    if (event?.type === "prepare") started.current ??= Date.now();
    const share = event?.type === "download" ? event.loaded / event.total : event?.type === "progress" ? event.progress : undefined;
    const left = event?.type === "progress" && share! > 0.02 && share! < 1 && started.current ? (Date.now() - started.current) / 1000 * (1 - share!) / share! : undefined;
    const percent = share === undefined ? "" : formatNumber(i18n.language, share, { style: "percent", maximumFractionDigits: 0 });
    return {
        share,
        text: event?.type === "download" ? t("cloud.transcripts.downloading", { percent })
            : event?.type === "progress" ? `${t("cloud.transcripts.writing", { percent })}${left ? ` · ${t("cloud.transcripts.left", { time: formatDuration(left) })}` : ""}`
                : t("cloud.transcripts.preparing"),
    };
}

export function ProgressBar({ share, label }: { share: number | undefined; label: string }) {
    return <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={share === undefined ? undefined : Math.round(share * 100)}>
        <div className="h-full bg-primary transition-[width]" style={{ width: `${(share ?? 0) * 100}%` }} />
    </div>;
}

export const lastWords = ({ event }: Run): string => (event?.type === "progress" ? event.sentences.slice(-2).map(({ text }) => text).join(" ") : "");

export function Progress({ run }: { run: Run }) {
    const { t } = useTranslation("workbench");
    const { text, share } = useSpeechProgress(run), heard = lastWords(run);
    return <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4" aria-live="polite">
        <div className="flex items-center gap-3">
            <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />
            <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{run.title}</p>
                <p className="text-xs text-muted-foreground">{text}</p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={stopRun}><Square className="size-3.5" aria-hidden />{t("cloud.transcripts.stop")}</Button>
        </div>
        <ProgressBar share={share} label={run.title} />
        {heard ? <p className="line-clamp-2 text-sm text-muted-foreground">{heard}</p> : null}
        <p className="text-xs text-muted-foreground">{t("cloud.transcripts.keepOpen")}</p>
    </section>;
}

function saveText(text: string, name: string, type: string) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

function Editor({ transcript }: { transcript: Transcript }) {
    const { t } = useTranslation(["workbench", "common"]);
    const navigate = useNavigate(), languageName = useLanguageName();
    const [times, setTimes] = useState(true);
    const [question, setQuestion] = useState<Question | null>(null);
    const [active, setActive] = useState(-1);
    const player = useRef<HTMLVideoElement>(null);
    const latest = useRef(transcript);
    latest.current = transcript;
    const { sentences } = transcript;
    const fileName = transcript.title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "transcript";

    const problem = useCallback((error: unknown) => { console.error("[transcripts]", error); toast.error(t("cloud.transcripts.saveFailed"), workbenchMessageOptions.error); }, [t]);
    const change = useCallback((index: number, text: string) => {
        const { sentences: before } = latest.current, next = text.trim();
        if (before[index]?.text === next) return;
        // An emptied sentence is removed.
        const after = next ? before.map((sentence, at) => (at === index ? retimed(sentence, next) : sentence)) : before.filter((_, at) => at !== index);
        void saveTranscript({ ...latest.current, sentences: after, corrected: true }).catch(problem);
    }, [problem]);
    const play = useCallback((sec: number) => {
        const element = player.current;
        if (!element) return;
        element.currentTime = sec;
        void element.play().catch(() => undefined);
    }, []);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(toPlainText(sentences, { times }));
            toast.success(t("cloud.transcripts.copied"), workbenchMessageOptions.success);
        } catch (error) { problem(error); }
    };

    return <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
                <h2 className="truncate text-base font-semibold">{transcript.title}</h2>
                <p className="text-xs text-muted-foreground">{formatDuration(transcript.durationSec)} · {languageName(transcript.language)} · {t("cloud.transcripts.sentences", { count: sentences.length })}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-xs font-medium"><Switch size="sm" checked={times} onCheckedChange={setTimes} />{t("cloud.transcripts.times")}</label>
                {transcript.kind === "video" ? <Button size="sm" asChild><Link to={`/clipping/${encodeURIComponent(transcript.id)}`}><Scissors className="size-4" aria-hidden />{t("cloud.clipping.open")}</Link></Button> : null}
                <Button type="button" variant="outline" size="sm" onClick={() => void copy()}><Copy className="size-4" aria-hidden />{t("common:actions.copy")}</Button>
                <Button type="button" variant="outline" size="sm" onClick={() => saveText(toPlainText(sentences, { times }), `${fileName}.txt`, "text/plain")}><Download className="size-4" aria-hidden />{t("cloud.transcripts.text")}</Button>
                <Button type="button" variant="outline" size="sm" onClick={() => saveText(toSrt(sentences), `${fileName}.srt`, "application/x-subrip")}><Download className="size-4" aria-hidden />{t("cloud.transcripts.subtitles")}</Button>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={t("common:actions.delete")} title={t("common:actions.delete")} onClick={() => setQuestion({
                    title: t("cloud.transcripts.deleteTitle"), body: `${t("cloud.transcripts.deleteBody", { name: transcript.title })}${transcript.account ? ` ${t("cloud.clipping.account.deleted")}` : ""}`,
                    actions: [{ label: t("common:actions.confirmDelete"), run: () => void deleteTranscript(transcript.id).then(() => navigate("/transcripts")).catch(problem) }],
                })}><Trash2 className="size-4" aria-hidden /></Button>
            </div>
        </div>
        {transcript.stoppedAtSec ? <p className="text-xs text-muted-foreground">{t("cloud.transcripts.stoppedAt", { time: shortClock(transcript.stoppedAtSec) })}</p> : null}
        <Player transcript={transcript} player={player} onTime={(sec) => setActive(sentences.filter(({ startSec }) => sec >= startSec).length - 1)} />
        <ol className="flex flex-col rounded-xl border border-border bg-card py-2">
            {sentences.map((sentence, index) => <Row key={`${sentence.startSec}-${index}`} sentence={sentence} index={index} active={index === active} onPlay={play} onChange={change} />)}
        </ol>
        <p className="text-xs text-muted-foreground">{t("cloud.transcripts.check")}</p>
        <AskDialog question={question} onClose={() => setQuestion(null)} />
    </div>;
}

export const Row = memo(function Row({ sentence, index, active, onPlay, onChange, children }: { sentence: TranscriptSentence; index: number; active: boolean; onPlay: (sec: number) => void; onChange: (index: number, text: string) => void; /** After its words. */ children?: ReactNode }) {
    const { t } = useTranslation("workbench");
    const [draft, setDraft] = useState<string | null>(null);
    const time = shortClock(sentence.startSec);
    const finish = () => { if (draft !== null) onChange(index, draft); setDraft(null); };
    let words: ReactNode;
    if (draft === null) {
        words = <button type="button" className="min-w-0 flex-1 cursor-text rounded px-2 py-1 text-left text-sm hover:bg-muted" title={t("cloud.transcripts.edit")} onClick={() => setDraft(sentence.text)}>{sentence.text}</button>;
    } else {
        words = <Textarea autoFocus rows={Math.max(1, Math.ceil(draft.length / 70))} className="min-h-0 flex-1 py-1 text-sm" aria-label={t("cloud.transcripts.edit")} value={draft}
            onChange={(event) => setDraft(event.target.value)} onBlur={finish}
            onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter") { event.preventDefault(); finish(); }
                if (event.key === "Escape") setDraft(null);
            }} />;
    }
    return <li className={cn("flex items-start gap-2 px-3 py-0.5", active && "bg-muted")} aria-current={active || undefined}>
        <button type="button" className="w-14 shrink-0 rounded py-1 text-right text-xs leading-5 tabular-nums text-muted-foreground hover:text-foreground" aria-label={t("cloud.transcripts.playFrom", { time })} onClick={() => onPlay(sentence.startSec)}>{time}</button>
        {words}
        {children}
    </li>;
});

/** A link to play a transcript's file: from the Library, or as the user chose it in this visit. */
export function useSourceUrl(transcript: Pick<Transcript, "id" | "assetId">): string | undefined {
    const chosen = useChosenFile(transcript.id), saved = useFile(chosen ? undefined : transcript.assetId);
    const [url, setUrl] = useState<string>();
    useEffect(() => {
        if (!chosen) { setUrl(undefined); return; }
        const next = URL.createObjectURL(chosen);
        setUrl(next);
        return () => URL.revokeObjectURL(next);
    }, [chosen]);
    return url ?? saved?.url;
}

export function ChooseAgain({ id }: { id: string }) {
    const { t } = useTranslation("workbench");
    const input = useRef<HTMLInputElement>(null);
    return <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <input ref={input} type="file" accept={MEDIA} className="hidden" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) keepFile(id, file); }} />
        <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}><Upload className="size-4" aria-hidden />{t("cloud.transcripts.chooseAgain")}</Button>
        {t("cloud.transcripts.notStored")}
    </div>;
}

/** The file next to its text. */
function Player({ transcript, player, onTime }: { transcript: Transcript; player: React.RefObject<HTMLVideoElement | null>; onTime: (sec: number) => void }) {
    const source = useSourceUrl(transcript);
    if (!source) return <ChooseAgain id={transcript.id} />;
    return <video ref={player} src={source} controls playsInline className={cn("sticky top-0 z-10 w-full rounded-xl bg-black", transcript.kind === "audio" ? "h-14" : "max-h-[38vh]")}
        onTimeUpdate={(event) => onTime(event.currentTarget.currentTime)} />;
}
