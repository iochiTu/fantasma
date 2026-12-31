import { LESSONS, type LessonId } from "@fantasmai/contracts";
import { formatDuration } from "@fantasmai/i18n";
import { VersionReleaseModal } from "@workbench/components/layout/version-release-modal";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { isOwnKeyMode } from "../mode";
import "../video/fm.css";
import { LessonBody, filmFor } from "./lesson";
import { LessonDrawing } from "./pictures";

/** The tutorial (apps/docs), once it has an address. */
const GUIDE = import.meta.env.VITE_DOCS_URL as string | undefined;

/** Learn (REDESIGN_PLAN.md): the first ten lessons, then the full guide and what is new. */
export function LearnRoute() {
    const { t, i18n } = useTranslation(["workbench"]);
    const [open, setOpen] = useState<LessonId>(), lessons = LESSONS.filter(({ local }) => local || !isOwnKeyMode());
    return <div className="h-full overflow-y-auto"><div className="fm fm-page"><div>
        <header className="fm-stack"><h1>{t("cloud.learn.title")}</h1><p>{t("cloud.learn.intro")}</p></header>
        <ol className="fm-list">{lessons.map((lesson, index) => {
            const film = filmFor(lesson, i18n.language), shown = open === lesson.id;
            return <li key={lesson.id} className="fm-stack py-4">
                <h2><button type="button" className="fm-lesson-row" aria-expanded={shown} onClick={() => setOpen(shown ? undefined : lesson.id)}>
                    <span className="flex-1">{index + 1}. {t(`cloud.lessons.${lesson.id}.title`)}{film ? <span className="fm-quiet fm-small font-normal"> {formatDuration(film.film.lengthSec)}</span> : null}</span>
                    {shown ? null : <span className="fm-lesson-strip" aria-hidden>{lesson.steps.map(({ picture }) => <LessonDrawing key={picture} picture={picture} />)}</span>}
                </button></h2>
                {shown ? <LessonBody lesson={lesson} /> : null}
            </li>;
        })}</ol>
        <div className="fm-row" style={{ gap: "0 28px" }}>
            {GUIDE ? <a className="fm-link" href={GUIDE} target="_blank" rel="noreferrer">{t("cloud.learn.guide")}</a> : null}
            <span className="fm-row" style={{ gap: 10 }}>{t("cloud.learn.news")} <VersionReleaseModal className="fm-link" /></span>
        </div>
    </div></div></div>;
}
