import "@infinite-canvas/workbench/styles/app.css";
import type { SocialPlatform } from "@fantasmai/contracts";
import { useThemeStore } from "@workbench/stores/use-theme-store";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useTranslation } from "react-i18next";
import { PLATFORM_NAMES, RETURN_KEY, finishConnecting, refusalOf } from "./social";

/** Where TikTok or YouTube sends the user back to, in the tab that was opened for it. It finishes in the user's own session: only who began can (social.ts in the API). */
function ConnectScreen({ platform, code, state, back }: { platform: SocialPlatform; code: string | null; state: string | null; /** Set when this was the app's own tab. */ back: string | null }) {
    const { t } = useTranslation(["workbench", "common"]), name = PLATFORM_NAMES[platform];
    const [account, setAccount] = useState<string>(), [problem, setProblem] = useState<string | undefined>(code && state ? undefined : t("cloud.social.connect.declined"));
    useEffect(() => {
        if (!code || !state) return;
        void finishConnecting(platform, { code, state }).then((connected) => setAccount(connected.name), (error: unknown) => {
            const refused = refusalOf(error);
            setProblem(refused ? t(`cloud.social.problems.${refused}`, { platform: name }) : t("cloud.social.connect.tryAgain"));
        });
        // The code works once.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-10 text-foreground">
        <div className="w-full max-w-md">
            <div className="mb-8 flex items-center gap-2 text-base font-medium tracking-tight"><span className="size-5 bg-current" style={{ mask: "url(/logo.svg) center / contain no-repeat" }} />{t("common:app.name")}</div>
            {account ? <div role="status">
                <h1 className="text-2xl font-semibold tracking-tight">{t("cloud.social.connect.done", { platform: name, name: account })}</h1>
                {back ? null : <p className="mt-2 text-sm text-muted-foreground">{t("cloud.social.connect.close")}</p>}
            </div> : problem ? <>
                <h1 className="text-2xl font-semibold tracking-tight">{t("cloud.social.connect.failed", { platform: name })}</h1>
                <p role="alert" className="mt-2 text-sm text-muted-foreground">{problem}</p>
            </> : <p role="status" className="text-sm text-muted-foreground">{t("common:status.loading")}</p>}
            {back && (account || problem) ? <a href={back} className="mt-6 inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">{t("cloud.social.connect.back")}</a> : null}
        </div>
    </main>;
}

export function showSocialConnect(platform: SocialPlatform): Promise<never> {
    const query = new URLSearchParams(location.search), back = sessionStorage.getItem(RETURN_KEY), dark = useThemeStore.getState().baseTheme === "dark";
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
    sessionStorage.removeItem(RETURN_KEY);
    // The code shouldn't stay in the address bar or the history.
    history.replaceState(null, "", location.pathname);
    createRoot(document.getElementById("root")!).render(<ConnectScreen platform={platform} code={query.get("code")} state={query.get("state")} back={back} />);
    return new Promise<never>(() => undefined);
}
