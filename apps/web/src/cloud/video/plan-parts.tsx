import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useVideos, videosApi } from "./api";
import type { Credits, Part } from "./parts";

/** A plan that says much the same as a video the user has: platforms may not pay for those. It is theirs to keep. */
export function Alike({ video, busy, act, credits }: Part & { credits: Credits }) {
    const { t } = useTranslation(["workbench", "common"]);
    const known = useVideos(true).data, [note, setNote] = useState<string>();
    if (!video.like) return null;
    return <section className="fm-panel" aria-label={t("cloud.alike.title")}>
        <p>{t("cloud.alike.text", { title: video.like.title || t("common:card.untitled") })} <Link to={`/made/${encodeURIComponent(video.like.storyId)}`} className="fm-link">{t("cloud.alike.look")}</Link></p>
        {note === undefined ? <div className="fm-row">
            <button type="button" className="fm-b" disabled={busy} onClick={() => setNote("")}>{t("cloud.alike.different")}</button>
            <button type="button" className="fm-b" data-plain disabled={busy} onClick={() => void act(() => videosApi.update(video.id, { marks: { ...video.marks, alikeOk: true } }))}>{t("cloud.video.keep")}</button>
        </div> : <form className="fm-stack" onSubmit={(event) => { event.preventDefault(); void act(() => videosApi.rewrite(video.id, note.trim())); }}>
            <label className="fm-label">{t("cloud.again.new")}
                <textarea autoFocus className="fm-field" rows={2} maxLength={500} value={note} placeholder={t("cloud.again.newExample")} onChange={({ target }) => setNote(target.value)} />
            </label>
            <div className="fm-row">
                <button type="submit" className="fm-b" data-main disabled={busy || !known || note.trim().length < 3}>{t("cloud.alike.write", { credits: known ? credits(known.usual.writing) : "" })}</button>
                <button type="button" className="fm-b" data-plain onClick={() => setNote(undefined)}>{t("common:actions.cancel")}</button>
            </div>
        </form>}
    </section>;
}

/** "Which beginning?": the script's own first, then the others. Choosing one is free. */
export function Openings({ video, busy, act, credits }: Part & { credits: Credits }) {
    const { t } = useTranslation(["workbench"]);
    const known = useVideos(true).data, { openings } = video;
    if (openings) return <fieldset className="fm-stack">
        <legend className="mb-3 text-xl font-bold">{t("cloud.openings.which")}</legend>
        <div className="fm-options">{openings.list.map(({ line, shows }, index) => <label key={index}>
            <input type="radio" name="opening" checked={openings.chosen === index + 1} disabled={busy} onChange={() => void act(() => videosApi.update(video.id, { opening: index + 1 }))} />
            <span>{line ?? shows}{line && shows ? <span className="fm-quiet fm-small block">{shows}</span> : null}</span>
        </label>)}</div>
    </fieldset>;
    return video.canOpen && known ? <div><button type="button" className="fm-link" disabled={busy} onClick={() => void act(() => videosApi.openings(video.id))}>{t("cloud.openings.write", { credits: credits(known.usual.words) })}</button></div> : null;
}

/** Whose look is on the video: the usual one is on every plan, until the user takes it off or puts another on. */
export function LookLine({ video, busy, act }: Part) {
    const { t } = useTranslation(["workbench"]);
    const looks = useVideos(true).data?.looks ?? [];
    const wear = (look: string | null) => void act(() => videosApi.update(video.id, { look }));
    if (looks.length > 1) return <label className="fm-row"><span>{t("cloud.looks.on")}</span>
        <select className="fm-pick" value={video.lookId ?? ""} disabled={busy} onChange={({ target }) => wear(target.value || null)}>
            {looks.map(({ id, name }) => <option key={id} value={id}>{name || t("cloud.looks.unnamed")}</option>)}<option value="">{t("cloud.looks.none")}</option>
        </select></label>;
    if (video.look) return <p>{t("cloud.video.look", { handle: video.look })} {video.lookId ? <button type="button" className="fm-link" disabled={busy} onClick={() => wear(null)}>{t("cloud.looks.without")}</button> : null}</p>;
    return looks[0] ? <div><button type="button" className="fm-link" disabled={busy} onClick={() => wear(looks[0]!.id)}>{t("cloud.looks.put")}</button></div> : null;
}
