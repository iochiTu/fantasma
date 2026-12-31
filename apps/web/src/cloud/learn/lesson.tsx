import { lessonFilm, lessonFor, type Lesson, type LessonScreen } from "@fantasmai/contracts";
import { formatDuration, isLocale } from "@fantasmai/i18n";
import { ArrowRight, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { setPendingIdea } from "../landing/idea";
import "../video/fm.css";
import { LessonDrawing } from "./pictures";

/** One lesson: its film once there is one, and always its three drawn steps, which are then the film's chapters. Nothing plays by itself. */
export function LessonBody({ lesson, onUse, onGone }: { lesson: Lesson; /** Puts the lesson's sentence into the box on the page. */ onUse?: (sentence: string) => void; onGone?: () => void }) {
    const { t, i18n } = useTranslation(["workbench"]);
    const navigate = useNavigate(), player = useRef<HTMLVideoElement>(null), shown = filmFor(lesson, i18n.language);
    const destination = lesson.opens.startsWith("/assistants") ? t("cloud.agents.title") : lesson.opens === "/projects" ? t("cloud.projects.title")
        : lesson.opens === "/clipping" ? t("cloud.tools.names.clipping") : t("cloud.shell.create");
    const seek = (atSec: number) => { const video = player.current; if (video) { video.currentTime = atSec; void video.play().catch(() => undefined); } };
    const use = () => {
        const sentence = t("cloud.lessons.first-video.sentence");
        if (onUse) onUse(sentence); else { setPendingIdea(sentence); navigate("/"); }
        onGone?.();
    };
    return <div className="fm-stack" style={{ gap: 20 }}>
        {shown ? <div><video ref={player} className="fm-film-lesson" src={shown.film.url} poster={shown.film.poster} controls playsInline preload="none">
            {shown.captions ? <track kind="captions" src={shown.captions} srcLang={shown.captionsIn} default /> : null}
        </video>{shown.own ? null : <p className="fm-quiet fm-small">{t("cloud.learn.english")}</p>}</div> : null}
        <ol className="fm-lesson-steps">{lesson.steps.map(({ picture }, index) => {
            const number = index + 1 as 1 | 2 | 3, atSec = shown?.film.chapters[index];
            return <li key={number}>
                {atSec !== undefined ? <button type="button" aria-label={t("cloud.learn.step", { number })} onClick={() => seek(atSec)}><LessonDrawing picture={picture} /></button> : <LessonDrawing picture={picture} />}
                <p><strong>{number}.</strong> {t(`cloud.lessons.${lesson.id}.steps.${number}`)}</p>
            </li>;
        })}</ol>
        {lesson.sentence ? <div className="fm-stack"><blockquote className="fm-said">{t("cloud.lessons.first-video.sentence")}</blockquote><div className="fm-row"><button type="button" className="fm-b" data-main onClick={use}>{t("cloud.learn.use")}<ArrowRight aria-hidden className="size-4" /></button><span className="fm-small fm-quiet">{t("cloud.learn.editHint")}</span></div></div>
            : onUse || onGone ? null : <div><Link className="fm-b" to={lesson.opens}>{t("cloud.learn.go", { page: destination })}<ArrowRight aria-hidden className="size-4 shrink-0" /></Link></div>}
    </div>;
}

export const filmFor = (lesson: Lesson, language: string) => lessonFilm(lesson, isLocale(language) ? language : "en");

/** The quiet link at the end of a page's title line that opens the page's lesson. One on each screen. */
export function LessonSlot({ screen, onUse }: { screen: LessonScreen; onUse?: (sentence: string) => void }): ReactNode {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const [open, setOpen] = useState(false), lesson = lessonFor(screen), shown = filmFor(lesson, i18n.language);
    const picked = useRef<string | undefined>(undefined);
    return <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger asChild><button type="button" className="fm-lesson-link">{shown ? t("cloud.learn.watch", { length: formatDuration(shown.film.lengthSec) }) : t("cloud.learn.show", { count: lesson.steps.length })}</button></Dialog.Trigger>
        <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-[1000] bg-black/45" />
            <Dialog.Content aria-describedby={undefined} className="fm fm-lesson" onCloseAutoFocus={(event) => {
                if (!picked.current || !onUse) return;
                event.preventDefault();
                onUse(picked.current);
                picked.current = undefined;
            }}>
                <div className="flex items-start justify-between gap-4"><Dialog.Title asChild><h2>{t(`cloud.lessons.${lesson.id}.title`)}</h2></Dialog.Title>
                    <Dialog.Close aria-label={t("common:actions.close")} className="fm-more" style={{ margin: "-10px -10px 0 0" }}><X aria-hidden className="size-5" /></Dialog.Close></div>
                <LessonBody lesson={lesson} onUse={onUse && ((text) => { picked.current = text; })} onGone={() => setOpen(false)} />
            </Dialog.Content>
        </Dialog.Portal>
    </Dialog.Root>;
}
