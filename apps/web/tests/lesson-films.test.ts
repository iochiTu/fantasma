import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { LESSONS } from "@fantasmai/contracts";

const PUBLIC = new URL("../../../packages/workbench/public", import.meta.url);

/** Films are on another host; their captions come with the app (packages/contracts/src/lesson-films.json). */
test("every film's captions are there, in its own language and in English, and nothing lies around", () => {
    const named = LESSONS.flatMap(({ id, films }) => Object.entries(films).flatMap(([language, film]) => {
        assert.ok(film.captions[language as "en"] && film.captions.en, `${id} ${language}`);
        assert.ok(film.chapters.every((at, index) => at < film.lengthSec && at >= (film.chapters[index - 1] ?? 0)), `${id} ${language}: chapters in order`);
        return Object.values(film.captions);
    }));
    for (const path of named) assert.match(readFileSync(new URL(`.${path}`, `${PUBLIC}/`), "utf8"), /^\uFEFF?WEBVTT[\s\S]*-->/, path);
    const folder = new URL("lesson-films/", `${PUBLIC}/`), there = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith(".vtt")) : [];
    assert.deepEqual(there.map((name) => `/lesson-films/${name}`).sort(), named.sort());
});
