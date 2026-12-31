import { savedLibraryRecipeSchema, type LibraryRecipe, type SavedLibraryRecipe } from "@fantasmai/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { openAgentsDialog } from "../agents";
import { CloudApiError, cloudJson } from "../api";
import { isOwnKeyMode, switchWebMode } from "../mode";
import { pendingRecipe, recipesPage, recipesPath, setPendingRecipe } from "./address";
import { RecipesView } from "./view";

/** The Recipes page in the app. Signed out, ./public shows the same before the workbench starts. */
export function RecipesRoute() {
    const { id } = useParams<{ id: string }>();
    const recipe = recipesPage(recipesPath(id))?.recipe;
    return id && !recipe ? <Navigate to={recipesPath()} replace /> : <Recipes recipe={recipe} />;
}

function Recipes({ recipe }: { recipe?: LibraryRecipe }) {
    const { t } = useTranslation(["common"]);
    const navigate = useNavigate();
    const ownKey = isOwnKeyMode();
    /** What happened to each recipe's button since the page opened. */
    const [saves, setSaves] = useState<Record<string, { saving?: boolean; saved?: SavedLibraryRecipe; problem?: string }>>({});
    const save = useCallback(async ({ id }: LibraryRecipe) => {
        setSaves((before) => ({ ...before, [id]: { saving: true } }));
        try {
            const saved = await cloudJson(`/v1/recipes/library/${id}`, savedLibraryRecipeSchema, { method: "PUT" });
            setSaves((before) => ({ ...before, [id]: { saved } }));
        } catch (error) {
            setSaves((before) => ({ ...before, [id]: { problem: error instanceof CloudApiError ? error.message : t("common:status.error") } }));
        }
    }, [t]);

    // "Sign in to use this recipe" on the page before sign-in ends here: the press counts, so it is saved without another one.
    const continued = useRef(false);
    useEffect(() => {
        if (continued.current) return;
        continued.current = true;
        const chosen = pendingRecipe();
        setPendingRecipe(undefined);
        if (!ownKey && chosen?.use === "save" && chosen.id === recipe?.id) void save(chosen);
    }, [ownKey, recipe, save]);

    return <div className="studio-surface h-full overflow-y-auto">
        <RecipesView recipe={recipe} host={{
            go: navigate, save: (chosen) => void save(chosen), signedIn: true, ...(recipe ? saves[recipe.id] : {}),
            ...(ownKey ? { toCloud: () => switchWebMode("cloud") } : { connect: openAgentsDialog }),
        }} />
    </div>;
}
