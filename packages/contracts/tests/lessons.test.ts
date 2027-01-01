import assert from "node:assert/strict";
import { test } from "node:test";
import { SUPPORTED_LOCALES } from "@fantasmai/i18n";
import { createI18n } from "@fantasmai/i18n/resources";
import { LESSONS, LESSON_IDS, LESSON_PICTURES, LESSON_SCREENS, filmsOf, lessonFilm, type LessonFilm } from "../src/lessons.ts";

test("every lesson has its texts in every language, with the buttons it names", () => {
    assert.deepEqual(LESSONS.map(({ id }) => id), [...LESSON_IDS]);
    assert.deepEqual(LESSONS.map(({ screen }) => screen).sort(), [...LESSON_SCREENS].sort(), "one for each screen");
    for (const locale of SUPPORTED_LOCALES) {
        const i18n = createI18n({ locale });
        for (const { id, steps, sentence } of LESSONS) {
            for (const key of ["title", "steps.1", "steps.2", "steps.3", ...(sentence ? ["sentence"] : [])]) {
                const path = `workbench:cloud.lessons.${id}.${key}`, text = i18n.t(path as never) as string;
                assert.ok(i18n.exists(path, { fallbackLng: [] } as never) && text && text !== path, `${locale} ${path}`);
                assert.ok(!/\$t\(|cloud\.|\{\{/.test(text), `${locale} ${path}: ${text}`);
            }
            for (const { picture } of steps) assert.ok(LESSON_PICTURES.includes(picture));
        }
    }
});

test("every film has captions in its own language and in English", () => {
    for (const { id, films } of LESSONS) for (const [locale, film] of Object.entries(films)) assert.ok(film.captions[locale as "en"] && film.captions.en, `${id} ${locale}`);
});

test("films are plain data: checked, with their captions beside the web app", () => {
    const film = { url: "https://films.example.com/a.mp4", poster: "https://films.example.com/a.jpg", captions: ["es", "en"], lengthSec: 60, chapters: [0, 20, 45], filmedAt: "2027-01-05" };
    assert.deepEqual(filmsOf({ post: { es: film } }).post?.es?.captions, { es: "/lesson-films/post.es.es.vtt", en: "/lesson-films/post.es.en.vtt" });
    for (const wrong of [{ nowhere: { es: film } }, { post: { fr: film } }, { post: { es: { ...film, url: "http://films.example.com/a.mp4" } } }, { post: { es: { ...film, chapters: [0] } } }]) assert.throws(() => filmsOf(wrong));
});

test("a film in the reader's language comes first, then the English one with captions, then the steps", () => {
    const film = (url: string, ...captions: string[]): LessonFilm => ({ url, poster: "", captions: Object.fromEntries(captions.map((locale) => [locale, `${url}.${locale}.vtt`])), lengthSec: 45, chapters: [0, 10, 30], filmedAt: "2027-01-10" });
    assert.equal(lessonFilm({ films: {} }, "ja"), null);
    const films = { en: film("en", "en", "ja"), es: film("es", "es", "en") };
    assert.deepEqual([lessonFilm({ films }, "es")!.film.url, lessonFilm({ films }, "es")!.captions, lessonFilm({ films }, "es")!.own], ["es", "es.es.vtt", true]);
    assert.deepEqual([lessonFilm({ films }, "ja")!.film.url, lessonFilm({ films }, "ja")!.captions, lessonFilm({ films }, "ja")!.own], ["en", "en.ja.vtt", false]);
    assert.deepEqual([lessonFilm({ films }, "zh-CN")!.captions, lessonFilm({ films }, "zh-CN")!.captionsIn], ["en.en.vtt", "en"]);
});
