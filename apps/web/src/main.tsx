import { diagnosticEvent } from "@fantasmai/contracts";
import { startBrowser } from "@infinite-canvas/workbench/startup/browser";
import { t } from "@infinite-canvas/workbench/lib/i18n";
import { cloudEnabled } from "./cloud/config";

// Fantasmai Cloud (sign-in and sync) when configured; otherwise upstream's local-only browser workbench.
if (import.meta.env.VITE_SENTRY_DSN) {
    void import("@sentry/browser").then(({ init }) => init({
        dsn: import.meta.env.VITE_SENTRY_DSN, beforeSend: diagnosticEvent,
    }));
}

const start = cloudEnabled ? () => import("./cloud/start").then(({ startCloud }) => startCloud()) : startBrowser;

function renderStartupError() {
    const dark = document.documentElement.classList.contains("dark");
    const root = document.getElementById("root")!;
    root.textContent = "";
    const wrap = document.createElement("div");
    wrap.style.cssText = `min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:24px;font-family:system-ui,-apple-system,sans-serif;background:${dark ? "#131313" : "#faf9f6"};color:${dark ? "#f5f5f4" : "#1c1917"};`;
    const card = document.createElement("div");
    card.style.cssText = `max-width:380px;width:100%;border-radius:16px;padding:24px;text-align:center;border:1px solid ${dark ? "#292524" : "#e7e5e4"};background:${dark ? "#1c1917" : "#ffffff"};`;
    const title = document.createElement("p");
    title.style.cssText = "margin:0 0 16px;font-size:15px;line-height:1.5;";
    title.textContent = t("workbench:startup.failed");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = t("actions.retry");
    button.style.cssText = `cursor:pointer;border:none;border-radius:10px;padding:10px 18px;font-size:14px;font-weight:600;background:${dark ? "#f5f5f4" : "#1c1917"};color:${dark ? "#1c1917" : "#ffffff"};`;
    button.onclick = () => location.reload();
    card.append(title, button);
    wrap.append(card);
    root.append(wrap);
}

void start().then(() => import("./bootstrap")).catch((error) => {
    console.error("[web] startup failed", error);
    renderStartupError();
});
