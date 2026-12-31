import { savedLibraryRecipeSchema, type LibraryRecipe, type SavedLibraryRecipe } from "@fantasmai/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { openAgentsDialog } from "../agents";
import { CloudApiError, cloudJson } from "../api";
import { isOwnKeyMode, switchWebMode } from "../mode";
import { useVideos } from "../video/api";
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
    const { state } = useLocation();
    const reference = !ownKey && recipe?.id === "one-like-another";
    const referenceFile = reference && typeof state?.referenceFile === "string" ? state.referenceFile : undefined;
    const videos = useVideos(reference && !referenceFile);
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

    // Finish saving the recipe chosen before sign-in.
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
            go: navigate, save: (chosen) => void save(chosen), ...(recipe ? saves[recipe.id] : {}),
            referenceFile, canUseReference: referenceFile ? false : videos.data?.like ?? (videos.problem ? false : undefined),
            ...(ownKey ? { toCloud: () => switchWebMode("cloud") } : { connect: openAgentsDialog }),
        }} />
    </div>;
}
