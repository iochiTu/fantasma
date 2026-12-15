import { t } from "@infinite-canvas/workbench/lib/i18n";
import { startLocal } from "@infinite-canvas/workbench/startup/local";

void startLocal().then(() => import("./bootstrap")).catch((error) => {
    console.error("[workbench] startup failed", error);
    const root = document.getElementById("root")!;
    root.setAttribute("role", "alert");
    root.textContent = t("workbench:startup.localFailed");
    const button = document.createElement("button");
    button.textContent = t("common:actions.retry");
    button.onclick = () => location.reload();
    root.append(button);
});
