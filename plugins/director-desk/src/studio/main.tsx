import "./locale";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { useLocale } from "@infinite-canvas/plugin-sdk/i18n";
import { t } from "../i18n";
import App from "./App";
import { openSession, saveAndClose } from "./editor/io/session";

/** Re-renders the whole studio when the host app changes language. */
function Localized({ children }: { children: () => ReactNode }) {
    useLocale();
    return children();
}

function connect(event: MessageEvent) {
    if (event.source !== parent || event.data !== "director-desk:open" || !event.ports[0]) return;
    window.removeEventListener("message", connect);
    const root = createRoot(document.getElementById("root")!);
    const port = event.ports[0];
    void openSession(port).then(() => root.render(<Localized>{() => <App />}</Localized>)).catch(() => root.render(<Localized>{() => <>
        <p role="alert">{t("studio.loadFailed")}</p>
        <button type="button" className="desk-text-action" onClick={() => void saveAndClose()}>{t("studio.close")}</button>
    </>}</Localized>));
}
window.addEventListener("message", connect);
