import { renderCredits, renderSize } from "@fantasmai/contracts";
import { formatDate, formatDuration, formatNumber } from "@fantasmai/i18n";
import { CLIP_CAPTION_BOTTOM, MAX_CLIP_SEC, changeFraming, clipCaptions, clipName, clipTime, framingCovers, modelBytes, partsSeconds, retimed, sentenceRange, sentencesInside, shortClock, shownParts, type FramingChange, type TranscriptSentence, cutsBySecond, trimmed } from "@fantasmai/transcribe";
import { drawCaptions } from "@fantasmai/story-render/captions";
import { WHOLE_PICTURE, createBackdrop, cropAround, framingAt, framingPartAt, isStacked, splitViews, type FramingPart } from "@fantasmai/story-render/framing";
import { drawHookTitle } from "@fantasmai/story-render/title";
import { Badge } from "@infinite-canvas/plugin-sdk/ui/badge";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { useAssetStore } from "@workbench/stores/use-asset-store";
import { AudioLines, ChevronLeft, ChevronRight, Clapperboard, Download, FileText, FolderOpen, Loader2, Pause, Play, Plus, Scissors, Search, Send, Square, Trash2, Undo2, WandSparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { openBuyCredits } from "../billing";
import { useCredits } from "../credits";
import { LessonSlot } from "../learn/lesson";
import { AskDialog, type Question } from "../shorts/components/ask-dialog";
import { PublishKit } from "../shorts/components/publish-kit";
import { isShortsOwnKey } from "../shorts/pipeline";
import { useFile } from "../stories/files";
import { ChooseAgain, Loading, Progress, Row, useLanguageName, useSourceUrl } from "../transcripts/page";
import { recheckClips, useRun } from "../transcripts/run";
import { deleteTranscript, patchClips, patchTranscript, useTranscripts, type Clip, type Transcript } from "../transcripts/store";
import { canKeepInAccount, changeIsFine, keepInAccount, takeBack, useSyncProblem } from "./account";
import { mostCredits } from "./auto";
import { makeMyClips, tellProblem, useAutoRun } from "./auto-run";
import { CutawayDialog, LineCover, type Line } from "./cutaway-dialog";
import { coversOf, useCutawayDrawing } from "./cutaways";
import { MissingFileError, clipParts, exportClips, sourceFile, stopExport, useExportRun } from "./exports";
import { clipModel, needsModel, suggestClips } from "./find";
import { hookTitlePlace, useSpeakerSearch } from "./framing";
import { Choice, LookFields, WishFields, exportOptions, styleOf, useLook, useWish, type Look } from "./look";
import { AutoProgress, NewClips } from "./new-clips";
import { clipPublishItem } from "./post";

/** A clip added by hand starts out about this long. */
const NEW_CLIP_SEC = 30;

export function ClippingRoute() {
    const { id } = useParams<{ id?: string }>();
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const languageName = useLanguageName();
    const transcripts = useTranscripts(), run = useRun(), auto = useAutoRun();
    const videos = transcripts?.filter(({ kind }) => kind === "video");
    const open = id ? videos?.find((video) => video.id === id) : undefined;

    return <div className="studio-surface h-full overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 p-4 sm:p-6">
            <header className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h1 className="studio-title">{t("cloud.clipping.title")}</h1>
                    <LessonSlot screen="clipping" />
                    <p className="text-sm text-muted-foreground">{t("cloud.clipping.subtitle")}</p>
                </div>
                {id ? <Button variant="outline" size="sm" asChild><Link to="/clipping"><Plus className="size-4" aria-hidden />{t("cloud.clipping.new")}</Link></Button> : null}
            </header>
            {auto ? <AutoProgress run={auto} /> : run ? <Progress run={run} /> : null}
            {id ? videos && !open ? <p className="text-sm text-muted-foreground">{t("cloud.clipping.notFound")}</p>
                : open ? <Studio key={open.id} video={open} /> : <Loading />
                // Hidden, not gone: when it is stopped or fails, what was chosen is still there.
                : <div hidden={Boolean(auto ?? run)}><NewClips /></div>}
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
    const [look, changeLook] = useLook(), auto = useAutoRun()?.id === video.id;
    const [question, setQuestion] = useState<Question | null>(null);
    const [postingId, setPostingId] = useState<string>();
    const [line, setLine] = useState<Line>();
    const url = useSourceUrl(video);
    const failed = useCallback((error: unknown) => { console.error("[clipping]", error); toast.error(t("cloud.transcripts.saveFailed"), workbenchMessageOptions.error); }, [t]);

    const changeClip = useCallback((id: string, change: Partial<Clip>) => { void patchClips(video.id, (all) => all.map((clip) => (clip.id === id ? { ...clip, suggested: undefined, ...change } : clip))).catch(failed); }, [video.id, failed]);
    const removeClip = (id: string) => void patchClips(video.id, (all) => all.filter((clip) => clip.id !== id)).catch(failed);
    const addClip = (atSec: number) => {
        const { sentences } = video;
        if (!sentences.some(({ startSec, endSec }) => endSec > atSec && startSec < atSec + NEW_CLIP_SEC)) {
            const startSec = Math.max(0, Math.min(atSec, video.durationSec - NEW_CLIP_SEC)), silent: Clip = { id: crypto.randomUUID(), startSec, endSec: Math.min(video.durationSec, startSec + NEW_CLIP_SEC), title: "" };
            void patchClips(video.id, (all) => [silent, ...all]).catch(failed);
            setSelectedId(silent.id);
            return;
        }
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
                    title: t("cloud.clipping.deleteTitle"), body: `${t("cloud.clipping.deleteBody", { name: video.title })}${video.account ? ` ${t("cloud.clipping.account.deleted")}` : ""}`,
                    actions: [{ label: t("common:actions.confirmDelete"), run: () => void deleteTranscript(video.id).then(() => navigate("/clipping")).catch(failed) }],
                })}><Trash2 className="size-4" aria-hidden /></Button>
            </div>
        </div>
        {canKeepInAccount() ? <InAccount video={video} /> : null}
        {url ? null : <ChooseAgain id={video.id} />}
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
            <div className="flex flex-col gap-3 lg:sticky lg:top-0">
                <Preview video={video} clip={selected} url={url} look={look} onChange={(change) => { if (selected) changeClip(selected.id, { ...change, assetId: undefined }); }} onAdd={addClip} />
                <LookFields look={look} knowsPauses={Boolean(video.pauses)} onChange={changeLook} />
            </div>
            <div className="flex min-w-0 flex-col gap-4">
                {auto ? null : <Finder video={video} look={look} hasFile={Boolean(url)} onAsk={setQuestion} onFound={setSelectedId} />}
                {clips.length ? <>
                    {auto ? null : <Exporter video={video} clips={clips} look={look} hasFile={Boolean(url)} />}
                    <ol className="flex flex-col gap-3">
                        {clips.map((clip) => <ClipCard key={clip.id} clip={clip} video={video} hookTitle={look.hookTitle !== "off"} removePauses={look.removePauses} selected={clip.id === selected?.id} onSelect={setSelectedId} onChange={changeClip} onRemove={removeClip} onPost={setPostingId} onCover={setLine} onFailed={failed} />)}
                    </ol>
                    <p className="text-xs text-muted-foreground">{t("cloud.clipping.check")}</p>
                </> : auto ? null : <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">{t("cloud.clipping.empty")}</p>}
            </div>
        </div>
        <AskDialog question={question} onClose={() => setQuestion(null)} />
        <PostDialog video={video} clips={clips} clipId={postingId} onClose={() => setPostingId(undefined)} onFailed={failed} />
        <CutawayDialog video={video} line={line} aspectRatio={look.aspectRatio} onClose={() => setLine(undefined)} onFailed={failed} />
    </div>;
}

/** Whether the words and clips are in the account too, and what an assistant changed there. */
function InAccount({ video: { id, account } }: { video: Transcript }) {
    const { t } = useTranslation("workbench");
    const problem = useSyncProblem(id), [undoing, setUndoing] = useState(false);
    const failed = (key: "cloud.transcripts.saveFailed" | "cloud.clipping.account.undoFailed") => (error: unknown) => { console.error("[clipping]", error); toast.error(t(key), workbenchMessageOptions.error); };
    const by = account?.changedBy && account.changedBy.at !== account.seenAt ? account.changedBy : undefined;
    return <section className="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3">
        <label className="flex items-center gap-2 text-sm font-medium"><Switch size="sm" checked={Boolean(account)} aria-describedby="clips-account" onCheckedChange={(keep) => void keepInAccount(id, keep).catch(failed("cloud.transcripts.saveFailed"))} />{t("cloud.clipping.account.keep")}</label>
        <p id="clips-account" className="text-xs text-muted-foreground">{t(account ? "cloud.clipping.account.keepHint" : "cloud.clipping.account.offHint")}</p>
        {account && problem ? <p role="alert" className="text-xs text-destructive">{t(`cloud.clipping.account.${problem}`)}</p> : null}
        {by ? <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2 text-sm">
            <p className="min-w-40 flex-1">{t("cloud.clipping.account.changed", { name: by.name || t("cloud.clipping.account.assistant") })}</p>
            <Button type="button" variant="outline" size="sm" disabled={undoing} onClick={() => { setUndoing(true); void takeBack(id).catch(failed("cloud.clipping.account.undoFailed")).finally(() => setUndoing(false)); }}><Undo2 className="size-4" aria-hidden />{t("cloud.clipping.account.undo")}</Button>
            <Button type="button" variant="ghost" size="sm" disabled={undoing} onClick={() => void changeIsFine(id).catch(failed("cloud.transcripts.saveFailed"))}>{t("cloud.clipping.account.fine")}</Button>
        </div> : null}
    </section>;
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

/** Looks for the best moments with a text model. While there are no clips yet, it can make them as well. */
function Finder({ video, look, hasFile, onAsk, onFound }: { video: Transcript; look: Look; hasFile: boolean; onAsk: (question: Question) => void; onFound: (id: string | undefined) => void }) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const [wish, setWish] = useWish();
    const [share, setShare] = useState<number | null>(null);
    const [hasAiMedia, setHasAiMedia] = useState(Boolean(video.assetId));
    const controller = useRef<AbortController | null>(null);
    useEffect(() => () => controller.current?.abort(), []);
    const config = useConfigStore((state) => state.config);
    const model = clipModel(config), balance = useCredits(), auto = useAutoRun();
    const needed = needsModel(wish), credits = !needed ? 0 : wish.by === "speech" ? model?.credits?.(video) : model?.look?.(wish.count);
    const languageName = useLanguageName();
    const replaced = (video.clips ?? []).filter(({ suggested }) => suggested).length;
    const request = { ...wish, focus: wish.focus.trim(), language: languageName(i18n.language) };
    const both = !video.clips?.length && hasFile, most = isShortsOwnKey() ? 0 : (credits ?? 0) + mostCredits(wish, video.durationSec);

    const find = async () => {
        if (needed && !model) return;
        const { signal } = controller.current = new AbortController();
        setShare(0);
        try {
            const [first] = await suggestClips(video, request, model?.id, { signal, open: (transcript) => sourceFile(transcript, signal), onProgress: setShare });
            if (first) onFound(first);
            else toast.warning(t("cloud.clipping.noneFound"), workbenchMessageOptions.warning);
        } catch (error) {
            if (signal.aborted) return;
            tellProblem(error, "findFailed");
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
        <WishFields wish={wish} onChange={setWish} />
        {both ? <label className="flex items-center gap-2 text-xs"><Switch size="sm" checked={hasAiMedia} onCheckedChange={setHasAiMedia} />{t("cloud.clipping.aiMedia")}</label> : null}
        <div className="flex flex-wrap items-center gap-3">
            {both && share === null ? <Button type="button" disabled={(needed && !model) || poor || Boolean(auto)} onClick={() => void makeMyClips({ transcript: video }, { request, model: model?.id, options: exportOptions(look, hasAiMedia), improve: false })}><WandSparkles className="size-4" aria-hidden />{t("cloud.clipping.make")}</Button> : null}
            {share === null
                ? <Button type="button" variant={both ? "outline" : "default"} disabled={(needed && !model) || poor} onClick={start}><Search className="size-4" aria-hidden />{t("cloud.clipping.find")}</Button>
                : <Button type="button" variant="outline" onClick={() => controller.current?.abort()}><Loader2 className="size-4 animate-spin" aria-hidden />{t("cloud.transcripts.stop")}</Button>}
            <p className="min-w-48 flex-1 text-xs text-muted-foreground" aria-live="polite">
                {share !== null ? t("cloud.clipping.finding", { percent: formatNumber(i18n.language, share, { style: "percent", maximumFractionDigits: 0 }) })
                    : needed && !model ? t(wish.by === "speech" ? "cloud.clipping.noModel" : "cloud.clipping.noPictureModel")
                        : <>{both && most ? `${t("cloud.clipping.most", { credits: t("common:credits.amount", { count: most }) })} ` : ""}{credits ? `${t(both ? "cloud.clipping.aboutFinding" : "cloud.clipping.about", { credits: t("common:credits.amount", { count: credits }) })} ` : ""}{t(!needed ? "cloud.clipping.sendsNothing" : wish.by === "speech" ? "cloud.clipping.sendsText" : "cloud.clipping.sendsPictures")}</>}
            </p>
            {poor ? <Button type="button" variant="outline" size="sm" onClick={() => openBuyCredits()}>{t("cloud.clipping.buyCredits")}</Button> : null}
        </div>
    </section>;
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
    const followed = useMemo(() => framing && shownParts(framing, look.twoPeople), [framing, look.twoPeople]);
    const frame = look.framing === "whole" ? WHOLE_PICTURE : followed, backdrop = useMemo(() => createBackdrop(size), [size]);

    const files = useAssetStore((state) => state.assets), redraw = useRef(() => {});
    const covers = useMemo(() => (clip ? coversOf(clip, parts, (id) => files.some((file) => file.id === id)) : []), [clip, parts, files]);
    const cover = useCutawayDrawing(covers, useCallback(() => redraw.current(), []));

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
        if (now?.split && picture.width) for (const { from, to } of splitViews(now.split, picture, size)) context.drawImage(element, from.x, from.y, from.width, from.height, to.x, to.y, to.width, to.height);
        const covered = cover(context, clipTime(parts, clock), !element.paused, size);
        // As the renderer has it: between two people one above the other.
        const between = Boolean(now?.split) && isStacked(size) && !covered;
        if (style) drawCaptions(context, cues, clipTime(parts, clock), { ...size, durationSec: partsSeconds(parts), style: between ? { ...style, position: "center" } : style, bottom: CLIP_CAPTION_BOTTOM });
        if (hookText) drawHookTitle(context, { text: hookText, place: between ? "between" : hookPlace }, clipTime(parts, clock), size);
    }, [cues, style, hookText, hookPlace, parts, size, frame, backdrop, look.framing, clip?.cropX, cover]);

    // Another clip, or its start moved: show its first picture.
    useEffect(() => { if (player.current && url) player.current.currentTime = startSec; }, [startSec, clip?.id, url]);
    useEffect(() => { redraw.current = draw; draw(); }, [draw]);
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
    const shown = followed && framingPartAt(followed, at);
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
        {framing && followed && shown ? <PartFraming parts={followed} part={shown} at={at} startSec={startSec} endSec={endSec} shape={shape} frame={size} byHand={framing.parts.some(({ byHand }) => byHand)}
            onChange={(change) => onChange({ framing: change && changeFraming(framing, at, change, look.twoPeople) })} /> : null}
        <Button type="button" variant="outline" size="sm" onClick={() => onAdd(player.current?.currentTime ?? 0)}><Plus className="size-4" aria-hidden />{t("cloud.clipping.addAt", { time: shortClock(at) })}</Button>
    </div>;
}

const SHOWN = ["speaker", "both", "whole"] as const;
/** What the frame shows of the part of the clip on screen. Without a change: what was found, everywhere. */
function PartFraming({ parts, part, at, startSec, endSec, shape, frame, byHand, onChange }: {
    parts: FramingPart[]; part: FramingPart; at: number; startSec: number; endSec: number; shape: number; frame: { width: number; height: number }; byHand: boolean; onChange: (change: FramingChange | undefined) => void;
}) {
    const { t } = useTranslation("workbench");
    const now = framingAt(parts, at), picture = { width: shape, height: 1 }, sides = isStacked(frame) ? ["upper", "lower"] as const : ["left", "right"] as const;
    const label = t("cloud.clipping.part", { from: shortClock(Math.max(startSec, part.startSec)), to: shortClock(Math.min(endSec, parts[parts.indexOf(part) + 1]?.startSec ?? endSec)) });
    /** The crop's own position, from 0 to 1, for one that shows `kept` of the picture's width. */
    const slider = (x: number, kept: number, change: (x: number) => FramingChange, name?: string) =>
        <CropSlider key={name} label={name} value={kept >= 1 ? 0.5 : Math.min(1, Math.max(0, (x - kept / 2) / (1 - kept)))} onChange={(crop) => onChange(change(kept / 2 + crop * (1 - kept)))} />;
    return <div role="group" aria-label={label} className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-xs">
        <Choice id="clip-part" label={label} value={now.split ? "both" : now.whole ? "whole" : "speaker"} onChange={(value) => onChange({ show: value as (typeof SHOWN)[number] })} options={SHOWN.map((value) => [value, t(`cloud.clipping.inPart.${value}`)])} />
        {now.split ? splitViews(now.split, picture, frame).map(({ from }, index) => slider(now.split![index]!.x, from.width / shape, (x) => ({ x, half: index as 0 | 1 }), t(`cloud.clipping.cropOf.${sides[index]!}`)))
            : now.whole ? null : slider(now.x, frame.width / frame.height / shape, (x) => ({ x }))}
        {byHand ? <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => onChange(undefined)}>{t("cloud.clipping.followAgain")}</Button> : null}
    </div>;
}

function CropSlider({ label, value, onChange }: { label?: string; value: number; onChange: (value: number) => void }) {
    const { t } = useTranslation("workbench");
    return <label className="flex items-center gap-3">
        <span className="shrink-0 text-xs font-medium">{label ?? t("cloud.clipping.crop")}</span>
        <input type="range" className="min-w-0 flex-1 accent-primary" min={0} max={1} step={0.01} value={value} onChange={(event) => onChange(Number(event.target.value))} />
    </label>;
}

function ClipCard({ clip, video, hookTitle, removePauses, selected, onSelect, onChange, onRemove, onPost, onCover, onFailed }: {
    clip: Clip; video: Transcript; hookTitle: boolean; removePauses: boolean; selected: boolean; onSelect: (id: string) => void; onChange: (id: string, change: Partial<Clip>) => void; onRemove: (id: string) => void; onPost: (id: string) => void; onCover: (line: Line) => void; onFailed: (error: unknown) => void;
}) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const { sentences } = video, run = useExportRun();
    const inside = sentencesInside(sentences, clip), busy = run?.clipId === clip.id;
    const parts = clipParts(video, clip, removePauses);
    const made = useAssetStore((state) => Boolean(clip.assetId && state.assets.some(({ id }) => id === clip.assetId)));
    const bySecond = cutsBySecond(clip, sentences);
    const move = (edge: "from" | "to", step: -1 | 1) => { const range = trimmed(video, clip, edge, step); if (range) onChange(clip.id, { ...range, rechecked: undefined, assetId: undefined }); };
    const can = (edge: "from" | "to", step: -1 | 1) => !busy && trimmed(video, clip, edge, step) !== null;
    const edit = useCallback((index: number, text: string) => {
        void patchTranscript(video.id, (current) => {
            const next = text.trim(), before = current.sentences;
            if (!before[index] || before[index].text === next) return current;
            return { ...current, corrected: true, clips: current.clips?.map((item) => (item.id === clip.id ? { ...item, assetId: undefined } : item)), sentences: next ? before.map((sentence, at) => (at === index ? retimed(sentence, next) : sentence)) : before.filter((_, at) => at !== index) };
        }).catch(onFailed);
    }, [video.id, clip.id, onFailed]);
    const label = (edge: "from" | "to", way: "Earlier" | "Later") => t(bySecond ? `cloud.clipping.bySecond.${edge}${way}` : `cloud.clipping.${edge}${way}`);
    const step = (edge: "from" | "to") => <span className="inline-flex items-center gap-0.5">
        <Button type="button" variant="ghost" size="icon-sm" disabled={!can(edge, -1)} aria-label={label(edge, "Earlier")} title={label(edge, "Earlier")} onClick={() => move(edge, -1)}><ChevronLeft className="size-4" aria-hidden /></Button>
        <span className="min-w-10 text-center tabular-nums">{shortClock(edge === "from" ? clip.startSec : clip.endSec)}</span>
        <Button type="button" variant="ghost" size="icon-sm" disabled={!can(edge, 1)} aria-label={label(edge, "Later")} title={label(edge, "Later")} onClick={() => move(edge, 1)}><ChevronRight className="size-4" aria-hidden /></Button>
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
            {sentences.slice(inside.from, inside.to + 1).map((sentence: TranscriptSentence, index) => <PlainRow key={`${sentence.startSec}-${inside.from + index}`} sentence={sentence} index={inside.from + index} onChange={edit}><LineCover clip={clip} sentence={sentence} onOpen={() => onCover({ clipId: clip.id, index: inside.from + index })} /></PlainRow>)}
        </ol> : inside ? <p className="line-clamp-2 text-sm">{sentences.slice(inside.from, inside.to + 1).map(({ text }) => text).join(" ")}</p> : null}
    </li>;
}

const noPlay = () => undefined;
function PlainRow(props: { sentence: TranscriptSentence; index: number; onChange: (index: number, text: string) => void; children: ReactNode }) {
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
        const options = exportOptions(look, hasAiMedia);
        try {
            const count = await exportClips(video, chosen, options, (id) => setPicked(({ [id]: _, ...rest }) => rest));
            if (count) toast.success(t("cloud.clipping.exported", { count }), workbenchMessageOptions.success);
        } catch (error) {
            tellProblem(error, "exportFailed");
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
