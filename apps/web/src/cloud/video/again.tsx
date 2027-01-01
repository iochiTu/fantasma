import { MIN_BRIEF_CHARS, STORY_LIMITS, languageName, type Video } from "@fantasmai/contracts";
import { LOCALE_NAMES, SUPPORTED_LOCALES, isLocale } from "@fantasmai/i18n";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { sendOnce } from "../create/wish";
import { lookAtVideos, useVideos, videosApi } from "./api";
import { CoverForm } from "./cover";
import type { Credits, Part } from "./parts";
import { coverShots, languagesLeft } from "./state";

type What = "next" | "language" | "cover";

/** What a finished video is good for besides posting it: the next episode, the same one in another language, a cover for it, and its format for others. */
export function Again({ video, busy, act, credits }: Part & { credits: Credits }) {
    const { t } = useTranslation(["workbench"]);
    const navigate = useNavigate(), known = useVideos(true).data, [open, setOpen] = useState<What>();
    const [about, setAbout] = useState(""), languages = languagesLeft(video, SUPPORTED_LOCALES), [language, setLanguage] = useState<string>(languages[0] ?? "");
    const [kept, setKept] = useState<{ id: string; title?: string }>();
    const format = kept ?? (video.keptAs ? { id: video.keptAs } : undefined);
    const price = known ? credits(known.usual.words) : "", go = (to: Video) => navigate(`/made/${encodeURIComponent(to.storyId)}`);
    const next = () => act(async () => { const wish = { brief: about.trim(), after: video.storyId }; go(await sendOnce(wish, (key) => videosApi.create(wish, key))); });
    const translate = () => act(async () => { go(await sendOnce({ translate: video.id, language }, (key) => videosApi.translate(video.id, language, key))); });
    const keep = () => act(async () => { setKept((await videosApi.keepFormat(video.id)).format); lookAtVideos(); });
    const toggle = (what: What) => <button type="button" className="fm-b" aria-expanded={open === what} disabled={busy} onClick={() => setOpen(open === what ? undefined : what)}>{t(`cloud.again.${what}`)}</button>;
    return <section className="fm-stack">
        <h2>{t("cloud.again.title")}</h2>
        <div className="fm-row">
            {toggle("next")}
            {languages.length && video.shots.some(({ line }) => line) ? toggle("language") : null}
            {known?.covers && coverShots(video).length ? toggle("cover") : null}
            {format ? null : <button type="button" className="fm-b" disabled={busy || !known} onClick={() => void keep()}>{t("cloud.again.keep", { credits: price })}</button>}
        </div>
        {format ? <p role="status">{format.title ? t("cloud.again.kept", { title: format.title }) : t("cloud.again.keptBefore")} <Link to={`/?format=${encodeURIComponent(format.id)}`} className="fm-link">{t("cloud.again.use")}</Link></p> : null}
        {open === "next" ? <form className="fm-panel" onSubmit={(event) => { event.preventDefault(); void next(); }}>
            <label className="fm-label">{t("cloud.again.new")}
                <textarea autoFocus className="fm-field" rows={2} maxLength={STORY_LIMITS.ideaChars} value={about} placeholder={t("cloud.again.newExample")} onChange={({ target }) => setAbout(target.value)} />
            </label>
            <p className="fm-quiet fm-small">{t("cloud.again.nextNote")}</p>
            <div className="fm-row"><button type="submit" className="fm-b" data-main disabled={busy || !known || about.trim().length < MIN_BRIEF_CHARS}>{t("cloud.again.write", { credits: known ? credits(known.usual.writing) : "" })}</button></div>
        </form> : null}
        {open === "cover" ? <CoverForm video={video} busy={busy} act={act} /> : null}
        {open === "language" ? <form className="fm-panel" onSubmit={(event) => { event.preventDefault(); void translate(); }}>
            <label className="fm-label">{t("cloud.again.which")}
                <select className="fm-pick" value={language} onChange={({ target }) => setLanguage(target.value)}>{languages.map((item) => <option key={item} value={item} lang={item}>{isLocale(item) ? LOCALE_NAMES[item] : languageName(item)}</option>)}</select>
            </label>
            <p className="fm-quiet fm-small">{t("cloud.again.languageNote")}</p>
            <div className="fm-row"><button type="submit" className="fm-b" data-main disabled={busy || !known || !language}>{t("cloud.again.translate", { credits: price })}</button></div>
        </form> : null}
    </section>;
}
