import { LESSONS, type LessonId } from "@fantasmai/contracts";
import { formatDuration } from "@fantasmai/i18n";
import { VersionReleaseModal } from "@workbench/components/layout/version-release-modal";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isOwnKeyMode } from "../mode";
import "../video/fm.css";
import { LessonBody, filmFor } from "./lesson";
import { LessonDrawing } from "./pictures";

/** The tutorial (apps/docs), once it has an address. */
const GUIDE = import.meta.env.VITE_DOCS_URL as string | undefined;
const TOPICS = ["all", "videos", "assistants", "files"] as const;

/** Learn (REDESIGN_PLAN.md): the first ten lessons, then the full guide and what is new. */
export function LearnRoute() {
    const { t, i18n } = useTranslation(["workbench"]);
    const [open, setOpen] = useState<LessonId>(), [topic, setTopic] = useState<typeof TOPICS[number]>("all");
    const active = useRef<HTMLButtonElement>(null);
    const ownKey = isOwnKeyMode();
    const lessons = LESSONS.filter(({ local, screen }) => {
        if (ownKey) return local;
        const group = local ? "files" : screen.startsWith("assistants.") ? "assistants" : "videos";
        return topic === "all" || topic === group;
    });
    useLayoutEffect(() => { if (open) active.current?.closest("li")?.scrollIntoView({ block: "nearest" }); }, [open]);
    return <div className="h-full overflow-y-auto"><div className="fm fm-page"><div>
        <header className="flex items-center justify-between gap-3">
            <div className="fm-stack"><h1>{t("cloud.learn.title")}</h1><p className="fm-quiet max-w-xl">{t("cloud.learn.intro")}</p></div>
            <img src="/studio/storybook.webp" alt="" className="w-20 shrink-0 sm:w-32" />
        </header>
        {!ownKey && <div role="group" aria-label={t("cloud.learn.topics")} className="fm-row fm-filters">
            {TOPICS.map((key) => <button key={key} type="button" className="fm-chip" aria-pressed={topic === key}
                onClick={() => { if (topic !== key) { setOpen(undefined); setTopic(key); } }}>{t(`cloud.learn.filters.${key}`)}</button>)}
        </div>}
        <ol className="fm-list">{lessons.map((lesson, index) => {
            const film = filmFor(lesson, i18n.language), shown = open === lesson.id;
            return <li key={lesson.id} className="fm-stack scroll-my-3 py-3" onKeyDown={(event) => {
                if (shown && event.key === "Escape" && !document.fullscreenElement) { active.current?.focus(); setOpen(undefined); }
            }}>
                <h2><button ref={shown ? active : null} type="button" className="fm-lesson-row" aria-expanded={shown} onClick={() => setOpen(shown ? undefined : lesson.id)}>
                    <span className="fm-quiet fm-small font-medium tabular-nums">{index + 1}</span>
                    <span className="min-w-0 flex-1 text-balance">{t(`cloud.lessons.${lesson.id}.title`)}{film ? <span className="fm-quiet fm-small font-normal"> {formatDuration(film.film.lengthSec)}</span> : null}</span>
                    {shown ? null : <span className="fm-lesson-strip" aria-hidden>{lesson.steps.map(({ picture }) => <LessonDrawing key={picture} picture={picture} />)}</span>}
                    <ChevronDown aria-hidden className={`size-5 shrink-0 ${shown ? "rotate-180" : ""}`} />
                </button></h2>
                {shown ? <LessonBody lesson={lesson} /> : null}
            </li>;
        })}</ol>
        <div className="fm-row" style={{ gap: "0 28px" }}>
            {GUIDE ? <a className="fm-link inline-flex min-h-11 items-center gap-1" href={GUIDE} target="_blank" rel="noreferrer">{t("cloud.learn.guide")}<ArrowUpRight aria-hidden className="size-4" /></a> : null}
            <span className="fm-row" style={{ gap: 10 }}>{t("cloud.learn.news")} <VersionReleaseModal className="fm-link" /></span>
        </div>
    </div></div></div>;
}
