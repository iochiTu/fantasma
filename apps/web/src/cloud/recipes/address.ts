import { libraryRecipe, type LibraryRecipe } from "@fantasmai/contracts";

/** Addresses of the Recipes page, and the recipe someone chose before signing in. No workbench imports: this runs before sign-in too. */
export const recipesPath = (id?: string) => `/recipes${id ? `/${id}` : ""}`;

/** Which recipe an address shows. `undefined` when it isn't the Recipes page; without `recipe` it is the list, also for a recipe that doesn't exist. */
export function recipesPage(pathname: string): { recipe?: LibraryRecipe } | undefined {
    const [, page, id, ...rest] = pathname.split("/");
    if (page !== "recipes" || rest.some(Boolean)) return undefined;
    return { recipe: libraryRecipe(id) };
}

export const exampleVideo = (id: string) => `/recipe-examples/${id}.mp4`;
export const examplePoster = (id: string) => `/recipe-examples/${id}.webp`;

/** "Use this recipe" before sign-in: kept in this tab, also across the trip to Google or Apple and back, then saved (./page). */
const PENDING_KEY = "fantasmai:pendingRecipe";

export function pendingRecipe(): LibraryRecipe | undefined {
    try { return libraryRecipe(sessionStorage.getItem(PENDING_KEY) ?? undefined); } catch { return undefined; }
}

export function setPendingRecipe(id: string | undefined) {
    try {
        if (id) sessionStorage.setItem(PENDING_KEY, id);
        else sessionStorage.removeItem(PENDING_KEY);
    } catch { /* private mode: they press the button again */ }
}

/** Recipes whose name or description has every word that was typed, that work where the reader is. */
export function findRecipes(recipes: readonly LibraryRecipe[], text: (recipe: LibraryRecipe) => string, query: string, on?: LibraryRecipe["on"]): LibraryRecipe[] {
    const plain = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
    const words = plain(query).split(/\s+/).filter(Boolean);
    return recipes.filter((recipe) => (!on || recipe.on === on) && words.every((word) => plain(text(recipe)).includes(word)));
}
