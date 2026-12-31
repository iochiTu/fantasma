import { BUILTIN_BGM_IDS, SPEECH_VOICES, VIDEO_CAPTIONS, VIDEO_LOOKS, type VideoLookName } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { ChevronDown, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { refreshCredits, useCredits } from "../credits";
import { bgmLabelKey } from "../shorts/components/builtin-audio-picker";
import { useVideos, videosApi } from "./api";
import { VOICE_KEYS } from "../shorts/components/voice-profiles";
import { useNameOf } from "../assistants/ask";
import { NotesForm, useNoteTaker } from "./notes";
import { AddCredits, type Act, type Credits, type Part } from "./parts";
import { changeRequest, lookOf, understoodAs, waysToChange, type ShotChange, type WholeChange } from "./state";
import { Strip } from "./strip";

/**
 * Changing a video by pointing at it (REDESIGN_PLAN.md): press shots, say what should be different, see the price. A finished video stays as it
 * is and the change becomes a version of its own; one that isn't finished is planned again itself. Nothing is made here.
 */
export function Changeable({ video, busy, act, onBroken }: Part & { onBroken: () => void }) {
    const { t } = useTranslation(["workbench", "common"]);
    const navigate = useNavigate(), look = lookOf(video), finished = look === "finished";
    const failed = video.shots.filter((shot) => shot.failed);
    const [open, setOpen] = useState(finished);
    const [picks, setPicks] = useState<ReadonlyMap<string, ShotChange>>(new Map()), [whole, setWhole] = useState<WholeChange>({});
    const taker = useNoteTaker(video), nameOf = useNameOf(), [noting, setNoting] = useState(false);
    // The same change sent again after a lost answer finds the version that is there.
    const sent = useRef<{ said: string; key: string }>(undefined);
    const put = (id: string, change?: ShotChange) => setPicks((now) => { const next = new Map(now); if (change) next.set(id, change); else next.delete(id); return next; });
    const fresh = (line = ""): ShotChange => ({ note: "", line });
    const close = () => { setPicks(new Map()); setWhole({}); setOpen(finished); };
    const request = changeRequest(video.shots, picks, whole), choosing = picks.size > 0 || Object.values(whole).some(Boolean);
    const none = video.shots.every(({ id }) => picks.get(id)?.how === "leave");
    /** What was pointed at, in words, to begin the notes with. */
    const pointed = () => [
        ...video.shots.flatMap(({ id, line }, index) => {
            const pick = picks.get(id), more = pick?.how === "picture" ? pick.note.trim() : pick?.how === "words" && pick.line.trim() !== (line ?? "").trim() ? pick.line.trim() : "";
            return pick ? [t("cloud.video.notes.shot", { number: index + 1, what: [...(pick.how ? [t(`cloud.video.change.how.${pick.how}`)] : []), ...(more ? [more] : [])].join(", ") })] : [];
        }),
        ...wholeWords(whole, t),
    ].join("\n");
    const ask = () => act(async () => {
        const said = JSON.stringify([video.id, request]);
        if (sent.current?.said !== said) sent.current = { said, key: crypto.randomUUID() };
        const now = await videosApi.change(video.id, request!, sent.current.key);
        if (now.id === video.id) { close(); return now; }
        navigate(`/made/${encodeURIComponent(now.storyId)}`);
    });
    const pick = (shot: Part["video"]["shots"][number]) => {
        const selected = picks.has(shot.id);
        put(shot.id, selected ? undefined : fresh(shot.line));
        if (!selected) requestAnimationFrame(() => {
            const panel = document.getElementById(`change-${shot.id}`);
            panel?.focus({ preventScroll: true });
            panel?.scrollIntoView({ block: "center" });
        });
    };
    return <div id="video-edits" tabIndex={-1} className="fm-stack scroll-mt-4" style={{ gap: 20 }}>
        {finished ? <div><h2>{t("cloud.video.change.title")}</h2><p className="fm-quiet">{t("cloud.video.change.guide")}</p></div> : open ? <p>{t("cloud.video.change.press")}</p> : null}
        <Strip video={video} onBroken={onBroken} todo={look === "plan"} picked={new Set(picks.keys())} onPick={open ? pick : undefined} />
        {open ? <>
            {video.shots.map((shot, index) => {
                const change = picks.get(shot.id);
                return change ? <ShotPanel key={shot.id} shot={shot} number={index + 1}
                    ways={waysToChange(shot, video.shots.length)} change={change} onChange={(next) => put(shot.id, next)}
                    onRemove={() => { put(shot.id); document.getElementById(`pick-${shot.id}`)?.focus(); }} /> : null;
            })}
            <Whole value={whole} onChange={setWhole} />
            <OwnWords video={video} busy={busy} act={act} onUnderstood={(now) => { setPicks(now.picks); setWhole(now.whole); }} />
            {choosing || !finished ? <div className="fm-row">
                {/* On the plan of a version its own button is the filled one until something is chosen. */}
                <button type="button" className="fm-b" data-main={request ? true : undefined} disabled={busy || !request || none} onClick={() => void ask()}>{t("cloud.video.change.price")}</button>
                <button type="button" className="fm-b" data-plain disabled={busy} onClick={close}>{t("common:actions.cancel")}</button>
                {none ? <span className="fm-quiet">{t("cloud.video.change.oneStays")}</span> : null}
            </div> : null}
            {!taker || video.marks.notes ? null : noting ? <NotesForm assistant={taker} start={pointed()} busy={busy} video={video} act={act} onClose={() => { setNoting(false); close(); }} />
                : <div><button type="button" className="fm-link" disabled={busy} onClick={() => setNoting(true)}>{t("cloud.video.notes.leave", { name: nameOf(taker) })}</button></div>}
        </> : <div><button type="button" className="fm-link" disabled={busy} onClick={() => { setOpen(true); if (look === "failed") setPicks(new Map(failed.map((shot) => [shot.id, { ...fresh(shot.line), how: "picture" as const }]))); }}>
            {t(look === "waiting" ? "cloud.video.change.aPicture" : look === "failed" && failed.length ? "cloud.video.change.failed" : look === "plan" ? "cloud.video.change.more" : "cloud.video.change.title")}
        </button></div>}
    </div>;
}

/** The change in the user's own words. What it was understood as is put where they would have pointed, for them to correct. */
function OwnWords({ video, busy, act, onUnderstood }: { video: Part["video"]; busy: boolean; act: Act; onUnderstood: (now: ReturnType<typeof understoodAs>) => void }) {
    const { t } = useTranslation(["workbench", "common"]);
    const known = useVideos(true).data, [text, setText] = useState(""), [answer, setAnswer] = useState<{ found: boolean; left?: string }>();
    const ask = () => act(async () => {
        const { change, left } = await videosApi.understand(video.id, text.trim());
        if (change) onUnderstood(understoodAs(change, video.shots));
        setAnswer({ found: Boolean(change), left });
    });
    return <form className="fm-stack" onSubmit={(event) => { event.preventDefault(); void ask(); }}>
        <label className="fm-label">{t("cloud.video.change.own.label")}
            <textarea className="fm-field" rows={2} maxLength={1000} value={text} disabled={busy} placeholder={t("cloud.video.change.own.example")} onChange={({ target }) => { setText(target.value); setAnswer(undefined); }} />
        </label>
        {answer ? <p role="status">{t(answer.found ? "cloud.video.change.own.found" : "cloud.video.change.own.nothing")}{answer.left ? ` ${t("cloud.video.change.own.left", { what: answer.left })}` : ""}</p>
            : text.trim().length > 2 ? <div><button type="submit" className="fm-b" disabled={busy || !known}>{t("cloud.video.change.own.ask", { credits: known ? t("common:credits.amount", { count: known.usual.words }) : "" })}</button></div> : null}
    </form>;
}

function ShotPanel({ shot, number, ways, change, onChange, onRemove }: { shot: Part["video"]["shots"][number]; onRemove: () => void; number: number; ways: ReturnType<typeof waysToChange>; change: ShotChange; onChange: (change: ShotChange) => void }) {
    const { t } = useTranslation(["workbench"]);
    const name = useId(), { id, picture, line } = shot;
    return <fieldset className="fm-panel scroll-my-4" id={`change-${id}`} tabIndex={-1}>
        <legend className="sr-only">{t("cloud.video.change.what", { number })}</legend>
        <div className="flex items-center justify-between gap-2">
            {picture && <img className="h-16 w-12 rounded object-cover" alt="" src={picture.thumbnailUrl ?? picture.url} />}
            <h2 className="mr-auto" aria-hidden>{t("cloud.video.change.what", { number })}</h2>
            <button type="button" className="fm-link fm-small gap-1" onClick={onRemove}><X className="size-4" aria-hidden />{t("cloud.video.change.unselect")}</button>
        </div>
        <div className="fm-options">{ways.map((how) => <label key={how}><input type="radio" name={name} checked={change.how === how} onChange={() => onChange({ ...change, how })} />{t(`cloud.video.change.how.${how}`)}</label>)}</div>
        {change.how === "picture" ? <label className="fm-label">{t("cloud.video.change.note")}
            <textarea className="fm-field" rows={2} maxLength={500} placeholder={t("cloud.video.change.noteExample")} value={change.note} onChange={({ target }) => onChange({ ...change, note: target.value })} />
        </label> : null}
        {change.how === "words" ? <label className="fm-label">{t("cloud.video.editLine", { number })}
            <textarea className="fm-field" rows={2} maxLength={1000} value={change.line} placeholder={line} onChange={({ target }) => onChange({ ...change, line: target.value })} />
        </label> : null}
    </fieldset>;
}

const LOOKS = Object.keys(VIDEO_LOOKS) as VideoLookName[];

type T = ReturnType<typeof useTranslation<["workbench", "common"]>>["t"];
const wholeWords = ({ voice, music, captions, look }: WholeChange, t: T): string[] => [
    ...(voice ? [`${t("cloud.video.change.voice.label")}: ${t(VOICE_KEYS[voice])}`] : []),
    ...(music ? [`${t("cloud.video.change.music.label")}: ${music === "none" ? t("cloud.video.change.music.none") : t(bgmLabelKey(music))}`] : []),
    ...(captions ? [`${t("cloud.video.change.captions.label")}: ${t(`cloud.video.change.captions.${captions}`)}`] : []),
    ...(look ? [`${t("cloud.video.change.look.label")}: ${t(`cloud.video.change.look.${look}`)}`] : []),
];

/** What holds for every shot. */
function Whole({ value, onChange }: { value: WholeChange; onChange: (value: WholeChange) => void }) {
    const { t } = useTranslation(["workbench"]);
    const pick = <K extends keyof WholeChange>(key: K, options: readonly (NonNullable<WholeChange[K]> & string)[], nameOf: (option: NonNullable<WholeChange[K]> & string) => string) => <label className="fm-label">{t(`cloud.video.change.${key as "voice" | "music" | "captions" | "look"}.label`)}
        <select className="fm-pick" value={value[key] ?? ""} onChange={({ target }) => onChange({ ...value, [key]: target.value || undefined })}>
            <option value="">{t("cloud.video.change.asIs")}</option>
            {options.map((option) => <option key={option} value={option}>{nameOf(option)}</option>)}
        </select>
    </label>;
    // What the user's own words were understood as is seen at once.
    return <details open={Object.values(value).some(Boolean) || undefined}>
        <summary className="justify-between gap-2">{t("cloud.video.change.whole")}<ChevronDown className="size-5 shrink-0" aria-hidden /></summary>
        <div className="fm-stack pb-4">
            <div className="fm-picking">
                {pick("voice", SPEECH_VOICES, (voice) => t(VOICE_KEYS[voice]))}
                {pick("music", ["none", ...BUILTIN_BGM_IDS], (music) => music === "none" ? t("cloud.video.change.music.none") : t(bgmLabelKey(music)))}
                {pick("captions", VIDEO_CAPTIONS, (captions) => t(`cloud.video.change.captions.${captions}`))}
                {pick("look", LOOKS, (look) => t(`cloud.video.change.look.${look}`))}
            </div>
            <p className="fm-quiet fm-small">{t("cloud.video.change.wholeNote")}</p>
        </div>
    </details>;
}

/** Another version of a finished video, planned and not made: what it changes, what that costs, and the way back. */
export function VersionPlan({ video, busy, act, credits }: Part & { credits: Credits }) {
    const { t, i18n } = useTranslation(["workbench"]);
    const navigate = useNavigate(), balance = useCredits(), { goOn } = video;
    useEffect(() => { void refreshCredits(); }, []);
    const changed = video.shots.filter(({ todo }) => todo?.length).length, missing = goOn && balance ? goOn.credits - balance.available : 0;
    const version = formatNumber(i18n.language, video.number), before = video.copies.filter(({ id, finished }) => id !== video.id && finished).at(-1) ?? video.copies.find(({ id }) => id !== video.id);
    return <section className="fm-stack" style={{ gap: 20 }}>
        <p><strong>{changed ? t("cloud.video.change.changes", { version, count: changed }) : t("cloud.video.change.together", { version })}</strong> {goOn ? t("cloud.video.change.most", { credits: credits(goOn.credits) }) : t("cloud.video.noPrice")}</p>
        {video.long ? <p>{t("cloud.video.longNote")}</p> : null}
        {video.kind === "ad" ? <p><strong>{t("cloud.video.adTrue")}</strong></p> : null}
        {goOn && balance ? <p className="fm-quiet">{t("cloud.video.money", { have: credits(balance.available), cost: credits(goOn.credits) })}</p> : null}
        <div className="fm-row">
            {!goOn ? null : missing > 0 ? <AddCredits missing={missing} credits={credits} /> : <button type="button" className="fm-b" data-main disabled={busy} onClick={() => void act(() => videosApi.start(video.id, { maxCredits: goOn.maxCredits }))}>
                {t("cloud.video.change.make", { version, credits: credits(goOn.credits) })}
            </button>}
            {/* While nothing of it is made or paid for, it goes without a second question. */}
            {video.agreed || video.spent ? null : <button type="button" className="fm-b" data-plain disabled={busy} onClick={() => void act(() => videosApi.remove(video.id)).then((done) => { if (done) navigate(before ? `/made/${encodeURIComponent(before.storyId)}` : "/", { replace: true }); })}>{t("cloud.video.change.notNow")}</button>}
        </div>
    </section>;
}
