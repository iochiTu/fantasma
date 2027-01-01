import "@infinite-canvas/workbench/styles/app.css";
import type { LibraryRecipe } from "@fantasmai/contracts";
import type { Session } from "@supabase/supabase-js";
import { ArrowLeft, ChevronDown, KeyRound, LoaderCircle, Mail } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { useThemeStore } from "@workbench/stores/use-theme-store";
import { REVIEW_EMAIL, authProblem, oauthProviders, sendCode, signInWithOAuth, signInWithPassword, verifyCode, type AuthProblem, type OAuthProvider } from "./auth";
import { legalUrl } from "./config";
import { PageControls } from "./landing/controls";
import { pendingIdea, setPendingIdea } from "./landing/idea";
import { LandingPage } from "./landing/landing";
import { pendingRecipe, recipesPage, setPendingRecipe } from "./recipes/address";
import { PublicRecipes } from "./recipes/public";

const OAUTH_LABELS: Record<OAuthProvider, string> = { google: "Google", apple: "Apple" };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Same look as the top bar's buttons (builtin-application-actions imports stores, which can't load before startup). */
const iconButton = "inline-flex size-11 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [&_svg]:size-4";
const RESEND_AFTER_SEC = 60;

/** Email sign-in with a one-time code, shown before the workbench starts. `idea` is what they typed on the landing page, `recipe` what they chose on the Recipes page. */
function SignInScreen({ invited, idea, recipe, onSignedIn, onOwnKey, onBack }: { invited: boolean; idea?: string; recipe?: LibraryRecipe; onSignedIn: (session: Session) => void; onOwnKey?: () => void; onBack?: () => void }) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const [step, setStep] = useState<"email" | "code">("email");
    const [email, setEmail] = useState("");
    const [code, setCode] = useState("");
    const [password, setPassword] = useState("");
    const [operation, setOperation] = useState<"send" | "verify" | "provider">();
    const busy = Boolean(operation);
    const [problem, setProblem] = useState<AuthProblem>();
    const [resendAt, setResendAt] = useState(0);
    const [now, setNow] = useState(Date.now());
    const [resent, setResent] = useState(false);
    const [sentTo, setSentTo] = useState("");
    const lastAutoSubmitted = useRef("");
    const field = useRef<HTMLInputElement>(null);
    const checking = step === "code";
    const trimmed = email.trim().toLowerCase();
    const withPassword = !!REVIEW_EMAIL && trimmed === REVIEW_EMAIL;
    const waitSec = Math.max(0, Math.ceil((resendAt - now) / 1000));
    const counting = waitSec > 0;
    const resume = !checking && counting && trimmed === sentTo;
    const title = t(checking ? "cloud.signIn.checkInbox" : withPassword ? "cloud.signIn.title" : "cloud.signIn.entry");

    useEffect(() => {
        const before = document.title;
        document.title = `${title} · ${t("common:app.name")}`;
        return () => { document.title = before; };
    }, [title, t]);

    useEffect(() => {
        if (!counting) return;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [counting]);

    useEffect(() => {
        if (checking || problem === "emailInvalid") field.current?.focus();
        if (checking && problem === "codeInvalid") field.current?.select();
    }, [checking, problem, resendAt]);

    const run = async (kind: NonNullable<typeof operation>, action: () => Promise<void>) => {
        if (busy) return;
        setOperation(kind);
        setProblem(undefined);
        setResent(false);
        try {
            await action();
        } catch (error) {
            setProblem(authProblem(error));
        } finally {
            setOperation(undefined);
        }
    };
    const requestCode = () => run("send", async () => {
        if (resume) {
            setStep("code");
            return;
        }
        if (!EMAIL.test(trimmed) || field.current?.validity.typeMismatch) throw { code: "email_address_invalid" };
        await sendCode(trimmed, i18n.language);
        setSentTo(trimmed);
        setResent(checking);
        lastAutoSubmitted.current = "";
        setStep("code");
        setCode("");
        setResendAt(Date.now() + RESEND_AFTER_SEC * 1000);
        setNow(Date.now());
    });
    const submitCode = (token = code) => run("verify", async () => onSignedIn(await verifyCode(trimmed, token.trim())));
    const handleCodeChange = (raw: string) => {
        const digits = raw.replace(/\D/g, "");
        setProblem(undefined);
        setResent(false);
        setCode(digits);
        if (digits.length === 6 && !busy && lastAutoSubmitted.current !== digits) {
            lastAutoSubmitted.current = digits;
            void submitCode(digits);
        }
    };
    const submitPassword = () => run("verify", async () => onSignedIn(await signInWithPassword(trimmed, password)));
    const changeEmail = () => {
        setProblem(undefined);
        setCode("");
        setResent(false);
        setStep("email");
        requestAnimationFrame(() => field.current?.select());
    };

    const submit = checking ? submitCode : withPassword ? submitPassword : requestCode;
    const invalid = problem === "emailInvalid" || problem === "codeInvalid";
    const disabled = checking ? code.length < 6 : withPassword ? !password : !trimmed;
    const actionLabel = checking || withPassword
        ? t(operation === "verify" ? "cloud.signIn.verifying" : "cloud.signIn.verify")
        : t(resume ? "cloud.signIn.enter" : operation === "send" ? "cloud.signIn.sending" : "cloud.signIn.sendCode");
    const button = "h-auto min-h-12 w-full whitespace-normal text-base";
    return <div className="grid h-dvh overflow-y-auto bg-background text-foreground lg:grid-cols-2">
        <div className="relative isolate hidden flex-col justify-end overflow-hidden rounded-xl bg-[#0c0d0f] p-12 text-white lg:sticky lg:top-3 lg:my-3 lg:ml-3 lg:flex lg:h-[calc(100dvh-1.5rem)]">
            <img src="/studio/sky.webp" alt="" className="absolute inset-0 -z-10 size-full object-cover object-[76%_center]" />
            <div className="absolute inset-0 -z-10 bg-linear-to-t from-[#0c0d0f] via-[#0c0d0f]/20 to-transparent" />
            <div className="flex items-center gap-4 text-5xl font-semibold tracking-tight">
                <span className="size-12 shrink-0 bg-current" style={{ mask: "url(/logo.svg) center / contain no-repeat" }} />{t("common:app.name")}
            </div>
            <p className="mt-5 max-w-md text-2xl leading-snug font-medium text-balance text-white/90">{t("common:app.tagline")}</p>
        </div>
        <div className="flex min-w-0 flex-col">
            <header className="flex items-center justify-between gap-1 px-3 py-2 lg:px-6 lg:py-3">
                {onBack || checking ? <Button type="button" variant="ghost" className="h-11 px-2" disabled={busy} onClick={checking ? changeEmail : onBack}>
                    <ArrowLeft aria-hidden />{t("common:actions.back")}
                </Button> : onOwnKey ? <Button asChild variant="ghost" className="h-11 px-2">
                    <a href="/"><ArrowLeft aria-hidden />{t("nav.home")}</a>
                </Button> : null}
                <span className="flex items-center gap-1.5 font-semibold tracking-tight lg:hidden">
                    <span className="size-5 bg-current" style={{ mask: "url(/logo.svg) center / contain no-repeat" }} />{t("common:app.name")}
                </span>
                <div className="flex lg:ml-auto"><PageControls buttonClassName={iconButton} /></div>
            </header>
            <main className="mx-auto my-auto w-full max-w-[29rem] px-5 pt-4 pb-8 sm:px-8">
                {checking && <img src="/studio/inbox.webp" alt="" className="mx-auto mb-3 size-24 sm:size-28" />}
                <h1 className={`text-3xl leading-tight font-semibold tracking-tight text-balance ${checking ? "text-center" : ""}`}>{title}</h1>
                {checking ? <div className="mt-2 text-center">
                    <p className="text-muted-foreground">{t("cloud.signIn.sentTo")}</p>
                    <p className="font-semibold [overflow-wrap:anywhere]">{trimmed}</p>
                    <Button type="button" variant="link" className="h-auto min-h-11 underline underline-offset-4" disabled={busy} onClick={changeEmail}>{t("cloud.signIn.changeEmail")}</Button>
                </div> : <>
                    <p className="mt-2 text-pretty text-muted-foreground">{t(withPassword ? "cloud.signIn.passwordIntro" : "cloud.signIn.newHere")}</p>
                    {invited && <p className="mt-4 rounded-lg bg-muted p-3 text-sm">{t("common:referral.invitedNote")}</p>}
                    {(idea || recipe) && <div className="mt-4 rounded-lg border bg-card px-4 py-3 text-sm">
                        <p className="font-medium text-muted-foreground">{t(idea ? "cloud.landing.savedIdea" : "cloud.recipes.chosen")}</p>
                        <p className="mt-1 line-clamp-2 [overflow-wrap:anywhere]">{idea || (recipe && t(`common:recipeLibrary.${recipe.id}.title`))}</p>
                    </div>}
                </>}
                <form className="mt-5 flex flex-col gap-3" noValidate onSubmit={(event) => { event.preventDefault(); if (!disabled) void submit(); }}>
                    {checking ? <>
                        <Label htmlFor="cloud-code">{t("cloud.signIn.codeLabel")}</Label>
                        <Input key="code" ref={field} id="cloud-code" inputMode="numeric" autoComplete="one-time-code" maxLength={10} value={code} readOnly={busy}
                            aria-invalid={invalid} aria-describedby={problem ? "sign-in-error" : "code-help"}
                            className="h-14 bg-card text-center text-2xl font-semibold tracking-[0.32em] tabular-nums md:text-2xl"
                            onChange={(event) => handleCodeChange(event.target.value)} />
                        {resent && <p role="status" className="text-sm">{t("cloud.signIn.resent")}</p>}
                    </> : <>
                        <Label htmlFor="cloud-email">{t("cloud.signIn.emailLabel")}</Label>
                        <Input key="email" ref={field} id="cloud-email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false}
                            className="h-12 bg-card md:text-base" value={email} readOnly={busy} placeholder={t("cloud.signIn.emailPlaceholder")}
                            aria-invalid={problem === "emailInvalid"} aria-describedby={problem === "emailInvalid" ? "sign-in-error" : withPassword ? undefined : "email-help"}
                            onChange={(event) => { setEmail(event.target.value); setPassword(""); setProblem(undefined); }} />
                        {withPassword ? <>
                            <Label htmlFor="cloud-password">{t("cloud.signIn.passwordLabel")}</Label>
                            <Input id="cloud-password" type="password" autoComplete="current-password" className="h-12 bg-card md:text-base" value={password} readOnly={busy}
                                aria-invalid={problem === "codeInvalid"} aria-describedby={problem ? "sign-in-error" : undefined}
                                onChange={(event) => { setPassword(event.target.value); setProblem(undefined); }} />
                        </> : <p id="email-help" className="text-sm text-muted-foreground">{t(resume ? "cloud.signIn.sentAlready" : "cloud.signIn.intro")}</p>}
                    </>}
                    {problem && <p id="sign-in-error" role="alert" className="text-sm text-destructive">{problem === "network" ? t("errors:NETWORK") : t(`cloud.signIn.problems.${problem === "codeInvalid" && withPassword ? "passwordInvalid" : problem}`)}</p>}
                    <Button type="submit" disabled={busy || disabled} className={button}>
                        {operation === "verify" || (operation === "send" && !checking) ? <LoaderCircle className="animate-spin" aria-hidden /> : !checking && !withPassword ? <Mail aria-hidden /> : null}
                        {actionLabel}
                    </Button>
                </form>
                {checking ? <div className="mt-5 text-center text-sm">
                    <p id="code-help" className="text-pretty text-muted-foreground">{t("cloud.signIn.noCode")}</p>
                    <Button type="button" variant="link" className="h-auto min-h-11 whitespace-normal underline underline-offset-4 disabled:text-muted-foreground disabled:no-underline disabled:opacity-100"
                        disabled={busy || waitSec > 0} onClick={() => void requestCode()}>
                        {operation === "send" ? t("cloud.signIn.sending") : waitSec ? t("cloud.signIn.resendIn", { seconds: waitSec }) : t("cloud.signIn.resend")}
                    </Button>
                </div> : <>
                    {oauthProviders.length > 0 && <div className="mt-4 grid gap-2">
                        <div className="mb-2 flex items-center gap-3 text-sm text-muted-foreground">
                            <span className="h-px flex-1 bg-border" />{t("cloud.signIn.or")}<span className="h-px flex-1 bg-border" />
                        </div>
                        {oauthProviders.map((provider) => (
                            <Button key={provider} type="button" variant="outline" className={button} disabled={busy} onClick={() => void run("provider", () => signInWithOAuth(provider))}>
                                {t("cloud.signIn.continueWith", { provider: OAUTH_LABELS[provider] })}
                            </Button>
                        ))}
                    </div>}
                    <p className="mt-5 text-sm leading-relaxed text-muted-foreground">
                        <Trans t={t} i18nKey="cloud.signIn.agreement" components={{
                            terms: <a className="underline underline-offset-2 hover:text-foreground" href={legalUrl("terms", i18n.language)} target="_blank" rel="noreferrer" />,
                            privacy: <a className="underline underline-offset-2 hover:text-foreground" href={legalUrl("privacy", i18n.language)} target="_blank" rel="noreferrer" />,
                        }} />
                    </p>
                    <details className="group mt-4 border-t text-sm">
                        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 font-medium">
                            {t("cloud.signIn.storage")}<ChevronDown aria-hidden className="size-4 shrink-0 group-open:rotate-180" />
                        </summary>
                        <p className="pb-3 leading-relaxed text-muted-foreground">{t("cloud.signIn.syncNote")}</p>
                    </details>
                    {onOwnKey && <details className="group border-t text-sm">
                        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 font-medium">
                            {t("cloud.shell.advanced")}<ChevronDown aria-hidden className="size-4 shrink-0 group-open:rotate-180" />
                        </summary>
                        <p className="mb-3 text-muted-foreground">{t("cloud.ownKey.signInHint")}</p>
                        <Button type="button" variant="outline" className="h-auto min-h-11 w-full whitespace-normal" disabled={busy} onClick={onOwnKey}>
                            <KeyRound aria-hidden />{t("cloud.ownKey.useOwnKeys")}
                        </Button>
                    </details>}
                </>}
            </main>
        </div>
    </div>;
}

export type SignInChoice = { kind: "cloud"; session: Session } | { kind: "own-key" };

/** Marks the sign-in screen's entry in the browser history, so Back returns to the page before it and a reload stays on sign-in. */
const SIGN_IN_ENTRY = "fantasmaiSignIn";
const onSignInEntry = () => Boolean((history.state as Record<string, unknown> | null)?.[SIGN_IN_ENTRY]);

/** Whether to start with the pages for visitors: at an address that has one, or on sign-in reached from one (reloaded, say), so that Back still leads there. All others go straight to sign-in. */
export const startsOnPublicPage = () => location.pathname === "/" || Boolean(recipesPage(location.pathname)) || onSignInEntry();

/** The pages for visitors, the landing page (./landing/landing) and the Recipes page (./recipes/public), with sign-in one step behind them. */
function PagesThenSignIn({ invited, onSignedIn, onOwnKey }: { invited: boolean; onSignedIn: (session: Session) => void; onOwnKey?: () => void }) {
    const [at, setAt] = useState(() => ({ path: location.pathname, signingIn: onSignInEntry() }));
    useEffect(() => {
        const follow = () => setAt({ path: location.pathname, signingIn: onSignInEntry() });
        window.addEventListener("popstate", follow);
        return () => window.removeEventListener("popstate", follow);
    }, []);
    const go = (path: string, signingIn = false) => {
        history.pushState(signingIn ? { [SIGN_IN_ENTRY]: true } : null, "", path);
        setAt({ path: location.pathname, signingIn });
    };
    const signIn = ({ idea, recipe, path = location.href }: { idea?: string; recipe?: LibraryRecipe; path?: string } = {}) => {
        // Signing in from Recipes must leave the landing draft intact if the visitor goes back.
        if (idea !== undefined) setPendingIdea(idea);
        setPendingRecipe(recipe?.id);
        go(path, true);
    };
    if (at.signingIn) return <SignInScreen invited={invited} idea={at.path === "/" ? pendingIdea() : undefined} recipe={pendingRecipe()} onSignedIn={onSignedIn} onOwnKey={onOwnKey} onBack={() => history.back()} />;
    const recipes = recipesPage(at.path);
    if (recipes) return <PublicRecipes recipe={recipes.recipe} go={go} onSignIn={signIn} />;
    return <LandingPage invited={invited} onStart={(idea) => signIn({ idea })} go={go}
        onOwnKey={onOwnKey ? (idea) => { setPendingIdea(idea); onOwnKey(); } : undefined} />;
}

/** Shows the sign-in screen (behind the pages for visitors with `pages`) in place of the app and resolves once the user signs in or chooses Own-key mode. */
export function showSignIn({ invited = false, allowOwnKey = true, pages = false }: { invited?: boolean; allowOwnKey?: boolean; pages?: boolean } = {}): Promise<SignInChoice> {
    const initialTheme = useThemeStore.getState().baseTheme;
    document.documentElement.classList.toggle("dark", initialTheme === "dark");
    document.documentElement.style.colorScheme = initialTheme;
    const root = createRoot(document.getElementById("root")!);
    return new Promise((resolve) => {
        const done = (choice: SignInChoice) => {
            root.unmount();
            if (onSignInEntry()) history.replaceState(null, "", location.href);
            resolve(choice);
        };
        const Screen = pages ? PagesThenSignIn : SignInScreen;
        root.render(<Screen
            invited={invited}
            onSignedIn={(session) => done({ kind: "cloud", session })}
            onOwnKey={allowOwnKey ? () => done({ kind: "own-key" }) : undefined}
        />);
    });
}
