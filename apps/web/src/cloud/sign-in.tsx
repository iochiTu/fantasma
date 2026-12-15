import "@infinite-canvas/workbench/styles/app.css";
import type { Session } from "@supabase/supabase-js";
import { KeyRound, Moon, Sun } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { LanguageSwitcher } from "@workbench/components/layout/language-switcher";
import { useThemeStore } from "@workbench/stores/use-theme-store";
import { authProblem, oauthProviders, sendCode, signInWithOAuth, verifyCode, type AuthProblem, type OAuthProvider } from "./auth";
import { legalUrl } from "./config";

const OAUTH_LABELS: Record<OAuthProvider, string> = { google: "Google", apple: "Apple" };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Same look as the top bar's buttons (builtin-application-actions imports stores, which can't load before startup). */
const iconButton = "inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-stone-600 transition-colors hover:bg-black/5 hover:text-stone-950 dark:text-stone-300 dark:hover:bg-white/10 dark:hover:text-white [&_svg]:size-4";
const RESEND_AFTER_SEC = 60;

/** Email sign-in with a one-time code, shown before the workbench starts. */
function SignInScreen({ invited, onSignedIn, onOwnKey }: { invited: boolean; onSignedIn: (session: Session) => void; onOwnKey?: () => void }) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const [step, setStep] = useState<"email" | "code">("email");
    const [email, setEmail] = useState("");
    const [code, setCode] = useState("");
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
    const waitSec = Math.max(0, Math.ceil((resendAt - now) / 1000));

    const baseTheme = useThemeStore((state) => state.baseTheme);
    const setTheme = useThemeStore((state) => state.setTheme);
    const toggleTheme = () => {
        const next = baseTheme === "dark" ? "light" : "dark";
        setTheme(next);
        document.documentElement.classList.toggle("dark", next === "dark");
        document.documentElement.style.colorScheme = next;
    };

    return <div className="relative flex min-h-dvh items-center justify-center bg-background px-4 text-foreground">
        <div className="absolute top-3 right-3 flex items-center gap-1">
            <button type="button" className={iconButton} onClick={toggleTheme} aria-label={t(baseTheme === "dark" ? "common:theme.toLight" : "common:theme.toDark")} title={t(baseTheme === "dark" ? "common:theme.toLight" : "common:theme.toDark")}>
                {baseTheme === "dark" ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
            </button>
            <LanguageSwitcher className={iconButton} />
        </div>
        <main className="w-full max-w-sm">
            <div className="mb-8 flex flex-col gap-1">
                <div className="flex items-center gap-2 text-base font-medium tracking-tight">
                    <span className="size-5 bg-current" style={{ mask: "url(/logo.svg) center / contain no-repeat" }} />{t("common:app.name")}
                </div>
                <p className="text-xs text-muted-foreground">{t("common:app.tagline")}</p>
            </div>
            {invited ? <p className="mb-4 rounded-md bg-muted px-3 py-2 text-sm">{t("common:referral.invitedNote")}</p> : null}
            <h1 className="text-2xl font-semibold tracking-tight">{t("cloud.signIn.title")}</h1>
            <p className="mt-2 text-sm text-muted-foreground">{step === "email" ? t("cloud.signIn.intro") : t("cloud.signIn.codeSent", { email: trimmed })}</p>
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
            <form className="mt-6 flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void (step === "email" ? requestCode() : submitCode()); }}>
                {step === "email" ? <>
                    <Label htmlFor="cloud-email">{t("cloud.signIn.emailLabel")}</Label>
                    <Input id="cloud-email" type="email" autoComplete="email" autoFocus value={email} placeholder={t("cloud.signIn.emailPlaceholder")}
                        onChange={(event) => setEmail(event.target.value)} />
                    <Button type="submit" disabled={busy || !trimmed}>{busy ? t("cloud.signIn.sending") : t("cloud.signIn.sendCode")}</Button>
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
                {problem ? <p role="alert" className="text-sm text-destructive">{problem === "network" ? t("errors:NETWORK") : t(`cloud.signIn.problems.${problem}`)}</p> : null}
            </form>
            <p className="mt-8 text-xs text-muted-foreground">{t("cloud.signIn.syncNote")}</p>
            <p className="mt-3 text-xs text-muted-foreground">
                <Trans t={t} i18nKey="cloud.signIn.agreement" components={{
                    terms: <a className="underline underline-offset-2 hover:text-foreground" href={legalUrl("terms", i18n.language)} target="_blank" rel="noreferrer" />,
                    privacy: <a className="underline underline-offset-2 hover:text-foreground" href={legalUrl("privacy", i18n.language)} target="_blank" rel="noreferrer" />,
                }} />
            </p>
            {onOwnKey ? <div className="mt-6 border-t border-border pt-5">
                <Button type="button" variant="outline" className="w-full" disabled={busy} onClick={onOwnKey}>
                    <KeyRound className="size-4" aria-hidden />{t("cloud.ownKey.useOwnKeys")}
                </Button>
                <p className="mt-2 text-xs text-muted-foreground">{t("cloud.ownKey.signInHint")}</p>
            </div> : null}
        </main>
    </div>;
}

export type SignInChoice = { kind: "cloud"; session: Session } | { kind: "own-key" };

/** Shows the sign-in screen in place of the app and resolves once the user signs in or chooses Own-key mode. */
export function showSignIn({ invited = false, allowOwnKey = true }: { invited?: boolean; allowOwnKey?: boolean } = {}): Promise<SignInChoice> {
    const initialTheme = useThemeStore.getState().baseTheme;
    document.documentElement.classList.toggle("dark", initialTheme === "dark");
    document.documentElement.style.colorScheme = initialTheme;
    const root = createRoot(document.getElementById("root")!);
    return new Promise((resolve) => {
        const done = (choice: SignInChoice) => {
            root.unmount();
            resolve(choice);
        };
        root.render(<SignInScreen
            invited={invited}
            onSignedIn={(session) => done({ kind: "cloud", session })}
            onOwnKey={allowOwnKey ? () => done({ kind: "own-key" }) : undefined}
        />);
    });
}
