import { languageName, type Video, type VideoShot } from "@fantasmai/contracts";
import { formatDate, formatList, formatNumber, formatRelativeTime } from "@fantasmai/i18n";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { ArrowDown, ArrowUp, Film, List, Pencil, RotateCcw, Share2 } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { setAgentRenders } from "../agent-renders/state";
import { openBuyCredits } from "../billing";
import { sizeText } from "../cloud-files";
import { fileName } from "../made/made";
import { copyText } from "../clipboard";
import { refreshCredits, useCredits } from "../credits";
import { LessonSlot } from "../learn/lesson";
import { ReportContentButton } from "../report";
import { importCloudStoryAsShort, pullStoryFromCloud } from "../stories/cloud-sync";
import { readStories } from "../stories/local-store";
import { usePush } from "../push";
import { Again } from "./again";
import { useVideo, videosApi } from "./api";
import { Changeable, VersionPlan } from "./change";
import "./fm.css";
import { SavedNotes } from "./notes";
import { AddCredits, Ask, VideoSteps, type Act, type Credits, type Part } from "./parts";
import { Alike, LookLine, Openings } from "./plan-parts";
import { PostPanel, SaveVideo } from "./post";
import { chosenVersion, lookOf, makingPart, newsOf, versionName, warningGroups } from "./state";
import { EmptyStrip, Strip, shapeOf, type ShotPart } from "./strip";

/** After this long, writing says that the page may be closed. */
const STILL_WRITING_MS = 20_000;

/**
 * One whole video, from the sentence to posting it (REDESIGN_PLAN.md, "The video page"): always its title, one sentence of state, its strip and
 * one filled button. The same page whoever asked for it. `fallback`: what is shown for a story that isn't one.
 */
export function VideoPage({ id, fallback }: { id: string; fallback: ReactNode }) {
    const { t } = useTranslation(["workbench", "common"]);
    const { video, missing, problem, show, again } = useVideo(id);
    if (missing) return fallback;
    return <div className="fm fm-page"><div>
        {video ? <Shown video={video} show={show} again={again} /> : problem ? <>
            <p role="alert" className="fm-bad">{problem.message}</p>
            <div><button type="button" className="fm-b" onClick={again}>{t("cloud.video.tryAgain")}</button></div>
        </> : <p role="status" className="fm-quiet">{t("cloud.video.loading")}</p>}
    </div></div>;
}

function Shown({ video, show, again }: { video: Video; show: (video: Video) => void; again: () => void }) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const [params, setParams] = useSearchParams();
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string>();
    const look = lookOf(video), version = look === "plan" && video.number > 1, posting = params.get("do") === "post" && Boolean(video.file);
    const credits = (count: number) => t("common:credits.amount", { count });
    const time = (at: string) => formatDate(i18n.language, at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    const where = video.askedIn === undefined ? undefined : video.askedIn || t("cloud.video.yourAssistant");
    useNews(video);
    const header = useRef<HTMLElement>(null);
    const previous = useRef(look);
    useEffect(() => {
        if (previous.current !== look) {
            previous.current = look;
            header.current?.scrollIntoView({ block: "start" });
            header.current?.querySelector("h1")?.focus({ preventScroll: true });
        }
    }, [look]);

    const act: Act = async (work) => {
        setBusy(true);
        setProblem(undefined);
        try {
            const now = await work();
            if (now) show(now);
            return true;
        } catch (error) {
            setProblem(error instanceof Error && error.message ? error.message : t("errors:INTERNAL"));
            // It may have changed meanwhile, which is why it was refused.
            again();
            return false;
        } finally {
            setBusy(false);
            void refreshCredits();
        }
    };
    const player = useRef<HTMLVideoElement>(null);
    const postButton = useRef<HTMLButtonElement>(null), wasPosting = useRef(false);
    const [playbackError, setPlaybackError] = useState(false);
    const renewed = useRef(0);
    /** Pictures whose links ran out while the page was open; not again and again for a file that is broken. */
    const renew = () => { if (Date.now() - renewed.current > 60_000) { renewed.current = Date.now(); again(); } };
    const openPost = (open: boolean) => {
        if (open) player.current?.pause();
        setParams(open ? { do: "post" } : {}, { replace: true });
    };
    useEffect(() => {
        if (!posting) {
            if (wasPosting.current) postButton.current?.focus();
            wasPosting.current = false;
            return;
        }
        wasPosting.current = true;
        const title = document.getElementById("post-title");
        title?.focus({ preventScroll: true });
        title?.closest("section")?.scrollIntoView({ block: "start" });
    }, [posting]);

    return <>
        <header ref={header} className="fm-stack scroll-mt-6">
            <VideoSteps current={look === "writing" || look === "unwritten" || look === "plan" ? "plan" : "video"} />
            <div className="fm-title"><p className="fm-quiet fm-small">{where ? t("cloud.video.askedIn", { where, time: time(video.createdAt) }) : t("cloud.video.askedHere", { time: time(video.createdAt) })}</p>
                {look === "plan" ? <LessonSlot screen="video.plan" /> : look === "finished" && !posting ? <LessonSlot screen="video.done" /> : null}</div>
            <h1 tabIndex={-1}>{look === "writing" || look === "unwritten" ? t("cloud.video.newTitle") : video.title || t("common:card.untitled")}</h1>
            {video.episode ? <p className="fm-quiet">{t("cloud.video.episode", { number: formatNumber(i18n.language, video.episode) })}</p> : null}
            {look === "writing" || look === "unwritten" ? <p className="fm-quiet">{video.brief}</p> : null}
            {video.copies.length ? <Versions video={video} /> : null}
            {look === "waiting" ? null : <p className="fm-state" role="status"><State video={video} credits={credits} /></p>}
        </header>
        {video.file && <div className="fm-ready" data-shape={shapeOf(video.aspectRatio)}>
            <div className="fm-stack justify-items-center">
                <video ref={player} className="fm-player" data-shape={shapeOf(video.aspectRatio)} src={video.file.url} poster={video.file.thumbnailUrl}
                    controls playsInline preload="metadata" aria-label={video.title || t("common:card.untitled")}
                    onLoadedMetadata={() => setPlaybackError(false)} onError={() => { setPlaybackError(true); renew(); }} />
                {playbackError && <div className="fm-row fm-small" role="alert">
                    <span>{t("cloud.video.previewError")}</span>
                    <button type="button" className="fm-b" onClick={() => { again(); player.current?.load(); }}>{t("common:actions.retry")}</button>
                </div>}
            </div>
            {look === "finished" && <div className="fm-stack">
                <p className="fm-quiet fm-small [overflow-wrap:anywhere]">{fileName(video.file, video.title)} · {sizeText(video.file.bytes)}</p>
                {video.kind === "ad" && <p className="fm-small">{t("cloud.video.adCheck")}</p>}
                {video.fromPhotos && video.kind !== "ad" && <p className="fm-small">{t("cloud.video.photosCheck")}</p>}
                <SaveVideo video={video} main />
                {!posting && <div className="fm-row">
                    <button type="button" className="fm-b" onClick={() => {
                        player.current?.pause();
                        const edit = document.getElementById("video-edits");
                        edit?.focus({ preventScroll: true });
                        edit?.scrollIntoView({ block: "start" });
                    }}><Pencil aria-hidden className="size-4" />{t("cloud.video.change.title")}</button>
                    <button ref={postButton} type="button" className="fm-b" onClick={() => openPost(true)}>
                        <Share2 aria-hidden className="size-4" />{t("cloud.video.postIt")}
                    </button>
                </div>}
            </div>}
        </div>}
        {posting && <PostPanel video={video} onChanged={show} onBack={() => openPost(false)} />}
        {video.onDevice ? <div className="fm-row"><p>{t("cloud.video.onDevice")}</p><CopyLink /></div> : null}
        {look === "waiting" && video.waitingFor === "pictures" && <p role="status" className="fm-state">{t("cloud.video.waits.pictures")}</p>}
        {look === "waiting" && video.waitingFor !== "pictures" && <Waiting video={video} busy={busy} act={act} credits={credits} where={where} />}
        {look === "making" && <Making video={video} busy={busy} act={act} />}
        {look === "writing" ? <EmptyStrip writing={video.writing} /> : look === "unwritten" ? null : look === "plan" && !version ? <EditableStrip key={video.id} video={video} act={act} busy={busy} problem={problem} onBroken={renew} />
            : version || look === "finished" || look === "failed" || look === "stopped" || (look === "waiting" && video.waitingFor === "pictures") ? <Changeable key={look} video={video} act={act} busy={busy} onBroken={renew} />
                : <Strip video={video} onBroken={renew} />}
        {problem ? <p role="alert" className="fm-bad">{problem}</p> : null}
        {look === "waiting" && video.waitingFor === "pictures" && <Waiting video={video} busy={busy} act={act} credits={credits} where={where} />}
        <SavedNotes video={video} busy={busy} act={act} />
        {look === "writing" ? <div className="fm-row"><button type="button" className="fm-b" disabled={busy} onClick={() => void act(() => videosApi.stop(video.id))}>{t("cloud.video.stop")}</button></div> : null}
        {look === "unwritten" ? <>
            {video.errorCode ? <p>{t(`errors:${video.errorCode}`)}</p> : null}
            <div className="fm-row"><button type="button" className="fm-b" data-main disabled={busy} onClick={() => void act(() => videosApi.start(video.id, {}))}>{t("cloud.video.tryAgain")}</button></div>
        </> : null}
        {version ? <VersionPlan video={video} busy={busy} act={act} credits={credits} /> : null}
        {look === "plan" && !version ? <Plan video={video} busy={busy} act={act} credits={credits} where={where} /> : null}
        {look === "failed" || look === "stopped" ? <GoOn video={video} busy={busy} act={act} credits={credits} /> : null}
        {look !== "plan" && look !== "making" ? <Changed video={video} /> : null}
        {look === "finished" && !posting && <>
            <EditCopy video={video} busy={busy} act={act} />
            <Again video={video} busy={busy} act={act} credits={credits} />
        </>}
        <div>
            {video.shots.length ? <WhoDidWhat video={video} credits={credits} time={time} where={where} /> : null}
            <More video={video} busy={busy} act={act} />
        </div>
    </>;
}

/** The versions of a video, to look at another one. */
function Versions({ video }: { video: Video }) {
    const { t, i18n } = useTranslation(["workbench"]);
    const navigate = useNavigate();
    return <div><select className="fm-pick" aria-label={t("cloud.video.change.versions")} value={video.storyId} onChange={({ target }) => navigate(`/made/${encodeURIComponent(target.value)}`)}>
        {video.copies.map((copy) => <option key={copy.id} value={copy.storyId}>{[t("cloud.video.change.version", { version: formatNumber(i18n.language, copy.number) }), ...(copy.language ? [languageName(copy.language)] : []), ...(copy.finished ? [] : [t(`cloud.box.row.${copy.status}`)])].join(" · ")}</option>)}
    </select></div>;
}

function State({ video, credits }: { video: Video; credits: Credits }) {
    const { t, i18n } = useTranslation(["workbench"]);
    const look = lookOf(video), [long, setLong] = useState(false);
    useEffect(() => {
        if (look !== "writing") return setLong(false);
        const timer = setTimeout(() => setLong(true), Math.max(0, Date.parse(video.createdAt) + STILL_WRITING_MS - Date.now()));
        return () => clearTimeout(timer);
    }, [look, video.createdAt]);
    switch (look) {
        case "writing": return t(long ? "cloud.video.state.stillWriting" : "cloud.video.state.writing");
        case "unwritten": return t(video.status === "stopped" ? "cloud.video.state.writingStopped" : "cloud.video.state.notWritten", { credits: credits(video.spent) });
        case "plan": return video.number > 1 ? t("cloud.video.change.stays", { version: formatNumber(i18n.language, video.copies[0]?.number ?? 1) }) : t(video.file ? "cloud.video.state.planAgain" : "cloud.video.state.plan");
        case "making": { const { part, done, all } = makingPart(video); return t(`cloud.video.state.${part}`, { done, all }); }
        case "finished": return t("cloud.video.state.finished", { length: formatNumber(i18n.language, Math.round(video.lengthSec), { style: "unit", unit: "second", unitDisplay: "long" }), credits: credits(video.spent) });
        case "failed": { const count = video.shots.filter(({ failed }) => failed).length; return count ? t("cloud.video.state.failed", { count }) : t("cloud.video.state.failedOther"); }
        case "stopped": return t("cloud.video.state.stopped", { credits: credits(video.spent) });
        default: return null;
    }
}

function EditableStrip({ video, act, busy, problem, onBroken }: Part & { problem?: string; onBroken: () => void }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const [readable, setReadable] = useState(true);
    const [editing, setEditing] = useState<{ shot: VideoShot; part: ShotPart; text: string; failed?: boolean }>();
    const trigger = useRef<HTMLButtonElement>(null);
    const field = useRef<HTMLTextAreaElement>(null);
    const original = editing?.shot[editing.part] ?? "";
    const duration = formatNumber(i18n.language, Math.round(video.lengthSec), { style: "unit", unit: "second", unitDisplay: "long" });
    const number = editing ? video.shots.findIndex(({ id }) => id === editing.shot.id) + 1 : 0;
    const title = t(editing?.part === "shows" ? "cloud.video.editShows" : "cloud.video.editLine", { number });
    const seePrice = () => {
        const price = document.getElementById("video-price");
        price?.focus({ preventScroll: true });
        price?.scrollIntoView({ block: "start" });
    };
    const save = async () => {
        if (!editing || busy) return;
        const text = editing.text.trim();
        // A picture idea can't be nothing; a line may.
        if (editing.part === "shows" && !text) return;
        if (text === original) return setEditing(undefined);
        const saved = await act(() => videosApi.update(video.id, { shots: [{ id: editing.shot.id, [editing.part]: text }] }));
        if (saved) toast.success(t("cloud.video.shotSaved", { number }), workbenchMessageOptions.success);
        setEditing(saved ? undefined : { ...editing, failed: true });
    };
    return <section id="video-plan" tabIndex={-1} className="fm-stack scroll-mt-4">
        <div className="fm-title">
            <h2>{t("cloud.video.review")}</h2>
            <p className="fm-quiet fm-small">{duration} · {video.aspectRatio} · {languageName(video.language)}</p>
        </div>
        <p className="fm-quiet fm-small flex items-start gap-2"><Pencil className="mt-1 size-4 shrink-0" aria-hidden />{t("cloud.video.editFree")}</p>
        <div className="fm-small flex flex-wrap items-center justify-between gap-x-5 gap-y-1">
            <div className="fm-views" role="group" aria-label={t("cloud.video.review")}>
                <button type="button" aria-pressed={readable} onClick={() => setReadable(true)}><List aria-hidden />{t("cloud.video.listView")}</button>
                <button type="button" aria-pressed={!readable} onClick={() => setReadable(false)}><Film aria-hidden />{t("cloud.video.filmView")}</button>
            </div>
            <button type="button" className="fm-link gap-1" onClick={seePrice}>{t("cloud.video.seePrice")}<ArrowDown className="size-4" aria-hidden /></button>
        </div>
        <Strip video={video} readable={readable} onBroken={onBroken} onEdit={(shot, part, button) => {
            trigger.current = button;
            setEditing({ shot, part, text: shot[part] ?? "" });
        }} />
        <Dialog.Root open={Boolean(editing)} onOpenChange={(open) => { if (!open && !busy) setEditing(undefined); }}>
            {editing ? <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-[1000] bg-black/45" />
                <Dialog.Content className="fm fm-lesson" aria-describedby={undefined}
                    onCloseAutoFocus={(event) => { event.preventDefault(); trigger.current?.focus(); }}>
                    <Dialog.Title asChild><h2>{title}</h2></Dialog.Title>
                    <p className="fm-quiet fm-small">{t(editing.part === "shows" ? "cloud.video.visualHelp" : "cloud.video.spokenHelp")}</p>
                    <form className="fm-stack" onSubmit={(event) => { event.preventDefault(); void save(); }}>
                        <textarea ref={field} aria-label={title} className="fm-field" rows={5} maxLength={1000} readOnly={busy} value={editing.text} onChange={({ target }) => setEditing({ ...editing, text: target.value, failed: false })} />
                        <div className="fm-row fm-quiet fm-small justify-between">
                            <span>{editing.text.length} / 1000</span>
                            {editing.text !== original && <button type="button" className="fm-link gap-2" disabled={busy} onClick={() => { setEditing({ ...editing, text: original, failed: false }); field.current?.focus(); }}>
                                <RotateCcw className="size-4" aria-hidden />{t("cloud.video.restore")}
                            </button>}
                        </div>
                        {editing.failed && problem ? <p role="alert" className="fm-bad">{problem}</p> : null}
                        <div className="fm-row">
                            <button type="submit" className="fm-b" data-main disabled={busy || (editing.part === "shows" && !editing.text.trim())}>{t("common:actions.save")}</button>
                            <Dialog.Close className="fm-b" disabled={busy}>{t("common:actions.cancel")}</Dialog.Close>
                        </div>
                    </form>
                </Dialog.Content>
            </Dialog.Portal> : null}
        </Dialog.Root>
    </section>;
}

function Plan({ video, busy, act, credits, where }: Part & { credits: Credits; where?: string }) {
    const { t } = useTranslation(["workbench"]);
    const navigate = useNavigate(), balance = useCredits();
    useEffect(() => { void refreshCredits(); }, []);
    // By its name: the prices move when words are changed.
    const [name, setName] = useState<string>(), nameOf = ({ version, clips }: Video["versions"][number]) => `${version}:${clips}`;
    const [picturesFirst, setPicturesFirst] = useState(true);
    // Changed after its pictures were made: what was agreed to before is what is offered first.
    const before = video.made.pictures[0] ? video.versions.findIndex(({ version }) => version === video.version) : -1, picked = video.versions.findIndex((version) => nameOf(version) === name);
    const chosen = chosenVersion(video.versions, picked < 0 ? before : picked);
    const missing = chosen && balance ? chosen.credits - balance.available : 0;
    return <section className="fm-stack" style={{ gap: 20 }}>
        <Alike video={video} busy={busy} act={act} credits={credits} />
        <Openings video={video} busy={busy} act={act} credits={credits} />
        {video.versions.length > 1 ? <fieldset id="video-price" tabIndex={-1} className="fm-stack scroll-mt-4">
            <legend className="mb-3 text-xl font-bold">{t("cloud.video.moves")}</legend>
            <div className="fm-options fm-prices">{video.versions.map((version) => <label key={nameOf(version)}>
                <input type="radio" name="version" disabled={busy} checked={chosen === version} onChange={() => setName(nameOf(version))} />
                <span>{versionName(version) === "some" ? t("cloud.video.version.some", { count: version.clips }) : t(`cloud.video.version.${versionName(version) as "pictures" | "all"}`)}
                    {balance && version.credits > balance.available ? <span className="fm-bad fm-small block">{t("cloud.video.tooDear", { credits: credits(version.credits - balance.available) })}</span> : null}
                </span>
                <b>{credits(version.credits)}</b>
            </label>)}</div>
        </fieldset> : null}
        {chosen?.clips ? <label className="fm-tick"><input type="checkbox" disabled={busy} checked={picturesFirst} onChange={({ target }) => setPicturesFirst(target.checked)} />{t("cloud.video.picturesFirst")}</label> : null}
        <LookLine video={video} busy={busy} act={act} />
        {where ? <p>{t("cloud.video.suggested", { where })}</p> : null}
        {video.fromPhotos ? <p>{t("cloud.video.fromPhotos")}</p> : null}
        {video.long ? <p>{t("cloud.video.longNote")}</p> : null}
        {video.kind === "ad" ? <p><strong>{t("cloud.video.adTrue")}</strong></p> : null}
        <div id={video.versions.length <= 1 ? "video-price" : undefined} tabIndex={-1} className="fm-quiet scroll-mt-4" aria-live="polite">
            {!chosen ? t("cloud.video.noPrice") : balance ? t("cloud.video.money", { have: credits(balance.available), cost: credits(chosen.credits) }) : credits(chosen.credits)}
        </div>
        <div className="fm-row">
            {!chosen ? null : missing > 0 ? <AddCredits missing={video.versions.length === 1 ? missing : undefined} credits={credits} /> : <button type="button" className="fm-b" data-main disabled={busy}
                onClick={() => void act(() => videosApi.start(video.id, { maxCredits: chosen.maxCredits, version: chosen.version, showPicturesFirst: chosen.clips > 0 && picturesFirst }))}>
                {t("cloud.video.make", { credits: credits(chosen.credits) })}
            </button>}
            <button type="button" className="fm-b" disabled={busy} onClick={() => navigate("/projects")}>{t("cloud.video.later")}</button>
        </div>
        <div className="fm-small"><button type="button" className="fm-link gap-2" onClick={() => {
            const plan = document.getElementById("video-plan");
            plan?.focus({ preventScroll: true });
            plan?.scrollIntoView({ block: "start" });
        }}><ArrowUp className="size-4" aria-hidden />{t("cloud.video.backToPlan")}</button></div>
        {/* A plan for changes to a finished video isn't thrown away with the video. */}
        {video.file || video.onDevice ? null : <div className="fm-small"><Ask label={t("cloud.video.dropYes")} question={t("cloud.video.dropAsk")} yes={t("cloud.video.dropYes")} no={t("cloud.video.keep")} disabled={busy}
            onYes={() => void act(() => videosApi.remove(video.id)).then((done) => { if (done) navigate("/"); })} /></div>}
    </section>;
}

function Making({ video, busy, act }: Part) {
    const { t, i18n } = useTranslation(["workbench"]);
    const push = usePush(), [telling, setTelling] = useState(() => typeof Notification === "undefined" ? "denied" : Notification.permission);
    // Where the browser can't be told when it is closed, a tab that stays open tells it.
    const byTab = push.state === "none";
    const { done, all, part } = makingPart(video);
    return <section className="fm-stack">
        {all > 0 && <progress className="h-2 w-full accent-[var(--fm-link)]" value={done} max={all} aria-label={t(`cloud.video.state.${part}`, { done, all })} />}
        <p>{t("cloud.video.closePage")} {push.state === "on" ? t("cloud.video.push.on") : push.state === "denied" ? t("cloud.video.notTelling") : !byTab ? null : telling === "granted" ? t("cloud.video.telling") : telling === "denied" ? t("cloud.video.notTelling") : null}</p>
        {video.long ? <p>{t("cloud.video.longNote")}</p> : null}
        <div className="fm-row">
            {push.state === "off" ? <button type="button" className="fm-b" disabled={push.busy} onClick={push.turnOn}>{t("cloud.video.tellMe")}</button> : null}
            {push.state === "on" ? <button type="button" className="fm-b" data-plain disabled={push.busy} onClick={push.turnOff}>{t("cloud.video.push.off")}</button> : null}
            {byTab && telling === "default" ? <button type="button" className="fm-b" onClick={() => void Notification.requestPermission().then(setTelling)}>{t("cloud.video.tellMe")}</button> : null}
            <Ask label={t("cloud.video.stop")} question={t("cloud.video.stopAsk")} yes={t("cloud.video.stopYes")} no={t("cloud.video.no")} disabled={busy} onYes={() => void act(() => videosApi.stop(video.id))} />
            {video.agreed ? <span className="fm-quiet fm-small">{t("cloud.video.started", { time: formatRelativeTime(i18n.language, video.agreed.at) })}</span> : null}
        </div>
    </section>;
}

/** Says it outside the page when the user looks elsewhere. */
function useNews(video: Video) {
    const { t } = useTranslation(["workbench"]);
    const before = useRef<Video["status"]>(undefined), pushed = usePush().state === "on";
    useEffect(() => {
        const news = newsOf(before.current, video.status);
        before.current = video.status;
        if (!news || pushed || !document.hidden || typeof Notification === "undefined" || Notification.permission !== "granted") return;
        try {
            const note = new Notification(t(`cloud.video.done.${news === "done" ? "title" : "needs"}`), { body: video.title, tag: video.id });
            note.onclick = () => { window.focus(); note.close(); };
        } catch { /* Android's browsers only show them from a service worker. */ }
    }, [video.status, video.title, video.id, pushed, t]);
}

const onAPhone = () => matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;

function CopyLink() {
    const { t } = useTranslation(["workbench"]);
    return <button type="button" className="fm-b" onClick={() => void copyText(location.origin + location.pathname).then((done) => { if (done) toast.success(t("cloud.video.copied"), workbenchMessageOptions.success); })}>{t("cloud.video.copyLink")}</button>;
}

function Waiting({ video, busy, act, credits, where }: Part & { credits: Credits; where?: string }) {
    const { t } = useTranslation(["workbench"]);
    const balance = useCredits(), { goOn, goOnWithPictures, waitingFor = "renderer" } = video;
    useEffect(() => { void refreshCredits(); }, []);
    const start = (agreed: Parameters<typeof videosApi.start>[1]) => () => void act(() => videosApi.start(video.id, agreed));
    const missing = goOn && balance ? goOn.credits - balance.available : 0, elsewhere = waitingFor === "computer" && onAPhone();
    const more = goOn && video.agreed ? goOn.maxCredits - video.agreed.credits : 0;
    const main = (label: string, onClick: () => void) => <button type="button" className="fm-b" data-main disabled={busy} onClick={onClick}>{label}</button>;
    return <section className="fm-need" role="status">
        {waitingFor !== "pictures" && <p>{waitingFor === "credits" ? t("cloud.video.waits.credits", { credits: credits(goOn?.credits ?? 0) })
            : waitingFor === "limit" ? t("cloud.video.waits.limit", { credits: credits(video.agreed?.credits ?? video.spent) })
                : waitingFor === "key_limit" ? t("cloud.video.waits.key_limit", { where: video.agreed?.where || where || t("cloud.video.yourAssistant") })
                    : t(elsewhere ? "cloud.video.waits.computerElsewhere" : `cloud.video.waits.${waitingFor}`)}</p>}
        <div className="fm-row">
            {elsewhere ? <CopyLink />
                : waitingFor === "computer" ? main(t("cloud.video.joinHere"), () => { setAgentRenders(true); start({})(); })
                    : waitingFor === "renderer" ? main(t("cloud.video.tryAgain"), start({}))
                        : !goOn ? <span>{t("cloud.video.noPrice")}</span>
                            : missing > 0 ? <>{t("cloud.video.tooDear", { credits: credits(missing) })}{main(t("cloud.video.addCredits"), () => openBuyCredits())}</>
                                : main(waitingFor === "limit" && more > 0 ? t("cloud.video.allowMore", { credits: credits(more) }) : goOn.credits ? t("cloud.video.goOn", { credits: credits(goOn.credits) }) : t("cloud.video.goOnFree"), start({ maxCredits: goOn.maxCredits }))}
            {goOnWithPictures && waitingFor !== "computer" && waitingFor !== "renderer" ? <button type="button" className="fm-b" data-plain disabled={busy || Boolean(balance && goOnWithPictures.credits > balance.available)} onClick={start({ maxCredits: goOnWithPictures.maxCredits, version: "pictures" })}>{t("cloud.video.keepPictures", { credits: credits(goOnWithPictures.credits) })}</button> : null}
        </div>
    </section>;
}

function GoOn({ video, busy, act, credits }: Part & { credits: Credits }) {
    const { t } = useTranslation(["workbench", "errors"]);
    const balance = useCredits(), { goOn } = video, missing = goOn && balance ? goOn.credits - balance.available : 0;
    useEffect(() => { void refreshCredits(); }, []);
    return <section className="fm-stack">
        {video.status === "failed" && video.errorCode && !video.shots.some(({ failed }) => failed) ? <p>{t(`errors:${video.errorCode}`)}</p> : null}
        {goOn ? <div className="fm-row">{missing > 0 ? <AddCredits missing={missing} credits={credits} /> : <button type="button" className="fm-b" data-main disabled={busy} onClick={() => void act(() => videosApi.start(video.id, { maxCredits: goOn.maxCredits }))}>
            {goOn.credits ? t(video.status === "failed" ? "cloud.video.tryAgainFor" : "cloud.video.makeRest", { credits: credits(goOn.credits) }) : t(video.status === "failed" ? "cloud.video.tryAgain" : "cloud.video.goOnFree")}
        </button>}</div> : <p>{t("cloud.video.noPrice")}</p>}
    </section>;
}

function Changed({ video }: { video: Video }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    if (!video.warnings.length) return null;
    const seconds = (value: number | undefined) => formatNumber(i18n.language, Math.round(value ?? 0), { style: "unit", unit: "second", unitDisplay: "long" });
    return <section className="fm-stack">
        <h2>{t("cloud.video.changed")}</h2>
        <ul className="fm-stack">{warningGroups(video.warnings).map(({ warning, shots }, index) => {
            const text = t(`common:videoWarnings.${warning.code}`, { value: warning.value ?? "", seconds: seconds(warning.seconds), asked: seconds(warning.asked) });
            return <li key={index}>{shots.length ? t("common:videoWarnings.shots", { count: shots.length, shots: formatList(i18n.language, shots.map(String)), text }) : text}</li>;
        })}</ul>
    </section>;
}

function WhoDidWhat({ video, credits, time, where }: { video: Video; credits: Credits; time: (at: string) => string; where?: string }) {
    const { t } = useTranslation(["workbench"]);
    const { agreed } = video;
    const rows = [
        ["idea", where ? t("cloud.video.who.youIn", { where }) : t("cloud.video.who.you")], ["script", video.pasted ? t("cloud.video.who.pasted") : video.scriptIn !== undefined ? video.scriptIn || t("cloud.video.yourAssistant") : video.writtenHere || !where ? "Fantasmai" : where], ["making", "Fantasmai"], ["posting", t("cloud.video.who.you")],
        ["cost", video.writingCredits ? t("cloud.video.who.costOf", { credits: credits(video.spent), writing: credits(video.writingCredits) }) : credits(video.spent)],
    ] as const;
    return <details>
        <summary>{t("cloud.video.who.title")}</summary>
        <dl className="fm-facts">{rows.map(([key, value]) => <div key={key} style={{ display: "contents" }}><dt>{t(`cloud.video.who.${key}`)}</dt><dd>{value}</dd></div>)}</dl>
        {agreed ? <p className="fm-quiet pb-4">{agreed.where === undefined ? t("cloud.video.agreedHere", { credits: credits(agreed.credits), time: time(agreed.at) }) : t("cloud.video.agreedIn", { where: agreed.where || t("cloud.video.yourAssistant"), credits: credits(agreed.credits), time: time(agreed.at) })}</p> : null}
    </details>;
}

function EditCopy({ video, busy, act }: Part) {
    const { t } = useTranslation(["workbench"]);
    const navigate = useNavigate();
    /** Longer kinds have the Stories editor. A copy that is there already is opened as it is: the user may have changed it. */
    const edit = async () => {
        if (video.kind !== "drama" && video.kind !== "documentary") {
            const copy = await importCloudStoryAsShort(video.storyId, { openExisting: true });
            return navigate(`/shorts/${encodeURIComponent(copy.id)}`);
        }
        const known = (await readStories()).find(({ importedFrom }) => importedFrom === video.storyId);
        navigate(`/stories/${encodeURIComponent(known?.id ?? (await pullStoryFromCloud(video.storyId)).id)}`);
    };
    return <div className="fm-stack">
        <div><button type="button" className="fm-b" disabled={busy} onClick={() => void act(edit)}><Pencil className="size-4" aria-hidden />{t("cloud.video.more.edit")}</button></div>
        <p className="fm-quiet fm-small">{t("cloud.video.more.editNote")}</p>
    </div>;
}

function More({ video, busy, act }: Part) {
    const { t } = useTranslation(["workbench", "common"]);
    const navigate = useNavigate(), [title, setTitle] = useState<string>();
    return <details>
        <summary>{t("cloud.video.more.title")}</summary>
        <div className="fm-stack pb-4">
            {title === undefined ? null : <form className="fm-row" onSubmit={(event) => { event.preventDefault(); if (title.trim()) void act(() => videosApi.update(video.id, { title: title.trim() })).then((done) => { if (done) setTitle(undefined); }); }}>
                <input autoFocus className="fm-field" style={{ flex: "1 1 240px", width: "auto" }} maxLength={120} onKeyDown={(event) => { if (event.key === "Escape") setTitle(undefined); }} aria-label={t("cloud.video.more.rename")} value={title} onChange={({ target }) => setTitle(target.value)} />
                <button type="submit" className="fm-b" disabled={busy || !title.trim()}>{t("common:actions.save")}</button>
                <button type="button" className="fm-b" data-plain disabled={busy} onClick={() => setTitle(undefined)}>{t("common:actions.cancel")}</button>
            </form>}
            {video.shots.length ? <div className="fm-row">
                {title === undefined ? <button type="button" className="fm-b" onClick={() => setTitle(video.title)}>{t("cloud.video.more.rename")}</button> : null}
                {video.file ? <ReportContentButton assetId={video.file.id} /> : null}
            </div> : null}
            {video.shots.length && video.status !== "done" ? <EditCopy video={video} busy={busy} act={act} /> : null}
            {video.status === "writing" ? null : <Ask label={t("cloud.video.more.delete")} question={t("cloud.video.more.deleteAsk", { title: video.title || video.brief.slice(0, 60) })} yes={t("cloud.video.more.delete")} no={t("cloud.video.keep")} disabled={busy}
                onYes={() => void act(() => videosApi.remove(video.id)).then((done) => { if (done) navigate("/"); })} />}
        </div>
    </details>;
}
