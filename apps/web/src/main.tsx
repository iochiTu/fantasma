import { startBrowser } from "@infinite-canvas/workbench/startup/browser";
import { t } from "@infinite-canvas/workbench/lib/i18n";
import { cloudEnabled } from "./cloud/config";

// Fantasmai Cloud (sign-in and sync) when configured; otherwise upstream's local-only browser workbench.
const start = cloudEnabled ? () => import("./cloud/start").then(({ startCloud }) => startCloud()) : startBrowser;

void start().then(() => import("./bootstrap")).catch((error) => {
    console.error("[web] startup failed", error);
    const root = document.getElementById("root")!;
    root.textContent = t("workbench:startup.failed");
    const button = document.createElement("button");
    button.textContent = t("actions.retry");
    button.onclick = () => location.reload();
    root.append(button);
});
