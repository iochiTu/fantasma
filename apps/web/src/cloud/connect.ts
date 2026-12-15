import type { Session } from "@supabase/supabase-js";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { t } from "@workbench/lib/i18n";
import { registerAccountMenu } from "./account";
import { registerCloudHostFeatures } from "./host-features";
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

const WELCOME_PREFIX = "fantasmai:welcomed:";

/** After the workbench has started: account menu, an invite code from a link, a purchase just paid for, automatic sync, and following sign-outs in other tabs. */
export function connectCloud(session: Session) {
    const userId = session.user.id;
    registerAccountMenu(session.user.email ?? "", signOut, afterAccountDeleted);
    registerCloudScripts();
    registerGenerationCost();
    registerModelSettings();
    registerCloudHostFeatures();
    registerStoriesPage();
    void refreshCredits().then((credits) => {
        if (!credits || credits.available <= 0) return;
        const key = `${WELCOME_PREFIX}${userId}`;
        if (localStorage.getItem(key)) return;
        localStorage.setItem(key, "1");
        toast.success(
            t("workbench:cloud.welcome.title", { credits: t("common:credits.amount", { count: credits.available }) }),
            { ...workbenchMessageOptions.success, duration: 6000 },
        );
    });
    void redeemPendingInvite();
    void confirmReturnedPurchase();
    const initial = startCloudSync(createCloudTransport(cloudConfig().apiUrl, accessToken));
    // Show a gentle sync indicator only if the initial cloud pull takes noticeable time (e.g. fresh device).
    let toastId: string | number | undefined;
    const hintTimer = setTimeout(() => {
        toastId = toast.loading(t("workbench:cloud.sync.initialSyncing"), { ...workbenchMessageOptions.info, duration: Infinity });
    }, 600);
    void initial.finally(() => {
        clearTimeout(hintTimer);
        if (toastId !== undefined) toast.dismiss(toastId);
    });
    // Signed out, or signed in as someone else, in another tab: start over so this tab follows.
    supabase.auth.onAuthStateChange((_event, next) => {
        if (next?.user.id !== userId) location.reload();
    });
}

/** Syncs one last time, then signs out and removes this account's work from the browser. Returns "unsynced" if sync failed and force was not set. */
async function signOut(force = false): Promise<"unsynced" | void> {
    if (!force) {
        const synced = await syncNow();
        if (!synced) return "unsynced";
    }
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
