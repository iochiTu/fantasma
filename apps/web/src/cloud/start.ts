import { OAUTH_CONSENT_PATH, SOCIAL_PLATFORMS, socialReturnPath } from "@fantasmai/contracts";
import { startBrowser } from "@infinite-canvas/workbench/startup/browser";
import { t } from "@infinite-canvas/workbench/lib/i18n";
import { captureInviteFromUrl } from "./invite-link";
import { openPendingIdea } from "./landing/idea";
import { claimLocalData, clearLocalDataIfRequested, replaceLocalData } from "./local-data";
import { getStoredMode, readStoredCloudSession, setActiveMode, setStoredMode } from "./mode";
import { capturePurchaseFromUrl } from "./purchase-link";
import "./shell/theme.css";

/** Lightweight branded boot shell while checking session, preparing storage, and loading the catalog. */
function showBootShell() {
    const root = document.getElementById("root");
    if (!root) return;
    const dark = document.documentElement.classList.contains("dark");
    root.textContent = "";
    const wrap = document.createElement("div");
    wrap.style.cssText = `min-height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;font-family:system-ui,-apple-system,sans-serif;background:${dark ? "#171b1f" : "#eef2f4"};color:${dark ? "#edf1f3" : "#14181c"};`;
    const brand = document.createElement("div");
    brand.style.cssText = "display:flex;align-items:center;gap:8px;font-size:16px;font-weight:600;letter-spacing:-0.01em;";
    const mark = document.createElement("span");
    mark.style.cssText = "width:20px;height:20px;display:inline-block;background:currentColor;-webkit-mask:url(/logo.svg) center/contain no-repeat;mask:url(/logo.svg) center/contain no-repeat;";
    brand.append(mark, document.createTextNode(t("common:app.name")));
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.style.cssText = `margin:0;font-size:13px;color:${dark ? "#a7b2ba" : "#4e5a64"};`;
    status.textContent = t("workbench:cloud.boot.loading");
    wrap.append(brand, status);
    root.append(wrap);
}

async function startOwnKey() {
    setActiveMode("own-key");
    const storedSession = readStoredCloudSession();
    showBootShell();
    // Upstream channels and models run directly against user API keys. Keep third-party plugins disabled if a Cloud session exists.
    await startBrowser({
        channels: async (browser) => (await import("./this-computer/channel")).withThisComputer(browser),
        models: async (browser) => (await import("./this-computer/adapter")).withLocalModels(browser),
        plugins: storedSession.hasSession ? async (browser) => (await import("./plugins")).cloudPlugins(browser) : undefined,
        features: {
            hiddenSettingsTabs: storedSession.hasSession ? ["builtin:object-storage", "builtin:plugins"] : ["builtin:object-storage"],
            hideConfigImportExport: false,
            hideGenerationOptionEditor: false,
            disableUrlChannelImport: false,
        },
    });
    const { connectOwnKey } = await import("./connect");
    connectOwnKey(storedSession);
    await openPendingIdea("own-key");
}

/**
 * Fantasmai Cloud / Own-key startup: boots directly into Own-key mode when selected (zero network calls to
 * Fantasmai or Supabase), or shows the pages for visitors and signs into Fantasmai Cloud, ensures the local workspace belongs to that account, and
 * starts the Cloud workbench.
 *
 * Only modules that don't touch workbench storage are imported up front. Workbench stores read storage
 * as soon as they're imported, so everything after startBrowser() lives in ./connect, loaded afterwards.
 */
export async function startCloud() {
    showBootShell();
    await clearLocalDataIfRequested();
    // Light or dark, before the first page: those for visitors, the permission page and the app alike.
    (await import("./shell/theme")).startTheme();
    const invited = captureInviteFromUrl();
    const returning = SOCIAL_PLATFORMS.find((platform) => socialReturnPath(platform) === location.pathname);
    if (location.pathname === OAUTH_CONSENT_PATH || returning) {
        const { currentSession } = await import("./auth");
        const existing = await currentSession();
        const session = existing ?? await (async () => {
            const choice = await (await import("./sign-in")).showSignIn({ invited, allowOwnKey: false });
            if (choice.kind !== "cloud") throw new Error("Sign in required here");
            return choice.session;
        })();
        if (returning) return (await import("./social-connect")).showSocialConnect(returning);
        return (await import("./consent")).showConsent(session);
    }

    if (getStoredMode() === "own-key") {
        await startOwnKey();
        return;
    }

    capturePurchaseFromUrl();
    const { currentSession, supabase } = await import("./auth");
    let session = await currentSession();
    if (!session) {
        const { showSignIn, startsOnPublicPage } = await import("./sign-in");
        const choice = await showSignIn({ invited, allowOwnKey: true, pages: startsOnPublicPage() });
        if (choice.kind === "own-key") {
            setStoredMode("own-key");
            await startOwnKey();
            return;
        }
        session = choice.session;
    }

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
    setActiveMode("cloud");
    showBootShell();
    // Models come from the Fantasmai channel and run on the API with credits, or from the user's own graphics card; own channels and keys aren't used.
    // Plugins can't be installed, and installed third-party ones don't start on their own (they could reach the session).
    await startBrowser({
        channels: async () => (await import("./this-computer/channel")).withThisComputer(await (await import("./channels")).cloudChannels()),
        models: async (browser) => (await import("./this-computer/adapter")).withLocalModels((await import("./models")).cloudModels(browser)),
        plugins: async (browser) => (await import("./plugins")).cloudPlugins(browser),
        features: {
            hiddenSettingsTabs: ["builtin:external-agent", "builtin:local-proxy", "builtin:object-storage", "builtin:plugins"],
            hideConfigImportExport: true,
            hideGenerationOptionEditor: true,
            disableUrlChannelImport: true,
            maxImageCount: 4,
        },
    });
    const { connectCloud } = await import("./connect");
    connectCloud(session);
    await openPendingIdea("cloud");
}
