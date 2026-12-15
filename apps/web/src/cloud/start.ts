import { OAUTH_CONSENT_PATH } from "@fantasmai/contracts";
import { startBrowser } from "@infinite-canvas/workbench/startup/browser";
import { t } from "@infinite-canvas/workbench/lib/i18n";
import { currentSession, supabase } from "./auth";
import { captureInviteFromUrl } from "./invite-link";
import { claimLocalData, clearLocalDataIfRequested, replaceLocalData } from "./local-data";
import { capturePurchaseFromUrl } from "./purchase-link";
import { showSignIn } from "./sign-in";

/** Lightweight branded boot shell while checking session, preparing storage, and loading the catalog. */
function showBootShell() {
    const root = document.getElementById("root");
    if (!root) return;
    const dark = document.documentElement.classList.contains("dark");
    root.textContent = "";
    const wrap = document.createElement("div");
    wrap.style.cssText = `min-height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;font-family:system-ui,-apple-system,sans-serif;background:${dark ? "#131313" : "#faf9f6"};color:${dark ? "#f5f5f4" : "#1c1917"};`;
    const brand = document.createElement("div");
    brand.style.cssText = "display:flex;align-items:center;gap:8px;font-size:16px;font-weight:600;letter-spacing:-0.01em;";
    const mark = document.createElement("span");
    mark.style.cssText = "width:20px;height:20px;display:inline-block;background:currentColor;-webkit-mask:url(/logo.svg) center/contain no-repeat;mask:url(/logo.svg) center/contain no-repeat;";
    brand.append(mark, document.createTextNode(t("common:app.name")));
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.style.cssText = `margin:0;font-size:13px;color:${dark ? "#a8a29e" : "#78716c"};`;
    status.textContent = t("workbench:cloud.boot.loading");
    wrap.append(brand, status);
    root.append(wrap);
}

/**
 * Fantasmai Cloud startup: sign in, make sure this browser's workspace belongs to the account, then start upstream's
 * browser workbench (plus Fantasmai's models). The work stays in this browser; the account holds only the sign-in,
 * credits and jobs still running.
 *
 * Only modules that don't touch workbench storage are imported up front. Workbench stores read storage
 * as soon as they're imported, so everything after startBrowser() lives in ./connect, loaded afterwards.
 */
export async function startCloud() {
    showBootShell();
    await clearLocalDataIfRequested();
    const invited = captureInviteFromUrl();
    capturePurchaseFromUrl();
    const session = (await currentSession()) ?? await showSignIn({ invited });
    // An agent's app asking to connect (Supabase Auth's OAuth server sends the user here): only the consent screen.
    if (location.pathname === OAUTH_CONSENT_PATH) return (await import("./consent")).showConsent(session);
    const email = session.user.email ?? "";
    const other = claimLocalData(session.user.id, email);
    if (other) {
        const { showOtherAccount } = await import("./other-account");
        await showOtherAccount(other, {
            switchAccount: async () => {
                await supabase.auth.signOut({ scope: "local" });
                location.reload();
            },
            removeData: () => replaceLocalData(session.user.id, email),
        });
    }
    showBootShell();
    // Every model comes from the Fantasmai channel and runs on the API with credits; own channels and keys aren't used.
    // Plugins can't be installed, and installed third-party ones don't start on their own (they could reach the session).
    await startBrowser({
        channels: async () => (await import("./channels")).cloudChannels(),
        models: async (browser) => (await import("./models")).cloudModels(browser),
        plugins: async (browser) => (await import("./plugins")).cloudPlugins(browser),
        features: {
            hiddenSettingsTabs: ["builtin:local-proxy", "builtin:object-storage", "builtin:plugins"],
            hideConfigImportExport: true,
            hideGenerationOptionEditor: true,
            hiddenApplicationActions: import.meta.env?.VITE_DOC_URL ? [] : ["builtin:docs"],
            disableUrlChannelImport: true,
            maxImageCount: 4,
        },
    });
    const { connectCloud } = await import("./connect");
    connectCloud(session);
}
