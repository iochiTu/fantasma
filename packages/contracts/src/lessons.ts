import type { Locale } from "@fantasmai/i18n";

/**
 * The first ten lessons (REDESIGN_PLAN.md, "Tutorials"): three drawn steps each, until a film of one is there. Texts are in `workbench:cloud.lessons.<id>`:
 * `title` and `steps.1` to `steps.3`, which take the names of buttons from the app's own texts. To add a film: put it in `films`, one per language it is spoken in,
 * with captions in that language and in English; allow its address in the site's `media-src` (deploy/fly/web-security-headers.conf).
 */
export const LESSON_IDS = ["first-video", "read-plan", "change-shot", "post", "connect-claude", "ask-and-watch", "chatgpt-writes", "connect-chatgpt", "long-video", "where-work-is"] as const;
export type LessonId = (typeof LESSON_IDS)[number];

/** Where a lesson is offered: one on each screen. */
export const LESSON_SCREENS = ["create", "video.plan", "video.done", "post", "assistants.claude", "assistants.connected", "assistants.chatgpt", "assistants.chatgpt-work", "clipping", "projects"] as const;
export type LessonScreen = (typeof LESSON_SCREENS)[number];

/** The drawings the web app has for steps. They hold no words. */
export const LESSON_PICTURES = ["box", "strip", "price", "player", "ring", "edit", "versions", "save", "copy", "upload", "form", "limit", "ask", "chat", "arrives", "paste", "connector", "moments", "captions", "places", "backup", "list"] as const;
export type LessonPicture = (typeof LESSON_PICTURES)[number];

export type LessonFilm = { url: string; poster: string; /** WebVTT files. */ captions: Partial<Record<Locale, string>>; lengthSec: number; filmedAt: string };
export type LessonStep = { picture: LessonPicture; /** Where the film shows it. */ atSec?: number };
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

const steps = (...pictures: [LessonPicture, LessonPicture, LessonPicture]) => pictures.map((picture) => ({ picture })) as unknown as Lesson["steps"];
export const LESSONS: readonly Lesson[] = [
    { id: "first-video", screen: "create", steps: steps("box", "price", "player"), films: {}, opens: "/", sentence: true },
    { id: "read-plan", screen: "video.plan", steps: steps("strip", "edit", "price"), films: {}, opens: "/projects" },
    { id: "change-shot", screen: "video.done", steps: steps("ring", "price", "versions"), films: {}, opens: "/projects" },
    { id: "post", screen: "post", steps: steps("save", "copy", "upload"), films: {}, opens: "/projects" },
    { id: "connect-claude", screen: "assistants.claude", steps: steps("form", "limit", "ask"), films: {}, opens: "/assistants?connect=claude" },
    { id: "ask-and-watch", screen: "assistants.connected", steps: steps("chat", "ask", "arrives"), films: {}, opens: "/assistants" },
    { id: "chatgpt-writes", screen: "assistants.chatgpt", steps: steps("copy", "paste", "strip"), films: {}, opens: "/?write=paste" },
    { id: "connect-chatgpt", screen: "assistants.chatgpt-work", steps: steps("connector", "limit", "ask"), films: {}, opens: "/assistants?connect=chatgpt" },
    { id: "long-video", screen: "clipping", steps: steps("moments", "captions", "save"), films: {}, opens: "/clipping", local: true },
    { id: "where-work-is", screen: "projects", steps: steps("list", "places", "backup"), films: {}, opens: "/projects", local: true },
];

export const lessonFor = (screen: LessonScreen): Lesson => LESSONS.find((lesson) => lesson.screen === screen)!;

/** The film for a reader: in their language, else the English one with captions in theirs, or in English. Nothing while there is none: the steps are shown. */
export function lessonFilm({ films }: Pick<Lesson, "films">, locale: Locale): { film: LessonFilm; captions?: string; captionsIn: Locale; own: boolean } | null {
    const own = films[locale], film = own ?? films.en;
    if (!film) return null;
    const captionsIn = film.captions[locale] ? locale : "en";
    return { film, captions: film.captions[captionsIn], captionsIn, own: Boolean(own) };
}
