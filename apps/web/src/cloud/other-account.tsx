import "@infinite-canvas/workbench/styles/app.css";
import { HardDrive, LoaderCircle, Trash2 } from "lucide-react";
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
    const [failed, setFailed] = useState(false);
    const showConfirmation = (open: boolean) => {
        setFailed(false);
        setConfirming(open);
    };
    const choose = (choice: "switch" | "remove") => {
        setFailed(false);
        setBusy(choice);
        void onChoice(choice).catch((error) => {
            console.error("[cloud] couldn't change the local workspace", error);
            setFailed(true);
            setBusy(undefined);
        });
    };
    return <div className="flex h-dvh overflow-y-auto bg-background p-5 text-foreground">
        <main className="m-auto w-full max-w-md" onKeyDown={(event) => { if (event.key === "Escape" && confirming && !busy) showConfirmation(false); }}>
            <HardDrive className="size-6 text-muted-foreground" aria-hidden />
            <h1 className="mt-4 text-2xl font-semibold">{t("cloud.otherAccount.title")}</h1>
            <p className="mt-3 leading-relaxed [overflow-wrap:anywhere]">
                {other.email ? t("cloud.otherAccount.description", { email: other.email }) : t("cloud.otherAccount.descriptionUnknown")}
            </p>
            <p className="mt-3 leading-relaxed text-muted-foreground">{t("cloud.otherAccount.keep")}</p>
            <div key={String(confirming)} className="mt-6 flex flex-col gap-3 [&>button]:h-auto [&>button]:min-h-12 [&>button]:whitespace-normal">
                {failed && <p role="alert" className="text-sm text-destructive">{t("cloud.otherAccount.failed")}</p>}
                {confirming ? <>
                    <p role="alert" className="text-destructive">{t("cloud.otherAccount.confirmRemove")}</p>
                    <Button type="button" autoFocus disabled={Boolean(busy)} onClick={() => showConfirmation(false)}>
                        {t("common:actions.cancel")}
                    </Button>
                    <Button type="button" variant="destructive" disabled={Boolean(busy)} onClick={() => choose("remove")}>
                        {busy === "remove" ? <LoaderCircle className="animate-spin" aria-hidden /> : <Trash2 aria-hidden />}
                        {t(busy === "remove" ? "cloud.otherAccount.removing" : "cloud.otherAccount.removeForever")}
                    </Button>
                </> : <>
                    <Button type="button" autoFocus disabled={Boolean(busy)} onClick={() => choose("switch")}>
                        {busy === "switch" && <LoaderCircle className="animate-spin" aria-hidden />}{t("cloud.otherAccount.useThat")}
                    </Button>
                    <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => showConfirmation(true)}>
                        {t("cloud.otherAccount.remove")}
                    </Button>
                </>}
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
