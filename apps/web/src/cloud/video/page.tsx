import { billingResponseSchema, type CreditPack, type Video, type VideoShot } from "@fantasmai/contracts";
import { formatDate, formatList, formatMoney, formatNumber, formatRelativeTime } from "@fantasmai/i18n";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { setAgentRenders } from "../agent-renders/state";
import { cloudJson } from "../api";
import { openBuyCredits } from "../billing";
import { copyText } from "../clipboard";
import { refreshCredits, useCredits } from "../credits";
import { ReportContentButton } from "../report";
import { importCloudStoryAsShort, pullStoryFromCloud } from "../stories/cloud-sync";
import { readStories } from "../stories/local-store";
import { useVideo, videosApi } from "./api";
import "./fm.css";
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

type Act = (work: () => Promise<Video | void>) => Promise<boolean>;

function Shown({ video, show, again }: { video: Video; show: (video: Video) => void; again: () => void }) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const [params, setParams] = useSearchParams();
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string>();
    const look = lookOf(video), posting = params.get("do") === "post" && Boolean(video.file);
    const credits = (count: number) => t("common:credits.amount", { count });
    const time = (at: string) => formatDate(i18n.language, at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    const where = video.askedIn === undefined ? undefined : video.askedIn || t("cloud.video.yourAssistant");
    useNews(video);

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
    const renewed = useRef(0);
    /** Pictures whose links ran out while the page was open; not again and again for a file that is broken. */
    const renew = () => { if (Date.now() - renewed.current > 60_000) { renewed.current = Date.now(); again(); } };
    const openPost = (open: boolean) => setParams(open ? { do: "post" } : {}, { replace: true });
    useEffect(() => { if (posting) document.getElementById("post-title")?.focus(); }, [posting]);

    return <>
        <header className="fm-stack">
            <p className="fm-quiet fm-small">{where ? t("cloud.video.askedIn", { where, time: time(video.createdAt) }) : t("cloud.video.askedHere", { time: time(video.createdAt) })}</p>
            <h1>{look === "writing" || look === "unwritten" ? t("cloud.video.newTitle") : video.title || t("common:card.untitled")}</h1>
            {look === "writing" || look === "unwritten" ? <p className="fm-quiet">{video.brief}</p> : null}
            {look === "waiting" ? null : <p className="fm-state" role="status"><State video={video} credits={credits} /></p>}
        </header>
        {video.file ? <video className="fm-player" data-shape={shapeOf(video.aspectRatio)} src={video.file.url} poster={video.file.thumbnailUrl} controls playsInline preload="metadata" aria-label={video.title} onError={renew} /> : null}
        {/* Before the strip, which is long on a phone. */}
        {look === "finished" && video.file ? <>
            {posting ? null : <div className="fm-row">
                <button type="button" className="fm-b" data-main onClick={() => openPost(true)}>{t("cloud.video.postIt")}</button>
                <SaveVideo video={video} />
            </div>}
            {video.kind === "ad" ? <p>{t("cloud.video.adCheck")}</p> : null}
        </> : null}
        {posting ? <PostPanel video={video} onChanged={show} /> : null}
        {video.onDevice ? <div className="fm-row"><p>{t("cloud.video.onDevice")}</p><CopyLink /></div> : null}
        {look === "waiting" ? <Waiting video={video} busy={busy} act={act} credits={credits} where={where} /> : null}
        {look === "writing" || look === "unwritten" ? <EmptyStrip writing={video.writing} /> : look === "plan" ? <EditableStrip key={video.id} video={video} act={act} busy={busy} onBroken={renew} /> : <Strip video={video} onBroken={renew} />}
        {problem ? <p role="alert" className="fm-bad">{problem}</p> : null}
        {look === "writing" ? <div className="fm-row"><button type="button" className="fm-b" disabled={busy} onClick={() => void act(() => videosApi.stop(video.id))}>{t("cloud.video.stop")}</button></div> : null}
        {look === "unwritten" ? <>
            {video.errorCode ? <p>{t(`errors:${video.errorCode}`)}</p> : null}
            <div className="fm-row"><button type="button" className="fm-b" data-main disabled={busy} onClick={() => void act(() => videosApi.start(video.id, {}))}>{t("cloud.video.tryAgain")}</button></div>
        </> : null}
        {look === "plan" ? <Plan video={video} busy={busy} act={act} credits={credits} where={where} /> : null}
        {look === "making" ? <Making video={video} busy={busy} act={act} /> : null}
        {look === "failed" || look === "stopped" ? <GoOn video={video} busy={busy} act={act} credits={credits} /> : null}
        {look !== "plan" && look !== "making" ? <Changed video={video} /> : null}
        {look === "finished" ? <p className="fm-quiet">{t("cloud.video.changeHow")}</p> : null}
        <div>
            {video.shots.length ? <WhoDidWhat video={video} credits={credits} time={time} where={where} /> : null}
            <More video={video} busy={busy} act={act} />
        </div>
    </>;
}

type Credits = (count: number) => string;
type Part = { video: Video; busy: boolean; act: Act };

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
        case "plan": return t(video.file ? "cloud.video.state.planAgain" : "cloud.video.state.plan");
        case "making": { const { part, done, all } = makingPart(video); return t(`cloud.video.state.${part}`, { done, all }); }
        case "finished": return t("cloud.video.state.finished", { length: formatNumber(i18n.language, Math.round(video.lengthSec), { style: "unit", unit: "second", unitDisplay: "long" }), credits: credits(video.spent) });
        case "failed": { const count = video.shots.filter(({ failed }) => failed).length; return count ? t("cloud.video.state.failed", { count }) : t("cloud.video.state.failedOther"); }
        case "stopped": return t("cloud.video.state.stopped", { credits: credits(video.spent) });
        default: return null;
    }
}

/** Two presses for what can't be taken back: the first one says what happens. */
function Ask({ label, question, yes, no, disabled, onYes }: { label: string; question: string; yes: string; no: string; disabled?: boolean; onYes: () => void }) {
    const [asking, setAsking] = useState(false), first = useRef<HTMLButtonElement>(null);
    useEffect(() => { if (asking) first.current?.focus(); }, [asking]);
    if (!asking) return <button type="button" className="fm-b" data-plain disabled={disabled} onClick={() => setAsking(true)}>{label}</button>;
    return <div className="fm-stack" role="group" aria-label={label}>
        <p>{question}</p>
        <div className="fm-row">
            <button ref={first} type="button" className="fm-b" onClick={() => setAsking(false)}>{no}</button>
            <button type="button" className="fm-b" disabled={disabled} onClick={() => { setAsking(false); onYes(); }}>{yes}</button>
        </div>
    </div>;
}

function EditableStrip({ video, act, busy, onBroken }: Part & { onBroken: () => void }) {
    const { t } = useTranslation(["workbench", "common"]);
    const [editing, setEditing] = useState<{ shot: VideoShot; part: ShotPart; text: string }>();
    const field = useRef<HTMLTextAreaElement>(null), at = editing ? `${editing.shot.id}:${editing.part}` : "";
    useEffect(() => { if (at) field.current?.focus(); }, [at]);
    const number = editing ? video.shots.findIndex(({ id }) => id === editing.shot.id) + 1 : 0;
    const save = async () => {
        if (!editing) return;
        const text = editing.text.trim();
        // A picture idea can't be nothing; a line may.
        if (editing.part === "shows" && !text || text === (editing.shot[editing.part] ?? "")) return setEditing(undefined);
        if (await act(() => videosApi.update(video.id, { shots: [{ id: editing.shot.id, [editing.part]: text }] }))) setEditing(undefined);
    };
    return <div className="fm-stack">
        <Strip video={video} onBroken={onBroken} onEdit={(shot, part) => setEditing({ shot, part, text: shot[part] ?? "" })} />
        {editing ? <form className="fm-panel" onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <label className="fm-label">{t(editing.part === "shows" ? "cloud.video.editShows" : "cloud.video.editLine", { number })}
                <textarea ref={field} className="fm-field" rows={3} maxLength={1000} value={editing.text} onChange={({ target }) => setEditing({ ...editing, text: target.value })} onKeyDown={(event) => { if (event.key === "Escape") setEditing(undefined); }} />
            </label>
            <div className="fm-row">
                <button type="submit" className="fm-b" data-main disabled={busy}>{t("common:actions.save")}</button>
                <button type="button" className="fm-b" data-plain onClick={() => setEditing(undefined)}>{t("common:actions.cancel")}</button>
            </div>
        </form> : <p className="fm-quiet fm-small">{t("cloud.video.editFree")}</p>}
    </div>;
}

function Plan({ video, busy, act, credits, where }: Part & { credits: Credits; where?: string }) {
    const { t } = useTranslation(["workbench"]);
    const navigate = useNavigate(), balance = useCredits();
    useEffect(() => { void refreshCredits(); }, []);
    // By its name: the prices move when words are changed.
    const [name, setName] = useState<string>(), nameOf = ({ version, clips }: Video["versions"][number]) => `${version}:${clips}`;
    const [picturesFirst, setPicturesFirst] = useState(true);
    const chosen = chosenVersion(video.versions, video.versions.findIndex((version) => nameOf(version) === name));
    const missing = chosen && balance ? chosen.credits - balance.available : 0;
    return <section className="fm-stack" style={{ gap: 20 }}>
        {video.versions.length > 1 ? <fieldset className="fm-stack">
            <legend className="mb-3 text-xl font-bold">{t("cloud.video.moves")}</legend>
            <div className="fm-options">{video.versions.map((version) => <label key={nameOf(version)}>
                <input type="radio" name="version" checked={chosen === version} onChange={() => setName(nameOf(version))} />
                <span>{versionName(version) === "some" ? t("cloud.video.version.some", { count: version.clips }) : t(`cloud.video.version.${versionName(version) as "pictures" | "all"}`)}{balance && version.credits > balance.available ? <span className="fm-quiet fm-small"> {t("cloud.video.tooDear", { credits: credits(balance.available) })}</span> : null}</span>
                <b>{credits(version.credits)}</b>
            </label>)}</div>
        </fieldset> : null}
        {chosen?.clips ? <label className="fm-tick"><input type="checkbox" checked={picturesFirst} onChange={({ target }) => setPicturesFirst(target.checked)} />{t("cloud.video.picturesFirst")}</label> : null}
        {video.look ? <p>{t("cloud.video.look", { handle: video.look })}</p> : null}
        {where ? <p>{t("cloud.video.suggested", { where })}</p> : null}
        {video.long ? <p>{t("cloud.video.longNote")}</p> : null}
        {video.kind === "ad" ? <p><strong>{t("cloud.video.adTrue")}</strong></p> : null}
        {!chosen ? <p>{t("cloud.video.noPrice")}</p> : balance ? <p className="fm-quiet">{t("cloud.video.money", { have: credits(balance.available), cost: credits(chosen.credits) })}</p> : null}
        <div className="fm-row">
            {!chosen ? null : missing > 0 ? <AddCredits missing={missing} credits={credits} /> : <button type="button" className="fm-b" data-main disabled={busy}
                onClick={() => void act(() => videosApi.start(video.id, { maxCredits: chosen.maxCredits, version: chosen.version, showPicturesFirst: chosen.clips > 0 && picturesFirst }))}>
                {t("cloud.video.make", { credits: credits(chosen.credits) })}
            </button>}
            {/* A plan for changes to a finished video isn't thrown away with the video. */}
            {video.file || video.onDevice ? null : <Ask label={t("cloud.video.drop")} question={t("cloud.video.dropAsk")} yes={t("cloud.video.dropYes")} no={t("cloud.video.keep")} disabled={busy}
                onYes={() => void act(() => videosApi.remove(video.id)).then((done) => { if (done) navigate("/"); })} />}
        </div>
    </section>;
}

/** Offers credits with what the smallest pack costs in money. */
function AddCredits({ missing, credits }: { missing: number; credits: Credits }) {
    const { t, i18n } = useTranslation(["workbench"]);
    const [pack, setPack] = useState<CreditPack>();
    useEffect(() => {
        const controller = new AbortController();
        void cloudJson("/v1/billing", billingResponseSchema, { signal: controller.signal }).then(({ packs }) => setPack([...packs].sort((a, b) => a.price.amount - b.price.amount)[0]), () => undefined);
        // The user comes back from paying, in this tab or another.
        const back = () => { if (!document.hidden) void refreshCredits(); };
        document.addEventListener("visibilitychange", back);
        return () => { controller.abort(); document.removeEventListener("visibilitychange", back); };
    }, []);
    return <>
        <button type="button" className="fm-b" data-main onClick={() => openBuyCredits()}>{t("cloud.video.addCredits", { credits: credits(missing) })}</button>
        {pack ? <span className="fm-small">{t("cloud.video.pack", { credits: credits(pack.credits), price: formatMoney(i18n.language, pack.price.amount, pack.price.currency) })}</span> : null}
    </>;
}

function Making({ video, busy, act }: Part) {
    const { t, i18n } = useTranslation(["workbench"]);
    const [telling, setTelling] = useState(() => typeof Notification === "undefined" ? "denied" : Notification.permission);
    return <section className="fm-stack">
        <p>{t("cloud.video.closePage")} {telling === "granted" ? t("cloud.video.telling") : telling === "denied" ? t("cloud.video.notTelling") : null}</p>
        {video.long ? <p>{t("cloud.video.longNote")}</p> : null}
        <div className="fm-row">
            {telling === "default" ? <button type="button" className="fm-b" onClick={() => void Notification.requestPermission().then(setTelling)}>{t("cloud.video.tellMe")}</button> : null}
            <Ask label={t("cloud.video.stop")} question={t("cloud.video.stopAsk")} yes={t("cloud.video.stopYes")} no={t("cloud.video.no")} disabled={busy} onYes={() => void act(() => videosApi.stop(video.id))} />
            {video.agreed ? <span className="fm-quiet fm-small">{t("cloud.video.started", { time: formatRelativeTime(i18n.language, video.agreed.at) })}</span> : null}
        </div>
    </section>;
}

/** Says it outside the page when the user looks elsewhere. */
function useNews(video: Video) {
    const { t } = useTranslation(["workbench"]);
    const before = useRef<Video["status"]>(undefined);
    useEffect(() => {
        const news = newsOf(before.current, video.status);
        before.current = video.status;
        if (!news || !document.hidden || typeof Notification === "undefined" || Notification.permission !== "granted") return;
        try {
            const note = new Notification(t(`cloud.video.done.${news === "done" ? "title" : "needs"}`), { body: video.title, tag: video.id });
            note.onclick = () => { window.focus(); note.close(); };
        } catch { /* Android's browsers only show them from a service worker. */ }
    }, [video.status, video.title, video.id, t]);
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
        <p>{waitingFor === "credits" ? t("cloud.video.waits.credits", { credits: credits(goOn?.credits ?? 0) })
            : waitingFor === "limit" ? t("cloud.video.waits.limit", { credits: credits(video.agreed?.credits ?? video.spent) })
                : waitingFor === "key_limit" ? t("cloud.video.waits.key_limit", { where: video.agreed?.where || where || t("cloud.video.yourAssistant") })
                    : t(elsewhere ? "cloud.video.waits.computerElsewhere" : `cloud.video.waits.${waitingFor}`)}</p>
        <div className="fm-row">
            {elsewhere ? <CopyLink />
                : waitingFor === "computer" ? main(t("cloud.video.joinHere"), () => { setAgentRenders(true); start({})(); })
                    : waitingFor === "renderer" ? main(t("cloud.video.tryAgain"), start({}))
                        : !goOn ? <span>{t("cloud.video.noPrice")}</span>
                            : missing > 0 ? main(t("cloud.video.addCredits", { credits: credits(missing) }), () => openBuyCredits())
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
        ["idea", where ? t("cloud.video.who.youIn", { where }) : t("cloud.video.who.you")], ["script", video.writtenHere || !where ? "Fantasmai" : where], ["making", "Fantasmai"], ["posting", t("cloud.video.who.you")],
        ["cost", video.writingCredits ? t("cloud.video.who.costOf", { credits: credits(video.spent), writing: credits(video.writingCredits) }) : credits(video.spent)],
    ] as const;
    return <details>
        <summary>{t("cloud.video.who.title")}</summary>
        <dl className="fm-facts">{rows.map(([key, value]) => <div key={key} style={{ display: "contents" }}><dt>{t(`cloud.video.who.${key}`)}</dt><dd>{value}</dd></div>)}</dl>
        {agreed ? <p className="fm-quiet pb-4">{agreed.where === undefined ? t("cloud.video.agreedHere", { credits: credits(agreed.credits), time: time(agreed.at) }) : t("cloud.video.agreedIn", { where: agreed.where || t("cloud.video.yourAssistant"), credits: credits(agreed.credits), time: time(agreed.at) })}</p> : null}
    </details>;
}

function More({ video, busy, act }: Part) {
    const { t } = useTranslation(["workbench", "common"]);
    const navigate = useNavigate(), [title, setTitle] = useState<string>();
    /** Longer kinds have the Stories editor. A copy that is there already is opened as it is: the user may have changed it. */
    const edit = async () => {
        if (video.kind !== "drama" && video.kind !== "documentary") return navigate(`/shorts/${encodeURIComponent((await importCloudStoryAsShort(video.storyId)).id)}`);
        const known = (await readStories()).find(({ importedFrom }) => importedFrom === video.storyId);
        navigate(`/stories/${encodeURIComponent(known?.id ?? (await pullStoryFromCloud(video.storyId)).id)}`);
    };
    return <details>
        <summary>{t("cloud.video.more.title")}</summary>
        <div className="fm-stack pb-4">
            {title === undefined ? null : <form className="fm-row" onSubmit={(event) => { event.preventDefault(); if (title.trim()) void act(() => videosApi.update(video.id, { title: title.trim() })).then((done) => { if (done) setTitle(undefined); }); }}>
                <input autoFocus className="fm-field" style={{ flex: "1 1 240px", width: "auto" }} maxLength={120} aria-label={t("cloud.video.more.rename")} value={title} onChange={({ target }) => setTitle(target.value)} />
                <button type="submit" className="fm-b" disabled={busy || !title.trim()}>{t("common:actions.save")}</button>
            </form>}
            {video.shots.length ? <div className="fm-row">
                {title === undefined ? <button type="button" className="fm-b" onClick={() => setTitle(video.title)}>{t("cloud.video.more.rename")}</button> : null}
                <button type="button" className="fm-b" disabled={busy} onClick={() => void act(edit)}>{t("cloud.video.more.edit")}</button>
                {video.file ? <ReportContentButton assetId={video.file.id} /> : null}
            </div> : null}
            {video.shots.length ? <p className="fm-quiet fm-small">{t("cloud.video.more.editNote")}</p> : null}
            {video.status === "writing" ? null : <Ask label={t("cloud.video.more.delete")} question={t("cloud.video.more.deleteAsk", { title: video.title || video.brief.slice(0, 60) })} yes={t("cloud.video.more.delete")} no={t("cloud.video.keep")} disabled={busy}
                onYes={() => void act(() => videosApi.remove(video.id)).then((done) => { if (done) navigate("/"); })} />}
        </div>
    </details>;
}
