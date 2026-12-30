import { test } from "node:test";
import assert from "node:assert/strict";
import { GUIDE_RECIPES, LIBRARY_RECIPE_IDS, RECIPE_LIBRARY, accountRecipeSchema, createdApiKeySchema, libraryRecipe, readSavedRecipe, savedLibraryRecipeSchema } from "@fantasmai/contracts";
import { resources } from "@fantasmai/i18n/api";
import { agent, connect, shot, type Refusal, type Video } from "./production-helpers.ts";

/** Recipes in the account (recipes.ts): a format saved in one chat, found and used from another. */

type Recipe = { title: string; description: string; steps: string; inputs?: { name: string; optional?: boolean }[]; defaults?: Record<string, unknown>; requires?: string[]; formatId?: string; exampleVideoId?: string };
type Saved = { id: string; version: number; title: string; next: string };
type Read = { version: number; currentVersion: number; summary: string; recipe: Recipe; revisions: { version: number; summary: string }[]; produced: boolean; latestVideoId?: string; next: string };

const city: Recipe = {
    title: "City in Three Clues", description: "A mystery city is guessed from three clues.",
    steps: "Open on a mystery. Show three clues, from hard to easy. Reveal the city at the end.",
    inputs: [{ name: "city" }], defaults: { aspectRatio: "9:16", targetSec: 20, version: "pictures" },
};

/** Another assistant on the same account, or on someone else's: a key and a chat of its own. */
async function secondAssistant({ s }: Pick<Awaited<ReturnType<typeof agent>>, "s">, user?: string) {
    const { secret } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "ChatGPT" }, user)).json());
    const client = await connect(s, secret);
    const raw = async (name: string, args: Record<string, unknown> = {}) => await client.callTool({ name, arguments: args }) as unknown as { structuredContent?: unknown; isError?: boolean; content: { text?: string }[] };
    return {
        call: async <T>(name: string, args: Record<string, unknown> = {}) => {
            const result = await raw(name, args);
            assert.ok(!result.isError, `${name}: ${result.content[0]?.text}`);
            return result.structuredContent as T;
        },
        refused: async (name: string, args: Record<string, unknown>) => {
            const result = await raw(name, args);
            assert.ok(result.isError, `${name} should be refused`);
            return JSON.parse(result.content[0]!.text!) as Refusal;
        },
    };
}

test("a recipe is saved, changed and restored for free, and every version is kept", async () => {
    const first = await agent(), { call, refused, spent } = first, second = await secondAssistant(first);
    const { id, version } = await call<Saved>("save_account_recipe", { recipe: city, summary: "Three clues, then the city" });
    assert.equal(version, 1);

    // The other assistant has only the account to go by.
    const read = await second.call<Read>("read_account_recipe", { id });
    assert.deepEqual([read.recipe, read.version, read.currentVersion, read.produced], [city, 1, 1, false]);
    const asks = { ...city, steps: `${city.steps} End with a question.` };
    await second.call("save_account_recipe", { recipe: asks, summary: "Ends with a question", edit: { id, expectedVersion: 1 } });

    const stale = await refused("save_account_recipe", { recipe: { ...city, title: "Cities" }, summary: "Renamed", edit: { id, expectedVersion: 1 } });
    assert.deepEqual(stale.error.fields, { recipe: ["recipe_changed"] });

    const restored = await call<Saved>("save_account_recipe", { restoreVersion: 1, summary: "Without the question again", edit: { id, expectedVersion: 2 } });
    assert.equal(restored.version, 3);
    const now = await call<Read>("read_account_recipe", { id });
    assert.deepEqual(now.recipe, city);
    assert.deepEqual(now.revisions.map((item) => [item.version, item.summary]), [[3, "Without the question again"], [2, "Ends with a question"], [1, "Three clues, then the city"]]);
    assert.deepEqual((await call<Read>("read_account_recipe", { id, version: 2 })).recipe, asks);

    // Half a request says what is missing.
    assert.match((await refused("save_account_recipe", { restoreVersion: 1, summary: "Back" })).hint!, /restoreVersion, edit and summary/);
    assert.deepEqual((await refused("save_account_recipe", { summary: "Nothing" })).error.fields, { recipe: ["required"] });
    assert.deepEqual((await refused("read_account_recipe", { id, version: 9 })).error.fields, { recipe: ["no_such_recipe"] });
    assert.equal(await spent(), 0);
});

test("a recipe is found whatever the user calls it, and only in its own account", async () => {
    const first = await agent(), { s, call } = first, second = await secondAssistant(first);
    type List = { total: number; matching?: number; recipes: { id: string; title: string; matches?: boolean }[]; next: string };
    const empty = await second.call<List>("list_account_recipes", { query: "my usual city" });
    assert.deepEqual([empty.total, empty.recipes], [0, []]);
    assert.match(empty.next, /has no recipes yet/);

    const { id } = await call<Saved>("save_account_recipe", { recipe: city, summary: "First version" });
    await s.advance(1000);
    await call("save_account_recipe", { recipe: { ...city, title: "Café diary", description: "Ein Tag im Café, ganz ruhig erzählt." }, summary: "First version" });
    await call("save_account_recipe", { recipe: { ...city, title: "三个线索猜城市", description: "用三个线索猜一座城市。" }, summary: "第一版" });
    const find = async (query?: string) => {
        const { recipes, total, matching, next } = await second.call<List>("list_account_recipes", { query });
        assert.deepEqual([total, recipes.length], [3, 3], "none is left out");
        return { first: recipes[0]!.title, matching, next };
    };
    for (const query of ["city guessing game", "my usual city", "CLUES", "mystery"]) assert.deepEqual((await find(query)).first, city.title, query);
    assert.equal((await find("cafe")).first, "Café diary");
    assert.equal((await find("猜城市")).first, "三个线索猜城市");
    const other = await find("geografía");
    assert.equal(other.matching, 0);
    assert.match(other.next, /No recipe has those words, but the account has 3/);
    assert.equal((await find()).matching, undefined);

    const stranger = await secondAssistant(first, "stranger1");
    assert.equal((await stranger.call<List>("list_account_recipes")).total, 0);
    for (const [name, args] of [["read_account_recipe", { id }], ["delete_account_recipe", { id, expectedVersion: 1 }], ["save_account_recipe", { recipe: city, summary: "Mine", edit: { id, expectedVersion: 1 } }]] as const) {
        assert.deepEqual((await stranger.refused(name, args)).error.fields, { recipe: ["no_such_recipe"] }, name);
    }
});

const lisbon = {
    brief: "Guess the city: Lisbon", inputs: { city: "Lisbon" },
    script: { title: "Which city?", scenes: [{ shots: [
        shot("A yellow tram climbs a narrow street", "Three clues. One city."), shot("Blue tiles on an old wall", "Its walls are blue."),
        shot("A red bridge in the fog", "Its bridge has a twin."), shot("Rooftops above a wide river", "Lisbon."),
    ] }] },
};
type Episode = Video & { video: { language: string; recipe?: { id: string; version: number; inputs: Record<string, string>; adaptation?: string } } };

test("an episode keeps its recipe when its story is planned again", async () => {
    const { s, me, call, refused, settle, spent } = await agent();
    const { id } = await call<Saved>("save_account_recipe", { recipe: city, summary: "First version" });
    const plan = await call<Episode>("plan_video", { ...lisbon, recipeId: id, recipeVersion: 1, language: "es" });
    assert.deepEqual([plan.video.recipe, plan.video.version, plan.video.language], [{ id, version: 1, title: city.title, inputs: { city: "Lisbon" } }, "pictures", "es"]);
    assert.equal(await spent(), 0);

    // The recipe moves on; the episode stays with the version it was planned with.
    await call("save_account_recipe", { recipe: { ...city, defaults: { ...city.defaults, language: "en", version: "all_clips" } }, summary: "More motion", edit: { id, expectedVersion: 1 } });
    for (const more of [{}, { recipeId: id }]) {
        const again = await call<Episode>("plan_video", { brief: lisbon.brief, storyId: plan.video.storyId, ...more });
        assert.deepEqual([again.video.recipe, again.video.version, again.video.language, again.price!.total], [plan.video.recipe, "pictures", "es", plan.price!.total]);
    }
    // Asked for, it takes the new version, with its values and without undoing what was wanted only here.
    const newer = await call<Episode>("plan_video", { brief: lisbon.brief, storyId: plan.video.storyId, recipeVersion: 2 });
    assert.deepEqual([newer.video.recipe!.version, newer.video.recipe!.inputs, newer.video.language, newer.video.version], [2, { city: "Lisbon" }, "es", "pictures"]);

    const last = await call<Episode>("plan_video", { brief: lisbon.brief, storyId: plan.video.storyId, recipeId: id, recipeVersion: 1 });
    await call("start_video", { id: last.video.id, maxCredits: last.price!.total });
    const done = await settle(last.video.id);
    assert.equal(done.video.status, "done", JSON.stringify(done));
    assert.ok(done.video.spentCredits <= last.price!.total);
    assert.doesNotMatch(done.next, /offer to save it as a recipe/);
    const first = await call<Read>("read_account_recipe", { id, version: 1 });
    assert.deepEqual([first.produced, first.latestVideoId], [true, last.video.id]);

    // It outlives its recipe.
    await call("delete_account_recipe", { id, expectedVersion: 2 });
    const kept = await call<Episode>("plan_video", { brief: lisbon.brief, storyId: plan.video.storyId });
    assert.equal(kept.video.recipe!.version, 1);
    assert.equal((await s.services.stories.get(me.user.id, plan.video.storyId)).contentLocale, "es");
    assert.deepEqual((await refused("plan_video", { ...lisbon, recipeId: id })).error.fields, { recipe: ["no_such_recipe"] });
});

test("what a recipe can't do without is asked for, also when an episode is planned again", async () => {
    const { call, refused, spent } = await agent();
    const { id } = await call<Saved>("save_account_recipe", { recipe: { ...city, requires: ["custom_graphics"] }, summary: "With an animated map" });
    assert.deepEqual((await refused("plan_video", { ...lisbon, recipeId: id })).error.fields, { recipeId: ["recipe_graphics"] });
    assert.deepEqual((await refused("plan_video", { brief: lisbon.brief, recipeId: id, inputs: lisbon.inputs })).error.fields, { script: ["recipe_script"] });
    const plan = await call<Episode>("plan_video", { ...lisbon, recipeId: id, recipeAdaptation: "Pictures instead of the map" });
    const again = await call<Episode>("plan_video", { ...lisbon, storyId: plan.video.storyId });
    assert.equal(again.video.recipe!.adaptation, "Pictures instead of the map", "agreed for this episode");

    // A story made another way can follow a recipe without a new script.
    const other = await call<Episode>("plan_video", { ...lisbon, inputs: undefined });
    assert.equal(other.video.recipe, undefined);
    assert.deepEqual((await refused("plan_video", { brief: lisbon.brief, storyId: other.video.storyId, recipeId: id, inputs: lisbon.inputs })).error.fields, { recipeId: ["recipe_graphics"] });
    const simple = await call<Saved>("save_account_recipe", { recipe: { ...city, title: "City quiz" }, summary: "Without the map" });
    const linked = await call<Episode>("plan_video", { brief: lisbon.brief, storyId: other.video.storyId, recipeId: simple.id, inputs: lisbon.inputs });
    assert.deepEqual([linked.video.recipe!.id, linked.video.version], [simple.id, "pictures"]);
    assert.equal(await spent(), 0);
});

test("a recipe saved from a finished video takes its settings, but not the language of that episode", async () => {
    const { call, refused, settle } = await agent();
    const plan = await call<Episode>("plan_video", { ...lisbon, inputs: undefined, language: "es", version: "pictures", captions: "karaoke", music: "none" });
    assert.deepEqual((await refused("save_account_recipe", { recipe: city, summary: "As we made it", fromVideoId: plan.video.id })).error.fields, { fromVideoId: ["recipe_example"] });
    await call("start_video", { id: plan.video.id, maxCredits: plan.price!.total });
    assert.equal((await settle(plan.video.id)).video.status, "done");
    const saved = await call<Saved & { defaults: Record<string, unknown> }>("save_account_recipe", { recipe: { ...city, defaults: { targetSec: 30 } }, summary: "As we made it", fromVideoId: plan.video.id });
    assert.deepEqual([saved.defaults.language, saved.defaults.version, saved.defaults.captions, saved.defaults.music, saved.defaults.targetSec], [undefined, "pictures", "karaoke", "none", 30]);
    assert.match(saved.next, /meant for a single episode/);
    assert.deepEqual((await call<Read>("read_account_recipe", { id: saved.id })).recipe.defaults, saved.defaults);
    assert.equal((await call<Episode>("plan_video", { ...lisbon, recipeId: saved.id })).video.language, "en");
});

test("inputs count however their names are written, and a refusal names those the recipe asks for", async () => {
    const { call, refused } = await agent();
    const { id } = await call<Saved>("save_account_recipe", { recipe: { ...city, inputs: [{ name: "City" }, { name: "era", optional: true }] }, summary: "First version" });
    const plan = await call<Episode>("plan_video", { ...lisbon, recipeId: id, inputs: { city: "Lisbon", " ERA": "today" } });
    assert.deepEqual(plan.video.recipe!.inputs, { City: "Lisbon", era: "today" });
    const again = await call<Episode>("plan_video", { brief: lisbon.brief, storyId: plan.video.storyId, inputs: { ERA: "1960" } });
    assert.deepEqual(again.video.recipe!.inputs, { City: "Lisbon", era: "1960" });
    const wrong = await refused("plan_video", { ...lisbon, recipeId: id, inputs: { town: "Lisbon" } });
    assert.deepEqual(wrong.error.fields, { inputs: ["recipe_inputs: missing City; no such input: town; this recipe asks for City, era (optional)"] });
    assert.match(wrong.hint!, /names the recipe asks for/);
    assert.deepEqual((await refused("save_account_recipe", { recipe: { ...city, title: "Twice", inputs: [{ name: "city" }, { name: "City" }] }, summary: "x" })).error.fields, { recipe: ["recipe_input_names"] });
});

test("what is private or belongs to one episode is refused by name, and contact details are asked about", async () => {
    const { call, refused } = await agent();
    let n = 0;
    const save = (steps: string, more: Partial<Recipe> = {}) => ({ recipe: { ...city, title: `Recipe ${++n}`, steps, ...more }, summary: "First version" });
    for (const [steps, what] of [
        ["Open with C:\\Users\\anna\\logo.png on black", "a file path (C:\\Users\\anna)"], ["Files:\n/home/anna/intro.mp4", "a file path (/home/anna)"],
        ["End with https://example.com/me?x=1 on screen", "a link (https://example.com/me?x=1)"], ["Begin with a_0123abcd-1111", "the id of one file or video (a_0123abcd)"],
        ["Use sk-abcdefghijklmnopqrstuvwxyz", "an access key"],
    ] as const) assert.deepEqual((await refused("save_account_recipe", save(steps))).error.fields, { steps: [`recipe_private: ${what}`] }, steps);
    assert.deepEqual((await refused("save_account_recipe", save("Two clues", { inputs: [{ name: "https://example.com" }] }))).error.fields, { inputs: ["recipe_private: a link (https://example.com)"] });

    for (const steps of ["Compare work/home/school life", "In 9:16, 1080x1920, from 2026-12-30, at 0:05 and 0:10, 3 clues in 20 s", "Say 100 000 000 people live there"]) {
        assert.equal((await call<Saved & { warnings?: string[] }>("save_account_recipe", save(steps))).warnings, undefined, steps);
    }
    for (const [steps, what] of [["Close with anna@example.com", "an email address (anna@example.com)"], ["Call +49 30 1234567 to book", "a phone number (+49 30 1234567)"], ["Call (555) 123-4567 now", "a phone number ((555) 123-4567)"]] as const) {
        const saved = await call<Saved & { warnings: string[] }>("save_account_recipe", save(steps));
        assert.ok(saved.warnings[0]!.startsWith(`steps has ${what}.`), saved.warnings[0]);
        assert.match(saved.next, /Go through warnings/);
    }
});

test("a recipe outlives its example video, and says so when its studied format is gone", async () => {
    const { s, me, call, refused, settle } = await agent();
    const study = { whose: "mine", durationSec: 20, width: 720, height: 1280, cuts: [5, 10, 15], fingerprints: [], marks: [] };
    const { format } = await call<{ format: { id: string } }>("save_format", { studyId: "st_abc", name: "Three clues", hook: { type: "question", shows: "a place without its name", untilSec: 5 }, parts: [{ role: "asks", untilSec: 5 }, { role: "three clues, then the answer", untilSec: 20 }], captions: { look: "viral" }, study });
    const plan = await call<Episode>("plan_video", { ...lisbon, inputs: undefined, formatId: format.id, version: "pictures" });
    await call("start_video", { id: plan.video.id, maxCredits: plan.price!.total });
    assert.equal((await settle(plan.video.id)).video.status, "done");
    const { id } = await call<Saved>("save_account_recipe", { recipe: { ...city, exampleVideoId: plan.video.id }, summary: "As we made it", fromVideoId: plan.video.id });
    const { recipe } = await call<Read>("read_account_recipe", { id });
    assert.deepEqual([recipe.formatId, recipe.exampleVideoId], [format.id, plan.video.id]);

    // An episode follows the format, also when it is planned again.
    const episode = await call<Episode>("plan_video", { ...lisbon, recipeId: id });
    const again = await call<Episode>("plan_video", { brief: lisbon.brief, storyId: episode.video.storyId });
    assert.equal((await s.services.productions.get(me.user.id, again.video.id)).plan.formatId, format.id);

    // The example goes: the link goes with it, by itself. Only a new link has to be right.
    await s.services.stories.delete(me.user.id, plan.video.storyId);
    const edited = await call<Saved & { warnings: string[] }>("save_account_recipe", { recipe: { ...recipe, steps: `${recipe.steps} End with a question.` }, summary: "Ends with a question", edit: { id, expectedVersion: 1 } });
    assert.match(edited.warnings.join(" "), /example video isn't in this account any more/);
    assert.equal((await call<Read>("read_account_recipe", { id })).recipe.exampleVideoId, undefined);
    assert.equal((await call<Saved>("save_account_recipe", { restoreVersion: 1, summary: "Back", edit: { id, expectedVersion: 2 } })).version, 3);
    assert.deepEqual((await refused("save_account_recipe", { recipe: { ...city, title: "Other", exampleVideoId: plan.video.id }, summary: "x" })).error.fields, { recipe: ["recipe_example"] });

    // The format goes: nothing is dropped quietly, since it keeps episodes from repeating the original.
    await call("delete_format", { id: format.id });
    const planned = await refused("plan_video", { ...lisbon, recipeId: id });
    assert.deepEqual(planned.error.fields, { recipeId: ["recipe_format_gone"] });
    assert.match(planned.hint!, /without formatId/);
    assert.deepEqual((await refused("save_account_recipe", { restoreVersion: 1, summary: "Back", edit: { id, expectedVersion: 3 } })).error.fields, { recipe: ["recipe_format_gone"] });
    const { formatId: _format, exampleVideoId: _example, ...plain } = recipe;
    await call("save_account_recipe", { recipe: plain, summary: "Without the studied format", edit: { id, expectedVersion: 3 } });
    assert.equal((await call<Episode>("plan_video", { ...lisbon, recipeId: id })).video.recipe!.version, 4);
});

test("a version with settings that no longer exist still opens, without them", async () => {
    const { s, call } = await agent();
    const { id } = await call<Saved>("save_account_recipe", { recipe: { ...city, requires: ["images", "clips", "voice"] }, summary: "First version" });
    const old = { ...city, mood: "calm", requires: ["images", "holograms", "clips", "smells"], defaults: { ...city.defaults, music: "a-track-we-dropped", look: { palette: "blue", grain: "coarse" } } };
    await s.services.database.query("UPDATE video_recipe_versions SET content = $2::jsonb WHERE recipe_id = $1", [id, JSON.stringify(old)]);
    const read = await call<Read & { leftOut: string[] }>("read_account_recipe", { id });
    assert.deepEqual(read.recipe, { ...city, requires: ["images", "clips"], defaults: { ...city.defaults, look: { palette: "blue" } } });
    assert.deepEqual([...read.leftOut].sort(), ["defaults.look.grain", "defaults.music", "mood", "requires.1", "requires.3"]);
    assert.match(read.next, /no longer has/);
    assert.equal((await call<Episode>("plan_video", { ...lisbon, recipeId: id })).video.recipe!.version, 1);
    assert.equal((await call<Saved>("save_account_recipe", { restoreVersion: 1, summary: "Tidied", edit: { id, expectedVersion: 1 } })).version, 2);

    assert.equal(accountRecipeSchema.safeParse(old).success, false, "saving stays strict");
    assert.throws(() => readSavedRecipe({ title: "No steps" }), "what isn't a recipe isn't read as one");
});

test("a recipe from the Recipes page is saved once, in the user's language, and any assistant then plans with it for free", async () => {
    const first = await agent(), { s, call, spent } = first;
    const use = (id: string, headers: Record<string, string> = {}) => s.call(`/v1/recipes/library/${id}`, { method: "PUT", headers });
    const saved = savedLibraryRecipeSchema.parse(await (await use("guess-the-city", { "Accept-Language": "es" })).json());
    const entry = libraryRecipe("guess-the-city");
    assert.ok(entry?.use === "save");
    assert.equal(saved.title, resources.es.common.recipeLibrary["guess-the-city"].title);
    assert.equal(saved.already, false);

    // It is an ordinary recipe of the account: found by name in a chat, read, and planned with.
    const listed = await call<{ recipes: { id: string; title: string }[] }>("list_account_recipes", { query: saved.title });
    assert.deepEqual(listed.recipes.map(({ id, title }) => [id, title]), [[saved.id, saved.title]]);
    const { recipe } = await call<Read>("read_account_recipe", { id: saved.id });
    assert.equal(recipe.steps, entry.recipe.steps);
    const plan = await call("plan_video", {
        brief: "Guess Porto", recipeId: saved.id, recipeVersion: 1, inputs: { city: "Porto" },
        script: { scenes: [{ shots: ["Know this city?", "Its river turns gold.", "Wine sleeps in its cellars.", "Its bridge is made of iron.", "It is Porto."].map((line) => shot(line, line)) }] },
    });
    assert.equal(plan.video.status, "planned");
    assert.equal(await spent(), 0);

    // Again, also in another language and after it was renamed: the same one, untouched.
    await call("save_account_recipe", { recipe: { ...recipe, title: "City game" }, summary: "Renamed", edit: { id: saved.id, expectedVersion: 1 } });
    assert.deepEqual(await (await use("guess-the-city")).json(), { id: saved.id, title: "City game", already: true });

    // Another recipe of the user's has the name already: theirs keeps it.
    await call("save_account_recipe", { recipe: { ...city, title: "what IF…" }, summary: "Mine" });
    assert.equal(savedLibraryRecipeSchema.parse(await (await use("what-if")).json()).title, "What if… (Fantasmai)");

    // Only recipes with something to save, and only from the user's own session.
    assert.equal((await use("map-explainer")).status, 404);
    assert.equal((await use("no-such-recipe")).status, 404);
    assert.equal((await s.app.request("/v1/recipes/library/what-if", { method: "PUT" })).status, 401);
    const { secret } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "Key" })).json());
    assert.equal((await use("what-if", { Authorization: `Bearer ${secret}` })).status, 403);
});

test("every recipe of the Recipes page can be saved and is one the guide knows", async () => {
    const { s, call } = await agent();
    assert.deepEqual(RECIPE_LIBRARY.map(({ id }) => id), [...LIBRARY_RECIPE_IDS]);
    assert.deepEqual(RECIPE_LIBRARY.flatMap((entry) => entry.use === "save" ? [] : [entry.guide]).sort(), GUIDE_RECIPES.map(({ title }) => title).sort());
    for (const entry of RECIPE_LIBRARY) {
        if (entry.use !== "save") continue;
        const { title } = savedLibraryRecipeSchema.parse(await (await s.call(`/v1/recipes/library/${entry.id}`, { method: "PUT" })).json());
        // What assistants save themselves passes the same checks: no links, keys, paths or contacts.
        const { warnings } = await call<{ warnings?: string[] }>("save_account_recipe", { recipe: { ...entry.recipe, title: `${title} 2`, description: resources.en.common.recipeLibrary[entry.id].description }, summary: "Copy" });
        assert.equal(warnings, undefined);
    }
});
