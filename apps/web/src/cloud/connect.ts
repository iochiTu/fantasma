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
import { pullCloudCopyOnce } from "./sync";
import { requestPersistentStorage } from "./storage";
import { createCloudTransport } from "./transport";

const WELCOME_PREFIX = "fantasmai:welcomed:";

/**
 * After the workbench has started: account menu, an invite code from a link, a purchase just paid for, keeping this
 * browser's work (it is the only copy), bringing down a cloud copy left from before, and following sign-outs in other tabs.
 */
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
    void requestPersistentStorage();
    void pullCloudCopyOnce(userId, createCloudTransport(cloudConfig().apiUrl, accessToken));
    // Signed out, or signed in as someone else, in another tab: start over so this tab follows.
    supabase.auth.onAuthStateChange((_event, next) => {
        if (next?.user.id !== userId) location.reload();
    });
}

/** Signs out. The work stays in this browser for the next time this account signs in here. */
async function signOut() {
    await supabase.auth.signOut({ scope: "local" });
    location.reload();
}

/** The account was deleted on the server: forget it here too (its work in this browser included) and start over signed out. */
async function afterAccountDeleted() {
    clearLocalDataOnNextStart();
    await supabase.auth.signOut({ scope: "local" });
    location.reload();
}
