import { startBrowser } from "@infinite-canvas/workbench/startup/browser";
import { t } from "@infinite-canvas/workbench/lib/i18n";

void startBrowser().then(() => import("./bootstrap")).catch((error) => {
    console.error("[web] startup failed", error);
    const root = document.getElementById("root")!;
    root.textContent = t("workbench:startup.failed");
    const button = document.createElement("button");
    button.textContent = t("actions.retry");
    button.onclick = () => location.reload();
    root.append(button);
});
