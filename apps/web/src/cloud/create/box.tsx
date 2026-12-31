import { PRODUCTION_KINDS, STORY_LIMITS, languageName, type CreateVideo, type ProductionKind, type ApiKey, type VideosResponse } from "@fantasmai/contracts";
import { LOCALE_NAMES, SUPPORTED_LOCALES, formatList, formatNumber, isLocale } from "@fantasmai/i18n";
import { ArrowRight, ArrowUpLeft, Clapperboard, ClipboardPaste, Clock, Coins, Globe2, LayoutTemplate, Lightbulb, LoaderCircle, Monitor, Scissors, ShieldCheck, Smartphone, Square, Undo2, Video } from "lucide-react";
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

const EXAMPLES = {
    sell: ["/landing/candle-small.webp", "cloud.landing.hero.examples.candle"],
    explain: ["/studio/coast.webp", "cloud.box.sea"],
    story: ["/landing/cat-small.webp", "cloud.landing.hero.examples.cat"],
    tip: ["/landing/coffee-small.webp", "cloud.landing.hero.examples.coffee"],
} as const;

// Keep the unfinished idea on trips to Projects, examples or assistant setup. Never persist it across sessions.
type Idea = { brief: string; kind: ProductionKind };
let draft: (Idea & { shape: WishShape; targetSec: number; language: string; previous?: Idea }) | undefined;

/** The box on Create: one sentence becomes a plan with its price. Nothing but writing that plan costs credits here. `known`: what the server says, once it is there. */
export function CreateBox({ known, problem, onRetry, small, idea }: { known?: VideosResponse; problem?: Error; onRetry: () => void; /** For someone who has been here before. */ small?: boolean; /** Put into the box when it is picked. */ idea?: { text: string } }) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const navigate = useNavigate(), balance = useCredits(), hint = useId();
    const box = useRef<HTMLTextAreaElement>(null);
    // An idea typed before signing in waits here: pressing the button begins it.
    const [arrived] = useState(pendingIdea), [saved] = useState(draft);
    const [brief, setBrief] = useState(arrived || saved?.brief || "");
    const [previous, setPrevious] = useState<Idea | undefined>(arrived ? saved : saved?.previous);
    useEffect(() => { setPendingIdea(""); void refreshCredits(); }, []);
    const [kind, setKind] = useState<ProductionKind>(() => {
        const example = arrived && STARTERS.find((item) => t(EXAMPLES[item][1]) === arrived);
        return example ? STARTER_KINDS[example] : saved?.kind ?? "short";
    });
    const [shape, setShape] = useState<WishShape>(saved?.shape ?? "upright");
    const [targetSec, setTargetSec] = useState(saved?.targetSec ?? 30), [language, setLanguage] = useState(saved?.language ?? i18n.language);
    useEffect(() => { draft = brief.trim() ? { brief, kind, shape, targetSec, language, previous } : undefined; }, [brief, kind, shape, targetSec, language, previous]);
    const [busy, setBusy] = useState(false), [tooShort, setTooShort] = useState(false), [failure, setFailure] = useState<{ text: string; credits?: boolean }>();
    const [params, setParams] = useSearchParams(), writing = params.get("write"), pasting = writing === "paste", setWriting = (how?: "paste" | "like") => setParams(how ? { write: how } : {}, { replace: true });
    const formats = useFormats(known, params.get("format") ?? ""), [ideas, setIdeas] = useState<string[]>(), [thinking, setThinking] = useState(false);
    const photos = usePhotos(), assistants = useUsableAssistants(), [asking, setAsking] = useState<ApiKey>(), [slip, setSlip] = useSlip(known?.videos);
    // Agreed to for words, photos are asked about once more.
    const sentTo = known ? [...known.companies, ...(photos.list.length ? ["photos"] : [])] : [], consent = Boolean(known && needsConsent(sentTo));
    const credits = (count: number) => t("common:credits.amount", { count });
    const fills = (starter: Starter) => t(`cloud.box.fill.${starter}`);
    const enough = known && balance ? enoughFor(balance.available, known.usual) : 0;
    const invalid = tooShort && saysTooLittle(brief, STARTERS.map(fills));
    const Shape = { upright: Smartphone, wide: Monitor, square: Square }[shape];

    const put = (text: string) => {
        if (draft && draft.brief !== text) setPrevious(draft.previous ?? { brief: draft.brief, kind: draft.kind });
        setBrief(text);
        setTooShort(false);
        setFailure(undefined);
        requestAnimationFrame(() => { box.current?.focus(); box.current?.scrollIntoView({ block: "center" }); });
    };
    useEffect(() => { if (idea) put(idea.text); }, [idea]);
    const begin = (starter: Starter) => {
        if (!formats.chosen) setKind(STARTER_KINDS[starter]);
        put(t(EXAMPLES[starter][1]));
    };
    const write = () => {
        if (saysTooLittle(brief, STARTERS.map(fills))) { setTooShort(true); box.current?.focus(); return; }
        if (formats.missing.length) {
            setTooShort(true);
            requestAnimationFrame(() => box.current?.closest("section")?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')?.focus());
            return;
        }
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
            draft = undefined;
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
            <label><Clapperboard aria-hidden /><select aria-label={t("cloud.box.kind.label")} value={kind} disabled={busy} onChange={({ target }) => setKind(target.value as ProductionKind)}>{PRODUCTION_KINDS.map((item) => <option key={item} value={item}>{t(`cloud.box.kind.${item}`)}</option>)}</select></label>
            <label><Shape aria-hidden /><select aria-label={t("cloud.box.shape.label")} value={shape} disabled={busy} onChange={({ target }) => setShape(target.value as WishShape)}>{(Object.keys(WISH_SHAPES) as WishShape[]).map((item) => <option key={item} value={item}>{t(`cloud.box.shape.${item}`)}</option>)}</select></label>
            <label><Clock aria-hidden /><select aria-label={t("cloud.box.length")} value={targetSec} disabled={busy} onChange={({ target }) => setTargetSec(Number(target.value))}>{WISH_LENGTHS.map((item) => <option key={item} value={item}>{seconds(item)}</option>)}</select></label>
        </>}
        <label><Globe2 aria-hidden /><select aria-label={t("cloud.box.language")} value={language} disabled={busy} onChange={({ target }) => setLanguage(target.value)}>
            {SUPPORTED_LOCALES.map((item) => <option key={item} value={item}>{LOCALE_NAMES[item]}</option>)}
            {isLocale(language) ? null : <option value={language}>{languageName(language)}</option>}
        </select></label>
    </div>;
    const notes = <>
        {photos.list.length ? <p>{t("cloud.video.fromPhotos")}</p> : null}
        {photos.problem ? <p role="alert" className="fm-bad">{photos.problem}</p> : null}
        {consent ? <div id={`${hint}-consent`} className="fm-small fm-quiet flex items-start gap-2.5">
            <ShieldCheck aria-hidden className="mt-0.5 size-5 shrink-0" />
            <p>{t("cloud.box.consent", { companies: formatList(i18n.language, known!.companies) })} <a href={legalUrl("privacy", i18n.language)} target="_blank" rel="noreferrer" className="whitespace-nowrap text-[var(--fm-link)] underline">{t("cloud.box.privacy")}</a></p>
        </div> : null}
        {failure ? <div role="alert" className="fm-row"><p className="fm-bad">{failure.text}</p>{failure.credits ? <button type="button" className="fm-b" onClick={() => openBuyCredits()}>{t("cloud.video.addCreditsAny")}</button> : null}</div> : null}
        {!known && problem ? <div role="alert" className="fm-row"><p className="fm-bad">{problem.message}</p><button type="button" className="fm-b" onClick={onRetry}>{t("cloud.video.tryAgain")}</button></div> : null}
    </>;
    if (pasting) return <PasteScript about={brief} onAbout={setBrief} seconds={targetSec} language={language} picks={picks} notes={notes} busy={busy || photos.adding} ready={Boolean(known)} agree={consent}
        writing={known ? credits(known.usual.writing) : undefined} onSend={(said) => void send(said)} onBack={() => setWriting()} />;
    if (writing === "like" && known?.like) return <LikeThis price={credits(known.usual.words)} agree={consent ? t("cloud.box.consent", { companies: formatList(i18n.language, known.companies) }) : undefined} onAgree={() => agreeTo(known.companies)}
        onMade={(format) => { formats.add(format); setWriting(); }} onBack={() => setWriting()} />;

    return <section className="fm fm-create" aria-labelledby={`${hint}-title`}>
        <div className="fm-title"><h1 id={`${hint}-title`}>{t("cloud.box.title")}</h1><LessonSlot screen="create" onUse={put} /></div>
        {arrived && brief === arrived ? <p className="fm-quiet fm-small">{t("cloud.box.arrived")}</p> : null}
        <div className="fm-box">
            <textarea ref={box} rows={small ? 2 : 3} data-small={small || undefined} autoFocus={!small} maxLength={STORY_LIMITS.ideaChars} value={brief} disabled={busy} placeholder={t("cloud.box.placeholder")} aria-labelledby={`${hint}-title`} aria-describedby={invalid ? `${hint}-error` : hint} aria-invalid={invalid || undefined}
                onChange={({ target }) => { setBrief(target.value); setTooShort(false); setPrevious(undefined); }}
                onKeyDown={(event) => {
                    if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing || consent) return;
                    event.preventDefault();
                    write();
                }} />
            {invalid ? <p id={`${hint}-error`} role="alert" className="fm-bad fm-small px-4 pb-2">{t("cloud.box.tooShort")}</p> : null}
            {previous ? <button type="button" className="fm-link fm-small mx-4 gap-2" disabled={busy} onClick={() => { setKind(previous.kind); put(previous.brief); setPrevious(undefined); }}><Undo2 aria-hidden className="size-4" />{t("cloud.landing.hero.restore")}</button> : null}
            {picks}
        </div>
        <FormatInputs formats={formats} disabled={busy} asked={tooShort} />
        {known ? <div className="flex items-start gap-2.5 fm-small" id={hint}>
            <Coins aria-hidden className="mt-0.5 size-5 shrink-0" />
            <div><p className="font-semibold">{t("cloud.box.cost", { credits: credits(known.usual.writing) })}</p>
                {enough >= 1 ? <p className="fm-quiet">{t("cloud.box.enough", { count: enough, credits: credits(balance!.available) })}</p> : null}
            </div>
        </div> : null}
        {notes}
        <div className="fm-row">
            <button type="button" className="fm-b" data-main aria-describedby={consent ? `${hint} ${hint}-consent` : hint} disabled={busy || !known || photos.adding} onClick={write}>
                {t(busy ? "cloud.box.starting" : consent ? "cloud.box.agreeWrite" : "cloud.box.write")}
                {busy ? <LoaderCircle className="size-5 animate-spin" aria-hidden /> : <ArrowRight className="size-5" aria-hidden />}
            </button>
            <AskButton assistants={assistants} chosen={chosenAssistant(assistants)} disabled={busy || photos.adding} onAsk={askIn} />
        </div>
        {asking ? <AskPanel assistant={asking} text={request} photos={photos.ids.length > 0} onClose={() => setAsking(undefined)}
            onCopied={() => setSlip({ name: asking.name, at: new Date().toISOString(), text: request, wish: { brief: brief.trim(), kind, shape, targetSec, language, photos: photos.ids } })} /> : null}
        {slip ? <SlipNote slip={slip} disabled={busy} onHere={() => makeHere(slip)} onRemove={() => setSlip(undefined)} /> : null}
        <div className="mt-3 grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-x-4">
                <h2>{t("cloud.landing.hero.examplesLabel")}</h2>
                {known ? <button type="button" className="fm-link fm-small gap-2 text-left" aria-describedby={consent ? `${hint}-consent` : undefined} disabled={busy || thinking} onClick={() => void think()}>
                    <Lightbulb className="size-4 shrink-0" aria-hidden />{thinking ? t("cloud.ideas.thinking") : t(consent ? "cloud.ideas.agree" : "cloud.ideas.ask", { credits: credits(known.usual.words) })}
                </button> : null}
            </div>
            {ideas ? <ul className="fm-list" aria-live="polite">{ideas.map((text) => <li key={text}><button type="button" className="fm-line-b" disabled={busy} onClick={() => put(text)}><span>{text}</span><span className="fm-use">{t("cloud.today.use")}</span></button></li>)}</ul> : null}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {STARTERS.map((starter) => <button key={starter} type="button" className="fm-starter" data-small={small || undefined} title={t(EXAMPLES[starter][1])} disabled={busy} onClick={() => begin(starter)}>
                    <img src={EXAMPLES[starter][0]} alt="" />
                    <span>{t(`cloud.box.start.${starter}`)}<ArrowUpLeft aria-hidden className="size-4 shrink-0" /></span>
                </button>)}
            </div>
        </div>
        <div className="fm-shortcuts">
            <Link to="/recipes" className="fm-link"><LayoutTemplate aria-hidden />{t("cloud.box.examples")}</Link>
            <Link to="/clipping" className="fm-link"><Scissors aria-hidden />{t("cloud.box.cutClips")}</Link>
            <button type="button" className="fm-link" disabled={busy} onClick={() => setWriting("paste")}><ClipboardPaste aria-hidden />{t("cloud.box.paste.link")}</button>
            {known?.like ? <button type="button" className="fm-link" disabled={busy} onClick={() => setWriting("like")}><Video aria-hidden />{t("cloud.formats.link")}</button> : null}
        </div>
    </section>;
}
