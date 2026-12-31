import { SCRIPT_CHARS, STORY_LIMITS, languageName, type CreateVideo } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { copyText } from "../clipboard";
import { pastedScript, pastedWish } from "./wish";

/** Only the address: what the video is about never goes into a link. */
const CHATGPT = "https://chatgpt.com/";

/**
 * "Paste a script from another chat" (REDESIGN_PLAN.md): the user's own chat writes the words, for free, and they are used here as they are.
 * The request that is copied asks for a form this page reads; a script written any other way works as well, as long as its shots can be found.
 */
export function PasteScript({ about, onAbout, seconds, language, picks, notes, busy, ready, agree, writing, onSend, onBack }: {
    about: string; onAbout: (text: string) => void; seconds: number; language: string; picks: ReactNode; notes: ReactNode; busy: boolean; ready: boolean; agree: boolean;
    /** What having it written here costs, in words. */
    writing?: string; onSend: (said: Pick<CreateVideo, "brief" | "script">) => void; onBack: () => void;
}) {
    const { t, i18n } = useTranslation(["workbench"]);
    const [text, setText] = useState(""), [copied, setCopied] = useState(false), field = useRef<HTMLTextAreaElement>(null), title = useRef<HTMLHeadingElement>(null);
    // The link to it is below the box: the steps begin at the top.
    useEffect(() => { title.current?.focus({ preventScroll: true }); title.current?.scrollIntoView({ block: "center" }); }, []);
    const script = useMemo(() => pastedScript(text), [text]), given = text.trim().length > 0;
    const request = t("cloud.box.paste.request", { about: about.trim() || "…", language: languageName(language), seconds: formatNumber(i18n.language, seconds, { style: "unit", unit: "second", unitDisplay: "long" }) });
    return <section className="fm fm-create">
        <div><h2 ref={title} tabIndex={-1} className="fm-ask outline-none">{t("cloud.box.paste.title")}</h2><p className="fm-quiet">{t("cloud.box.paste.intro")}</p></div>
        <ol className="fm-steps" data-top>
            <li><label className="fm-label" style={{ flex: "1 1 260px" }}>{t("cloud.box.title")}
                <textarea className="fm-field" rows={2} maxLength={STORY_LIMITS.ideaChars} value={about} disabled={busy} placeholder={t("cloud.box.placeholder")} onChange={({ target }) => { onAbout(target.value); setCopied(false); }} />
            </label></li>
            <li><div className="fm-stack" style={{ flex: "1 1 260px" }}>
                {/* A link, so that the browser opens it whatever becomes of the copying. */}
                <div><a className="fm-b" href={CHATGPT} target="_blank" rel="noreferrer" aria-disabled={!about.trim() || undefined} onClick={(event) => { if (!about.trim()) return event.preventDefault(); void copyText(request).then(setCopied); }}>{t("cloud.box.paste.copy")}</a></div>
                <p className="fm-quiet fm-small" role="status">{t(copied ? "cloud.box.paste.copied" : "cloud.box.paste.anyChat")}</p>
            </div></li>
            <li><label className="fm-label" style={{ flex: "1 1 260px" }}>{t("cloud.box.paste.answer")}
                <textarea ref={field} className="fm-field" rows={8} maxLength={SCRIPT_CHARS} value={text} disabled={busy} onChange={({ target }) => setText(target.value)} />
            </label></li>
        </ol>
        {given && script.said ? <div className="fm-stack">
            <p role="status"><strong>{t("cloud.box.paste.found", { count: script.shots.length })}</strong></p>
            <ol className="fm-list" style={{ maxHeight: 320, overflowY: "auto" }} tabIndex={0} aria-label={t("cloud.video.shot.of")}>{script.shots.map((shot, index) => <li key={index} className="py-2"><strong>{index + 1}.</strong> {shot.line ?? ""} {shot.shows ? <span className="fm-quiet fm-small">{shot.shows}</span> : null}</li>)}</ol>
        </div> : null}
        {given ? <div className="fm-box">{picks}</div> : null}
        {notes}
        {script.tooMany ? <p role="alert"><strong>{t("cloud.box.paste.tooMany", { count: STORY_LIMITS.maxShotsPerScene })}</strong></p> : null}
        {given && !script.said ? <div className="fm-stack" role="alert">
            <p><strong>{t("cloud.box.paste.none")}</strong></p>
            <div className="fm-row">
                <button type="button" className="fm-b" onClick={() => field.current?.focus()}>{t("cloud.box.paste.byHand")}</button>
                {writing ? <button type="button" className="fm-b" disabled={busy || !ready || text.trim().length < 8} onClick={() => onSend({ brief: text.trim().slice(0, STORY_LIMITS.ideaChars) })}>{t("cloud.box.paste.writeIt", { credits: writing })}</button> : null}
            </div>
        </div> : null}
        <div className="fm-row">
            {given && !script.said ? null : <button type="button" className="fm-b" data-main disabled={busy || !ready || !given || script.tooMany} onClick={() => onSend(pastedWish(script, about, text))}>{t(busy ? "cloud.box.starting" : agree ? "cloud.box.paste.agreeMake" : "cloud.box.paste.make")}</button>}
            <button type="button" className="fm-b" data-plain disabled={busy} onClick={onBack}>{t("cloud.box.paste.back")}</button>
        </div>
        <p className="fm-quiet fm-small">{t("cloud.box.paste.free")}</p>
    </section>;
}
