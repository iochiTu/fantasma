import "./landing.css";
import { LOCALE_NAMES, SUPPORTED_LOCALES } from "@fantasmai/i18n";
import { ArrowRight, Check, ChevronDown, Copy, KeyRound, Pause } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { legalUrl } from "../config";
import { PageControls } from "./controls";
import { cleanIdea, pendingIdea } from "./idea";
import { LiveCaption, Phone, useBeat, type StudioImage } from "./phone";

/**
 * What visitors see at "/" before they sign in: what Fantasmai makes, how it works with ChatGPT and Claude, and a box
 * for a first idea, which opens as a new Short once they have signed in (./idea). It only promises what the app does:
 * no invented numbers or reviews, nothing about posting by itself, and no promised income.
 */

const EXAMPLES = ["cat", "coffee", "candle"] as const;
const PHONES = [
    { id: "ad", image: "citrus" },
    { id: "drama", image: "rush" },
    { id: "story", image: "orbit" },
    { id: "character", image: "plush" },
    { id: "tips", image: "coast" },
] as const satisfies readonly { id: string; image: StudioImage }[];
/** The row bends like an arch: the outer videos sit lower and lean outwards. */
const PHONE_PLACES = ["lg:translate-y-16 lg:-rotate-6", "lg:translate-y-5 lg:-rotate-3", "", "lg:translate-y-5 lg:rotate-3", "lg:translate-y-16 lg:rotate-6"];
const SECTIONS = ["how", "assistants", "features", "earn", "faq"] as const;
const POINTS = ["connect", "plan", "control"] as const;
const CHAT_STEPS = ["script", "visuals", "voice", "captions"] as const;
const EARNINGS = ["payouts", "brands", "products", "clients"] as const;
const OFFERS = ["free", "packs", "refund"] as const;
const QUESTIONS = ["edit", "face", "post", "assistant", "money", "own"] as const;
/** Heights of the drawn sound waves, in percent. */
const WAVE = [28, 52, 80, 44, 66, 96, 58, 34, 72, 90, 48, 30, 62, 84, 40, 56, 76, 36, 64, 46, 88, 54, 32, 70];

const sunButton = "inline-flex cursor-pointer items-center justify-center gap-2 rounded-full bg-[var(--sun)] font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--sun-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sun)] [&_svg]:size-4";
const navButton = "inline-flex size-9 cursor-pointer items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white [&_svg]:size-4";
const heading = "font-serif text-[clamp(2rem,4.4vw,3.5rem)] leading-[1.06] tracking-[-0.025em] text-balance";
const container = "mx-auto w-full max-w-[1160px] px-5 sm:px-8";

function Wave({ className = "", lit }: { className?: string; lit?: (index: number) => boolean }) {
    return <span aria-hidden className={`landing-wave flex items-center gap-[3px] ${className}`}>
        {WAVE.map((height, index) => <span key={index} className={`w-full rounded-full ${lit && !lit(index) ? "bg-foreground/20" : "bg-[var(--sun)]"}`}
            style={{ height: `${height}%`, animationDelay: `${(index % 7) * -0.24}s` }} />)}
    </span>;
}

function Thumb({ image, className = "" }: { image: StudioImage; className?: string }) {
    return <img src={`/studio/${image}.webp`} alt="" loading="lazy" className={`object-cover ${className}`} />;
}

export function LandingPage({ invited, onStart, onSignIn, onOwnKey }: {
    invited: boolean;
    /** Continue to sign-in, with the idea typed so far ("" for none). */
    onStart: (idea: string) => void;
    onSignIn: () => void;
    /** Continue without an account, with the idea typed so far. */
    onOwnKey?: (idea: string) => void;
}) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const [idea, setIdea] = useState(pendingIdea);
    const ideaBox = useRef<HTMLTextAreaElement>(null);
    const beat = useBeat();
    const start = () => onStart(cleanIdea(idea));

    useEffect(() => {
        const before = document.title;
        document.title = t("cloud.landing.pageTitle");
        return () => { document.title = before; };
    }, [t]);

    const goTo = (id: string) => document.getElementById(id)?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });

    return <div className="landing h-dvh overflow-x-hidden overflow-y-auto bg-background text-foreground">
        <header className="sticky top-0 z-20 bg-[#0b1226]/90 text-white backdrop-blur-md">
            <div className={`${container} flex h-16 items-center gap-2`}>
                <span className="flex items-center gap-2 text-lg font-semibold tracking-tight">
                    <span className="size-6 shrink-0 bg-current" style={{ mask: "url(/logo.svg) center / contain no-repeat" }} />{t("common:app.name")}
                </span>
                <nav aria-label={t("cloud.landing.nav.label")} className="mx-auto hidden items-center gap-1 lg:flex">
                    {SECTIONS.map((id) => <a key={id} href={`#${id}`} onClick={(event) => { event.preventDefault(); goTo(id); }}
                        className="rounded-full px-3 py-1.5 text-sm text-white/75 transition-colors hover:bg-white/10 hover:text-white">
                        {t(`cloud.landing.nav.${id}`)}
                    </a>)}
                </nav>
                <div className="ml-auto flex items-center gap-0.5 lg:ml-0">
                    <PageControls buttonClassName={navButton} />
                    <button type="button" onClick={onSignIn} className="ml-1 cursor-pointer rounded-full px-3 py-1.5 text-sm font-medium whitespace-nowrap text-white hover:bg-white/10">{t("cloud.signIn.title")}</button>
                    <button type="button" onClick={start} className={`${sunButton} ml-1 h-9 px-4 text-sm whitespace-nowrap max-sm:hidden`}>{t("cloud.landing.start")}</button>
                </div>
            </div>
        </header>

        <main>
            <section className="relative isolate -mt-16 overflow-hidden bg-[var(--ink)] pt-16 text-white">
                <img src="/studio/sky.webp" alt="" fetchPriority="high" className="absolute inset-0 -z-10 size-full object-cover object-[46%_center] sm:object-[72%_center]" />
                <div className="absolute inset-0 -z-10 bg-linear-to-b from-[#0b1226]/85 via-[#0b1226]/55 to-[#0b1226]" />
                <div className={`${container} flex flex-col items-center pt-14 text-center sm:pt-20`}>
                    {invited ? <p className="mb-6 rounded-full bg-white/15 px-4 py-1.5 text-sm">{t("common:referral.invitedNote")}</p> : null}
                    <h1 className="max-w-[13em] font-serif text-[clamp(2.6rem,7vw,5.25rem)] leading-[1.02] tracking-[-0.035em] text-balance">{t("cloud.landing.hero.title")}</h1>
                    <p className="mt-6 max-w-[38em] text-lg text-pretty text-white/85">{t("cloud.landing.hero.subtitle")}</p>

                    <form className="mt-9 w-full max-w-2xl" onSubmit={(event) => { event.preventDefault(); start(); }}>
                        <div className="flex flex-col gap-2 rounded-3xl bg-white p-2.5 text-left text-[#0b1226] shadow-2xl shadow-black/40 focus-within:outline-3 focus-within:outline-[var(--sun)] sm:flex-row sm:items-end">
                            <textarea ref={ideaBox} rows={2} maxLength={1000} value={idea} onChange={(event) => setIdea(event.target.value)}
                                onKeyDown={(event) => {
                                    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
                                    event.preventDefault();
                                    start();
                                }}
                                aria-label={t("cloud.landing.hero.ideaLabel")} placeholder={t("cloud.landing.hero.placeholder")}
                                className="min-w-0 flex-1 bg-transparent px-3 py-2 text-base outline-none placeholder:text-[#0b1226]/60" />
                            <button type="submit" className={`${sunButton} h-12 px-6 text-base whitespace-nowrap`}>{t("cloud.landing.hero.make")}<ArrowRight aria-hidden /></button>
                        </div>
                    </form>
                    <div role="group" aria-label={t("cloud.landing.hero.examplesLabel")} className="mt-4 flex flex-wrap justify-center gap-2">
                        {EXAMPLES.map((id) => <button key={id} type="button" onClick={() => { setIdea(t(`cloud.landing.hero.examples.${id}`)); ideaBox.current?.focus(); }}
                            className="cursor-pointer rounded-full border border-white/30 bg-[#0b1226]/45 px-3.5 py-1.5 text-sm text-white/90 transition-colors hover:border-white/60 hover:text-white">
                            {t(`cloud.landing.hero.examples.${id}`)}
                        </button>)}
                    </div>
                    <p className="mt-5 text-sm text-balance text-white/75">{t("cloud.landing.hero.note")}</p>
                </div>

                <ul aria-label={t("cloud.landing.hero.gallery")} className="hide-scrollbar mx-auto mt-14 flex max-w-[1240px] snap-x snap-mandatory gap-4 overflow-x-auto px-5 pb-16 sm:px-8 lg:justify-center lg:gap-5 lg:overflow-visible lg:pb-28">
                    {PHONES.map(({ id, image }, index) => <li key={id} className={`w-[210px] shrink-0 snap-center lg:w-auto lg:max-w-[218px] lg:flex-1 ${PHONE_PLACES[index]}`}>
                        <Phone image={image} label={t(`cloud.landing.phones.${id}.label`)} line={t(`cloud.landing.phones.${id}.line`)} beat={beat + index * 3} className="shadow-2xl shadow-black/50" />
                    </li>)}
                </ul>
            </section>

            <section id="how" className="scroll-mt-16 py-20 sm:py-28">
                <div className={container}>
                    <h2 className={`${heading} max-w-[19em]`}>{t("cloud.landing.how.title")}</h2>
                    <p className="mt-5 max-w-[42em] text-lg text-muted-foreground">{t("cloud.landing.how.intro")}</p>
                    <ol className="mt-12 grid gap-px overflow-hidden rounded-3xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
                        <Step title={t("cloud.landing.how.script.title")} body={t("cloud.landing.how.script.body")}>
                            <div className="flex w-full flex-col gap-2.5 text-sm">
                                <p className="border-l-2 border-[var(--sun)] pl-3 font-medium">{t("cloud.landing.phones.character.line")}</p>
                                {["w-11/12", "w-4/5", "w-3/5"].map((width) => <span key={width} aria-hidden className={`ml-3.5 h-2 rounded-full bg-foreground/12 ${width}`} />)}
                            </div>
                        </Step>
                        <Step title={t("cloud.landing.how.visuals.title")} body={t("cloud.landing.how.visuals.body")}>
                            <div aria-hidden className="flex h-full w-full gap-2">
                                {(["plush", "orbit", "rush", "coast"] as const).map((image) => <Thumb key={image} image={image} className="h-full min-w-0 flex-1 rounded-lg" />)}
                            </div>
                        </Step>
                        <Step title={t("cloud.landing.how.voice.title")} body={t("cloud.landing.how.voice.body")}>
                            <div aria-hidden className="flex h-14 w-full items-center gap-3">
                                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-foreground text-background"><Pause className="size-4" /></span>
                                <Wave className="h-full flex-1" lit={(index) => index <= beat % WAVE.length} />
                            </div>
                        </Step>
                        <Step title={t("cloud.landing.how.captions.title")} body={t("cloud.landing.how.captions.body")}>
                            <div className="relative isolate grid h-full w-full place-items-center overflow-hidden rounded-xl px-4 text-center text-xl leading-tight font-extrabold text-white">
                                <Thumb image="silk" className="absolute inset-0 -z-10 size-full object-[50%_30%]" />
                                <LiveCaption text={t("cloud.landing.how.captions.sample")} beat={beat} />
                            </div>
                        </Step>
                        <Step title={t("cloud.landing.how.music.title")} body={t("cloud.landing.how.music.body")}>
                            <div aria-hidden className="flex w-full flex-col gap-2">
                                <span className="h-7 rounded-lg bg-[var(--sun)]/85" />
                                <span className="relative h-7 overflow-hidden rounded-lg bg-primary/20"><Wave className="absolute inset-x-2 inset-y-1 opacity-70" /></span>
                                <span className="flex h-7 gap-2"><span className="w-1/6 rounded-lg bg-foreground/15" /><span className="ml-[38%] w-1/5 rounded-lg bg-foreground/15" /></span>
                            </div>
                        </Step>
                        <Step title={t("cloud.landing.how.post.title")} body={t("cloud.landing.how.post.body")}>
                            <div className="w-full rounded-xl border border-border bg-background p-3.5 text-sm">
                                <p>{t("cloud.landing.how.post.sample")}</p>
                                <p className="mt-1 text-[var(--sun-text)]">{t("cloud.landing.how.post.tags")}</p>
                                <p className="mt-2.5 flex items-center gap-1.5 text-xs text-muted-foreground"><Copy className="size-3.5" aria-hidden />TikTok · Instagram · YouTube · X</p>
                            </div>
                        </Step>
                    </ol>
                </div>
            </section>

            <section id="assistants" className="scroll-mt-16 bg-[var(--ink)] py-20 text-white sm:py-28">
                <div className={`${container} grid items-center gap-14 lg:grid-cols-[1.05fr_1fr]`}>
                    <div>
                        <h2 className={heading}>{t("cloud.landing.assistants.title")}</h2>
                        <p className="mt-5 max-w-[36em] text-lg text-white/80">{t("cloud.landing.assistants.intro")}</p>
                        <dl className="mt-9 flex flex-col gap-5">
                            {POINTS.map((id) => <div key={id} className="border-l-2 border-[var(--sun)] pl-5">
                                <dt className="text-lg font-semibold">{t(`cloud.landing.assistants.${id}.title`)}</dt>
                                <dd className="m-0 mt-0.5 text-white/75">{t(`cloud.landing.assistants.${id}.body`)}</dd>
                            </div>)}
                        </dl>
                        <button type="button" onClick={start} className={`${sunButton} mt-9 h-12 px-6 text-base`}>{t("cloud.landing.start")}<ArrowRight aria-hidden /></button>
                        <p className="mt-6 max-w-[40em] text-sm text-white/65">{t("cloud.landing.assistants.others")}</p>
                    </div>
                    <figure aria-label={t("cloud.landing.assistants.chat.label")} className="m-0 rounded-[1.75rem] bg-white/6 p-5 ring-1 ring-white/12 sm:p-6">
                        <p className="ml-auto w-fit max-w-[88%] rounded-2xl rounded-br-md bg-white px-4 py-3 text-[#0b1226]">{t("cloud.landing.assistants.chat.user")}</p>
                        <p className="mt-6 text-sm font-semibold text-white/65">{t("cloud.landing.assistants.chat.assistant")}</p>
                        <div className="mt-3 grid gap-5 sm:grid-cols-[1fr_170px]">
                            <div className="flex flex-col gap-5">
                                <ul className="flex flex-col gap-2.5 text-sm">
                                    {CHAT_STEPS.map((id) => <li key={id} className="flex items-start gap-2.5">
                                        <span className="mt-0.5 grid size-4.5 shrink-0 place-items-center rounded-full bg-[var(--sun)] text-[var(--ink)]"><Check className="size-3" strokeWidth={3} aria-hidden /></span>
                                        {t(`cloud.landing.assistants.chat.${id}`)}
                                    </li>)}
                                </ul>
                                <p className="text-pretty">{t("cloud.landing.assistants.chat.reply")}</p>
                            </div>
                            <Phone image="plush" lazy line={t("cloud.landing.how.post.sample")} beat={beat} captionClassName="text-base" className="max-sm:mx-auto max-sm:w-44" />
                        </div>
                    </figure>
                </div>
            </section>

            <section id="features" className="scroll-mt-16 py-20 sm:py-28">
                <div className={container}>
                    <h2 className={`${heading} max-w-[14em]`}>{t("cloud.landing.features.title")}</h2>
                    <div className="mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-6">
                        <Feature className="lg:col-span-3" title={t("cloud.landing.features.series.title")} body={t("cloud.landing.features.series.body")}>
                            <div className="flex h-full items-end gap-3">
                                {(["30% 40%", "60% 25%", "85% 55%"] as const).map((position, index) => <div key={position} className="relative h-full flex-1 overflow-hidden rounded-xl">
                                    <img src="/studio/silk.webp" alt="" loading="lazy" className="size-full object-cover" style={{ objectPosition: position, transform: `scale(${1 + index * 0.18})` }} />
                                    <span className="absolute bottom-2 left-2 rounded-full bg-black/65 px-2.5 py-0.5 text-xs font-medium text-white">{t("cloud.landing.features.series.episode", { number: index + 1 })}</span>
                                </div>)}
                            </div>
                        </Feature>
                        <Feature className="lg:col-span-3" title={t("cloud.landing.features.clipping.title")} body={t("cloud.landing.features.clipping.body")}>
                            <div aria-hidden className="flex h-full flex-col justify-between">
                                <Wave className="h-[34%]" lit={(index) => (index > 2 && index < 7) || (index > 10 && index < 14) || (index > 17 && index < 22)} />
                                <div className="flex h-[56%] justify-around">
                                    {(["coast", "rush", "citrus"] as const).map((image) => <Thumb key={image} image={image} className="aspect-9/16 h-full rounded-lg" />)}
                                </div>
                            </div>
                        </Feature>
                        <Feature className="lg:col-span-2" title={t("cloud.landing.features.hooks.title")} body={t("cloud.landing.features.hooks.body")}>
                            <ol className="flex h-full flex-col justify-center gap-2 text-sm">
                                {(["one", "two", "three"] as const).map((id, index) => <li key={id} className={`rounded-xl px-3.5 py-2.5 ${index === 1 ? "bg-[var(--sun)] font-medium text-[var(--ink)]" : "bg-foreground/6"}`}>{t(`cloud.landing.features.hooks.${id}`)}</li>)}
                            </ol>
                        </Feature>
                        <Feature className="lg:col-span-2" title={t("cloud.landing.features.dubbing.title", { count: SUPPORTED_LOCALES.length })} body={t("cloud.landing.features.dubbing.body")}>
                            <ul className="flex h-full flex-wrap content-center gap-2 text-sm">
                                {SUPPORTED_LOCALES.map((locale) => <li key={locale} lang={locale} className={`rounded-full px-3.5 py-1.5 ${locale === i18n.language ? "bg-[var(--sun)] font-medium text-[var(--ink)]" : "bg-foreground/6"}`}>{LOCALE_NAMES[locale]}</li>)}
                            </ul>
                        </Feature>
                        <Feature className="md:col-span-2 lg:col-span-2" title={t("cloud.landing.features.studio.title")} body={t("cloud.landing.features.studio.body")}>
                            <div aria-hidden className="flex h-full flex-col justify-center gap-2">
                                <div className="flex h-12 gap-1.5">{(["orbit", "plush", "rush", "coast", "citrus"] as const).map((image) => <Thumb key={image} image={image} className="h-full min-w-0 flex-1 rounded-md" />)}</div>
                                <div className="flex h-5 gap-1.5"><span className="w-2/5 rounded-md bg-primary/45" /><span className="w-1/4 rounded-md bg-primary/45" /><span className="flex-1 rounded-md bg-primary/45" /></div>
                                <span className="h-5 rounded-md bg-[var(--sun)]/70" />
                            </div>
                        </Feature>
                    </div>
                </div>
            </section>

            <section id="earn" className="scroll-mt-16 border-t border-border py-20 sm:py-28">
                <div className={`${container} grid gap-12 lg:grid-cols-[1fr_1.25fr]`}>
                    <div>
                        <h2 className={heading}>{t("cloud.landing.earn.title")}</h2>
                        <p className="mt-5 max-w-[34em] text-lg text-muted-foreground">{t("cloud.landing.earn.intro")}</p>
                    </div>
                    <div>
                        <dl className="m-0">
                            {EARNINGS.map((id) => <div key={id} className="grid gap-1 border-b border-border py-6 first:pt-1 sm:grid-cols-[14.5rem_1fr] sm:gap-6">
                                <dt className="text-xl font-semibold tracking-tight">{t(`cloud.landing.earn.${id}.title`)}</dt>
                                <dd className="m-0 text-muted-foreground">{t(`cloud.landing.earn.${id}.body`)}</dd>
                            </div>)}
                        </dl>
                        <p className="mt-5 text-sm text-muted-foreground">{t("cloud.landing.earn.note")}</p>
                    </div>
                </div>
            </section>

            <section className="border-t border-border py-20 sm:py-28">
                <div className={container}>
                    <h2 className={`${heading} max-w-[14em]`}>{t("cloud.landing.price.title")}</h2>
                    <dl className="mt-10 grid gap-8 md:grid-cols-3">
                        {OFFERS.map((id) => <div key={id}>
                            <dt className="text-xl font-semibold tracking-tight">{t(`cloud.landing.price.${id}.title`)}</dt>
                            <dd className="m-0 mt-2 text-muted-foreground">{t(`cloud.landing.price.${id}.body`)}</dd>
                        </div>)}
                    </dl>
                    <div className="mt-10 flex flex-wrap items-center gap-3">
                        <button type="button" onClick={start} className={`${sunButton} h-12 px-6 text-base`}>{t("cloud.landing.start")}<ArrowRight aria-hidden /></button>
                        {onOwnKey ? <button type="button" onClick={() => onOwnKey(cleanIdea(idea))} className="inline-flex h-12 cursor-pointer items-center gap-2 rounded-full border border-border px-5 font-medium transition-colors hover:bg-accent">
                            <KeyRound className="size-4" aria-hidden />{t("cloud.ownKey.useOwnKeys")}
                        </button> : null}
                    </div>
                    {onOwnKey ? <p className="mt-4 text-sm text-muted-foreground">{t("cloud.landing.price.ownKeys")}</p> : null}
                </div>
            </section>

            <section id="faq" className="scroll-mt-16 border-t border-border py-20 sm:py-28">
                <div className={`${container} grid gap-10 lg:grid-cols-[1fr_1.9fr]`}>
                    <h2 className={heading}>{t("cloud.landing.faq.title")}</h2>
                    <div>
                        {QUESTIONS.map((id) => <details key={id} className="group border-b border-border first:border-t">
                            <summary className="flex cursor-pointer items-center justify-between gap-4 py-5 text-lg font-medium">
                                {t(`cloud.landing.faq.${id}.question`)}<ChevronDown className="size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
                            </summary>
                            <p className="max-w-[44em] pb-6 text-muted-foreground">{t(`cloud.landing.faq.${id}.answer`)}</p>
                        </details>)}
                    </div>
                </div>
            </section>

            <section className="relative isolate overflow-hidden bg-[var(--ink)] text-white">
                <img src="/studio/sky.webp" alt="" loading="lazy" className="absolute inset-0 -z-10 size-full object-cover object-[82%_center]" />
                <div className="absolute inset-0 -z-10 bg-linear-to-r from-[#0b1226]/90 via-[#0b1226]/55 to-transparent" />
                <div className={`${container} py-24 sm:py-36`}>
                    <h2 className="max-w-[11em] font-serif text-[clamp(2.25rem,5.4vw,4.25rem)] leading-[1.04] tracking-[-0.03em] text-balance">{t("cloud.landing.final.title")}</h2>
                    <button type="button" onClick={start} className={`${sunButton} mt-9 h-13 px-7 text-lg`}>{t("cloud.landing.hero.make")}<ArrowRight aria-hidden /></button>
                </div>
            </section>
        </main>

        <footer className="bg-[var(--ink)] py-10 text-sm text-white/65">
            <div className={`${container} flex flex-col gap-4`}>
                <div className="flex flex-wrap gap-x-6 gap-y-2">
                    <a className="hover:text-white" href={legalUrl("terms", i18n.language)} target="_blank" rel="noreferrer">{t("cloud.landing.footer.terms")}</a>
                    <a className="hover:text-white" href={legalUrl("privacy", i18n.language)} target="_blank" rel="noreferrer">{t("cloud.landing.footer.privacy")}</a>
                    <span>{t("common:app.builtOn")}</span>
                </div>
                <p className="max-w-[70em] text-xs leading-relaxed">{t("cloud.landing.footer.trademarks")}</p>
            </div>
        </footer>
    </div>;
}

/** One thing the app does by itself, with a small drawing of it above. */
function Step({ title, body, children }: { title: string; body: string; children: ReactNode }) {
    return <li className="flex flex-col bg-card p-6 sm:p-7">
        <div className="flex h-32 items-center">{children}</div>
        <h3 className="mt-6 text-xl font-semibold tracking-tight">{title}</h3>
        <p className="mt-1.5 text-muted-foreground">{body}</p>
    </li>;
}

function Feature({ title, body, className, children }: { title: string; body: string; className: string; children: ReactNode }) {
    return <article className={`flex flex-col rounded-3xl border border-border bg-card p-6 sm:p-7 ${className}`}>
        <div className="h-44">{children}</div>
        <h3 className="mt-6 text-xl font-semibold tracking-tight">{title}</h3>
        <p className="mt-1.5 text-muted-foreground">{body}</p>
    </article>;
}
