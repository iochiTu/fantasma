import { diagnosticEvent } from "@fantasmai/contracts";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "./i18n";
import { App } from "./App";
import "./styles.css";

if (import.meta.env.VITE_SENTRY_DSN) {
    void import("@sentry/browser").then(({ init }) => init({
        dsn: import.meta.env.VITE_SENTRY_DSN, beforeSend: diagnosticEvent,
    }));
}

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <BrowserRouter>
            <App />
        </BrowserRouter>
    </StrictMode>,
);
