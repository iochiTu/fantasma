import { RENDER_RESOLUTIONS, renderCredits, renderSize, type AspectRatio, type CaptionStyle, type RenderResolution } from "@fantasmai/contracts";
import { formatDate, formatDuration, formatNumber } from "@fantasmai/i18n";
import { CLIP_LENGTHS, CLIP_CAPTION_BOTTOM, MAX_CLIP_SEC, changeFraming, clipCaptions, clipName, clipTime, framingCovers, modelBytes, partsSeconds, retimed, sentenceRange, sentencesInside, shortClock, type ClipLength, type TranscriptSentence } from "@fantasmai/transcribe";
import { drawCaptions } from "@fantasmai/story-render/captions";
import { WHOLE_PICTURE, createBackdrop, cropAround, framingAt, framingPartAt } from "@fantasmai/story-render/framing";
import { HOOK_TITLE_SEC, drawHookTitle } from "@fantasmai/story-render/title";
import { Badge } from "@infinite-canvas/plugin-sdk/ui/badge";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { useAssetStore } from "@workbench/stores/use-asset-store";
import { AudioLines, ChevronLeft, ChevronRight, Clapperboard, Download, FileText, FolderOpen, Loader2, Pause, Play, Plus, Scissors, Search, Send, Square, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { openBuyCredits } from "../billing";
import { useCredits } from "../credits";
import { AskDialog, type Question } from "../shorts/components/ask-dialog";
import { CAPTION_PRESETS } from "../shorts/components/easy-studio";
import { PublishKit } from "../shorts/components/publish-kit";
import { isShortsOwnKey, problemMessage } from "../shorts/pipeline";
import { useFile } from "../stories/files";
import { ChooseAgain, Loading, NewTranscript, Progress, Row, useLanguageName, useSourceUrl } from "../transcripts/page";
import { recheckClips, useRun } from "../transcripts/run";
import { deleteTranscript, patchClips, patchTranscript, useTranscripts, type Clip, type Transcript } from "../transcripts/store";
import { FramingError, MissingFileError, clipParts, exportClips, sourceFile, stopExport, useExportRun, type ExportOptions } from "./exports";
import { NoAnswerError, clipModel, findMoments } from "./find";
import { FRAMINGS, HOOK_TITLES, hookTitlePlace, useSpeakerSearch, type FramingChoice, type HookTitleChoice } from "./framing";
import { clipPublishItem } from "./post";

const PRESETS = Object.keys(CAPTION_PRESETS) as (keyof typeof CAPTION_PRESETS)[];
const ASPECT_RATIOS: readonly AspectRatio[] = ["9:16", "1:1", "16:9"];
const COUNTS = [3, 5, 10, 20] as const;
const OPTIONS_KEY = "fantasmai:clipping-options";
/** A clip added by hand starts out about this long. */
const NEW_CLIP_SEC = 30;

type Look = { aspectRatio: AspectRatio; framing: FramingChoice; resolution: RenderResolution; preset: keyof typeof CAPTION_PRESETS; hookTitle: HookTitleChoice; removePauses: boolean };
const DEFAULT_LOOK: Look = { aspectRatio: "9:16", framing: "follow", resolution: "1080p", preset: "viral", hookTitle: "auto", removePauses: false };

function readLook(): Look {
    try {
        const saved = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? "{}") as Partial<Look> & { frameMode?: string };
        const known = <T,>(list: readonly T[], value: unknown, fallback: T) => (list.includes(value as T) ? value as T : fallback);
        return {
            aspectRatio: known(ASPECT_RATIOS, saved.aspectRatio, DEFAULT_LOOK.aspectRatio),
            // Saved before there was more to choose: only the black bars were surely chosen.
            framing: known(FRAMINGS, saved.framing ?? (saved.frameMode === "fit" ? "fit" : undefined), DEFAULT_LOOK.framing),
            resolution: known(RENDER_RESOLUTIONS, saved.resolution, DEFAULT_LOOK.resolution), preset: known(PRESETS, saved.preset, DEFAULT_LOOK.preset), hookTitle: known(HOOK_TITLES, saved.hookTitle, DEFAULT_LOOK.hookTitle), removePauses: saved.removePauses === true,
        };
    } catch { return DEFAULT_LOOK; }
}
/** The looks of the Shorts studio, but always under the speaker: their face is in the middle. */
const styleOf = (preset: Look["preset"]): CaptionStyle | null => { const entry = CAPTION_PRESETS[preset]; return entry.enabled ? { ...entry.style, position: "bottom" } : null; };

export function ClippingRoute() {
    const { id } = useParams<{ id?: string }>();
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const languageName = useLanguageName();
    const transcripts = useTranscripts(), run = useRun();
    const videos = transcripts?.filter(({ kind }) => kind === "video");
    const open = id ? videos?.find((video) => video.id === id) : undefined;

    return <div className="studio-surface h-full overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 p-4 sm:p-6">
            <header className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h1 className="studio-title">{t("cloud.clipping.title")}</h1>
                    <p className="text-sm text-muted-foreground">{t("cloud.clipping.subtitle")}</p>
                </div>
                {id ? <Button variant="outline" size="sm" asChild><Link to="/clipping"><Plus className="size-4" aria-hidden />{t("cloud.clipping.new")}</Link></Button> : null}
            </header>
            {run ? <Progress run={run} /> : null}
            {id ? videos && !open ? <p className="text-sm text-muted-foreground">{t("cloud.clipping.notFound")}</p>
                : open ? <Studio key={open.id} video={open} /> : <Loading />
                : run ? null : <NewTranscript base="/clipping" videoOnly />}
            {!id && videos?.length ? <section className="flex flex-col gap-2">
                <h2 className="text-sm font-medium">{t("cloud.clipping.yours")}</h2>
                <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
                    {videos.map((video) => <li key={video.id}>
                        <Link to={`/clipping/${encodeURIComponent(video.id)}`} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/50">
                            <Scissors className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-medium">{video.title}</span>
                                <span className="block truncate text-xs text-muted-foreground">{t("cloud.clipping.clips", { count: video.clips?.length ?? 0 })}</span>
                            </span>
                            <span className="shrink-0 text-right text-xs text-muted-foreground">
                                <span className="block">{formatDuration(video.durationSec)} · {languageName(video.language)}</span>
                                <span className="block">{formatDate(i18n.language, video.createdAt)}</span>
                            </span>
                        </Link>
                    </li>)}
                </ul>
            </section> : null}
        </div>
    </div>;
}

function Studio({ video }: { video: Transcript }) {
    const { t } = useTranslation(["workbench", "common"]);
    const navigate = useNavigate(), languageName = useLanguageName();
    const clips = useMemo(() => video.clips ?? [], [video.clips]);
    const [selectedId, setSelectedId] = useState<string>();
    const selected = clips.find(({ id }) => id === selectedId) ?? clips[0];
    const [look, setLook] = useState(readLook);
    const [question, setQuestion] = useState<Question | null>(null);
    const [postingId, setPostingId] = useState<string>();
    const url = useSourceUrl(video);
    const changeLook = (change: Partial<Look>) => setLook((before) => { const next = { ...before, ...change }; localStorage.setItem(OPTIONS_KEY, JSON.stringify(next)); return next; });
    const failed = useCallback((error: unknown) => { console.error("[clipping]", error); toast.error(t("cloud.transcripts.saveFailed"), workbenchMessageOptions.error); }, [t]);

    const changeClip = useCallback((id: string, change: Partial<Clip>) => { void patchClips(video.id, (all) => all.map((clip) => (clip.id === id ? { ...clip, suggested: undefined, ...change } : clip))).catch(failed); }, [video.id, failed]);
    const removeClip = (id: string) => void patchClips(video.id, (all) => all.filter((clip) => clip.id !== id)).catch(failed);
    const addClip = (atSec: number) => {
        const { sentences } = video;
        let from = sentences.findIndex(({ endSec }) => endSec > atSec);
        if (from < 0) from = sentences.length - 1;
        let to = from;
        while (to + 1 < sentences.length && sentences[to]!.endSec - sentences[from]!.startSec < NEW_CLIP_SEC && sentences[to + 1]!.endSec - sentences[from]!.startSec <= NEW_CLIP_SEC * 1.5) to++;
        const clip: Clip = { id: crypto.randomUUID(), ...sentenceRange(sentences, from, to, video.durationSec), title: "" };
        void patchClips(video.id, (all) => [clip, ...all]).catch(failed);
        setSelectedId(clip.id);
    };

    return <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
                <h2 className="truncate text-base font-semibold">{video.title}</h2>
                <p className="text-xs text-muted-foreground">{formatDuration(video.durationSec)} · {languageName(video.language)} · {t("cloud.transcripts.sentences", { count: video.sentences.length })}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" asChild><Link to={`/transcripts/${encodeURIComponent(video.id)}`}><FileText className="size-4" aria-hidden />{t("cloud.clipping.transcript")}</Link></Button>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={t("common:actions.delete")} title={t("common:actions.delete")} onClick={() => setQuestion({
                    title: t("cloud.clipping.deleteTitle"), body: t("cloud.clipping.deleteBody", { name: video.title }),
                    actions: [{ label: t("common:actions.confirmDelete"), run: () => void deleteTranscript(video.id).then(() => navigate("/clipping")).catch(failed) }],
                })}><Trash2 className="size-4" aria-hidden /></Button>
            </div>
        </div>
        {url ? null : <ChooseAgain id={video.id} />}
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
            <div className="flex flex-col gap-3 lg:sticky lg:top-0">
                <Preview video={video} clip={selected} url={url} look={look} onChange={(change) => { if (selected) changeClip(selected.id, { ...change, assetId: undefined }); }} onAdd={addClip} />
                <LookFields look={look} knowsPauses={Boolean(video.pauses)} onChange={changeLook} />
            </div>
            <div className="flex min-w-0 flex-col gap-4">
                <Finder video={video} onAsk={setQuestion} onFound={setSelectedId} />
                {clips.length ? <>
                    <Exporter video={video} clips={clips} look={look} hasFile={Boolean(url)} />
                    <ol className="flex flex-col gap-3">
                        {clips.map((clip) => <ClipCard key={clip.id} clip={clip} video={video} hookTitle={look.hookTitle !== "off"} removePauses={look.removePauses} selected={clip.id === selected?.id} onSelect={setSelectedId} onChange={changeClip} onRemove={removeClip} onPost={setPostingId} onFailed={failed} />)}
                    </ol>
                    <p className="text-xs text-muted-foreground">{t("cloud.clipping.check")}</p>
                </> : <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">{t("cloud.clipping.empty")}</p>}
            </div>
        </div>
        <AskDialog question={question} onClose={() => setQuestion(null)} />
        <PostDialog video={video} clips={clips} clipId={postingId} onClose={() => setPostingId(undefined)} onFailed={failed} />
    </div>;
}

const CLIPS_BUNDLE = { app: "fantasmai-clips", idKey: "clipId" };
/** The Shorts studio's posting tools for a finished clip. */
function PostDialog({ video, clips, clipId, onClose, onFailed }: { video: Transcript; clips: Clip[]; clipId: string | undefined; onClose: () => void; onFailed: (error: unknown) => void }) {
    const { t } = useTranslation("workbench");
    const assets = useAssetStore((state) => state.assets);
    const [exporting, setExporting] = useState(false);
    const items = useMemo(() => (clipId ? clips : []).flatMap((clip) => {
        const file = assets.find(({ id }) => id === clip.assetId);
        return clip.assetId && file?.kind === "video" ? [clipPublishItem(video, { ...clip, assetId: clip.assetId }, { ...file.data, metadata: file.metadata })] : [];
    }), [clipId, clips, assets, video]);
    const schedule = useMemo(() => items.map((item) => ({ item, label: item.name })), [items]);
    const item = items.find(({ id }) => id === clipId);
    const write = (id: string, fields: Clip["post"]) => void patchClips(video.id, (all) => all.map((clip) => (clip.id === id ? { ...clip, suggested: undefined, post: { ...clip.post, ...fields } } : clip))).catch(onFailed);
    return <Dialog open={Boolean(item)} onOpenChange={(open) => { if (!open && !exporting) onClose(); }}>
        {item ? <DialogContent className="workbench-dialog max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader>
                <DialogTitle>{t("cloud.clipping.postTitle")}</DialogTitle>
                <DialogDescription>{t("cloud.clipping.postHint")}</DialogDescription>
            </DialogHeader>
            <PublishKit item={item} items={items} schedule={schedule} bundle={CLIPS_BUNDLE} copyTitle={item.name} scheduleHint={t("cloud.clipping.postSchedule")}
                onDraft={write} onExportingChange={setExporting} />
        </DialogContent> : null}
    </Dialog>;
}

/** Looks for the best moments with a text model. */
function Finder({ video, onAsk, onFound }: { video: Transcript; onAsk: (question: Question) => void; onFound: (id: string | undefined) => void }) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const [count, setCount] = useState<number>(5);
    const [length, setLength] = useState<ClipLength>("medium");
    const [focus, setFocus] = useState("");
    const [share, setShare] = useState<number | null>(null);
    const controller = useRef<AbortController | null>(null);
    useEffect(() => () => controller.current?.abort(), []);
    const config = useConfigStore((state) => state.config);
    const model = clipModel(config), balance = useCredits();
    const credits = model?.credits?.(video);
    const languageName = useLanguageName();
    const replaced = (video.clips ?? []).filter(({ suggested }) => suggested).length;

    const find = async () => {
        if (!model) return;
        const { signal } = controller.current = new AbortController();
        setShare(0);
        try {
            const found = await findMoments(video, { count, length, focus: focus.trim(), language: languageName(i18n.language) }, model.id, { signal, onProgress: setShare });
            let first: string | undefined;
            await patchClips(video.id, (all) => {
                const kept = all.filter(({ suggested }) => !suggested);
                // Not the same moment twice, beside one the user has already worked on.
                const next = found.filter((moment) => !kept.some((clip) => Math.min(clip.endSec, moment.endSec) - Math.max(clip.startSec, moment.startSec) > (moment.endSec - moment.startSec) / 2))
                    .map((moment): Clip => ({ id: crypto.randomUUID(), ...moment, suggested: true }));
                first = next[0]?.id;
                return next.length ? [...next, ...kept] : all;
            });
            if (first) onFound(first);
            else toast.warning(t("cloud.clipping.noneFound"), workbenchMessageOptions.warning);
        } catch (error) {
            if (signal.aborted) return;
            console.warn("[clipping]", error);
            toast.error(error instanceof NoAnswerError ? t("cloud.clipping.findFailed") : problemMessage(error, t("cloud.clipping.findFailed")), workbenchMessageOptions.error);
        } finally {
            controller.current = null;
            setShare(null);
        }
    };
    const start = () => {
        if (!replaced) { void find(); return; }
        onAsk({ title: t("cloud.clipping.againTitle"), body: t("cloud.clipping.againBody", { count: replaced }), actions: [{ label: t("cloud.clipping.find"), run: () => void find() }] });
    };
    const poor = credits != null && balance !== undefined && balance.available < credits;

    return <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
        <div className="grid gap-3 sm:grid-cols-2">
            <Choice id="clip-count" label={t("cloud.clipping.count")} value={String(count)} onChange={(value) => setCount(Number(value))} options={COUNTS.map((value) => [String(value), t("cloud.clipping.upTo", { count: value })])} />
            <Choice id="clip-length" label={t("cloud.clipping.length")} value={length} onChange={(value) => setLength(value as ClipLength)}
                options={(Object.keys(CLIP_LENGTHS) as ClipLength[]).map((value) => [value, t("cloud.clipping.seconds", { ...CLIP_LENGTHS[value] })])} />
        </div>
        <div className="flex flex-col gap-1.5">
            <Label htmlFor="clip-focus">{t("cloud.clipping.focus")}</Label>
            <Input id="clip-focus" value={focus} maxLength={300} placeholder={t("cloud.clipping.focusHint")} onChange={(event) => setFocus(event.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
            {share === null
                ? <Button type="button" disabled={!model || poor} onClick={start}><Search className="size-4" aria-hidden />{t("cloud.clipping.find")}</Button>
                : <Button type="button" variant="outline" onClick={() => controller.current?.abort()}><Loader2 className="size-4 animate-spin" aria-hidden />{t("cloud.transcripts.stop")}</Button>}
            <p className="min-w-48 flex-1 text-xs text-muted-foreground" aria-live="polite">
                {share !== null ? t("cloud.clipping.finding", { percent: formatNumber(i18n.language, share, { style: "percent", maximumFractionDigits: 0 }) })
                    : !model ? t("cloud.clipping.noModel")
                        : <>{credits ? `${t("cloud.clipping.about", { credits: t("common:credits.amount", { count: credits }) })} ` : ""}{t("cloud.clipping.sendsText")}</>}
            </p>
            {poor ? <Button type="button" variant="outline" size="sm" onClick={() => openBuyCredits()}>{t("cloud.clipping.buyCredits")}</Button> : null}
        </div>
    </section>;
}

function Choice({ id, label, value, options, onChange }: { id: string; label: string; value: string; options: [string, string][]; onChange: (value: string) => void }) {
    return <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={id}>{label}</Label>
        <Select value={value} onValueChange={onChange}>
            <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{options.map(([key, text]) => <SelectItem key={key} value={key}>{text}</SelectItem>)}</SelectContent>
        </Select>
    </div>;
}

function LookFields({ look, knowsPauses, onChange }: { look: Look; knowsPauses: boolean; onChange: (change: Partial<Look>) => void }) {
    const { t } = useTranslation("workbench");
    return <div className="grid grid-cols-2 gap-3">
        <Choice id="clip-shape" label={t("cloud.clipping.shape")} value={look.aspectRatio} onChange={(value) => onChange({ aspectRatio: value as AspectRatio })} options={ASPECT_RATIOS.map((ratio) => [ratio, ratio])} />
        <Choice id="clip-frame" label={t("cloud.shorts.export.framingLabel")} value={look.framing} onChange={(value) => onChange({ framing: value as FramingChoice })} options={FRAMINGS.map((framing) => [framing, t(`cloud.clipping.framing.${framing}`)])} />
        <Choice id="clip-captions" label={t("cloud.clipping.captions")} value={look.preset} onChange={(value) => onChange({ preset: value as Look["preset"] })} options={PRESETS.map((preset) => [preset, t(`cloud.shorts.easy.caption_${preset}`)])} />
        <Choice id="clip-resolution" label={t("cloud.clipping.resolution")} value={look.resolution} onChange={(value) => onChange({ resolution: value as RenderResolution })} options={RENDER_RESOLUTIONS.map((value) => [value, value])} />
        {look.framing === "follow" && look.aspectRatio !== "16:9" ? <p className="col-span-2 text-xs text-muted-foreground">{t("cloud.clipping.followHint")}</p> : null}
        <div className="col-span-2 flex flex-col gap-1.5">
            <Choice id="clip-hook" label={t("cloud.clipping.hookTitle")} value={look.hookTitle} onChange={(value) => onChange({ hookTitle: value as HookTitleChoice })} options={HOOK_TITLES.map((value) => [value, t(`cloud.clipping.hookPlace.${value}`)])} />
            {look.hookTitle === "off" ? null : <p className="text-xs text-muted-foreground">{t("cloud.clipping.hookTitleHint", { seconds: HOOK_TITLE_SEC })}</p>}
        </div>
        <div className="col-span-2 flex flex-col gap-1">
            <label className="flex items-center gap-2 text-sm font-medium"><Switch size="sm" checked={look.removePauses && knowsPauses} disabled={!knowsPauses} aria-describedby="clip-pauses-hint" onCheckedChange={(removePauses) => onChange({ removePauses })} />{t("cloud.clipping.removePauses")}</label>
            <p id="clip-pauses-hint" className="text-xs text-muted-foreground">{t(knowsPauses ? "cloud.clipping.removePausesHint" : "cloud.clipping.pausesUnknown")}</p>
        </div>
    </div>;
}

/** The clip as it will look: the same crop, and captions drawn by the renderer's own code. */
function Preview({ video, clip, url, look, onChange, onAdd }: { video: Transcript; clip: Clip | undefined; url: string | undefined; look: Look; onChange: (change: Pick<Clip, "cropX" | "framing">) => void; onAdd: (atSec: number) => void }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const player = useRef<HTMLVideoElement>(null), canvas = useRef<HTMLCanvasElement>(null), behind = useRef<HTMLCanvasElement>(null), shownAt = useRef(0);
    const [playing, setPlaying] = useState(false);
    const [shape, setShape] = useState(0);
    const [at, setAt] = useState(0);
    const size = useMemo(() => renderSize(look.aspectRatio, "720p"), [look.aspectRatio]);
    const startSec = clip?.startSec ?? 0, endSec = clip?.endSec ?? video.durationSec, style = useMemo(() => styleOf(look.preset), [look.preset]);
    const captioned = Boolean(clip && style), hookText = look.hookTitle === "off" ? undefined : clip?.title.trim();
    const parts = useMemo(() => clipParts(video, { startSec, endSec }, Boolean(clip) && look.removePauses), [video, clip, startSec, endSec, look.removePauses]);
    const cues = useMemo(() => (captioned ? clipCaptions(video.sentences, { startSec, endSec }, parts) : []), [captioned, video.sentences, startSec, endSec, parts]);

    const frameAspect = size.width / size.height, wide = shape > frameAspect + 0.01, following = Boolean(clip) && look.framing === "follow" && wide;
    const open = useCallback((signal: AbortSignal) => sourceFile(video, signal), [video]);
    // An export looks for the speaker itself, and one heavy job at a time is enough.
    const exporting = useExportRun(), transcribing = useRun(), busy = Boolean(exporting ?? transcribing);
    const search = useSpeakerSearch(video.id, clip, { wanted: following && Boolean(url) && !busy, frameAspect, open });
    const framing = following && clip && framingCovers(clip.framing, clip) ? clip.framing : undefined;
    const hookPlace = look.hookTitle === "off" ? "top" : hookTitlePlace(look.hookTitle, framing);
    const frame = look.framing === "whole" ? WHOLE_PICTURE : framing?.parts, backdrop = useMemo(() => createBackdrop(size), [size]);
    /** A place in the picture as the crop's own position, from 0 to 1, and back. */
    const cropOf = (x: number) => cropAround(x, { width: shape, height: 1 }, frameAspect), placeOf = (crop: number) => { const kept = frameAspect / shape; return kept / 2 + crop * (1 - kept); };

    const draw = useCallback(() => {
        const context = canvas.current?.getContext("2d"), element = player.current, below = behind.current?.getContext("2d");
        if (!context || !element || !below) return;
        // While playing, the picture shown can be a little ahead of the clock: after a cut that would be a flash of the old crop.
        const clock = element.currentTime, pictureAt = shownAt.current > clock && shownAt.current < clock + 0.1 ? shownAt.current : clock;
        const now = frame && framingAt(frame, pictureAt), picture = { width: element.videoWidth, height: element.videoHeight };
        element.style.objectFit = now ? now.whole ? "contain" : "cover" : look.framing === "fit" ? "contain" : "cover";
        element.style.objectPosition = `${(now ? picture.width && !now.whole ? cropAround(now.x, picture, size.width / size.height) : 0.5 : look.framing === "fill" ? clip?.cropX ?? 0.5 : 0.5) * 100}% 50%`;
        if (now?.whole && picture.width) backdrop(below, picture, (target, x, y, width, height) => target.drawImage(element, x, y, width, height));
        else below.clearRect(0, 0, size.width, size.height);
        context.clearRect(0, 0, size.width, size.height);
        if (style) drawCaptions(context, cues, clipTime(parts, clock), { ...size, durationSec: partsSeconds(parts), style, bottom: CLIP_CAPTION_BOTTOM });
        if (hookText) drawHookTitle(context, { text: hookText, place: hookPlace }, clipTime(parts, clock), size);
    }, [cues, style, hookText, hookPlace, parts, size, frame, backdrop, look.framing, clip?.cropX]);

    // Another clip, or its start moved: show its first picture.
    useEffect(() => { if (player.current && url) player.current.currentTime = startSec; }, [startSec, clip?.id, url]);
    useEffect(() => { draw(); }, [draw]);
    useEffect(() => {
        if (!playing) return;
        const playingVideo = player.current;
        let frame = 0, picture = 0;
        const onPicture = (_: number, { mediaTime }: VideoFrameCallbackMetadata) => { shownAt.current = mediaTime; picture = playingVideo?.requestVideoFrameCallback?.(onPicture) ?? 0; };
        picture = playingVideo?.requestVideoFrameCallback?.(onPicture) ?? 0;
        const tick = () => {
            const element = player.current;
            if (element && element.currentTime >= endSec) { element.pause(); element.currentTime = startSec; }
            else if (element && !element.seeking) {
                // In a pause that is taken out: on to what comes after it.
                const now = element.currentTime, next = parts.find((part) => part.endSec > now);
                if (next && now < next.startSec - 0.02) element.currentTime = next.startSec;
            }
            draw();
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => { cancelAnimationFrame(frame); playingVideo?.cancelVideoFrameCallback?.(picture); };
    }, [playing, draw, parts, startSec, endSec]);

    const toggle = () => {
        const element = player.current;
        if (!element) return;
        if (!element.paused) { element.pause(); return; }
        if (element.currentTime < startSec || element.currentTime >= endSec - 0.1) element.currentTime = startSec;
        void element.play().catch(() => undefined);
    };
    if (!url) return <div className="flex items-center justify-center rounded-xl border border-dashed border-border bg-card p-6 text-center text-xs text-muted-foreground" style={{ aspectRatio: `${size.width} / ${size.height}`, maxHeight: "60vh" }}>{t("cloud.clipping.noFile")}</div>;
    const shown = framing && framingPartAt(framing.parts, at), partEnd = shown && Math.min(endSec, framing.parts[framing.parts.indexOf(shown) + 1]?.startSec ?? endSec);
    return <div className="flex flex-col gap-2">
        <div className="relative mx-auto max-w-full overflow-hidden rounded-xl bg-black" style={{ aspectRatio: `${size.width} / ${size.height}`, height: `min(60vh, ${Math.round(340 * size.height / size.width)}px)` }}>
            <canvas ref={behind} width={size.width} height={size.height} className="absolute inset-0 size-full" aria-hidden />
            <video ref={player} src={url} playsInline preload="auto" className="relative size-full"
                onLoadedData={draw} onLoadedMetadata={(event) => { const { videoWidth, videoHeight } = event.currentTarget; setShape(videoHeight ? videoWidth / videoHeight : 0); event.currentTarget.currentTime = startSec; }}
                onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onSeeked={draw} onTimeUpdate={(event) => setAt(event.currentTarget.currentTime)} />
            <canvas ref={canvas} width={size.width} height={size.height} className="pointer-events-none absolute inset-0 size-full" aria-hidden />
            <button type="button" className="group absolute inset-0 flex items-start justify-end p-3" aria-label={t(playing ? "cloud.clipping.pause" : "cloud.clipping.play")} onClick={toggle}>
                <span className={cn("rounded-full bg-black/60 p-2.5 text-white transition-opacity", playing && "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100")}>{playing ? <Pause className="size-5" aria-hidden /> : <Play className="size-5" aria-hidden />}</span>
            </button>
        </div>
        <input type="range" className="w-full accent-primary" min={startSec} max={endSec} step={0.1} value={Math.min(endSec, Math.max(startSec, at))} aria-label={t("cloud.clipping.position")} aria-valuetext={shortClock(at)}
            onChange={(event) => { if (player.current) player.current.currentTime = Number(event.target.value); }} />
        {clip && wide && look.framing === "fill" ? <CropSlider value={clip.cropX ?? 0.5} onChange={(cropX) => onChange({ cropX })} /> : null}
        {following && !framing && (!busy || search.progress !== null) ? <div className="flex items-center gap-3 text-xs" aria-live="polite">
            {search.failed ? <><p className="min-w-0 flex-1">{t("cloud.clipping.followFailed")}</p><Button type="button" variant="outline" size="sm" onClick={search.retry}>{t("common:actions.retry")}</Button></>
                : <><Loader2 className="size-4 shrink-0 animate-spin" aria-hidden /><p>{t("cloud.clipping.following", { percent: formatNumber(i18n.language, search.progress ?? 0, { style: "percent", maximumFractionDigits: 0 }) })}</p></>}
        </div> : null}
        {framing && shown ? <div role="group" aria-label={t("cloud.clipping.part", { from: shortClock(Math.max(startSec, shown.startSec)), to: shortClock(partEnd ?? endSec) })} className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-xs">
            <p className="text-muted-foreground">{t("cloud.clipping.part", { from: shortClock(Math.max(startSec, shown.startSec)), to: shortClock(partEnd ?? endSec) })}</p>
            {shown.whole ? null : <CropSlider value={cropOf(framingAt(framing.parts, at).x)} onChange={(crop) => onChange({ framing: changeFraming(framing, at, { x: placeOf(crop) }) })} />}
            <label className="flex items-center gap-2 font-medium"><Switch size="sm" checked={Boolean(shown.whole)} onCheckedChange={(whole) => onChange({ framing: changeFraming(framing, at, { whole }) })} />{t("cloud.clipping.wholeHere")}</label>
            {framing.parts.some(({ byHand }) => byHand) ? <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => onChange({ framing: undefined })}>{t("cloud.clipping.followAgain")}</Button> : null}
        </div> : null}
        <Button type="button" variant="outline" size="sm" onClick={() => onAdd(player.current?.currentTime ?? 0)}><Plus className="size-4" aria-hidden />{t("cloud.clipping.addAt", { time: shortClock(at) })}</Button>
    </div>;
}

function CropSlider({ value, onChange }: { value: number; onChange: (value: number) => void }) {
    const { t } = useTranslation("workbench");
    return <label className="flex items-center gap-3">
        <span className="shrink-0 text-xs font-medium">{t("cloud.clipping.crop")}</span>
        <input type="range" className="min-w-0 flex-1 accent-primary" min={0} max={1} step={0.01} value={value} onChange={(event) => onChange(Number(event.target.value))} />
    </label>;
}

function ClipCard({ clip, video, hookTitle, removePauses, selected, onSelect, onChange, onRemove, onPost, onFailed }: {
    clip: Clip; video: Transcript; hookTitle: boolean; removePauses: boolean; selected: boolean; onSelect: (id: string) => void; onChange: (id: string, change: Partial<Clip>) => void; onRemove: (id: string) => void; onPost: (id: string) => void; onFailed: (error: unknown) => void;
}) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const { sentences } = video, run = useExportRun();
    const inside = sentencesInside(sentences, clip), busy = run?.clipId === clip.id;
    const parts = clipParts(video, clip, removePauses);
    const made = useAssetStore((state) => Boolean(clip.assetId && state.assets.some(({ id }) => id === clip.assetId)));
    const move = (edge: "from" | "to", step: -1 | 1) => {
        if (!inside) return;
        const next = { ...inside, [edge]: inside[edge] + step };
        onChange(clip.id, { ...sentenceRange(sentences, next.from, next.to, video.durationSec), rechecked: undefined, assetId: undefined });
    };
    const can = (edge: "from" | "to", step: -1 | 1) => {
        if (!inside || busy) return false;
        const next = { ...inside, [edge]: inside[edge] + step };
        return next.from >= 0 && next.to < sentences.length && next.from <= next.to && sentences[next.to]!.endSec - sentences[next.from]!.startSec < MAX_CLIP_SEC - 1;
    };
    const edit = useCallback((index: number, text: string) => {
        void patchTranscript(video.id, (current) => {
            const next = text.trim(), before = current.sentences;
            if (!before[index] || before[index].text === next) return current;
            return { ...current, clips: current.clips?.map((item) => (item.id === clip.id ? { ...item, assetId: undefined } : item)), sentences: next ? before.map((sentence, at) => (at === index ? retimed(sentence, next) : sentence)) : before.filter((_, at) => at !== index) };
        }).catch(onFailed);
    }, [video.id, clip.id, onFailed]);
    const step = (edge: "from" | "to") => <span className="inline-flex items-center gap-0.5">
        <Button type="button" variant="ghost" size="icon-sm" disabled={!can(edge, -1)} aria-label={t(`cloud.clipping.${edge}Earlier`)} title={t(`cloud.clipping.${edge}Earlier`)} onClick={() => move(edge, -1)}><ChevronLeft className="size-4" aria-hidden /></Button>
        <span className="min-w-10 text-center tabular-nums">{shortClock(edge === "from" ? clip.startSec : clip.endSec)}</span>
        <Button type="button" variant="ghost" size="icon-sm" disabled={!can(edge, 1)} aria-label={t(`cloud.clipping.${edge}Later`)} title={t(`cloud.clipping.${edge}Later`)} onClick={() => move(edge, 1)}><ChevronRight className="size-4" aria-hidden /></Button>
    </span>;

    return <li className={cn("flex flex-col gap-2 rounded-xl border bg-card p-3", selected ? "border-primary" : "border-border")} aria-current={selected || undefined} onClick={() => onSelect(clip.id)}>
        <div className="flex items-center gap-2">
            <Input value={clip.title} maxLength={200} className="min-w-0 flex-1 font-medium" aria-label={t("cloud.clipping.clipTitle")} placeholder={t("cloud.clipping.titlePlaceholder")} onFocus={() => onSelect(clip.id)}
                onChange={(event) => onChange(clip.id, { title: event.target.value, ...(hookTitle ? { assetId: undefined } : {}) })} />
            {clip.score ? <Badge variant="secondary" title={t("cloud.clipping.scoreHint")}>{formatNumber(i18n.language, clip.score)}</Badge> : null}
            <Button type="button" variant="ghost" size="icon-sm" disabled={busy} aria-label={t("cloud.clipping.remove")} title={t("cloud.clipping.remove")} onClick={(event) => { event.stopPropagation(); onRemove(clip.id); }}><Trash2 className="size-4" aria-hidden /></Button>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {step("from")}<span aria-hidden>–</span>{step("to")}
            <span>{formatDuration(clip.endSec - clip.startSec)}</span>
            {parts.length > 1 ? <span>{t("cloud.clipping.withoutPauses", { duration: formatDuration(partsSeconds(parts)) })}</span> : null}
            {made && clip.assetId ? <SavedClip assetId={clip.assetId} title={clipName(clip, sentences)} onPost={() => onPost(clip.id)} /> : null}
        </div>
        {clip.reason ? <p className="text-xs text-muted-foreground">{clip.reason}</p> : null}
        {selected && inside ? <ol className="-mx-1 border-t border-border pt-2">
            {sentences.slice(inside.from, inside.to + 1).map((sentence: TranscriptSentence, index) => <PlainRow key={`${sentence.startSec}-${sentence.endSec}`} sentence={sentence} index={inside.from + index} onChange={edit} />)}
        </ol> : inside ? <p className="line-clamp-2 text-sm">{sentences.slice(inside.from, inside.to + 1).map(({ text }) => text).join(" ")}</p> : null}
    </li>;
}

const noPlay = () => undefined;
function PlainRow(props: { sentence: TranscriptSentence; index: number; onChange: (index: number, text: string) => void }) {
    return <Row {...props} active={false} onPlay={noPlay} />;
}

function SavedClip({ assetId, title, onPost }: { assetId: string; title: string; onPost: () => void }) {
    const { t } = useTranslation(["workbench", "common"]);
    const file = useFile(assetId);
    return <span className="inline-flex items-center gap-2">
        <Link to="/assets" className="inline-flex items-center gap-1 text-foreground underline-offset-2 hover:underline"><FolderOpen className="size-3.5" aria-hidden />{t("cloud.clipping.inAssets")}</Link>
        {file ? <a href={file.url} download={`${title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "clip"}.mp4`} className="inline-flex items-center gap-1 text-foreground underline-offset-2 hover:underline"><Download className="size-3.5" aria-hidden />{t("common:actions.download")}</a> : null}
        <button type="button" onClick={onPost} className="inline-flex items-center gap-1 text-foreground underline-offset-2 hover:underline"><Send className="size-3.5" aria-hidden />{t("cloud.clipping.post")}</button>
    </span>;
}

/** Makes the chosen clips into videos. */
function Exporter({ video, clips, look, hasFile }: { video: Transcript; clips: Clip[]; look: Look; hasFile: boolean }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const run = useExportRun(), transcribing = useRun(), balance = useCredits();
    // Clips that are already made as they are now start out unchosen, so exporting again doesn't pay for them twice.
    const [picked, setPicked] = useState<Readonly<Record<string, boolean>>>({});
    const isChosen = (clip: Clip) => picked[clip.id] ?? !clip.assetId;
    // A file from the user's disk is taken for real footage; one from Assets may well be generated.
    const [hasAiMedia, setHasAiMedia] = useState(Boolean(video.assetId));
    const chosen = clips.filter(isChosen);
    const credits = isShortsOwnKey() ? 0 : chosen.reduce((sum, clip) => sum + renderCredits(partsSeconds(clipParts(video, clip, look.removePauses))), 0);
    const poor = credits > 0 && balance !== undefined && balance.available < credits;
    const start = async () => {
        const options: ExportOptions = { aspectRatio: look.aspectRatio, framing: look.framing, resolution: look.resolution, captionStyle: styleOf(look.preset), hookTitle: look.hookTitle, removePauses: look.removePauses, hasAiMedia };
        try {
            const count = await exportClips(video, chosen, options, (id) => setPicked(({ [id]: _, ...rest }) => rest));
            if (count) toast.success(t("cloud.clipping.exported", { count }), workbenchMessageOptions.success);
        } catch (error) {
            console.warn("[clipping]", error);
            toast.error(error instanceof MissingFileError ? t("cloud.clipping.noFile") : error instanceof FramingError ? t("cloud.clipping.followFailed") : problemMessage(error, t("cloud.clipping.exportFailed")), workbenchMessageOptions.error);
        }
    };
    const unclear = video.quality === "fast" ? chosen.filter(({ rechecked }) => !rechecked) : [];
    const recheck = async () => {
        try {
            const outcome = await recheckClips(video, unclear, await sourceFile(video, new AbortController().signal));
            if (typeof outcome === "object") toast.error(t(`cloud.transcripts.errors.${outcome.error}`, { name: video.title }), workbenchMessageOptions.error);
            else if (outcome) toast.success(t("cloud.clipping.rechecked"), workbenchMessageOptions.success);
        } catch (error) {
            console.warn("[clipping]", error);
            toast.error(error instanceof MissingFileError ? t("cloud.clipping.noFile") : t("cloud.transcripts.saveFailed"), workbenchMessageOptions.error);
        }
    };
    const percent = run ? formatNumber(i18n.language, (run.done + run.progress) / run.total, { style: "percent", maximumFractionDigits: 0 }) : "";
    return <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
        <div role="group" aria-label={t("cloud.clipping.which")} className="flex flex-wrap gap-1.5">
            {clips.map((clip, index) => <button key={clip.id} type="button" aria-pressed={isChosen(clip)} disabled={Boolean(run)} title={clipName(clip, video.sentences)}
                className={cn("inline-flex h-8 max-w-48 items-center gap-1 rounded-full border px-3 text-xs transition-colors", isChosen(clip) ? "border-primary bg-primary/10" : "border-border text-muted-foreground hover:bg-accent")}
                onClick={() => setPicked((before) => ({ ...before, [clip.id]: !isChosen(clip) }))}>
                <span className="tabular-nums">{index + 1}</span><span className="truncate">{clipName(clip, video.sentences)}</span>
            </button>)}
        </div>
        {unclear.length && hasFile && !run ? <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="outline" size="sm" disabled={Boolean(transcribing)} onClick={() => void recheck()}><AudioLines className="size-4" aria-hidden />{t("cloud.clipping.recheck")}</Button>
            <p className="min-w-48 flex-1 text-xs text-muted-foreground">{t("cloud.clipping.recheckHint", { size: formatNumber(i18n.language, Math.round(modelBytes("accurate") / 1e6), { style: "unit", unit: "megabyte" }) })}</p>
        </div> : null}
        <label className="flex items-center gap-2 text-xs"><Switch size="sm" checked={hasAiMedia} disabled={Boolean(run)} onCheckedChange={setHasAiMedia} />{t("cloud.clipping.aiMedia")}</label>
        {run ? <div className="flex flex-col gap-2" aria-live="polite">
            <div className="flex items-center gap-3">
                <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />
                <p className="min-w-0 flex-1 text-sm">{run.transcriptId === video.id ? t("cloud.clipping.exporting", { number: run.done + 1, total: run.total, percent }) : t("cloud.clipping.exportingOther", { percent })}</p>
                <Button type="button" variant="outline" size="sm" onClick={stopExport}><Square className="size-3.5" aria-hidden />{t("cloud.transcripts.stop")}</Button>
            </div>
            <p className="text-xs text-muted-foreground">{t("cloud.transcripts.keepOpen")}</p>
        </div> : <div className="flex flex-wrap items-center gap-3">
            <Button type="button" disabled={!chosen.length || !hasFile || poor || Boolean(transcribing)} onClick={() => void start()}><Clapperboard className="size-4" aria-hidden />{t("cloud.clipping.export", { count: chosen.length })}</Button>
            <p className="min-w-48 flex-1 text-xs text-muted-foreground">
                {!hasFile ? t("cloud.clipping.noFile") : credits ? t("cloud.clipping.exportCost", { credits: t("common:credits.amount", { count: credits }) }) : t("cloud.clipping.exportFree")}
            </p>
            {poor ? <Button type="button" variant="outline" size="sm" onClick={() => openBuyCredits()}>{t("cloud.clipping.buyCredits")}</Button> : null}
        </div>}
    </section>;
}
