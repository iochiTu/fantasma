import type { Session } from "@supabase/supabase-js";
import { t } from "@workbench/lib/i18n";
import { registerAccountMenu } from "./account";
import { registerCloudScripts } from "./scripts";
import { registerGenerationCost } from "./cost";
import { registerModelSettings } from "./model-settings";
import { registerStoriesPage } from "./stories/page";
import { accessToken, supabase } from "./auth";
import { confirmReturnedPurchase } from "./billing";
import { refreshCredits } from "./credits";
import { cloudConfig } from "./config";
import { clearLocalDataOnNextStart } from "./local-data";
import { redeemPendingInvite } from "./referral";
import { startCloudSync, stopCloudSync, syncNow } from "./sync";
import { createCloudTransport } from "./transport";

/** After the workbench has started: account menu, an invite code from a link, a purchase just paid for, automatic sync, and following sign-outs in other tabs. */
export function connectCloud(session: Session) {
    const userId = session.user.id;
    registerAccountMenu(session.user.email ?? "", signOut, afterAccountDeleted);
    registerCloudScripts();
    registerGenerationCost();
    registerModelSettings();
    registerStoriesPage();
    void refreshCredits();
    void redeemPendingInvite();
    void confirmReturnedPurchase();
    startCloudSync(createCloudTransport(cloudConfig().apiUrl, accessToken));
    // Signed out, or signed in as someone else, in another tab: start over so this tab follows.
    supabase.auth.onAuthStateChange((_event, next) => {
        if (next?.user.id !== userId) location.reload();
    });
}

/** Syncs one last time, then signs out and removes this account's work from the browser. */
async function signOut() {
    const synced = await syncNow();
    if (!synced && !window.confirm(t("workbench:cloud.account.signOutUnsynced"))) return;
    stopCloudSync();
    clearLocalDataOnNextStart();
    await supabase.auth.signOut({ scope: "local" });
    location.reload();
}

/** The account was deleted on the server: forget it here too (its workspace copy included) and start over signed out. */
async function afterAccountDeleted() {
    stopCloudSync();
    clearLocalDataOnNextStart();
    await supabase.auth.signOut({ scope: "local" });
    location.reload();
}
