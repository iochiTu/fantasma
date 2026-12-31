import "./landing.css";
import { LOCALE_NAMES, SUPPORTED_LOCALES, type Locale } from "@fantasmai/i18n";
import { ArrowDown, ArrowRight, Bot, Check, ChevronDown, Copy, KeyRound, Menu, Pause, Play, Undo2 } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { legalUrl } from "../config";
import { PageControls } from "./controls";
import { DEMOS, type DemoId } from "./demo";
import { cleanIdea, pendingIdea, setPendingIdea } from "./idea";
import { recipesPath } from "../recipes/address";
import { RecipeStrip } from "../recipes/view";
import { LiveCaption, Phone, useBeat, type LandingImage } from "./phone";

/**
 * What visitors see at "/" before they sign in: what they can make and an idea that follows them to Create
 * once signed in (./idea). Everything it says must be true of the app today: no
 * invented numbers or reviews, no tools that don't exist (./demo), nothing about posting without you, and no promised income.
 */

const EXAMPLES = ["cat", "coffee", "candle"] as const;
const PHONES = [
    { id: "ad", image: "reel-ad" },
    { id: "drama", image: "reel-drama" },
    { id: "story", image: "reel-story" },
    { id: "character", image: "reel-character" },
    { id: "tips", image: "reel-tips" },
] as const satisfies readonly { id: string; image: LandingImage }[];
/** The five hero reels stand in an arch: the outer ones sit lower and lean outward. */
const PHONE_PLACES = ["lg:translate-y-14 lg:-rotate-5", "lg:translate-y-4 lg:-rotate-2", "", "lg:translate-y-4 lg:rotate-2", "lg:translate-y-14 lg:rotate-5"];
/** Marks this page's entry in the browser history when it was left from its recipes. */
const LEFT_AT_RECIPES = "fantasmaiRecipes";
const SECTIONS = ["recipes", "how", "assistants", "earn", "features", "price", "faq"] as const;
const POINTS = ["connect", "plan", "control"] as const;
const EARNINGS = [
    { id: "payouts", image: "reel-tips", objectPosition: "center" },
    { id: "clients", image: "clip-source", objectPosition: "17% center" },
    { id: "products", image: "reel-ad", objectPosition: "center" },
    { id: "brands", image: "reel-character", objectPosition: "center" },
] as const satisfies readonly { id: string; image: LandingImage; objectPosition: string }[];
const SCRIPT_PARTS = ["hook", "story", "ending"] as const;
const DEMO_STEPS = ["step1", "step2", "step3", "step4"] as const;
const OFFERS = ["free", "packs", "refund"] as const;
const QUESTIONS = ["edit", "face", "post", "assistant", "money", "own"] as const;
/** Heights of the drawn sound waves, in percent. */
const WAVE = [28, 52, 80, 44, 66, 96, 58, 34, 72, 90, 48, 30, 62, 84, 40, 56, 76, 36, 64, 46, 88, 54, 32, 70];
/** Beats the dubbing example stays in one language. */
const DUB_BEATS = 14;

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sun)]";
const sunButton = `inline-flex cursor-pointer items-center justify-center gap-2 rounded-md bg-[var(--sun)] font-semibold text-[var(--on-sun)] transition-colors hover:bg-[var(--sun-hover)] ${focusRing} [&_svg]:size-4`;
const navButton = `inline-flex size-10 cursor-pointer items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/10 hover:text-white ${focusRing} [&_svg]:size-4`;
const heading = "landing-display text-[clamp(2rem,4.3vw,3.45rem)] leading-[1.06] tracking-[-0.025em] text-balance";
const container = "mx-auto w-full max-w-[1180px] px-5 sm:px-8";
/** Sections take focus when the menu jumps to them, so the Tab key goes on from there. */
const section = "scroll-mt-16 py-12 outline-none sm:py-18";

function Wave({ className = "", lit }: { className?: string; lit?: (index: number) => boolean }) {
    return <span aria-hidden className={`landing-wave flex items-center gap-[3px] ${className}`}>
        {WAVE.map((height, index) => <span key={index} className={`w-full rounded-full ${lit && !lit(index) ? "bg-foreground/18" : "bg-[var(--sun)]"}`}
            style={{ height: `${height}%`, animationDelay: `${(index % 7) * -0.24}s` }} />)}
    </span>;
}

/** The voice step's sound wave, filling up as if it were playing. */
function PlayingWave({ className }: { className?: string }) {
    const beat = useBeat();
    return <Wave className={className} lit={(index) => index <= beat % WAVE.length} />;
}

function Thumb({ image, className = "", objectPosition = "center" }: { image: LandingImage; className?: string; objectPosition?: string }) {
    return <img src={`/landing/${image}.webp`} alt="" loading="lazy" style={{ objectPosition }} className={`object-cover ${className}`} />;
}

export function LandingPage({ invited, onStart, onOwnKey, go }: {
    invited: boolean;
    /** Continue to sign-in, with the idea typed so far ("" for none). */
    onStart: (idea: string) => void;
    /** Continue without an account, with the idea typed so far. */
    onOwnKey?: (idea: string) => void;
    /** Opens another page for visitors: the Recipes page. */
    go: (path: string) => void;
}) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const [idea, setIdea] = useState(pendingIdea);
    const ideaBox = useRef<HTMLTextAreaElement>(null);
    const menuTarget = useRef<string | null>(null);
    const [original, setOriginal] = useState("");
    const example = EXAMPLES.find((id) => idea === t(`cloud.landing.hero.examples.${id}`));
    const tryExample = (id: typeof EXAMPLES[number]) => {
        if (!example) setOriginal(idea);
        setIdea(t(`cloud.landing.hero.examples.${id}`));
        ideaBox.current?.focus();
    };
    const start = () => onStart(cleanIdea(idea));
    /** To the Recipes page. Back finds what was typed, and the page where it was left. */
    const openRecipes = (path: string) => {
        setPendingIdea(idea);
        history.replaceState({ [LEFT_AT_RECIPES]: true }, "", location.href);
        go(path);
    };
    useLayoutEffect(() => {
        if (!(history.state as Record<string, unknown> | null)?.[LEFT_AT_RECIPES]) return;
        history.replaceState(null, "", location.href);
        const section = document.getElementById("recipes");
        section?.focus({ preventScroll: true });
        section?.scrollIntoView({ behavior: "auto" });
    }, []);

    useEffect(() => {
        const before = document.title;
        document.title = t("cloud.landing.pageTitle");
        return () => { document.title = before; };
    }, [t]);

    const goTo = (id: string) => {
        const target = document.getElementById(id);
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    };
    const startButton = <button type="button" onClick={start} className={`${sunButton} h-12 px-6 text-base`}>{t("cloud.landing.start")}<ArrowRight aria-hidden /></button>;

    return <div className="landing h-dvh overflow-x-hidden overflow-y-auto bg-background text-foreground">
        <header className="on-film sticky top-0 z-20 border-b border-white/[0.08] bg-[var(--ink)]/95 text-white backdrop-blur-xl">
            <div className={`${container} flex h-16 items-center gap-2`}>
                <DropdownMenu.Root>
                    <DropdownMenu.Trigger asChild>
                        <button type="button" className={`${navButton} -ml-2 shrink-0 xl:hidden`} aria-label={t("cloud.landing.nav.label")}><Menu aria-hidden /></button>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                        <DropdownMenu.Content align="start" sideOffset={8} className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-48 overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
                            onCloseAutoFocus={(event) => {
                                if (!menuTarget.current) return;
                                event.preventDefault();
                                goTo(menuTarget.current);
                                menuTarget.current = null;
                            }}>
                            {SECTIONS.map((id) => <DropdownMenu.Item key={id} onSelect={() => { menuTarget.current = id; }} className="flex min-h-11 cursor-pointer items-center rounded px-3 outline-none data-highlighted:bg-accent">
                                {t(`cloud.landing.nav.${id}`)}
                            </DropdownMenu.Item>)}
                        </DropdownMenu.Content>
                    </DropdownMenu.Portal>
                </DropdownMenu.Root>
                <span className="flex items-center gap-2 text-lg font-semibold tracking-tight">
                    <span className="size-6 shrink-0 bg-[var(--sun)]" style={{ mask: "url(/logo.svg) center / contain no-repeat" }} />
                    <span className="max-[375px]:sr-only">{t("common:app.name")}</span>
                </span>
                <nav aria-label={t("cloud.landing.nav.label")} className="mx-auto hidden items-center xl:flex">
                    {SECTIONS.map((id) => <a key={id} href={`#${id}`} onClick={(event) => { event.preventDefault(); goTo(id); }}
                        className={`rounded-full px-2.5 py-1.5 text-sm whitespace-nowrap text-white/75 transition-colors hover:bg-white/10 hover:text-white ${focusRing}`}>
                        {t(`cloud.landing.nav.${id}`)}
                    </a>)}
                </nav>
                <div className="ml-auto flex items-center gap-0.5 xl:ml-0">
                    <PageControls buttonClassName={navButton} />
                    <button type="button" onClick={start} className={`cursor-pointer rounded-full px-1 py-2 text-sm font-medium whitespace-nowrap text-white/85 transition-colors hover:bg-white/10 hover:text-white sm:px-3.5 ${focusRing}`}>{t("cloud.signIn.title")}</button>
                    <button type="button" onClick={start} className={`${sunButton} ml-1 h-10 px-4 text-sm whitespace-nowrap max-sm:hidden`}>{t("cloud.signIn.signUp")}</button>
                </div>
            </div>
        </header>

        <main>
            <section className="on-film overflow-hidden bg-[var(--ink)] text-white">
              <div className="relative isolate">
                <div className="landing-scene absolute inset-0 -z-10">
                    <img src={`/landing/${example ?? "cat"}.webp`} alt="" fetchPriority="high" className="size-full object-cover object-[74%_36%]" />
                </div>
                <div className={`${container} pt-[clamp(10rem,48vw,17rem)] pb-9 md:py-12 lg:py-16`}>
                  <div className="max-w-xl md:w-[56%]">
                    {invited ? <p className="mb-6 rounded-full bg-[var(--sun)]/18 px-4 py-1.5 text-sm">{t("common:referral.invitedNote")}</p> : null}
                    <h1 className="landing-display text-[clamp(2rem,5vw,3.65rem)] leading-[1.05] tracking-[-0.035em]">
                        <span className="block text-balance">{t("cloud.landing.hero.titleAgents")}</span>{" "}
                        <span className="block text-balance">{t("cloud.landing.hero.titleYou")}</span>
                    </h1>
                    <p className="mt-4 max-w-[29em] text-base leading-relaxed text-pretty text-white/85 lg:text-lg">{t("cloud.landing.hero.subtitle")}</p>
                    <IdeaForm className="mt-6" box={ideaBox} idea={idea} onChange={setIdea} onSubmit={start} />
                    <p className="mt-3 text-sm text-pretty text-white/85">{t(idea.trim() ? "cloud.landing.hero.next" : "cloud.landing.hero.note")}</p>
                    <div className="mt-5 flex min-h-9 flex-wrap items-center justify-between gap-x-3 text-sm font-medium">
                        <span>{t("cloud.landing.hero.examplesLabel")}</span>
                        {original.trim() || example ? <button type="button" className={`flex min-h-10 cursor-pointer items-center gap-1 underline underline-offset-4 ${focusRing}`}
                            onClick={() => { setIdea(original); setOriginal(""); ideaBox.current?.focus(); }}><Undo2 className="size-4" aria-hidden />{t(original.trim() ? "cloud.landing.hero.restore" : "cloud.box.clearExample")}</button> : null}
                    </div>
                    <div role="group" aria-label={t("cloud.landing.hero.examplesLabel")} className="grid grid-cols-3 gap-2 sm:gap-3">
                        {EXAMPLES.map((id) => <button key={id} type="button" onClick={() => tryExample(id)}
                            aria-pressed={example === id} title={t(`cloud.landing.hero.examples.${id}`)}
                            className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-lg border border-white/20 bg-black/40 p-1.5 text-sm leading-tight font-medium text-pretty transition-colors hover:border-white/60 aria-pressed:border-white aria-pressed:bg-white/20 sm:flex-row sm:gap-2.5 sm:text-left ${focusRing}`}>
                            <img src={`/landing/${id}-small.webp`} alt="" className="h-11 w-full rounded object-cover object-[80%_38%] sm:w-12" />
                            {t(`cloud.landing.hero.labels.${id}`)}
                        </button>)}
                    </div>
                    <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1">
                        <button type="button" onClick={() => goTo("recipes")} className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded text-sm font-semibold hover:underline ${focusRing}`}>
                            <Play className="size-4 fill-current" aria-hidden />{t("cloud.landing.hero.watch")}
                        </button>
                        <button type="button" onClick={() => goTo("assistants")} className={`min-h-11 cursor-pointer rounded text-left text-sm text-pretty text-white/80 underline decoration-white/35 underline-offset-4 hover:decoration-white ${focusRing}`}>
                            {t("cloud.landing.hero.connect")}<ArrowDown className="ml-1 inline size-3.5" aria-hidden />
                        </button>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <section id="recipes" tabIndex={-1} className={section}>
                <div className={container}>
                    <div className="flex flex-wrap items-center justify-between gap-4">
                        <div className="min-w-0 flex-1 basis-lg">
                            <h2 className={heading}>{t("cloud.landing.recipes.title")}</h2>
                            <p className="mt-3 max-w-[40em] text-pretty text-muted-foreground sm:text-lg">{t("cloud.landing.recipes.body")}</p>
                        </div>
                        <a href={recipesPath()} onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey) return; event.preventDefault(); openRecipes(recipesPath()); }}
                            className={`${sunButton} min-h-12 px-5`}>
                            {t("cloud.landing.recipes.all")}<ArrowRight aria-hidden />
                        </a>
                    </div>
                    <RecipeStrip go={openRecipes} className="mt-7" />
                </div>
            </section>

            <section id="how" tabIndex={-1} className={`${section} border-t border-border`}>
                <div className={container}>
                    <h2 className={`${heading} max-w-[19em]`}>{t("cloud.landing.how.title")}</h2>
                    <p className="mt-5 max-w-[42em] text-lg text-pretty text-muted-foreground">{t("cloud.landing.how.intro")}</p>
                    <ol className="mt-12 grid gap-px overflow-hidden rounded-3xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
                        <Step number={1} title={t("cloud.landing.how.script.title")} body={t("cloud.landing.how.script.body")}>
                            <dl className="grid w-full grid-cols-[auto_1fr] gap-x-3.5 gap-y-2 text-sm leading-snug">
                                {SCRIPT_PARTS.map((part) => <div key={part} className="contents">
                                    <dt className="text-[var(--sun-text)]">{t(`cloud.landing.how.script.${part}`)}</dt>
                                    <dd className="m-0">{part === "hook" ? t("cloud.landing.phones.character.line") : t(`cloud.landing.how.script.${part}Line`)}</dd>
                                </div>)}
                            </dl>
                        </Step>
                        <Step number={2} title={t("cloud.landing.how.visuals.title")} body={t("cloud.landing.how.visuals.body")}>
                            <div aria-hidden className="flex h-full w-full gap-2">
                                {(["reel-ad", "reel-drama", "reel-story", "reel-tips"] as const).map((image) => <Thumb key={image} image={image} className="h-full min-w-0 flex-1 rounded-xl" />)}
                            </div>
                        </Step>
                        <Step number={3} title={t("cloud.landing.how.voice.title")} body={t("cloud.landing.how.voice.body")}>
                            <div aria-hidden className="flex h-14 w-full items-center gap-3">
                                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-foreground text-background"><Pause className="size-4" /></span>
                                <PlayingWave className="h-full flex-1" />
                            </div>
                        </Step>
                        <Step number={4} title={t("cloud.landing.how.captions.title")} body={t("cloud.landing.how.captions.body")}>
                            <div className="relative isolate grid h-full w-full place-items-center overflow-hidden rounded-xl px-4 text-center text-xl leading-tight font-extrabold text-white">
                                <Thumb image="reel-drama" objectPosition="50% 28%" className="absolute inset-0 -z-10 size-full" />
                                <div className="absolute inset-0 -z-10 bg-black/35" />
                                <LiveCaption text={t("cloud.landing.how.captions.sample")} />
                            </div>
                        </Step>
                        <Step number={5} title={t("cloud.landing.how.music.title")} body={t("cloud.landing.how.music.body")}>
                            {/* The voice on top, the music quieter under it, and two sound effects. */}
                            <div aria-hidden className="flex w-full flex-col gap-2.5">
                                <Wave className="h-10" />
                                <span className="h-3 rounded-full bg-[var(--sun)]/40" />
                                <span className="flex h-3"><span className="ml-[12%] w-[9%] rounded-full bg-foreground/25" /><span className="ml-[43%] w-[14%] rounded-full bg-foreground/25" /></span>
                            </div>
                        </Step>
                        <Step number={6} title={t("cloud.landing.how.post.title")} body={t("cloud.landing.how.post.body")}>
                            <div className="w-full rounded-xl border border-border bg-background p-3.5 text-sm">
                                <p className="font-medium">{t("cloud.landing.how.post.sample")}</p>
                                <p className="mt-1 text-[var(--sun-text)]">{t("cloud.landing.how.post.tags")}</p>
                                <p className="mt-2.5 flex items-center gap-1.5 text-xs text-muted-foreground"><Copy className="size-3.5" aria-hidden />TikTok · Instagram · YouTube · X</p>
                            </div>
                        </Step>
                    </ol>
                </div>
            </section>

            <section id="assistants" tabIndex={-1} className={`on-film ${section} relative isolate overflow-hidden border-t border-white/[0.08] bg-[var(--ink)] text-white`}>
                {/* On phones the example comes right after the promise, before the small print. */}
                <div className={`${container} grid gap-x-14 gap-y-10 lg:grid-cols-[0.95fr_1.15fr] lg:grid-rows-[auto_1fr]`}>
                    <div>
                        <h2 className={heading}>{t("cloud.landing.assistants.title")}</h2>
                        <p className="mt-5 max-w-[36em] text-lg text-pretty text-white/78">{t("cloud.landing.assistants.intro")}</p>
                    </div>
                    <AssistantDemo />
                    <div>
                        <dl className="divide-y divide-white/12 border-y border-white/12">
                            {POINTS.map((id) => <div key={id} className="py-4">
                                <dt className="font-semibold">{t(`cloud.landing.assistants.${id}.title`)}</dt>
                                <dd className="m-0 mt-0.5 text-white/72">{t(`cloud.landing.assistants.${id}.body`)}</dd>
                            </div>)}
                        </dl>
                        <div className="mt-8">{startButton}</div>
                        <p className="mt-5 max-w-[40em] text-sm text-white/65">{t("cloud.landing.assistants.others")}</p>
                    </div>
                </div>
                <ul aria-label={t("cloud.landing.hero.gallery")} className="hide-scrollbar mx-auto mt-12 flex max-w-[1260px] snap-x snap-mandatory scroll-px-5 gap-4 overflow-x-auto px-5 pb-5 sm:scroll-px-8 sm:px-8 lg:justify-center lg:gap-5 lg:overflow-visible lg:pb-16">
                    {PHONES.map(({ id, image }, index) => <li key={id} style={{ animationDelay: `${Math.abs(index - 2) * 90}ms` }}
                        className={`landing-rise w-[214px] shrink-0 snap-start lg:w-auto lg:max-w-[222px] lg:flex-1 ${PHONE_PLACES[index]}`}>
                        <Phone image={image} label={t(`cloud.landing.phones.${id}.label`)} line={t(`cloud.landing.phones.${id}.line`)} offset={index * 3} className="shadow-2xl shadow-black/70" />
                    </li>)}
                </ul>
            </section>

            <section id="earn" tabIndex={-1} className={section}>
                <div className={container}>
                    <h2 className={`${heading} max-w-[14em]`}>{t("cloud.landing.earn.title")}</h2>
                    <p className="mt-5 max-w-[42em] text-lg text-pretty text-muted-foreground">{t("cloud.landing.earn.intro")}</p>
                    <ul className="mt-10 divide-y divide-border border-y border-border">
                        {EARNINGS.map(({ id, image, objectPosition }) => <li key={id} className="grid grid-cols-[4.5rem_1fr] gap-x-5 py-6 lg:grid-cols-[4.5rem_0.8fr_1.25fr_1.1fr] lg:items-center lg:gap-x-9">
                            <Thumb image={image} objectPosition={objectPosition} className="aspect-9/16 w-full rounded-lg max-lg:row-span-3" />
                            <div>
                                <h3 className="text-xl font-semibold tracking-tight sm:text-2xl">{t(`cloud.landing.earn.${id}.title`)}</h3>
                                <p className="text-sm text-muted-foreground">{t(`cloud.landing.earn.${id}.tag`)}</p>
                            </div>
                            <p className="mt-2.5 text-pretty text-muted-foreground lg:mt-0">{t(`cloud.landing.earn.${id}.body`)}</p>
                            <p className="mt-2.5 flex items-start gap-2.5 text-pretty lg:mt-0">
                                <Check className="mt-1 size-4 shrink-0 text-[var(--sun-text)]" strokeWidth={2.5} aria-hidden />{t(`cloud.landing.earn.${id}.agentRole`, { count: SUPPORTED_LOCALES.length })}
                            </p>
                        </li>)}
                    </ul>
                    <div className="mt-8 flex flex-col items-start gap-x-8 gap-y-5 sm:flex-row sm:items-center">
                        <div className="shrink-0">{startButton}</div>
                        <p className="max-w-[48em] text-sm text-pretty text-muted-foreground">{t("cloud.landing.earn.note")}</p>
                    </div>
                </div>
            </section>

            <section id="features" tabIndex={-1} className={`${section} border-t border-border`}>
                <div className={container}>
                    <h2 className={`${heading} max-w-[14em]`}>{t("cloud.landing.features.title")}</h2>
                    <div className="mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-6">
                        <Feature className="lg:col-span-3" title={t("cloud.landing.features.series.title")} body={t("cloud.landing.features.series.body")}>
                            <div className="grid h-full grid-cols-3 gap-3">
                                {(["series-ep1", "series-ep2"] as const).map((image, index) => <div key={image} className="relative min-h-0 overflow-hidden rounded-2xl bg-[var(--ink)]">
                                    <Thumb image={image} objectPosition="50% 20%" className="size-full" />
                                    <span className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/85 to-transparent px-3 pt-8 pb-2.5 text-xs font-medium text-white">
                                        {t("cloud.landing.features.series.episode", { number: index + 1 })}
                                    </span>
                                </div>)}
                                <div className="flex flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-foreground/30 p-3 text-center text-xs">
                                    <span className="font-medium">{t("cloud.landing.features.series.episode", { number: 3 })}</span>
                                    <span className="text-balance text-muted-foreground">{t("cloud.landing.features.series.locked")}</span>
                                </div>
                            </div>
                        </Feature>

                        <Feature className="lg:col-span-3" title={t("cloud.landing.features.clipping.title")} body={t("cloud.landing.features.clipping.body")}>
                            <div aria-hidden className="flex h-full items-center gap-3">
                                <div className="flex min-w-0 flex-1 flex-col gap-3">
                                    <Thumb image="clip-source" className="aspect-video w-full rounded-xl" />
                                    <Wave className="h-7" lit={(index) => (index > 2 && index < 8) || (index > 14 && index < 20)} />
                                </div>
                                <Phone lazy image="clip-source" objectPosition="17% center" line={t("cloud.landing.features.clipping.lineOne")} className="h-full max-sm:hidden" captionClassName="text-xs" />
                                <Phone lazy image="clip-source" objectPosition="85% center" line={t("cloud.landing.features.clipping.lineTwo")} offset={4} className="h-full" captionClassName="text-xs" />
                            </div>
                        </Feature>

                        <Feature className="lg:col-span-2" title={t("cloud.landing.features.hooks.title")} body={t("cloud.landing.features.hooks.body")}>
                            <ol className="flex h-full flex-col justify-center gap-2 text-sm">
                                {(["one", "two", "three"] as const).map((id, index) => <li key={id} className={`flex items-center justify-between gap-3 rounded-xl px-3.5 py-2 leading-snug ${index === 1 ? "bg-[var(--sun)] font-medium text-[var(--on-sun)]" : "bg-foreground/6"}`}>
                                    {t(`cloud.landing.features.hooks.${id}`)}
                                    {index === 1 ? <span className="flex shrink-0 items-center gap-1 text-xs"><Check className="size-3.5" strokeWidth={2.5} aria-hidden />{t("cloud.landing.features.hooks.pick")}</span> : null}
                                </li>)}
                            </ol>
                        </Feature>

                        <Feature className="lg:col-span-2" title={t("cloud.landing.features.dubbing.title", { count: SUPPORTED_LOCALES.length })} body={t("cloud.landing.features.dubbing.body")}>
                            <DubbedReel first={i18n.language as Locale} />
                        </Feature>

                        <Feature className="md:col-span-2 lg:col-span-2" title={t("cloud.landing.features.studio.title")} body={t("cloud.landing.features.studio.body")}>
                            <div aria-hidden className="relative flex h-full flex-col justify-center gap-2">
                                <div className="flex h-18 gap-1.5">
                                    {(["series-ep1", "reel-drama", "reel-story", "reel-ad", "reel-tips"] as const).map((image, index) => <Thumb key={image} image={image} className={`h-full min-w-0 flex-1 rounded-md ${index === 1 ? "outline-2 outline-offset-1 outline-[var(--sun)]" : ""}`} />)}
                                </div>
                                <div className="flex h-5 gap-1.5"><span className="w-2/5 rounded-md bg-foreground/18" /><span className="w-1/4 rounded-md bg-foreground/18" /><span className="flex-1 rounded-md bg-foreground/18" /></div>
                                <span className="h-5 rounded-md bg-[var(--sun)]/45" />
                            </div>
                        </Feature>
                    </div>
                </div>
            </section>

            <section id="price" tabIndex={-1} className={`${section} border-t border-border`}>
                <div className={container}>
                    <h2 className={`${heading} max-w-[14em]`}>{t("cloud.landing.price.title")}</h2>
                    <dl className="mt-10 grid gap-x-10 gap-y-7 md:grid-cols-3">
                        {OFFERS.map((id) => <div key={id} className="border-t-2 border-foreground/80 pt-4">
                            <dt className="text-xl font-semibold tracking-tight">{t(`cloud.landing.price.${id}.title`)}</dt>
                            <dd className="m-0 mt-1.5 text-pretty text-muted-foreground">{t(`cloud.landing.price.${id}.body`)}</dd>
                        </div>)}
                    </dl>
                    <div className="mt-10 flex flex-wrap items-center gap-3">
                        {startButton}
                        {onOwnKey ? <button type="button" onClick={() => onOwnKey(cleanIdea(idea))} className={`inline-flex h-12 cursor-pointer items-center gap-2 rounded-full border border-border px-5 font-medium transition-colors hover:bg-accent ${focusRing}`}>
                            <KeyRound className="size-4" aria-hidden />{t("cloud.ownKey.useOwnKeys")}
                        </button> : null}
                    </div>
                    {onOwnKey ? <p className="mt-4 text-sm text-muted-foreground">{t("cloud.landing.price.ownKeys")}</p> : null}
                </div>
            </section>

            <section id="faq" tabIndex={-1} className={`${section} border-t border-border`}>
                <div className={`${container} grid gap-10 lg:grid-cols-[1fr_1.9fr]`}>
                    <h2 className={heading}>{t("cloud.landing.faq.title")}</h2>
                    <div>
                        {QUESTIONS.map((id) => <details key={id} className="group border-b border-border first:border-t">
                            <summary className={`flex cursor-pointer items-center justify-between gap-4 rounded py-5 text-lg font-medium ${focusRing}`}>
                                {t(`cloud.landing.faq.${id}.question`)}<ChevronDown className="size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
                            </summary>
                            <p className="max-w-[44em] pb-6 text-pretty text-muted-foreground">{t(`cloud.landing.faq.${id}.answer`)}</p>
                        </details>)}
                    </div>
                </div>
            </section>

            <section className="on-film relative isolate overflow-hidden bg-[var(--ink)] text-white">
                <img src="/landing/final-bg.webp" alt="" loading="lazy" className="absolute inset-0 -z-20 size-full object-cover object-[78%_center]" />
                <div className="absolute inset-0 -z-10 bg-linear-to-r from-[var(--ink)]/95 via-[var(--ink)]/70 to-[var(--ink)]/15 max-sm:to-[var(--ink)]/60" />
                <div className={`${container} py-20 sm:py-32`}>
                    <h2 className="landing-display max-w-[12em] text-[clamp(2.35rem,5.4vw,4.35rem)] leading-[1.04] tracking-[-0.03em] text-balance">{t("cloud.landing.final.title")}</h2>
                    <IdeaForm className="mt-9" idea={idea} onChange={setIdea} onSubmit={start} />
                </div>
            </section>
        </main>

        <footer className="on-film border-t border-white/[0.08] bg-[var(--ink)] py-10 text-sm text-white/65">
            <div className={`${container} flex flex-col gap-4`}>
                <div className="flex flex-wrap gap-x-6 gap-y-2">
                    <a className={`rounded transition-colors hover:text-white ${focusRing}`} href={legalUrl("terms", i18n.language)} target="_blank" rel="noreferrer">{t("cloud.landing.footer.terms")}</a>
                    <a className={`rounded transition-colors hover:text-white ${focusRing}`} href={legalUrl("privacy", i18n.language)} target="_blank" rel="noreferrer">{t("cloud.landing.footer.privacy")}</a>
                    <span>{t("common:app.builtOn")}</span>
                </div>
                <p className="max-w-[70em] text-xs leading-relaxed text-white/60">{t("cloud.landing.footer.trademarks")}</p>
            </div>
        </footer>
    </div>;
}

/** The prompt bar, at the top and again at the end of the page; both hold the same idea. */
function IdeaForm({ idea, onChange, onSubmit, box, className }: {
    idea: string; onChange: (idea: string) => void; onSubmit: () => void; box?: Ref<HTMLTextAreaElement>; className: string;
}) {
    const { t } = useTranslation("workbench");
    return <form className={`w-full max-w-2xl ${className}`} onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
        <div className="flex flex-col gap-2 on-paper rounded-lg bg-white p-2.5 text-left text-[var(--ink)] focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-[#8ccbf2] sm:flex-row sm:items-end">
            <textarea ref={box} rows={2} maxLength={1000} value={idea} onChange={(event) => onChange(event.target.value)}
                onKeyDown={(event) => {
                    if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    onSubmit();
                }}
                aria-label={t("cloud.landing.hero.ideaLabel")} placeholder={t("cloud.landing.hero.placeholder")}
                className="min-w-0 flex-1 bg-transparent px-3.5 py-2 text-base outline-none placeholder:text-[var(--ink)]/60" />
            <button type="submit" className={`${sunButton} h-12 px-5 text-base whitespace-nowrap`}>{t(idea.trim() ? "cloud.landing.hero.make" : "cloud.landing.start")}<ArrowRight aria-hidden /></button>
        </div>
    </form>;
}

/** What an assistant does with Fantasmai for three kinds of request (./demo). */
function AssistantDemo() {
    const { t } = useTranslation("workbench");
    const [chosen, setChosen] = useState<DemoId>("series");
    const panel = useId();
    const demo = DEMOS.find((item) => item.id === chosen) ?? DEMOS[0];
    const text = (key: "user" | "reply" | "where" | "step1" | "step2" | "step3" | "step4") => t(`cloud.landing.assistants.demos.${demo.id}.${key}`);
    return <figure aria-label={t("cloud.landing.assistants.chat.label")} className="m-0 self-start overflow-hidden rounded-lg border border-white/14 bg-[var(--ink-elevated)] lg:row-span-2">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 border-b border-white/10 px-5 py-3 sm:px-6">
            <span className="flex items-center gap-2 text-sm font-medium text-white/80"><Bot className="size-4 text-[var(--sun)]" aria-hidden />{t("cloud.landing.assistants.chat.assistant")}</span>
            <div role="group" aria-label={t("cloud.landing.assistants.presetsLabel")} className="-mx-1.5 flex flex-wrap gap-1">
                {DEMOS.map(({ id }) => <button key={id} type="button" aria-pressed={id === demo.id} aria-controls={panel} onClick={() => setChosen(id)}
                    className={`cursor-pointer rounded-full px-3.5 py-1.5 text-sm font-medium whitespace-nowrap transition-colors ${focusRing} ${id === demo.id
                        ? "bg-[var(--sun)] text-[var(--on-sun)]" : "text-white/75 hover:bg-white/10 hover:text-white"}`}>
                    {t(`cloud.landing.assistants.demos.${id}.tab`)}
                </button>)}
            </div>
        </div>
        <div id={panel} className="p-5 sm:p-6">
            <p className="ml-auto w-fit max-w-[92%] rounded-2xl rounded-br-sm bg-white px-4 py-3 text-pretty text-[var(--ink)]">{text("user")}</p>
            <div key={demo.id} className="mt-6 grid gap-6 sm:grid-cols-[1fr_186px]">
                <div className="flex flex-col gap-5">
                    <ol className="flex flex-col gap-3.5">
                        {demo.tools.map((tool, index) => <li key={tool} className="landing-rise flex items-start gap-3" style={{ animationDelay: `${index * 140}ms` }}>
                            <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-[var(--mint)]/18 text-[var(--mint)]"><Check className="size-3" strokeWidth={3} aria-hidden /></span>
                            <span className="min-w-0 leading-snug">{text(DEMO_STEPS[index])}</span>
                        </li>)}
                    </ol>
                    <p className="landing-rise border-t border-white/12 pt-4 text-pretty text-white/90" style={{ animationDelay: "560ms" }}>{text("reply")}</p>
                </div>
                <Phone lazy image={demo.image} objectPosition={demo.objectPosition} line={t(demo.line)} captionClassName="text-base" className="self-start max-sm:mx-auto max-sm:w-48" />
            </div>
            <figcaption className="mt-5 text-sm text-white/65">{text("where")}</figcaption>
        </div>
    </figure>;
}

/** One video whose caption goes through every language the app dubs into, starting with the reader's. */
function DubbedReel({ first }: { first: Locale }) {
    const { i18n } = useTranslation("workbench");
    const turn = Math.floor(useBeat() / DUB_BEATS);
    const locales = [first, ...SUPPORTED_LOCALES.filter((locale) => locale !== first)];
    const spoken = locales[turn % locales.length];
    return <div className="flex h-full items-center gap-5">
        <Phone lazy image="reel-ad" lang={spoken} line={i18n.getFixedT(spoken, "workbench")("cloud.landing.phones.ad.line")} captionClassName="text-xs" className="h-full shrink-0" />
        <ul className="flex flex-col items-start gap-1 text-sm">
            {locales.map((locale) => <li key={locale} lang={locale} className={`rounded-full px-3 py-1 transition-colors ${locale === spoken ? "bg-[var(--sun)] font-medium text-[var(--on-sun)]" : "text-muted-foreground"}`}>{LOCALE_NAMES[locale]}</li>)}
        </ul>
    </div>;
}

/** One step from idea to post, with a small picture of what it makes. */
function Step({ number, title, body, children }: { number: number; title: string; body: string; children: ReactNode }) {
    return <li className="flex flex-col bg-card p-6 sm:p-7">
        <div className="flex h-36 items-center">{children}</div>
        <h3 className="mt-6 text-xl font-semibold tracking-tight"><span aria-hidden className="mr-2.5 font-normal text-[var(--sun-text)] tabular-nums">{number}</span>{title}</h3>
        <p className="mt-1.5 text-pretty text-muted-foreground">{body}</p>
    </li>;
}

function Feature({ title, body, className, children }: { title: string; body: string; className: string; children: ReactNode }) {
    return <article className={`flex flex-col rounded-3xl border border-border bg-card p-6 sm:p-7 ${className}`}>
        <div className="h-46">{children}</div>
        <h3 className="mt-6 text-xl font-semibold tracking-tight">{title}</h3>
        <p className="mt-1.5 text-pretty text-muted-foreground">{body}</p>
    </article>;
}
