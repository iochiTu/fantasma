import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { LIBRARY_RECIPE_IDS, RECIPE_LIBRARY } from "@fantasmai/contracts";
import { SUPPORTED_LOCALES } from "@fantasmai/i18n";
import { resources } from "@fantasmai/i18n/web";
import { examplePoster, exampleVideo, findRecipes, pendingRecipe, recipesPage, recipesPath, setPendingRecipe } from "../src/cloud/recipes/address";
import { RECIPE_EXAMPLES } from "../src/cloud/recipes/examples";

const stored = new Map<string, string>();
Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value), removeItem: (key: string) => void stored.delete(key) },
});
const PUBLIC = join(import.meta.dirname, "../../../packages/workbench/public");
const ids = (recipes: readonly { id: string }[]) => recipes.map(({ id }) => id);

test("an address shows the list or one recipe, and an unknown recipe shows the list", () => {
    assert.deepEqual(recipesPage("/recipes"), { recipe: undefined });
    assert.deepEqual(recipesPage("/recipes/"), { recipe: undefined });
    assert.deepEqual(recipesPage("/recipes/nothing-like-it"), { recipe: undefined });
    for (const recipe of RECIPE_LIBRARY) {
        assert.equal(recipesPage(recipesPath(recipe.id))?.recipe, recipe);
        assert.equal(recipesPage(`${recipesPath(recipe.id)}/`)?.recipe, recipe);
    }
    for (const other of ["/", "/recipe-examples/ranking.mp4", "/shorts/recipes", "/recipes/ranking/more"]) assert.equal(recipesPage(other), undefined, other);
});

test("the recipe chosen before signing in is kept until it is used, and only one that exists", () => {
    setPendingRecipe("what-if");
    assert.equal(pendingRecipe()?.id, "what-if");
    setPendingRecipe(undefined);
    assert.equal(pendingRecipe(), undefined);
    stored.set("fantasmai:pendingRecipe", "../me");
    assert.equal(pendingRecipe(), undefined);
});

test("search finds every word in any order, without accents, together with the filter", () => {
    const text = ({ id }: { id: string }) => ({ ranking: "Ranking Clips reales", "what-if": "¿Y si…? Una pregunta, imágenes" })[id] ?? id;
    assert.deepEqual(ids(findRecipes(RECIPE_LIBRARY, text, "")), [...LIBRARY_RECIPE_IDS]);
    assert.deepEqual(ids(findRecipes(RECIPE_LIBRARY, text, " REALES ranking ")), ["ranking"]);
    assert.deepEqual(ids(findRecipes(RECIPE_LIBRARY, text, "imagenes")), ["what-if"]);
    assert.deepEqual(ids(findRecipes(RECIPE_LIBRARY, text, "imagenes", "computer")), []);
    assert.deepEqual(ids(findRecipes(RECIPE_LIBRARY, text, "", "phone")), ids(RECIPE_LIBRARY.filter(({ on }) => on === "phone")));
});

test("every recipe has its example video and still, small enough for a phone", () => {
    assert.ok(!existsSync(join(PUBLIC, "recipes")), "a folder called recipes would take the page's address");
    for (const id of LIBRARY_RECIPE_IDS) {
        assert.ok(RECIPE_EXAMPLES[id], id);
        assert.ok(statSync(join(PUBLIC, exampleVideo(id))).size <= 3 * 1024 * 1024, `${id}.mp4 is over 3 MB`);
        assert.ok(statSync(join(PUBLIC, examplePoster(id))).size <= 150 * 1024, `${id}.webp is over 150 KB`);
    }
});

test("every recipe has its name and a sentence to say, in every language", () => {
    for (const locale of SUPPORTED_LOCALES) {
        const { common, workbench } = resources[locale];
        for (const { id, use } of RECIPE_LIBRARY) {
            assert.ok(common.recipeLibrary[id].title && common.recipeLibrary[id].description, `${locale} ${id}`);
            const sentence = workbench.cloud.recipes.sentences[id];
            assert.match(sentence, /Fantasmai/, `${locale} ${id}`);
            assert.equal(sentence.includes("{{title}}"), use === "save", `${locale} ${id} names the saved recipe`);
        }
    }
});
