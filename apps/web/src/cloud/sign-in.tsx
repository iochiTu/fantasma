import "@infinite-canvas/workbench/styles/app.css";
import type { LibraryRecipe } from "@fantasmai/contracts";
import type { Session } from "@supabase/supabase-js";
import { ArrowLeft, KeyRound } from "lucide-react";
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
const iconButton = "inline-flex size-9 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [&_svg]:size-4";
const RESEND_AFTER_SEC = 60;

/** Email sign-in with a one-time code, shown before the workbench starts. `idea` is what they typed on the landing page, `recipe` what they chose on the Recipes page. */
function SignInScreen({ invited, idea, recipe, onSignedIn, onOwnKey, onBack }: { invited: boolean; idea?: string; recipe?: LibraryRecipe; onSignedIn: (session: Session) => void; onOwnKey?: () => void; onBack?: () => void }) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const [step, setStep] = useState<"email" | "code">("email");
    const [email, setEmail] = useState("");
    const [code, setCode] = useState("");
    const [password, setPassword] = useState("");
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<AuthProblem>();
    const [resendAt, setResendAt] = useState(0);
    const [now, setNow] = useState(Date.now());
    const lastAutoSubmitted = useRef("");

    useEffect(() => {
        if (step !== "code") return;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [step]);

    const trimmed = email.trim().toLowerCase();
    const run = async (action: () => Promise<void>) => {
        setBusy(true);
        setProblem(undefined);
        try {
            await action();
        } catch (error) {
            setProblem(authProblem(error));
        } finally {
            setBusy(false);
        }
    };
    const requestCode = () => run(async () => {
        if (!EMAIL.test(trimmed)) throw { code: "email_address_invalid" };
        await sendCode(trimmed, i18n.language);
        lastAutoSubmitted.current = "";
        setStep("code");
        setCode("");
        setResendAt(Date.now() + RESEND_AFTER_SEC * 1000);
        setNow(Date.now());
    });
    const submitCode = (token = code) => run(async () => onSignedIn(await verifyCode(trimmed, token.trim())));
    const handleCodeChange = (raw: string) => {
        const digits = raw.replace(/\D/g, "");
        setCode(digits);
        if (digits.length === 6 && !busy && lastAutoSubmitted.current !== digits) {
            lastAutoSubmitted.current = digits;
            void submitCode(digits);
        }
    };
    const withPassword = !!REVIEW_EMAIL && trimmed === REVIEW_EMAIL;
    const submitPassword = () => run(async () => onSignedIn(await signInWithPassword(trimmed, password)));
    const waitSec = Math.max(0, Math.ceil((resendAt - now) / 1000));

    return <div className="relative grid h-dvh overflow-y-auto bg-background text-foreground lg:grid-cols-2">
        <div className="relative isolate flex min-h-36 flex-col justify-end overflow-hidden bg-[#09152d] p-6 text-white lg:sticky lg:top-3 lg:my-3 lg:ml-3 lg:h-[calc(100dvh-1.5rem)] lg:rounded-2xl lg:p-12">
            <img src="/studio/sky.webp" alt="" className="absolute inset-0 -z-10 size-full object-cover object-[83%_center] lg:object-[76%_center]" />
            <div className="absolute inset-0 -z-10 bg-linear-to-t from-[#09152d] via-[#09152d]/20 to-transparent" />
            <div className="flex items-center gap-2 text-2xl font-semibold tracking-tight lg:gap-4 lg:text-5xl">
                <span className="size-7 shrink-0 bg-current lg:size-12" style={{ mask: "url(/logo.svg) center / contain no-repeat" }} />{t("common:app.name")}
            </div>
            <p className="mt-5 hidden max-w-md text-balance font-serif text-3xl leading-tight text-white/90 lg:block">{t("common:app.tagline")}</p>
        </div>
        <div className="absolute top-3 left-3 flex items-center gap-1 rounded-xl bg-background/95 p-0.5 lg:right-3 lg:left-auto">
            <PageControls buttonClassName={iconButton} />
        </div>
        <main className="mx-auto my-auto w-full max-w-md px-6 py-8 sm:px-8 lg:pt-16">
            {onBack ? <button type="button" onClick={onBack} className="mb-6 -ml-1 inline-flex cursor-pointer items-center gap-1.5 rounded px-1 text-sm text-muted-foreground hover:text-foreground">
                <ArrowLeft className="size-4" aria-hidden />{t("common:actions.back")}
            </button> : null}
            {idea ? <div className="mb-6 border-l-2 border-primary pl-4 text-sm">
                <p className="text-muted-foreground">{t("cloud.landing.savedIdea")}</p>
                <p className="mt-1 line-clamp-3 text-base">{idea}</p>
            </div> : null}
            {recipe ? <div className="mb-6 border-l-2 border-primary pl-4 text-sm">
                <p className="text-muted-foreground">{t("cloud.recipes.chosen")}</p>
                <p className="mt-1 text-base">{t(`common:recipeLibrary.${recipe.id}.title`)}</p>
            </div> : null}
            {invited ? <p className="mb-4 rounded-md bg-muted px-3 py-2 text-sm">{t("common:referral.invitedNote")}</p> : null}
            <h1 className="text-3xl font-semibold tracking-tight">{t("cloud.signIn.title")}</h1>
            <p className="mt-2 text-sm text-muted-foreground">{step === "email" ? t(withPassword ? "cloud.signIn.passwordIntro" : "cloud.signIn.intro") : t("cloud.signIn.codeSent", { email: trimmed })}</p>
            {step === "email" && oauthProviders.length ? <div className="mt-5 flex flex-col gap-2">
                {oauthProviders.map((provider) => (
                    <Button key={provider} type="button" variant="outline" disabled={busy} onClick={() => void run(() => signInWithOAuth(provider))}>
                        {t("cloud.signIn.continueWith", { provider: OAUTH_LABELS[provider] })}
                    </Button>
                ))}
                <div className="relative my-2 flex items-center justify-center">
                    <span className="h-px w-full bg-border" />
                    <span className="bg-background px-2 text-xs whitespace-nowrap text-muted-foreground">{t("cloud.signIn.orEmail")}</span>
                    <span className="h-px w-full bg-border" />
                </div>
            </div> : null}
            <form className="mt-6 flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void (step === "code" ? submitCode() : withPassword ? submitPassword() : requestCode()); }}>
                {step === "email" ? <>
                    <Label htmlFor="cloud-email">{t("cloud.signIn.emailLabel")}</Label>
                    <Input id="cloud-email" type="email" autoComplete="email" autoFocus value={email} placeholder={t("cloud.signIn.emailPlaceholder")}
                        onChange={(event) => setEmail(event.target.value)} />
                    {withPassword ? <>
                        <Label htmlFor="cloud-password">{t("cloud.signIn.passwordLabel")}</Label>
                        <Input id="cloud-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
                        <Button type="submit" disabled={busy || !password}>{busy ? t("cloud.signIn.verifying") : t("cloud.signIn.verify")}</Button>
                    </> : <Button type="submit" disabled={busy || !trimmed}>{busy ? t("cloud.signIn.sending") : t("cloud.signIn.sendCode")}</Button>}
                </> : <>
                    <Label htmlFor="cloud-code">{t("cloud.signIn.codeLabel")}</Label>
                    <Input id="cloud-code" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={10} value={code} placeholder="000000"
                        className="text-center text-lg tracking-[0.4em]" onChange={(event) => handleCodeChange(event.target.value)} />
                    <Button type="submit" disabled={busy || code.length < 6}>{busy ? t("cloud.signIn.verifying") : t("cloud.signIn.verify")}</Button>
                    <div className="flex items-center justify-between text-sm">
                        <Button type="button" variant="link" className="h-auto px-0" disabled={busy || waitSec > 0} onClick={() => void requestCode()}>
                            {waitSec ? t("cloud.signIn.resendIn", { seconds: waitSec }) : t("cloud.signIn.resend")}
                        </Button>
                        <Button type="button" variant="link" className="h-auto px-0" disabled={busy} onClick={() => { setStep("email"); setProblem(undefined); }}>
                            {t("cloud.signIn.changeEmail")}
                        </Button>
                    </div>
                </>}
                {problem ? <p role="alert" className="text-sm text-destructive">{problem === "network" ? t("errors:NETWORK") : t(`cloud.signIn.problems.${problem === "codeInvalid" && withPassword && step === "email" ? "passwordInvalid" : problem}`)}</p> : null}
            </form>
            <p className="mt-5 text-xs leading-relaxed text-muted-foreground">{t("cloud.signIn.syncNote")}</p>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                <Trans t={t} i18nKey="cloud.signIn.agreement" components={{
                    terms: <a className="underline underline-offset-2 hover:text-foreground" href={legalUrl("terms", i18n.language)} target="_blank" rel="noreferrer" />,
                    privacy: <a className="underline underline-offset-2 hover:text-foreground" href={legalUrl("privacy", i18n.language)} target="_blank" rel="noreferrer" />,
                }} />
            </p>
            {onOwnKey ? <div className="mt-6 border-t border-border pt-5">
                <Button type="button" variant="outline" className="h-auto min-h-10 w-full whitespace-normal" disabled={busy} onClick={onOwnKey}>
                    <KeyRound className="size-4" aria-hidden />{t("cloud.ownKey.useOwnKeys")}
                </Button>
                <p className="mt-2 text-xs text-muted-foreground">{t("cloud.ownKey.signInHint")}</p>
            </div> : null}
        </main>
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
    const signIn = ({ idea = "", recipe, path = location.href }: { idea?: string; recipe?: LibraryRecipe; path?: string } = {}) => {
        setPendingIdea(idea);
        setPendingRecipe(recipe?.id);
        go(path, true);
    };
    if (at.signingIn) return <SignInScreen invited={invited} idea={pendingIdea()} recipe={pendingRecipe()} onSignedIn={onSignedIn} onOwnKey={onOwnKey} onBack={() => history.back()} />;
    const recipes = recipesPage(at.path);
    if (recipes) return <PublicRecipes recipe={recipes.recipe} go={go} onSignIn={signIn} />;
    return <LandingPage invited={invited} onStart={(idea) => signIn({ idea })} onSignIn={() => signIn()} go={go}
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
