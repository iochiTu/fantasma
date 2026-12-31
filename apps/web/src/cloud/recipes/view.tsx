import { RECIPE_LIBRARY, type LibraryRecipe, type SavedLibraryRecipe } from "@fantasmai/contracts";
import { formatDuration } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import copy from "copy-to-clipboard";
import { ArrowLeft, ArrowRight, Bot, Check, ChevronLeft, ChevronRight, Cloud, Coins, Copy, Film, Laptop, Loader2, Play, Search, Smartphone, UserRound, X, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type FocusEvent, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { examplePoster, exampleVideo, findRecipes, recipesPath } from "./address";
import { RECIPE_EXAMPLES } from "./examples";

/**
 * The Recipes page (`/recipes`, `/recipes/<id>`), the same signed out (./public) and in the app (./page). It also runs before the
 * workbench starts, so it may import no stores, and it asks the server for nothing: what a button does comes from the page around it.
 */
export type RecipesHost = {
    /** Goes to an address of the app without loading it again. */
    go: (path: string) => void;
    /** Puts the recipe in the account, signing in first if that is still to do. */
    save: (recipe: LibraryRecipe) => void;
    saving?: boolean;
    saved?: SavedLibraryRecipe;
    problem?: string;
    /** Shows how to connect an assistant. */
    connect?: () => void;
    /** In own-key mode, where nothing goes to an account: changes to Fantasmai Cloud. */
    toCloud?: () => void;
    signedIn: boolean;
};

/** A link that stays in the app, and opens in a new tab like any other when asked to. */
function PageLink({ path, go, className, children, ...rest }: { path: string; go: RecipesHost["go"]; className?: string; children: ReactNode; "aria-label"?: string; onFocus?: (event: FocusEvent<HTMLAnchorElement>) => void; onBlur?: () => void }) {
    return <a href={path} className={className} {...rest} onClick={(event: MouseEvent) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        go(path);
    }}>{children}</a>;
}

const PLACES = { phone: Smartphone, computer: Laptop } as const satisfies Record<LibraryRecipe["on"], LucideIcon>;

function Place({ on }: { on: LibraryRecipe["on"] }) {
    const { t } = useTranslation("workbench");
    const Icon = PLACES[on];
    return <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground sm:text-sm"><Icon className="size-3.5 shrink-0" aria-hidden />{t(`cloud.recipes.on.${on}`)}</span>;
}

export function RecipesView({ recipe, host }: { recipe?: LibraryRecipe; host: RecipesHost }) {
    const { t } = useTranslation(["workbench", "common"]);
    const pageTitle = [recipe ? t(`common:recipeLibrary.${recipe.id}.title`) : "", t("cloud.recipes.title"), t("common:app.name")].filter(Boolean).join(" · ");
    useEffect(() => {
        const before = document.title;
        document.title = pageTitle;
        return () => { document.title = before; };
    }, [pageTitle]);
    // Kept here, so that coming back from a recipe finds the list as it was.
    const [query, setQuery] = useState("");
    const [on, setOn] = useState<LibraryRecipe["on"]>();
    const top = useRef<HTMLDivElement>(null);
    const search = useRef<HTMLInputElement>(null);
    const shown = useRef(recipe?.id);
    useEffect(() => {
        const left = shown.current;
        if (left === recipe?.id) return;
        shown.current = recipe?.id;
        const card = !recipe && left ? top.current?.querySelector<HTMLElement>(`a[href="${recipesPath(left)}"]`) : null;
        if (card) card.scrollIntoView({ block: "center" });
        else top.current?.scrollIntoView({ block: "start" });
        (card ?? top.current?.querySelector<HTMLElement>("h1"))?.focus({ preventScroll: true });
    }, [recipe]);
    const found = findRecipes(RECIPE_LIBRARY, ({ id }) => {
        const title = t(`common:recipeLibrary.${id}.title`);
        return [title, t(`common:recipeLibrary.${id}.description`), t(`cloud.recipes.sentences.${id}`, { title })].join(" ");
    }, query, on);
    const reset = () => {
        setQuery("");
        setOn(undefined);
        search.current?.focus();
    };
    const page = "mx-auto flex w-full max-w-5xl scroll-mt-16 flex-col gap-5 p-4 pb-16 sm:gap-6 sm:p-6 sm:pb-20";
    if (recipe) {
        const index = found.indexOf(recipe);
        return <div ref={top} className={page}>
            <nav aria-label={t("cloud.recipes.title")} className="flex items-center justify-between gap-2">
                <PageLink path={recipesPath()} go={host.go} className="inline-flex min-h-11 items-center gap-2 rounded text-sm font-medium hover:underline">
                    <ArrowLeft className="size-4 shrink-0" aria-hidden />{t(query || on ? "cloud.recipes.resultsBack" : "cloud.recipes.back")}
                </PageLink>
                {index >= 0 && found.length > 1 && <div className="flex shrink-0 items-center gap-1">
                    <Button type="button" variant="outline" size="icon" className="size-11" disabled={!index}
                        aria-label={t("cloud.recipes.previous")} title={t("cloud.recipes.previous")} onClick={() => host.go(recipesPath(found[index - 1].id))}><ChevronLeft aria-hidden /></Button>
                    <span className="px-1 text-sm tabular-nums text-muted-foreground">{index + 1} / {found.length}</span>
                    <Button type="button" variant="outline" size="icon" className="size-11" disabled={index === found.length - 1}
                        aria-label={t("cloud.recipes.next")} title={t("cloud.recipes.next")} onClick={() => host.go(recipesPath(found[index + 1].id))}><ChevronRight aria-hidden /></Button>
                </div>}
            </nav>
            <Recipe key={recipe.id} recipe={recipe} host={host} />
        </div>;
    }
    return <div ref={top} className={page}>
        <header className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 sm:gap-x-8">
            <h1 tabIndex={-1} className="self-end text-3xl font-bold tracking-tight outline-none sm:text-4xl">{t("cloud.recipes.title")}</h1>
            <img src="/studio/storyboard.webp" className="col-start-2 row-start-1 w-20 sm:row-span-2 sm:w-40" width={420} height={280} alt="" />
            <p className="col-span-full max-w-prose self-start text-pretty text-muted-foreground sm:col-span-1">{t("cloud.recipes.intro")}</p>
        </header>
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
                <div className="relative min-w-0 flex-1 basis-64">
                    <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                    <Input ref={search} type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t("cloud.recipes.search")} placeholder={t("cloud.recipes.search")}
                        className="h-11 bg-card px-10 md:text-base [&::-webkit-search-cancel-button]:hidden" />
                    {query && <Button type="button" variant="ghost" size="icon" className="absolute top-0 right-0 size-11" aria-label={t("cloud.recipes.clear")}
                        onClick={() => { setQuery(""); search.current?.focus(); }}><X aria-hidden /></Button>}
                </div>
                <div role="group" aria-label={t("cloud.recipes.filter")} className="flex w-full items-stretch gap-1.5 sm:w-auto">
                    {([undefined, "phone", "computer"] as const).map((place) => {
                        const Icon = place && PLACES[place];
                        return <Button key={place ?? "all"} type="button" className="h-auto min-h-11 min-w-11 shrink gap-1.5 px-2 leading-tight whitespace-normal max-sm:grow sm:px-4"
                            variant={on === place ? "default" : "outline"} aria-pressed={on === place} onClick={() => setOn(place)}>
                            {Icon && <Icon aria-hidden className="max-[380px]:hidden" />}{place ? t(`cloud.recipes.on.${place}`) : t("cloud.recipes.all")}
                        </Button>;
                    })}
                </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
                <span role="status" className="text-muted-foreground">{t("cloud.recipes.results", { shown: found.length, total: RECIPE_LIBRARY.length })}</span>
                {(on || query) && <Button variant="link" className="-my-2 min-h-10 px-0 underline underline-offset-4" onClick={reset}>{t("cloud.recipes.showAll")}</Button>}
            </div>
        </div>
        {found.length ? <ul className="grid grid-cols-2 gap-x-3 gap-y-7 sm:grid-cols-3 sm:gap-x-5 lg:grid-cols-4">
            {found.map((item) => <li key={item.id}><Card recipe={item} go={host.go} /></li>)}
        </ul> : <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border bg-card px-5 py-10 text-center">
            <Search className="size-7 text-muted-foreground" aria-hidden />
            <p className="max-w-sm text-pretty">{t("cloud.recipes.nothing")}</p>
        </div>}
        {found.length > 0 && <p className="max-w-prose text-sm text-muted-foreground">{t("cloud.recipes.yourOwn")}</p>}
    </div>;
}

/** The still, and the example playing without sound while a mouse is over the card or the keyboard is on it. */
function Card({ recipe, go }: { recipe: LibraryRecipe; go: RecipesHost["go"] }) {
    const { t } = useTranslation(["workbench", "common"]);
    const [playing, setPlaying] = useState(false);
    const play = () => setPlaying(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    return <div className="h-full" onPointerEnter={(event) => { if (event.pointerType === "mouse") play(); }} onPointerLeave={() => setPlaying(false)}>
        <PageLink path={recipesPath(recipe.id)} go={go} onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) play(); }} onBlur={() => setPlaying(false)}
            className="group flex h-full flex-col rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background">
            <span className="relative block aspect-9/16 overflow-hidden rounded-xl border border-border bg-muted">
                <img src={examplePoster(recipe.id)} alt="" loading="lazy" className="size-full object-cover motion-safe:transition-transform motion-safe:duration-500 motion-safe:group-hover:scale-[1.02]" />
                {playing ? <video src={exampleVideo(recipe.id)} autoPlay muted loop playsInline aria-hidden tabIndex={-1} className="absolute inset-0 size-full object-cover" /> : null}
                <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-md bg-black/80 px-2 py-1 text-xs font-semibold text-white tabular-nums">
                    <Play aria-hidden className="size-3 fill-current" />{formatDuration(RECIPE_EXAMPLES[recipe.id].seconds)}
                </span>
            </span>
            <span className="mt-2.5 text-base leading-snug font-semibold text-balance group-hover:underline sm:text-lg">{t(`common:recipeLibrary.${recipe.id}.title`)}</span>
            <span className="mt-1 mb-2 text-sm leading-snug text-pretty text-muted-foreground">{t(`common:recipeLibrary.${recipe.id}.description`)}</span>
            <span className="mt-auto"><Place on={recipe.on} /></span>
        </PageLink>
    </div>;
}

const creditLink = "underline decoration-border underline-offset-2 hover:text-foreground";

function Recipe({ recipe, host }: { recipe: LibraryRecipe; host: RecipesHost }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const { id } = recipe, example = RECIPE_EXAMPLES[id];
    const [videoError, setVideoError] = useState(false);
    const player = useRef<HTMLVideoElement>(null);
    const title = t(`common:recipeLibrary.${id}.title`);
    return <>
        <div className="grid gap-x-9 gap-y-5 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] md:grid-rows-[auto_auto_1fr]">
            <header className="md:col-start-2">
                <Place on={recipe.on} />
                <h1 tabIndex={-1} className="mt-1.5 text-3xl font-bold tracking-tight text-balance outline-none sm:text-4xl">{title}</h1>
                <p className="mt-1.5 max-w-prose text-pretty text-muted-foreground">{t(`common:recipeLibrary.${id}.description`)}</p>
                <Button variant="link" className="mt-1 min-h-11 px-0 underline underline-offset-4 md:hidden" onClick={() => {
                    const start = document.getElementById("start-recipe");
                    start?.focus({ preventScroll: true });
                    start?.scrollIntoView({ block: "start" });
                }}>{t("cloud.recipes.getStarted")}<ArrowRight className="rotate-90" aria-hidden /></Button>
            </header>
            <figure className="m-0 flex flex-col gap-2 md:col-start-1 md:row-span-3 md:row-start-1">
                <video ref={player} onError={() => setVideoError(true)} src={exampleVideo(id)} poster={examplePoster(id)} controls playsInline preload="metadata" aria-label={t("cloud.recipes.exampleOf", { title })}
                    className="mx-auto aspect-9/16 w-auto max-w-full max-h-[55dvh] rounded-2xl border border-border bg-black md:max-h-[72dvh]" />
                {videoError && <div role="alert" className="grid justify-items-center gap-2 text-sm">
                    <p>{t("cloud.recipes.videoError")}</p>
                    <Button type="button" variant="outline" className="min-h-11" onClick={() => { setVideoError(false); player.current?.load(); }}>{t("common:actions.retry")}</Button>
                </div>}
                <figcaption className="flex flex-col gap-1 text-xs leading-relaxed text-muted-foreground">
                    <span>{t("cloud.recipes.example")}{i18n.language.startsWith("en") ? "" : ` ${t("cloud.recipes.exampleEnglish")}`}</span>
                    {example.aiMade ? <span>{t(`cloud.recipes.exampleAi.${example.aiMade}`)}</span> : null}
                    {example.credits?.map(({ text, url, licence, changed }) => <span key={url} className="break-words">
                        <a href={url} target="_blank" rel="noreferrer" className={creditLink}>{text}</a>
                        {licence ? <>, <a href={licence.url} target="_blank" rel="noreferrer" className={creditLink}>{licence.name}</a></> : null}{changed ? ` (${t("cloud.recipes.shortened")})` : null}
                    </span>)}
                </figcaption>
            </figure>
            <Use recipe={recipe} title={title} host={host} />
            <Needs recipe={recipe} host={host} />
        </div>
    </>;
}

/** What to do now: save it, open Clipping, or say a sentence to the assistant. */
function Use({ recipe, title, host }: { recipe: LibraryRecipe; title: string; host: RecipesHost }) {
    const { t } = useTranslation(["workbench", "common"]);
    const { saved } = host, unsaved = recipe.use === "save" && !saved;
    return <section id="start-recipe" tabIndex={-1} aria-label={t("cloud.recipes.use")} className="flex scroll-mt-20 flex-col gap-4 self-start rounded-2xl border border-border bg-background p-4 sm:p-5 md:col-start-2">
        {unsaved ? <div className="flex flex-col items-start gap-2">
            {host.toCloud ? <>
                <p className="text-sm">{t("cloud.recipes.needsCloud")}</p>
                <Button type="button" onClick={host.toCloud}><Cloud aria-hidden />{t("cloud.ownKey.switchToCloud")}</Button>
            </> : <>
                <Button type="button" size="lg" disabled={host.saving} onClick={() => host.save(recipe)}>
                    {host.saving ? <Loader2 className="animate-spin" aria-hidden /> : null}{t(host.saving ? "cloud.recipes.saving" : host.signedIn ? "cloud.recipes.use" : "cloud.recipes.signInToUse")}
                </Button>
                <p className="text-sm text-muted-foreground">{t("cloud.recipes.saveNote")}</p>
                {host.problem ? <p role="alert" className="text-sm text-destructive">{host.problem}</p> : null}
            </>}
        </div> : null}
        {saved ? <p role="status" className="flex items-start gap-2 text-sm font-medium">
            <Check className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />{t(saved.already ? "cloud.recipes.already" : "cloud.recipes.saved", { title: saved.title })}
        </p> : null}
        {recipe.use === "clipping" ? <div className="flex flex-col items-start gap-2">
            <Button type="button" size="lg" onClick={() => host.go("/clipping")}>{t("cloud.recipes.openClipping")}<ArrowRight aria-hidden /></Button>
            <p className="text-sm text-muted-foreground">{t("cloud.recipes.clippingNote")}</p>
        </div> : null}
        {unsaved ? null : <Sentence title={t(recipe.use === "clipping" ? "cloud.recipes.orSay" : "cloud.recipes.say")} text={t(`cloud.recipes.sentences.${recipe.id}`, { title: saved?.title ?? title })} />}
        {host.toCloud && recipe.on === "phone" && recipe.use === "say" ? <p className="text-sm text-muted-foreground">{t("cloud.recipes.needsCloud")}</p> : null}
        {!unsaved && host.connect ? <p className="text-sm text-muted-foreground">
            {t("cloud.recipes.notConnected")}{" "}
            <button type="button" onClick={host.connect} className="cursor-pointer rounded font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground">{t("cloud.recipes.connect")}</button>
        </p> : null}
    </section>;
}

function Sentence({ title, text }: { title: string; text: string }) {
    const { t } = useTranslation("workbench");
    const [copied, setCopied] = useState<boolean>();
    useEffect(() => {
        if (copied === undefined) return;
        const timer = setTimeout(() => setCopied(undefined), 2500);
        return () => clearTimeout(timer);
    }, [copied]);
    return <div className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        <blockquote className="m-0 rounded-xl bg-muted px-4 py-3 text-pretty select-all">{text}</blockquote>
        <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">{t("cloud.recipes.changeIt")}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void copy(text).then(setCopied, () => setCopied(false))}>
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                <span aria-live="polite">{t(copied ? "cloud.agents.copied" : copied === false ? "copyFailed" : "cloud.agents.copy")}</span>
            </Button>
        </div>
    </div>;
}

function Needs({ recipe, host }: { recipe: LibraryRecipe; host: RecipesHost }) {
    const { t } = useTranslation("workbench");
    const { id, on, use } = recipe, clipping = use === "clipping";
    const need = (Icon: LucideIcon, title: string, body: string, more?: ReactNode) => <li key={title} className="flex gap-3">
        <Icon className="mt-0.5 size-4.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="text-sm"><span className="font-medium">{title}</span><span className="block text-pretty text-muted-foreground">{body}</span>{more}</span>
    </li>;
    return <section className="md:col-start-2">
        <h2 className="text-base font-semibold">{t("cloud.recipes.needs.title")}</h2>
        <ul className="mt-3 flex flex-col gap-3.5">
            {clipping ? need(Film, t("cloud.recipes.needs.longVideo"), t("cloud.recipes.needs.longVideoBody"))
                : need(Bot, t("cloud.recipes.needs.assistant"), t(on === "computer" ? "cloud.recipes.needs.assistantOnComputer" : "cloud.recipes.needs.assistantBody"), host.connect && use === "save" && !host.saved
                    ? <button type="button" onClick={host.connect} className="cursor-pointer rounded font-medium underline decoration-border underline-offset-4 hover:decoration-foreground">{t("cloud.recipes.connect")}</button> : null)}
            {id === "one-like-another" ? need(Film, t("cloud.recipes.needs.reference"), t("cloud.recipes.needs.referenceBody"), host.signedIn && !host.toCloud
                ? <PageLink path="/made/upload" go={host.go} className="font-medium underline decoration-border underline-offset-4 hover:decoration-foreground">{t("cloud.recipes.needs.referenceUpload")}</PageLink> : null) : null}
            {on === "phone" ? need(UserRound, t("cloud.recipes.needs.account"), t("cloud.recipes.needs.accountBody"))
                : need(Laptop, t("cloud.recipes.needs.computer"), t(clipping ? "cloud.recipes.needs.computerClipping" : host.toCloud ? "cloud.recipes.needs.computerOwnKey" : "cloud.recipes.needs.computerBody"), !clipping && host.toCloud
                    ? <button type="button" onClick={host.toCloud} className="cursor-pointer rounded font-medium underline decoration-border underline-offset-4 hover:decoration-foreground">{t("cloud.ownKey.switchToCloud")}</button> : null)}
            {need(Coins, t("cloud.recipes.cost.title"), t(`cloud.recipes.cost.${clipping ? host.toCloud ? "clippingOwnKey" : "clipping" : on === "phone" ? "credits" : "free"}`))}
        </ul>
    </section>;
}

/** Some examples side by side, for the page visitors see first (../landing/landing). */
export function RecipeStrip({ go, className }: { go: RecipesHost["go"]; className?: string }) {
    return <ul className={cn("grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-4 sm:gap-x-5", className)}>
        {RECIPE_LIBRARY.filter(({ id }) => STRIP.has(id)).map((recipe) => <li key={recipe.id}><Card recipe={recipe} go={go} /></li>)}
    </ul>;
}
const STRIP: ReadonlySet<string> = new Set(["guess-the-city", "a-day-back-then", "map-explainer", "3d-explainer"]);
