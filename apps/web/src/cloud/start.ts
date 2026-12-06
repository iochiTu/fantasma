import { startBrowser } from "@infinite-canvas/workbench/startup/browser";
import { currentSession } from "./auth";
import { captureInviteFromUrl } from "./invite-link";
import { clearLocalDataIfRequested, prepareLocalData } from "./local-data";
import { capturePurchaseFromUrl } from "./purchase-link";
import { showSignIn } from "./sign-in";

/**
 * Fantasmai Cloud startup: sign in, make sure this browser's workspace belongs to the account, start
 * upstream's browser workbench (plus Fantasmai's models), then keep it in sync with the account's cloud copy.
 *
 * Only modules that don't touch workbench storage are imported up front. Workbench stores read storage
 * as soon as they're imported, so everything after startBrowser() lives in ./connect, loaded afterwards.
 */
export async function startCloud() {
    await clearLocalDataIfRequested();
    const invited = captureInviteFromUrl();
    capturePurchaseFromUrl();
    const session = (await currentSession()) ?? await showSignIn({ invited });
    await prepareLocalData(session.user.id);
    // Every model comes from the Fantasmai channel and runs on the API with credits; own channels and keys aren't used.
    // Plugins can't be installed, and installed third-party ones don't start on their own (they could reach the session).
    await startBrowser({
        channels: async () => (await import("./channels")).cloudChannels(),
        models: async (browser) => (await import("./models")).cloudModels(browser),
        plugins: async (browser) => (await import("./plugins")).cloudPlugins(browser),
    });
    const { connectCloud } = await import("./connect");
    connectCloud(session);
}
