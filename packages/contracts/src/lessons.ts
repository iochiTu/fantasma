import { SUPPORTED_LOCALES, type Locale } from "@fantasmai/i18n";
import { z } from "zod";
import films from "./lesson-films.json";

/**
 * The first ten lessons (REDESIGN_PLAN.md, "Tutorials"): three drawn steps each, until a film of one is there. Texts are in `workbench:cloud.lessons.<id>`:
 * `title` and `steps.1` to `steps.3`, which take the names of buttons from the app's own texts. Films are data: lesson-films.json has, per lesson and language spoken,
 * `{url, poster, captions, lengthSec, chapters, filmedAt}`. The MP4 may be on any https host; its captions ship with the web app, as
 * `packages/workbench/public/lesson-films/<lesson>.<spoken>.<captions>.vtt`, in the spoken language and in English at least (tested).
 */
export const LESSON_IDS = ["first-video", "read-plan", "change-shot", "post", "connect-claude", "ask-and-watch", "chatgpt-writes", "connect-chatgpt", "long-video", "where-work-is"] as const;
export type LessonId = (typeof LESSON_IDS)[number];

/** Where a lesson is offered: one on each screen. */
export const LESSON_SCREENS = ["create", "video.plan", "video.done", "post", "assistants.claude", "assistants.connected", "assistants.chatgpt", "assistants.chatgpt-work", "clipping", "projects"] as const;
export type LessonScreen = (typeof LESSON_SCREENS)[number];

/** The drawings the web app has for steps. They hold no words. */
export const LESSON_PICTURES = ["box", "strip", "price", "player", "ring", "edit", "versions", "save", "copy", "upload", "form", "limit", "ask", "chat", "arrives", "paste", "connector", "moments", "captions", "places", "backup", "list"] as const;
export type LessonPicture = (typeof LESSON_PICTURES)[number];

export type LessonFilm = { url: string; poster: string; /** WebVTT files. */ captions: Partial<Record<Locale, string>>; lengthSec: number; /** Where each of the three steps begins. */ chapters: readonly [number, number, number]; filmedAt: string };
export type LessonStep = { picture: LessonPicture };
export type Lesson = {
    id: LessonId; screen: LessonScreen; steps: readonly [LessonStep, LessonStep, LessonStep];
    films: Partial<Record<Locale, LessonFilm>>;
    /** The page it is about, in the web app. */
    opens: string;
    /** Its text has a `sentence` that fills the box on Home. */
    sentence?: true;
    /** It is about work in this browser, so it is there with the user's own keys too. */
    local?: true;
};

const locale = z.enum(SUPPORTED_LOCALES), https = z.string().url().startsWith("https://");
const filmSchema = z.object({
    url: https, poster: https, captions: z.array(locale).min(1), lengthSec: z.number().positive().max(600),
    chapters: z.tuple([z.number().nonnegative(), z.number().nonnegative(), z.number().nonnegative()]), filmedAt: z.string().date(),
}).strict();
export const lessonFilmsSchema = z.record(z.enum(LESSON_IDS), z.record(locale, filmSchema));

/** The films of each lesson as the pages take them. */
export function filmsOf(data: unknown): Partial<Record<LessonId, Lesson["films"]>> {
    return Object.fromEntries(Object.entries(lessonFilmsSchema.parse(data)).map(([id, spoken]) => [id, Object.fromEntries(Object.entries(spoken!).map(([language, film]) => [language, {
        ...film!, captions: Object.fromEntries(film!.captions.map((captions) => [captions, `/lesson-films/${id}.${language}.${captions}.vtt`])),
    }]))]));
}
const FILMS = filmsOf(films);

const steps = (...pictures: [LessonPicture, LessonPicture, LessonPicture]) => pictures.map((picture) => ({ picture })) as unknown as Lesson["steps"];
const ALL: readonly Omit<Lesson, "films">[] = [
    { id: "first-video", screen: "create", steps: steps("box", "price", "player"), opens: "/", sentence: true },
    { id: "read-plan", screen: "video.plan", steps: steps("strip", "edit", "price"), opens: "/projects" },
    { id: "change-shot", screen: "video.done", steps: steps("ring", "price", "versions"), opens: "/projects" },
    { id: "post", screen: "post", steps: steps("save", "copy", "upload"), opens: "/projects" },
    { id: "connect-claude", screen: "assistants.claude", steps: steps("form", "limit", "ask"), opens: "/assistants?connect=claude" },
    { id: "ask-and-watch", screen: "assistants.connected", steps: steps("chat", "ask", "arrives"), opens: "/assistants" },
    { id: "chatgpt-writes", screen: "assistants.chatgpt", steps: steps("copy", "paste", "strip"), opens: "/?write=paste" },
    { id: "connect-chatgpt", screen: "assistants.chatgpt-work", steps: steps("connector", "limit", "ask"), opens: "/assistants?connect=chatgpt" },
    { id: "long-video", screen: "clipping", steps: steps("moments", "captions", "save"), opens: "/clipping", local: true },
    { id: "where-work-is", screen: "projects", steps: steps("list", "places", "backup"), opens: "/projects", local: true },
];

export const LESSONS: readonly Lesson[] = ALL.map((lesson) => ({ ...lesson, films: FILMS[lesson.id] ?? {} }));

export const lessonFor = (screen: LessonScreen): Lesson => LESSONS.find((lesson) => lesson.screen === screen)!;

/** The film for a reader: in their language, else the English one with captions in theirs, or in English. Nothing while there is none: the steps are shown. */
export function lessonFilm({ films }: Pick<Lesson, "films">, locale: Locale): { film: LessonFilm; captions?: string; captionsIn: Locale; own: boolean } | null {
    const own = films[locale], film = own ?? films.en;
    if (!film) return null;
    const captionsIn = film.captions[locale] ? locale : "en";
    return { film, captions: film.captions[captionsIn], captionsIn, own: Boolean(own) };
}
