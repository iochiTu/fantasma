import { BRAND_LIMITS, COVER_THEMES, type CoverTheme } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { videosApi } from "./api";
import type { Part } from "./parts";
import { SaveCover } from "./post";
import { coverShots, coverStart } from "./state";
import { shapeOf } from "./strip";

/** A cover for the platform's list of videos: one of the video's pictures with large words, drawn by the server like an assistant's make_cover. Free. */
export function CoverForm({ video, busy, act }: Part) {
    const { t, i18n } = useTranslation(["workbench"]);
    const name = useId(), { cover } = video, shots = coverShots(video), shape = shapeOf(video.aspectRatio);
    const [start] = useState(() => coverStart(video)), [shotId, setShotId] = useState(start.shotId), [title, setTitle] = useState(start.title);
    const [badge, setBadge] = useState(() => video.episode ? t("cloud.video.episode", { number: formatNumber(i18n.language, video.episode) }) : "");
    const [theme, setTheme] = useState<CoverTheme>("viral");
    // A shot may be gone since the page was opened.
    const chosen = shots.find(({ id }) => id === shotId) ?? shots[0];
    const result = useRef<HTMLDivElement>(null), [made, setMade] = useState(0);
    const make = async () => { if (await act(() => videosApi.cover(video.id, { shotId: chosen!.id, title: title.trim(), badge: badge.trim() || undefined, theme }))) setMade((count) => count + 1); };
    // It stands above the form, whose button was pressed far below it.
    useEffect(() => { if (made) result.current?.scrollIntoView({ block: "nearest" }); }, [made]);
    return <div className="fm-panel">
        {cover ? <div ref={result} className="fm-cover scroll-my-4" data-shape={shape}>
            <img src={cover.url} width={cover.width} height={cover.height} alt={t("cloud.cover.alt", { title: cover.prompt ?? video.title })} />
            <div className="fm-stack">
                <p role="status">{t("cloud.cover.ready")}</p>
                <div><SaveCover cover={cover} title={video.title} main /></div>
            </div>
        </div> : null}
        <form className="fm-stack" style={{ gap: 16 }} onSubmit={(event) => { event.preventDefault(); void make(); }}>
            <fieldset>
                <legend className="mb-2 font-semibold">{t("cloud.cover.picture")}</legend>
                <div className="fm-covers" data-shape={shape}>{shots.map((shot) => <label key={shot.id}>
                    <input type="radio" name={`${name}-picture`} className="sr-only" checked={shot === chosen} disabled={busy} onChange={() => setShotId(shot.id)} aria-label={`${t("cloud.video.shot.number", { number: video.shots.indexOf(shot) + 1 })}: ${shot.shows}`} />
                    <img src={shot.picture.thumbnailUrl ?? shot.picture.url} alt="" draggable={false} />
                </label>)}</div>
            </fieldset>
            <label className="fm-label">{t("cloud.cover.words")}
                <input className="fm-field" maxLength={BRAND_LIMITS.coverTitleChars} value={title} onChange={({ target }) => setTitle(target.value)} aria-describedby={`${name}-hint`} />
            </label>
            <p id={`${name}-hint`} className="fm-quiet fm-small">{t("cloud.cover.wordsHint")}</p>
            <label className="fm-label">{t("cloud.cover.badge")}
                <input className="fm-field" maxLength={BRAND_LIMITS.coverLineChars} value={badge} placeholder={t("cloud.cover.badgeExample")} onChange={({ target }) => setBadge(target.value)} />
            </label>
            <fieldset>
                <legend className="mb-1 font-semibold">{t("cloud.cover.style")}</legend>
                <div className="fm-row">{COVER_THEMES.map((item) => <label key={item} className="fm-tick"><input type="radio" name={`${name}-theme`} checked={theme === item} disabled={busy} onChange={() => setTheme(item)} />{t(`cloud.cover.styles.${item}`)}</label>)}</div>
            </fieldset>
            <p className="fm-quiet fm-small">{video.look ? `${t("cloud.video.look", { handle: video.look })} ` : ""}{t("cloud.cover.kept")}</p>
            <div className="fm-row"><button type="submit" className="fm-b" data-main={cover ? undefined : true} disabled={busy || !chosen || !title.trim()}>{t(cover ? "cloud.cover.another" : "cloud.cover.make")}</button></div>
        </form>
    </div>;
}
