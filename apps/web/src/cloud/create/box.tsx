import { PRODUCTION_KINDS, STORY_LIMITS, languageName, type CreateVideo, type ProductionKind, type ApiKey, type VideosResponse } from "@fantasmai/contracts";
import { LOCALE_NAMES, SUPPORTED_LOCALES, formatList, formatNumber, isLocale } from "@fantasmai/i18n";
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
import { videosApi } from "../video/api";
import "../video/fm.css";
import { enoughFor } from "../video/state";
import { FormatInputs, FormatPick, LikeThis, useFormats } from "./formats";
import { PasteScript } from "./paste";
import { PhotoRow, usePhotos } from "./photos";
import { STARTERS, STARTER_KINDS, WISH_LENGTHS, WISH_SHAPES, agreeTo, needsConsent, saysTooLittle, sendOnce, type Starter, type WishShape } from "./wish";

/** The box on Create: one sentence becomes a plan with its price. Nothing but writing that plan costs credits here. `known`: what the server says, once it is there. */
export function CreateBox({ known, problem, onRetry, small, idea }: { known?: VideosResponse; problem?: Error; onRetry: () => void; /** For someone who has been here before. */ small?: boolean; /** Put into the box when it is picked. */ idea?: { text: string } }) {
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
    const [params, setParams] = useSearchParams(), writing = params.get("write"), pasting = writing === "paste", setWriting = (how?: "paste" | "like") => setParams(how ? { write: how } : {}, { replace: true });
    const formats = useFormats(known, params.get("format") ?? ""), [ideas, setIdeas] = useState<string[]>(), [thinking, setThinking] = useState(false);
    const photos = usePhotos(), assistants = useUsableAssistants(), [asking, setAsking] = useState<ApiKey>(), [slip, setSlip] = useSlip(known?.videos);
    // Agreed to for words, photos are asked about once more.
    const sentTo = known ? [...known.companies, ...(photos.list.length ? ["photos"] : [])] : [], consent = Boolean(known && needsConsent(sentTo));
    const credits = (count: number) => t("common:credits.amount", { count });
    const fills = (starter: Starter) => t(`cloud.box.fill.${starter}`);
    const enough = known && balance ? enoughFor(balance.available, known.usual) : 0;

    const put = (text: string) => {
        setBrief(text);
        setTooShort(false);
        requestAnimationFrame(() => { box.current?.focus(); box.current?.scrollIntoView({ block: "center" }); });
    };
    useEffect(() => { if (idea) put(idea.text); }, [idea]);
    const begin = (starter: Starter) => {
        setKind(STARTER_KINDS[starter]);
        // What the user wrote themself isn't replaced.
        if (!brief.trim() || STARTERS.some((other) => fills(other).trim() === brief.trim())) setBrief(fills(starter));
        requestAnimationFrame(() => { const field = box.current; field?.focus(); field?.setSelectionRange(field.value.length, field.value.length); });
    };
    const write = () => {
        if (saysTooLittle(brief, STARTERS.map(fills))) { setTooShort(true); box.current?.focus(); return; }
        if (formats.missing.length) return setTooShort(true);
        void send({ brief: brief.trim() });
    };
    const think = async () => {
        if (thinking || !known) return;
        setThinking(true);
        setFailure(undefined);
        agreeTo(known.companies);
        try {
            const own = !saysTooLittle(brief, STARTERS.map(fills));
            setIdeas((await videosApi.ideas({ ...(own ? { about: brief.trim() } : {}), kind, language })).ideas);
        } catch (error) { fail(error); } finally { setThinking(false); void refreshCredits(); }
    };
    const fail = (error: unknown) => setFailure({ text: error instanceof Error && error.message ? error.message : t("errors:INTERNAL"), credits: error instanceof CloudApiError && error.code === "INSUFFICIENT_CREDITS" });
    const send = async (said: Pick<CreateVideo, "brief" | "script">) => {
        // A format brings its own length, shape and kind; a pasted script is used as it is.
        const set = formats.chosen && !said.script ? formats.sent : { kind, targetSec, aspectRatio: WISH_SHAPES[shape] };
        await make({ ...said, ...set, language, ...(photos.ids.length ? { photos: photos.ids } : {}) });
    };
    const make = async (wish: CreateVideo) => {
        if (busy || !known || photos.adding) return;
        setBusy(true);
        setFailure(undefined);
        agreeTo(sentTo);
        try {
            const video = await sendOnce(wish, (key) => videosApi.create(wish, key));
            navigate(`/made/${encodeURIComponent(video.storyId)}`);
        } catch (error) {
            fail(error);
            setBusy(false);
        }
    };
    const seconds = (value: number) => formatNumber(i18n.language, value, { style: "unit", unit: "second", unitDisplay: "long" });
    // The user's own words with what is chosen beside them, as a sentence an assistant understands.
    const request = [
        t("cloud.askIn.text", { about: brief.trim() }), formats.chosen ? t("cloud.askIn.format", { title: formats.chosen.title, language: languageName(language) }) : t("cloud.askIn.settings", { kind: t(`cloud.box.kind.${kind}`), shape: t(`cloud.box.shape.${shape}`), length: seconds(targetSec), language: languageName(language) }),
        ...Object.entries(formats.sent.format?.inputs ?? {}).map(([name, value]) => `${name}: ${value}`),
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
        if (consent || !known || formats.chosen) return void box.current?.focus();
        void make({ brief: wish.brief, kind: wish.kind as ProductionKind, targetSec: wish.targetSec, language: wish.language, aspectRatio: WISH_SHAPES[wish.shape], ...(wish.photos.length ? { photos: wish.photos } : {}) });
    };
    const picks = <div className="fm-picks">
        {known?.photos ? <PhotoRow photos={photos} disabled={busy} /> : null}
        {pasting ? null : <FormatPick formats={formats} disabled={busy} />}
        {formats.chosen && !pasting ? null : <>
        <select aria-label={t("cloud.box.kind.label")} value={kind} disabled={busy} onChange={({ target }) => setKind(target.value as ProductionKind)}>{PRODUCTION_KINDS.map((item) => <option key={item} value={item}>{t(`cloud.box.kind.${item}`)}</option>)}</select>
        <select aria-label={t("cloud.box.shape.label")} value={shape} disabled={busy} onChange={({ target }) => setShape(target.value as WishShape)}>{(Object.keys(WISH_SHAPES) as WishShape[]).map((item) => <option key={item} value={item}>{t(`cloud.box.shape.${item}`)}</option>)}</select>
        <select aria-label={t("cloud.box.length")} value={targetSec} disabled={busy} onChange={({ target }) => setTargetSec(Number(target.value))}>{WISH_LENGTHS.map((item) => <option key={item} value={item}>{seconds(item)}</option>)}</select>
        </>}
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
        writing={known ? credits(known.usual.writing) : undefined} onSend={(said) => void send(said)} onBack={() => setWriting()} />;
    if (writing === "like" && known?.like) return <LikeThis price={credits(known.usual.words)} agree={consent ? t("cloud.box.consent", { companies: formatList(i18n.language, known.companies) }) : undefined} onAgree={() => agreeTo(known.companies)}
        onMade={(format) => { formats.add(format); setWriting(); }} onBack={() => setWriting()} />;

    return <section className="fm fm-create" aria-labelledby={`${hint}-title`}>
        <div className="fm-title"><h1 id={`${hint}-title`}>{t("cloud.box.title")}</h1><LessonSlot screen="create" onUse={put} /></div>
        {arrived ? <p>{t("cloud.box.arrived")}</p> : null}
        <div className="fm-box">
            <textarea ref={box} rows={small ? 2 : 3} data-small={small || undefined} autoFocus={!small} maxLength={STORY_LIMITS.ideaChars} value={brief} disabled={busy} placeholder={t("cloud.box.placeholder")} aria-labelledby={`${hint}-title`} aria-describedby={hint} aria-invalid={tooShort || undefined}
                onChange={({ target }) => { setBrief(target.value); setTooShort(false); }} onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !consent) write(); }} />
            {picks}
        </div>
        <div className="fm-row" style={{ gap: "0 22px" }}>{STARTERS.map((starter) => <button key={starter} type="button" className="fm-link" disabled={busy} onClick={() => begin(starter)}>{t(`cloud.box.start.${starter}`)}</button>)}
            {known ? <button type="button" className="fm-link" disabled={busy || thinking} onClick={() => void think()}>{thinking ? t("cloud.ideas.thinking") : t(consent ? "cloud.ideas.agree" : "cloud.ideas.ask", { credits: credits(known.usual.words) })}</button> : null}</div>
        {ideas ? <ul className="fm-list" aria-live="polite">{ideas.map((text) => <li key={text}><button type="button" className="fm-line-b" disabled={busy} onClick={() => put(text)}><span>{text}</span><span className="fm-use">{t("cloud.today.use")}</span></button></li>)}</ul> : null}
        <FormatInputs formats={formats} disabled={busy} asked={tooShort} />
        {tooShort && saysTooLittle(brief, STARTERS.map(fills)) ? <p role="alert"><strong>{t("cloud.box.tooShort")}</strong></p> : null}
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
            <Link to="/recipes" className="fm-link">{t("cloud.box.examples")}</Link>
            <Link to="/clipping" className="fm-link">{t("cloud.box.cutClips")}</Link>
            <button type="button" className="fm-link" disabled={busy} onClick={() => setWriting("paste")}>{t("cloud.box.paste.link")}</button>
            {known?.like ? <button type="button" className="fm-link" disabled={busy} onClick={() => setWriting("like")}>{t("cloud.formats.link")}</button> : null}
        </div>
    </section>;
}
