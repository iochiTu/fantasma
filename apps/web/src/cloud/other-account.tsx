import "@infinite-canvas/workbench/styles/app.css";
import { HardDrive } from "lucide-react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { useTranslation } from "react-i18next";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { useThemeStore } from "@workbench/stores/use-theme-store";
import type { OtherAccountData } from "./local-data";

/**
 * Shown before the workbench starts when this browser holds another account's work, which lives only here. The user
 * signs in as that account instead (`switch`), or removes its work for good after a second confirmation (`remove`).
 */
function OtherAccountScreen({ other, onChoice }: { other: OtherAccountData; onChoice: (choice: "switch" | "remove") => Promise<void> }) {
    const { t } = useTranslation(["workbench", "common"]);
    const [confirming, setConfirming] = useState(false);
    const [busy, setBusy] = useState<"switch" | "remove">();
    const choose = (choice: "switch" | "remove") => {
        setBusy(choice);
        void onChoice(choice).catch((error) => {
            console.error("[cloud] couldn't change the local workspace", error);
            setBusy(undefined);
        });
    };
    return <div className="flex min-h-dvh items-center justify-center bg-background p-6 text-foreground">
        <main className="w-full max-w-sm">
            <HardDrive className="size-6 text-muted-foreground" aria-hidden />
            <h1 className="mt-4 text-xl font-semibold">{t("cloud.otherAccount.title")}</h1>
            <p className="mt-2 text-sm text-muted-foreground">
                {other.email ? t("cloud.otherAccount.description", { email: other.email }) : t("cloud.otherAccount.descriptionUnknown")}
            </p>
            <div className="mt-6 flex flex-col gap-3">
                <Button type="button" disabled={Boolean(busy)} onClick={() => choose("switch")}>{t("cloud.otherAccount.useThat")}</Button>
                {confirming ? <>
                    <p role="alert" className="text-sm text-destructive">{t("cloud.otherAccount.confirmRemove")}</p>
                    <div className="flex gap-2">
                        <Button type="button" variant="outline" className="flex-1" disabled={Boolean(busy)} onClick={() => setConfirming(false)}>{t("common:actions.cancel")}</Button>
                        <Button type="button" variant="destructive" className="flex-1" disabled={Boolean(busy)} onClick={() => choose("remove")}>
                            {busy === "remove" ? t("cloud.otherAccount.removing") : t("cloud.otherAccount.remove")}
                        </Button>
                    </div>
                </> : <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => setConfirming(true)}>{t("cloud.otherAccount.remove")}</Button>}
            </div>
        </main>
    </div>;
}

/** Shows the choice in place of the app. Resolves once the other account's work is gone; "switch" signs out and reloads instead. */
export function showOtherAccount(other: OtherAccountData, actions: { switchAccount: () => Promise<void>; removeData: () => Promise<void> }): Promise<void> {
    const theme = useThemeStore.getState().baseTheme;
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.style.colorScheme = theme;
    const root = createRoot(document.getElementById("root")!);
    return new Promise((resolve) => {
        root.render(<OtherAccountScreen other={other} onChoice={async (choice) => {
            if (choice === "switch") return actions.switchAccount();
            await actions.removeData();
            root.unmount();
            resolve();
        }} />);
    });
}
