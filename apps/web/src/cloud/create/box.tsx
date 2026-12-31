import { PRODUCTION_KINDS, STORY_LIMITS, languageName, type CreateVideo, type ProductionKind, type ApiKey, type VideoSummary, type VideosResponse } from "@fantasmai/contracts";
import { LOCALE_NAMES, SUPPORTED_LOCALES, formatList, formatNumber, formatRelativeTime, isLocale } from "@fantasmai/i18n";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CloudApiError } from "../api";
import { AskButton, AskPanel, SlipNote, useSlip } from "../assistants/ask";
import { useUsableAssistants } from "../assistants/keys";
import { chosenAssistant, type Slip } from "../assistants/state";
import { openBuyCredits } from "../billing";
import { legalUrl } from "../config";
import { refreshCredits, useCredits } from "../credits";
import { pendingIdea, setPendingIdea } from "../landing/idea";
import { LessonSlot } from "../learn/lesson";
import { REFUSED } from "../shorts/paid-jobs";
import { videosApi } from "../video/api";
import "../video/fm.css";
import { PLATFORM_NAMES } from "../video/post";
import { asOne, enoughFor, needsAnswer } from "../video/state";
import { PasteScript } from "./paste";
import { PhotoRow, usePhotos } from "./photos";
import { STARTERS, STARTER_KINDS, WISH_LENGTHS, WISH_SHAPES, agreeTo, answered, keyFor, needsConsent, saysTooLittle, type Starter, type WishShape } from "./wish";

/** The box on Home: one sentence becomes a plan with its price. Nothing but writing that plan costs credits here. `known`: what the server says, once it is there. */
export function CreateBox({ known, problem, onRetry }: { known?: VideosResponse; problem?: Error; onRetry: () => void }) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const navigate = useNavigate(), balance = useCredits(), hint = useId();
    const box = useRef<HTMLTextAreaElement>(null);
    // An idea typed before signing in waits here: pressing the button begins it.
    const [arrived] = useState(pendingIdea);
    const [brief, setBrief] = useState(arrived);
    useEffect(() => { setPendingIdea(""); void refreshCredits(); }, []);
    const [kind, setKind] = useState<ProductionKind>("short"), [shape, setShape] = useState<WishShape>("upright"), [targetSec, setTargetSec] = useState<number>(30);
    const [language, setLanguage] = useState(() => i18n.language);
    const [busy, setBusy] = useState(false), [tooShort, setTooShort] = useState(false), [failure, setFailure] = useState<{ text: string; credits?: boolean }>();
    const [params, setParams] = useSearchParams(), pasting = params.get("write") === "paste", setPasting = (on: boolean) => setParams(on ? { write: "paste" } : {}, { replace: true });
    const photos = usePhotos(), assistants = useUsableAssistants(), [asking, setAsking] = useState<ApiKey>(), [slip, setSlip] = useSlip(known?.videos);
    // Agreed to for words, photos are asked about once more.
    const sentTo = known ? [...known.companies, ...(photos.list.length ? ["photos"] : [])] : [], consent = Boolean(known && needsConsent(sentTo));
    const credits = (count: number) => t("common:credits.amount", { count });
    const fills = (starter: Starter) => t(`cloud.box.fill.${starter}`);
    const enough = known && balance ? enoughFor(balance.available, known.usual) : 0;

    const begin = (starter: Starter) => {
        setKind(STARTER_KINDS[starter]);
        // What the user wrote themself isn't replaced.
        if (!brief.trim() || STARTERS.some((other) => fills(other).trim() === brief.trim())) setBrief(fills(starter));
        requestAnimationFrame(() => { const field = box.current; field?.focus(); field?.setSelectionRange(field.value.length, field.value.length); });
    };
    const write = () => {
        if (saysTooLittle(brief, STARTERS.map(fills))) { setTooShort(true); box.current?.focus(); return; }
        void send({ brief: brief.trim() });
    };
    const send = async (said: Pick<CreateVideo, "brief" | "script">) => {
        await make({ ...said, kind, targetSec, language, aspectRatio: WISH_SHAPES[shape], ...(photos.ids.length ? { photos: photos.ids } : {}) });
    };
    const make = async (wish: CreateVideo) => {
        if (busy || !known || photos.adding) return;
        setBusy(true);
        setFailure(undefined);
        agreeTo(sentTo);
        try {
            const video = await videosApi.create(wish, keyFor(wish));
            answered();
            navigate(`/made/${encodeURIComponent(video.storyId)}`);
        } catch (error) {
            const code = error instanceof CloudApiError ? error.code : undefined;
            // Refused: no plan has this key. Any other answer leaves that open, so it is kept for the next press.
            if (REFUSED.has(code)) answered();
            setFailure({ text: error instanceof Error && error.message ? error.message : t("errors:INTERNAL"), credits: code === "INSUFFICIENT_CREDITS" });
            setBusy(false);
        }
    };
    const seconds = (value: number) => formatNumber(i18n.language, value, { style: "unit", unit: "second", unitDisplay: "long" });
    // The user's own words with what is chosen beside them, as a sentence an assistant understands.
    const request = [
        t("cloud.askIn.text", { about: brief.trim() }), t("cloud.askIn.settings", { kind: t(`cloud.box.kind.${kind}`), shape: t(`cloud.box.shape.${shape}`), length: seconds(targetSec), language: languageName(language) }),
        ...(photos.ids.length ? [t("cloud.askIn.photos", { ids: photos.ids.join(", ") })] : []), t("cloud.askIn.price"),
    ].join("\n");
    const askIn = (assistant: ApiKey) => {
        if (saysTooLittle(brief, STARTERS.map(fills))) { setTooShort(true); box.current?.focus(); return; }
        setAsking(assistant);
    };
    const makeHere = ({ wish }: Slip) => {
        setSlip(undefined);
        setAsking(undefined);
        setBrief(wish.brief);
        setKind(wish.kind as ProductionKind);
        setShape(wish.shape);
        setTargetSec(wish.targetSec);
        setLanguage(wish.language);
        // Whom the words are sent to is agreed to with the box's own button.
        if (consent || !known) return void box.current?.focus();
        void make({ brief: wish.brief, kind: wish.kind as ProductionKind, targetSec: wish.targetSec, language: wish.language, aspectRatio: WISH_SHAPES[wish.shape], ...(wish.photos.length ? { photos: wish.photos } : {}) });
    };
    const picks = <div className="fm-picks">
        {known?.photos ? <PhotoRow photos={photos} disabled={busy} /> : null}
        <select aria-label={t("cloud.box.kind.label")} value={kind} disabled={busy} onChange={({ target }) => setKind(target.value as ProductionKind)}>{PRODUCTION_KINDS.map((item) => <option key={item} value={item}>{t(`cloud.box.kind.${item}`)}</option>)}</select>
        <select aria-label={t("cloud.box.shape.label")} value={shape} disabled={busy} onChange={({ target }) => setShape(target.value as WishShape)}>{(Object.keys(WISH_SHAPES) as WishShape[]).map((item) => <option key={item} value={item}>{t(`cloud.box.shape.${item}`)}</option>)}</select>
        <select aria-label={t("cloud.box.length")} value={targetSec} disabled={busy} onChange={({ target }) => setTargetSec(Number(target.value))}>{WISH_LENGTHS.map((item) => <option key={item} value={item}>{seconds(item)}</option>)}</select>
        <select aria-label={t("cloud.box.language")} value={language} disabled={busy} onChange={({ target }) => setLanguage(target.value)}>
            {SUPPORTED_LOCALES.map((item) => <option key={item} value={item}>{LOCALE_NAMES[item]}</option>)}
            {isLocale(language) ? null : <option value={language}>{languageName(language)}</option>}
        </select>
    </div>;
    const notes = <>
        {photos.list.length ? <p>{t("cloud.video.fromPhotos")}</p> : null}
        {photos.problem ? <p role="alert" className="fm-bad">{photos.problem}</p> : null}
        {consent ? <p>{t("cloud.box.consent", { companies: formatList(i18n.language, known!.companies) })} <a href={legalUrl("privacy", i18n.language)} target="_blank" rel="noreferrer" style={{ color: "var(--fm-link)", textDecoration: "underline" }}>{t("cloud.box.privacy")}</a></p> : null}
        {failure ? <div role="alert" className="fm-row"><p className="fm-bad">{failure.text}</p>{failure.credits ? <button type="button" className="fm-b" onClick={() => openBuyCredits()}>{t("cloud.video.addCreditsAny")}</button> : null}</div> : null}
        {!known && problem ? <div role="alert" className="fm-row"><p className="fm-bad">{problem.message}</p><button type="button" className="fm-b" onClick={onRetry}>{t("cloud.video.tryAgain")}</button></div> : null}
    </>;
    if (pasting) return <PasteScript about={brief} onAbout={setBrief} seconds={targetSec} language={language} picks={picks} notes={notes} busy={busy || photos.adding} ready={Boolean(known)} agree={consent}
        writing={known ? credits(known.usual.writing) : undefined} onSend={(said) => void send(said)} onBack={() => setPasting(false)} />;

    return <section className="fm fm-create" aria-labelledby={`${hint}-title`}>
        <div className="fm-title"><h2 id={`${hint}-title`} className="fm-ask">{t("cloud.box.title")}</h2><LessonSlot screen="create" onUse={(sentence) => { setBrief(sentence); setTooShort(false); requestAnimationFrame(() => box.current?.focus()); }} /></div>
        {arrived ? <p>{t("cloud.box.arrived")}</p> : null}
        <div className="fm-box">
            <textarea ref={box} rows={3} maxLength={STORY_LIMITS.ideaChars} value={brief} disabled={busy} placeholder={t("cloud.box.placeholder")} aria-labelledby={`${hint}-title`} aria-describedby={hint} aria-invalid={tooShort || undefined}
                onChange={({ target }) => { setBrief(target.value); setTooShort(false); }} onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !consent) write(); }} />
            {picks}
        </div>
        <div className="fm-row" style={{ gap: "0 22px" }}>{STARTERS.map((starter) => <button key={starter} type="button" className="fm-link" disabled={busy} onClick={() => begin(starter)}>{t(`cloud.box.start.${starter}`)}</button>)}</div>
        {tooShort ? <p role="alert"><strong>{t("cloud.box.tooShort")}</strong></p> : null}
        {notes}
        <div className="fm-row">
            <button type="button" className="fm-b" data-main disabled={busy || !known || photos.adding} onClick={write}>{t(busy ? "cloud.box.starting" : consent ? "cloud.box.agreeWrite" : "cloud.box.write")}</button>
            <AskButton assistants={assistants} chosen={chosenAssistant(assistants)} disabled={busy || photos.adding} onAsk={askIn} />
        </div>
        {asking ? <AskPanel assistant={asking} text={request} photos={photos.ids.length > 0} onClose={() => setAsking(undefined)}
            onCopied={() => setSlip({ name: asking.name, at: new Date().toISOString(), text: request, wish: { brief: brief.trim(), kind, shape, targetSec, language, photos: photos.ids } })} /> : null}
        {slip ? <SlipNote slip={slip} disabled={busy} onHere={() => makeHere(slip)} onRemove={() => setSlip(undefined)} /> : null}
        <div id={hint} className="fm-quiet fm-small">
            {known ? <p>{t("cloud.box.cost", { credits: credits(known.usual.writing) })}</p> : null}
            {enough >= 1 ? <p>{t("cloud.box.enough", { count: enough, credits: credits(balance!.available) })}</p> : null}
        </div>
        <div className="fm-row" style={{ gap: "0 22px" }}>
            <Link to="/clipping" className="fm-link">{t("cloud.box.cutClips")}</Link>
            <button type="button" className="fm-link" disabled={busy} onClick={() => setPasting(true)}>{t("cloud.box.paste.link")}</button>
        </div>
    </section>;
}

/** The videos of the account, those that wait for an answer first. */
export function YourVideos({ videos }: { videos: VideoSummary[] }) {
    const { t } = useTranslation(["workbench"]);
    if (!videos.length) return null;
    const rows = asOne(videos), sorted = [...rows.filter(({ shown }) => needsAnswer(shown)), ...rows.filter(({ shown }) => !needsAnswer(shown))];
    return <section className="fm fm-create">
        <div><h2>{t("cloud.box.videos")}</h2><p className="fm-quiet fm-small">{t("cloud.box.account")}</p></div>
        <ul className="fm-list">{sorted.map(({ shown, all }) => <li key={shown.id}><Row video={shown} versions={all.length} /></li>)}</ul>
        <div><Link to="/projects" className="fm-link">{t("cloud.projects.all")}</Link></div>
    </section>;
}

function Row({ video, versions }: { video: VideoSummary; versions: number }) {
    const { t, i18n } = useTranslation(["workbench"]);
    const posted = video.marks.posted?.at(-1);
    const state = posted && video.status === "done" ? t("cloud.box.row.posted", { platform: PLATFORM_NAMES[posted.platform] }) : t(`cloud.box.row.${video.status}`);
    return <Link to={`/made/${encodeURIComponent(video.storyId)}`} className="fm-item">
        {video.coverUrl ? <img className="fm-thumb" src={video.coverUrl} alt="" loading="lazy" draggable={false} /> : <span className="fm-thumb" aria-hidden />}
        <span className="min-w-0 flex-1"><strong className="line-clamp-2">{video.title}</strong>
            <span className="fm-quiet fm-small">{[...(versions > 1 ? [t("cloud.projects.versions", { count: versions })] : []), ...(video.askedIn === undefined ? [] : [t("cloud.box.row.asked", { where: video.askedIn || t("cloud.video.yourAssistant") })]), formatRelativeTime(i18n.language, video.createdAt)].join(" · ")}</span></span>
        <span className={needsAnswer(video) ? "fm-mark" : "fm-small"}>{state}</span>
    </Link>;
}
