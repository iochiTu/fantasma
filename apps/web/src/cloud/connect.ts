import type { Session } from "@supabase/supabase-js";
import { toast } from "sonner";
import { provideGenerationCost } from "@workbench/components/generation-cost";
import { provideChannelSettings } from "@workbench/components/layout/config-channels";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { t } from "@workbench/lib/i18n";
import { registerAccountMenu, registerOwnKeyMenu } from "./account";
import { startAgentRenders } from "./agent-renders";
import { openAgentsFromUrl } from "./agents";
import { startAppLink } from "./app-link";
import { startClippingAccount } from "./clipping/account";
import { registerCloudHostFeatures, registerOwnKeyHostFeatures } from "./host-features";
import { registerCloudScripts } from "./scripts";
import { registerGenerationCost } from "./cost";
import { registerModelSettings } from "./model-settings";
import { registerStoriesPage } from "./stories/page";
import { clearStaleCloudModelSelections } from "./stories/own-key";
import { confirmReturnedPurchase } from "./billing";
import { refreshCredits } from "./credits";
import { cloudConfig } from "./config";
import { clearLocalDataOnNextStart } from "./local-data";
import { AUTH_STORAGE_KEY } from "./mode";
import { redeemPendingInvite } from "./referral";
import { pullCloudCopyOnce } from "./sync";
import { requestPersistentStorage } from "./storage";
import { keepPush, turnOffPush } from "./push";
import { LocalGenerationCost } from "./this-computer/features";
import { startThisComputer } from "./this-computer/offer";
import { createCloudTransport } from "./transport";

const WELCOME_PREFIX = "fantasmai:welcomed:";

/**
 * After the workbench has started in Cloud mode: account menu, an invite code from a link, a purchase just paid for,
 * keeping this browser's work (it is the only copy), rendering and working in this browser for the user's agents if they turned it on, bringing down a cloud copy left from before, and following
 * sign-outs in other tabs.
 */
export function connectCloud(session: Session) {
    const userId = session.user.id;
    registerAccountMenu(session.user.email ?? "", signOut, afterAccountDeleted);
    registerCloudScripts();
    registerGenerationCost();
    registerModelSettings();
    registerCloudHostFeatures();
    startThisComputer();
    void keepPush().catch((error: unknown) => console.warn("[push]", error));
    registerStoriesPage();
    void refreshCredits().then((credits) => {
        if (!credits || credits.available <= 0) return;
        const key = `${WELCOME_PREFIX}${userId}`;
        if (localStorage.getItem(key)) return;
        localStorage.setItem(key, "1");
        // Create shows the balance beside the plan estimate. Keep the navigation unobstructed.
        if (location.pathname === "/") return;
        toast.success(
            t("workbench:cloud.welcome.title", { credits: t("common:credits.amount", { count: credits.available }) }),
            { ...workbenchMessageOptions.success, duration: 6000 },
        );
    });
    void redeemPendingInvite();
    void confirmReturnedPurchase();
    void requestPersistentStorage();
    startAgentRenders(userId);
    startAppLink(userId);
    startClippingAccount();
    openAgentsFromUrl();
    void pullCloudCopyOnce(userId, createCloudTransport(cloudConfig().apiUrl, () => import("./auth").then((mod) => mod.accessToken())));
    // Signed out, or signed in as someone else, in another tab: start over so this tab follows.
    void import("./auth").then(({ supabase }) => {
        supabase.auth.onAuthStateChange((_event, next) => {
            if (next?.user.id !== userId) location.reload();
        });
    });
}

/**
 * After the workbench has started in Own-key mode: restores standard Channels/Proxy/Backup UI, registers Stories,
 * and avoids any network calls to Fantasmai API or Supabase Auth.
 */
export function connectOwnKey(storedSession: { hasSession: boolean; email: string | null }) {
    provideChannelSettings(null);
    provideGenerationCost(LocalGenerationCost);
    clearStaleCloudModelSelections();
    registerOwnKeyHostFeatures(storedSession.hasSession);
    startThisComputer();
    registerStoriesPage();
    registerOwnKeyMenu({
        ...storedSession,
        onSignOutCloud: signOutCloudLocally,
    });
    void requestPersistentStorage();
}

/** Clears the cached Cloud session in localStorage and reloads in Own-key mode without calling Supabase. */
async function signOutCloudLocally() {
    try {
        localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
        // Ignore storage errors in private browsing; reload still re-reads mode state.
    }
    location.reload();
}

/** Signs out. The work stays in this browser for the next time this account signs in here. */
async function signOut() {
    const { supabase } = await import("./auth");
    // The next person to use this browser isn't told about this account's videos.
    await turnOffPush().catch((error: unknown) => console.warn("[push]", error));
    await supabase.auth.signOut({ scope: "local" });
    location.reload();
}

/** The account was deleted on the server: forget it here too (its work in this browser included) and start over signed out. */
async function afterAccountDeleted() {
    clearLocalDataOnNextStart();
    const { supabase } = await import("./auth");
    await supabase.auth.signOut({ scope: "local" });
    location.reload();
}
