import "@infinite-canvas/workbench/styles/app.css";
import { apiKeyListSchema, apiKeyResponseSchema, creditsResponseSchema, videosResponseSchema } from "@fantasmai/contracts";
import type { Session } from "@supabase/supabase-js";
import { Check, Moon, Sun, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useTranslation } from "react-i18next";
import { LanguageSwitcher } from "@workbench/components/layout/language-switcher";
import { useThemeStore } from "@workbench/stores/use-theme-store";
import { CloudApiError, cloudJson } from "./api";
import { LimitPicker } from "./assistants/limit";
import { limitFrom, limitOf } from "./assistants/state";
import { supabase } from "./auth";
import { isSafeRedirect } from "./redirect";
import "./video/fm.css";

/**
 * The OAuth consent screen (/oauth/consent?authorization_id=…). Supabase Auth's OAuth 2.1 server sends the user
 * here when an MCP client (a claude.ai or ChatGPT connector, the MCP Inspector) asks to use their account. The
 * user is signed in first (start.ts); approving names the app and sets how much it may spend on the API, then sends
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
    const [limit, setLimit] = useState(() => limitFrom(undefined));
    /** What the account has, and what a short video of pictures costs, so that a limit means something. */
    const [money, setMoney] = useState<{ have: number; usual?: number }>();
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
            if (!cancelled && existing) setLimit(limitFrom(existing.creditLimit));
        })().catch((error: unknown) => { if (!cancelled) setProblem(problemOf(error)); });
        return () => { cancelled = true; };
    }, [authorizationId, session.user.email, attempt]);

    useEffect(() => {
        const controller = new AbortController(), { signal } = controller;
        void Promise.all([
            cloudJson("/v1/credits?limit=1", creditsResponseSchema, { signal }), cloudJson("/v1/videos?limit=1", videosResponseSchema, { signal }).catch(() => undefined),
        ]).then(([{ credits }, videos]) => setMoney({ have: credits.available, usual: videos?.usual.pictures }), () => undefined);
        return () => controller.abort();
    }, []);

    const creditLimit = limitOf(limit), credits = (count: number) => t("common:credits.amount", { count });
    const appName = request?.appName || t("cloud.consent.unnamedApp");

    const decide = async (allow: boolean) => {
        if (!request || busy || (allow && creditLimit === undefined)) return;
        setBusy(allow ? "allow" : "deny");
        setActionProblem(undefined);
        try {
            if (allow) {
                // Before approving, so the limit holds from the app's very first request.
                await cloudJson(`/v1/oauth/apps/${encodeURIComponent(request.clientId)}`, apiKeyResponseSchema, {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ name: request.appName.slice(0, 64), creditLimit }),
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

    return <div className="fm fm-page min-h-dvh">
        <div className="absolute top-3 right-3 z-10 flex items-center gap-1" style={{ padding: 0, margin: 0, maxWidth: "none" }}>
            <button type="button" className={iconButton} onClick={toggleTheme} aria-label={t(baseTheme === "dark" ? "common:theme.toLight" : "common:theme.toDark")} title={t(baseTheme === "dark" ? "common:theme.toLight" : "common:theme.toDark")}>
                {baseTheme === "dark" ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
            </button>
            <LanguageSwitcher className={iconButton} />
        </div>
        <div style={{ maxWidth: 608 }}>
            <div className="flex items-center gap-2 font-medium">
                <span className="size-5 bg-current" style={{ mask: "url(/logo.svg) center / contain no-repeat" }} />{t("common:app.name")}
            </div>
            {problem ? <>
                <h1>{t("cloud.consent.problemTitle")}</h1>
                <p role="alert">{problem === "network" ? t("errors:NETWORK") : t(`cloud.consent.problems.${problem}`)}</p>
                {(problem === "network" || problem === "unknown") && <div><button type="button" className="fm-b" onClick={() => setAttempt((value) => value + 1)}>{t("common:actions.retry")}</button></div>}
            </> : leaving ? <p role="status" className="fm-quiet">{t("cloud.consent.redirecting")}</p>
                : !request ? <p role="status" className="fm-quiet">{t("common:status.loading")}</p>
                    : <>
                        <header className="fm-stack">
                            <h1>{t("cloud.consent.title", { app: appName })}</h1>
                            <div className="fm-row fm-quiet fm-small" style={{ gap: "0 18px" }}>
                                <span className="min-w-0 break-words">{t("cloud.consent.signedInAs", { email: request.email })}</span>
                                <button type="button" className="fm-link" disabled={Boolean(busy)} onClick={() => void switchAccount()}>{t("cloud.consent.switchAccount")}</button>
                            </div>
                        </header>
                        <dl className="fm-facts">
                            <dt>{t("cloud.consent.canTitle")}</dt>
                            <dd><ul>{(["make", "see", "add"] as const).map((item) => <li key={item} className="flex items-start gap-2"><Check className="mt-1 size-4 shrink-0" aria-hidden />{t(`cloud.consent.can.${item}`)}</li>)}</ul></dd>
                            <dt>{t("cloud.consent.cannotTitle")}</dt>
                            <dd className="flex items-start gap-2"><X className="mt-1 size-4 shrink-0" aria-hidden />{t("cloud.consent.cannot")}</dd>
                        </dl>
                        <form className="fm-stack" style={{ gap: 20 }} onSubmit={(event) => { event.preventDefault(); void decide(true); }}>
                            <LimitPicker name={appName} value={limit} onChange={setLimit} disabled={Boolean(busy)} />
                            {money ? <p>{money.usual ? t("cloud.connect.limit.have", { have: credits(money.have), usual: credits(money.usual) }) : t("common:credits.available", { credits: credits(money.have) })}</p> : null}
                            <div className="fm-row">
                                <button type="submit" className="fm-b" data-main disabled={Boolean(busy) || creditLimit === undefined}>{busy === "allow" ? t("cloud.consent.allowing") : t("cloud.consent.allow")}</button>
                                <button type="button" className="fm-b" disabled={Boolean(busy)} onClick={() => void decide(false)}>{busy === "deny" ? t("cloud.consent.denying") : t("cloud.consent.deny")}</button>
                            </div>
                            {actionProblem ? <p role="alert" className="fm-bad">{actionProblem}</p> : null}
                        </form>
                        <p className="fm-quiet fm-small">{t("cloud.consent.revokeNote")} {t("cloud.consent.returnTo", { host: request.redirectHost })}</p>
                    </>}
        </div>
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
