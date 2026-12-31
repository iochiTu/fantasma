import { ASSISTANTS_PARAM, type LibraryRecipe } from "@fantasmai/contracts";
import { useTranslation } from "react-i18next";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { PageControls } from "../landing/controls";
import { recipesPage } from "./address";
import { RecipesView } from "./view";

const iconButton = "inline-flex size-11 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [&_svg]:size-4";

/** The Recipes page for people who aren't signed in, so that a link to a recipe opens for everybody. */
export function PublicRecipes({ recipe, go, onSignIn }: {
    recipe?: LibraryRecipe;
    go: (path: string) => void;
    /** Continue to sign-in, with the recipe to save afterwards, or another address to come out at. */
    onSignIn: (then?: { recipe?: LibraryRecipe; path?: string }) => void;
}) {
    const { t } = useTranslation(["workbench", "common"]);
    return <div className="studio-surface flex h-dvh flex-col overflow-y-auto text-foreground">
        <header className="sticky top-0 z-20 shrink-0 border-b border-border bg-background/95 backdrop-blur-xl">
            <div className="mx-auto flex h-16 w-full max-w-5xl items-center gap-0.5 px-3 sm:px-6">
                <a href="/" onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey) return; event.preventDefault(); go("/"); }}
                    className="mr-auto inline-flex items-center gap-2 rounded text-lg font-semibold tracking-tight">
                    <span className="size-6 shrink-0 bg-primary" style={{ mask: "url(/logo.svg) center / contain no-repeat" }} aria-hidden /><span className="max-[380px]:sr-only">{t("common:app.name")}</span>
                </a>
                <PageControls buttonClassName={iconButton} />
                <Button type="button" className="ml-1 h-11" onClick={() => onSignIn()}>{t("cloud.signIn.title")}</Button>
            </div>
        </header>
        <main className="flex-1">
            <RecipesView recipe={recipe} host={{
                go: (path) => recipesPage(path) ? go(path) : onSignIn({ path }),
                save: (chosen) => onSignIn({ recipe: chosen }), signIn: () => onSignIn(), connect: () => onSignIn({ path: `/?${ASSISTANTS_PARAM}=link` }),
            }} />
        </main>
    </div>;
}
