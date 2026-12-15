import "@infinite-canvas/workbench/styles/app.css";
import { apiKeyListSchema, apiKeyResponseSchema } from "@fantasmai/contracts";
import type { Session } from "@supabase/supabase-js";
import { Check, Moon, Sun, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useTranslation } from "react-i18next";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { LanguageSwitcher } from "@workbench/components/layout/language-switcher";
import { useThemeStore } from "@workbench/stores/use-theme-store";
import { CloudApiError, cloudJson } from "./api";
import { supabase } from "./auth";
import { isSafeRedirect } from "./redirect";

/**
 * The OAuth consent screen (/oauth/consent?authorization_id=…). Supabase Auth's OAuth 2.1 server sends the user
 * here when an MCP client (a claude.ai or ChatGPT connector, the MCP Inspector) asks to use their account. The
 * user is signed in first (start.ts); approving names the app and sets its credit cap on the API, then sends
 * the user back to the app with an authorization code. Docs: supabase.com/docs/guides/auth/oauth-server.
 */

const iconButton = "inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-stone-600 transition-colors hover:bg-black/5 hover:text-stone-950 dark:text-stone-300 dark:hover:bg-white/10 dark:hover:text-white [&_svg]:size-4";

type Request = { authorizationId: string; clientId: string; appName: string; redirectHost: string; email: string };
type Problem = "missing" | "expired" | "network" | "unknown";

/** Supabase answers an unknown, used or expired authorization id with a 4xx. */
function problemOf(error: unknown): Problem {
    if (error instanceof CloudApiError) return error.code === "NETWORK" ? "network" : "unknown";
    const { status, name } = (error ?? {}) as { status?: number; name?: string };
    if (name === "AuthRetryableFetchError" || status === 0) return "network";
    if (status && status >= 400 && status < 500) return "expired";
    return "unknown";
}

function hostOf(url: string): string {
    try {
        return new URL(url).host;
    } catch {
        return url;
    }
}

function ConsentScreen({ session, authorizationId }: { session: Session; authorizationId: string | null }) {
    const { t } = useTranslation(["workbench", "common", "errors"]);
    const [attempt, setAttempt] = useState(0);
    const [request, setRequest] = useState<Request>();
    const [problem, setProblem] = useState<Problem | undefined>(authorizationId ? undefined : "missing");
    const [leaving, setLeaving] = useState(false);
    const [busy, setBusy] = useState<"allow" | "deny">();
    const [cap, setCap] = useState("");
    const [actionProblem, setActionProblem] = useState<string>();

    useEffect(() => {
        if (!authorizationId) return;
        let cancelled = false;
        setProblem(undefined);
        setRequest(undefined);
        void (async () => {
            const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId);
            if (cancelled) return;
            if (error || !data) return setProblem(problemOf(error));
            // Approved before for the same scopes: Supabase goes straight back to the app.
            if (!("authorization_id" in data)) {
                if (!isSafeRedirect(data.redirect_url)) return setProblem("unknown");
                setLeaving(true);
                return location.replace(data.redirect_url);
            }
            if (!isSafeRedirect(data.redirect_uri)) return setProblem("unknown");
            const clientId = data.client.id;
            setRequest({
                authorizationId: data.authorization_id, clientId, appName: data.client.name.trim(),
                redirectHost: hostOf(data.redirect_uri), email: data.user.email || session.user.email || "",
            });
            // Connecting the same app again: start from the cap it has now.
            const existing = await cloudJson("/v1/api-keys", apiKeyListSchema).then((list) => list.keys.find((key) => key.clientId === clientId)).catch(() => undefined);
            if (!cancelled && existing?.creditLimit) setCap(String(existing.creditLimit));
        })().catch((error: unknown) => { if (!cancelled) setProblem(problemOf(error)); });
        return () => { cancelled = true; };
    }, [authorizationId, session.user.email, attempt]);

    const capValue = cap.trim() ? Number(cap) : null;
    const capInvalid = capValue !== null && !(Number.isInteger(capValue) && capValue > 0 && capValue <= 10_000_000);
    const appName = request?.appName || t("cloud.consent.unnamedApp");

    const decide = async (allow: boolean) => {
        if (!request || busy || (allow && capInvalid)) return;
        setBusy(allow ? "allow" : "deny");
        setActionProblem(undefined);
        try {
            if (allow) {
                // Before approving, so the cap holds from the app's very first request.
                await cloudJson(`/v1/oauth/apps/${encodeURIComponent(request.clientId)}`, apiKeyResponseSchema, {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ name: request.appName.slice(0, 64), creditLimit: capValue }),
                });
            }
            const { data, error } = allow
                ? await supabase.auth.oauth.approveAuthorization(request.authorizationId, { skipBrowserRedirect: true })
                : await supabase.auth.oauth.denyAuthorization(request.authorizationId, { skipBrowserRedirect: true });
            if (error || !data) throw error ?? new Error("no redirect");
            if (!isSafeRedirect(data.redirect_url)) throw new Error("unsafe redirect");
            setLeaving(true);
            location.assign(data.redirect_url);
        } catch (error) {
            const kind = problemOf(error);
            setActionProblem(error instanceof CloudApiError && kind !== "network" ? error.message
                : kind === "network" ? t("errors:NETWORK") : t(`cloud.consent.problems.${kind === "missing" ? "unknown" : kind}`));
            setBusy(undefined);
        }
    };

    const switchAccount = async () => {
        await supabase.auth.signOut({ scope: "local" });
        location.reload(); // the address keeps the authorization id: sign in, then this screen again
    };

    const baseTheme = useThemeStore((state) => state.baseTheme);
    const setTheme = useThemeStore((state) => state.setTheme);
    const toggleTheme = () => {
        const next = baseTheme === "dark" ? "light" : "dark";
        setTheme(next);
        document.documentElement.classList.toggle("dark", next === "dark");
        document.documentElement.style.colorScheme = next;
    };

    const can = ["generate", "assets", "credits"] as const;
    return <div className="relative flex min-h-dvh items-center justify-center bg-background px-4 py-10 text-foreground">
        <div className="absolute top-3 right-3 flex items-center gap-1">
            <button type="button" className={iconButton} onClick={toggleTheme} aria-label={t(baseTheme === "dark" ? "common:theme.toLight" : "common:theme.toDark")} title={t(baseTheme === "dark" ? "common:theme.toLight" : "common:theme.toDark")}>
                {baseTheme === "dark" ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
            </button>
            <LanguageSwitcher className={iconButton} />
        </div>
        <main className="w-full max-w-md">
            <div className="mb-8 flex items-center gap-2 text-base font-medium tracking-tight">
                <span className="size-5 bg-current" style={{ mask: "url(/logo.svg) center / contain no-repeat" }} />{t("common:app.name")}
            </div>
            {problem ? <>
                <h1 className="text-2xl font-semibold tracking-tight">{t("cloud.consent.problemTitle")}</h1>
                <p role="alert" className="mt-2 text-sm text-muted-foreground">{problem === "network" ? t("errors:NETWORK") : t(`cloud.consent.problems.${problem}`)}</p>
                {(problem === "network" || problem === "unknown") && (
                    <Button type="button" className="mt-4" variant="outline" onClick={() => setAttempt((value) => value + 1)}>{t("common:actions.retry")}</Button>
                )}
            </> : leaving ? <p role="status" className="text-sm text-muted-foreground">{t("cloud.consent.redirecting")}</p>
                : !request ? <p role="status" className="text-sm text-muted-foreground">{t("common:status.loading")}</p>
                    : <>
                        <h1 className="text-2xl font-semibold tracking-tight">{t("cloud.consent.title", { app: appName })}</h1>
                        <p className="mt-2 text-sm text-muted-foreground">{t("cloud.consent.intro", { app: appName })}</p>
                        <div className="mt-4 flex items-center justify-between gap-2 rounded-md bg-muted px-3 py-2 text-sm">
                            <span className="min-w-0 truncate">{t("cloud.consent.signedInAs", { email: request.email })}</span>
                            <Button type="button" variant="link" className="h-auto shrink-0 px-0" disabled={Boolean(busy)} onClick={() => void switchAccount()}>
                                {t("cloud.consent.switchAccount")}
                            </Button>
                        </div>
                        <h2 className="mt-6 text-sm font-medium">{t("cloud.consent.canTitle", { app: appName })}</h2>
                        <ul className="mt-2 flex flex-col gap-1.5 text-sm">
                            {can.map((item) => <li key={item} className="flex items-start gap-2">
                                <Check className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />{t(`cloud.consent.can.${item}`)}
                            </li>)}
                            <li className="flex items-start gap-2 text-muted-foreground">
                                <X className="mt-0.5 size-4 shrink-0" aria-hidden />{t("cloud.consent.cannot")}
                            </li>
                        </ul>
                        <form className="mt-6 flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void decide(true); }}>
                            <div className="flex flex-col gap-1">
                                <Label htmlFor="cloud-consent-cap">{t("cloud.consent.cap")}</Label>
                                <Input id="cloud-consent-cap" inputMode="numeric" autoComplete="off" value={cap} placeholder={t("cloud.agents.capPlaceholder")}
                                    aria-invalid={capInvalid} aria-describedby="cloud-consent-cap-hint" disabled={Boolean(busy)}
                                    onChange={(event) => setCap(event.target.value.replace(/[^\d]/g, ""))} />
                                <p id="cloud-consent-cap-hint" className="text-xs text-muted-foreground">{t("cloud.consent.capHint")}</p>
                            </div>
                            <p className="text-xs text-muted-foreground">{t("cloud.consent.returnTo", { host: request.redirectHost })}</p>
                            <div className="flex gap-2">
                                <Button type="button" variant="outline" className="flex-1" disabled={Boolean(busy)} onClick={() => void decide(false)}>
                                    {busy === "deny" ? t("cloud.consent.denying") : t("cloud.consent.deny")}
                                </Button>
                                <Button type="submit" className="flex-1" disabled={Boolean(busy) || capInvalid}>
                                    {busy === "allow" ? t("cloud.consent.allowing") : t("cloud.consent.allow")}
                                </Button>
                            </div>
                            {actionProblem ? <p role="alert" className="text-sm text-destructive">{actionProblem}</p> : null}
                        </form>
                        <p className="mt-8 text-xs text-muted-foreground">{t("cloud.consent.revokeNote")}</p>
                    </>}
        </main>
    </div>;
}

/** Shows the consent screen in place of the app. It ends by leaving the page (back to the app that asked). */
export function showConsent(session: Session): Promise<never> {
    const initialTheme = useThemeStore.getState().baseTheme;
    document.documentElement.classList.toggle("dark", initialTheme === "dark");
    document.documentElement.style.colorScheme = initialTheme;
    const authorizationId = new URL(location.href).searchParams.get("authorization_id");
    createRoot(document.getElementById("root")!).render(<ConsentScreen session={session} authorizationId={authorizationId} />);
    return new Promise<never>(() => undefined);
}
