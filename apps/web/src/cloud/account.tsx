import { applicationActions } from "@infinite-canvas/plugin-sdk/builtin";
import { CircleAlert, Cloud, HardDrive, KeyRound, LogOut, Settings2, UserRound } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { applicationActionClassName } from "@workbench/components/layout/builtin-application-actions";
import { canvasThemes } from "@workbench/lib/canvas-theme";
import { t } from "@workbench/lib/i18n";
import { builtinPlugin } from "@workbench/lib/plugins/registry";
import { formatStorageBytes } from "@workbench/lib/local-storage-utils";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { useThemeStore } from "@workbench/stores/use-theme-store";
import { BackupDialog } from "./backup";
import { switchWebMode } from "./mode";
import { AccountDialogs, AccountMenu } from "./shell/account-menu";
import { setAccount } from "./shell/account-state";
import { Making } from "./shell/making";
import { Credits } from "./shell/shell";
import { useBrowserStorage } from "./storage";

const itemClass = "flex cursor-pointer items-center gap-2 rounded px-2.5 py-1.5 text-sm outline-none data-highlighted:bg-accent data-disabled:cursor-default data-disabled:opacity-50";

/**
 * Cloud mode's part of an open canvas's top bar: what is being made, the credits and the account's menu. Every other page has them in its own
 * bar (shell/shell.tsx). Built-in contribution ids must start with "builtin:".
 */
export function registerAccountMenu(email: string, onSignOut: () => Promise<void>, onDeleted: () => Promise<void>) {
    setAccount({ email, onSignOut, onDeleted });
    builtinPlugin.extensions.contribute(applicationActions, {
        id: "builtin:fantasmai-account",
        value: {
            transform: ({ target, items }) => {
                if (target.region !== "status") return [...items];
                const style = target.variant === "canvas" ? { color: canvasThemes[useThemeStore.getState().theme].node.text } : undefined;
                return [
                    ...items,
                    { id: "builtin:fantasmai-jobs", type: "content", title: t("common:jobs.title"), content: <Making style={style} /> },
                    { id: "builtin:fantasmai-credits", type: "content", title: t("common:credits.label"), content: <Credits style={style} /> },
                    { id: "builtin:fantasmai-account", type: "content", title: t("workbench:cloud.account.menu"), content: <><AccountMenu style={style} /><AccountDialogs /></> },
                ];
            },
        },
    });
}

function OwnKeyPill({ style }: { style?: CSSProperties }) {
    const { t } = useTranslation(["workbench"]);
    return (
        <button
            type="button"
            onClick={() => useConfigStore.getState().openConfigDialog(false, "builtin:channels")}
            style={style}
            title={t("cloud.ownKey.openChannels")}
            aria-label={t("cloud.ownKey.openChannels")}
            className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/70 bg-background/60 px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
        >
            <KeyRound className="size-3.5 shrink-0" aria-hidden />
            <span className="hidden sm:inline">{t("cloud.ownKey.badge")}</span>
        </button>
    );
}

function OwnKeyMenu({ hasSession, email, onSignOutCloud, style }: {
    hasSession: boolean;
    email: string | null;
    onSignOutCloud: () => Promise<void>;
    style?: CSSProperties;
}) {
    const { t } = useTranslation(["workbench", "common"]);
    const [opened, setOpened] = useState(0);
    const storage = useBrowserStorage(opened);
    const [backingUp, setBackingUp] = useState(false);
    const [signingOut, setSigningOut] = useState(false);
    const title = t("cloud.ownKey.title");
    const atRisk = storage.persisted === false;
    return <>
        <DropdownMenu.Root onOpenChange={(open) => { if (open) setOpened((value) => value + 1); }}>
            <DropdownMenu.Trigger asChild>
                <button type="button" className={`${applicationActionClassName} relative`} style={style} aria-label={title} title={title}>
                    <UserRound className="size-4" />
                </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
                <DropdownMenu.Content align="end" sideOffset={6} className="workbench-dialog z-[1000] w-72 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg">
                    <div className="px-2.5 pt-1.5 pb-2">
                        <p className="text-sm font-medium">{t("cloud.ownKey.title")}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{t("cloud.ownKey.description")}</p>
                        {email ? <p className="mt-1 truncate text-xs text-muted-foreground">{t("cloud.account.signedInAs")} {email}</p> : null}
                        <p className={`mt-1.5 flex items-start gap-1.5 text-xs ${atRisk ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>
                            {atRisk ? <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> : <HardDrive className="mt-px size-3.5 shrink-0" aria-hidden />}
                            <span>
                                {storage.usedBytes !== undefined ? t("cloud.account.storageUsed", { used: formatStorageBytes(storage.usedBytes) }) : t("cloud.account.storage")}
                                {atRisk ? <span className="mt-0.5 block">{t("cloud.account.notPersisted")}</span> : null}
                            </span>
                        </p>
                    </div>
                    <DropdownMenu.Separator className="my-1 h-px bg-border" />
                    <DropdownMenu.Item className={itemClass} onSelect={() => useConfigStore.getState().openConfigDialog(false, "builtin:channels")}>
                        <Settings2 className="size-4" aria-hidden />{t("cloud.ownKey.configureKeys")}
                    </DropdownMenu.Item>
                    <DropdownMenu.Item className={`${itemClass} ${atRisk ? "font-medium text-amber-700 dark:text-amber-400" : ""}`} onSelect={() => setBackingUp(true)}>
                        <HardDrive className="size-4" aria-hidden />{t("cloud.account.backup")}
                    </DropdownMenu.Item>
                    <DropdownMenu.Separator className="my-1 h-px bg-border" />
                    <DropdownMenu.Item className={itemClass} onSelect={() => switchWebMode("cloud")}>
                        <Cloud className="size-4" aria-hidden />{t(hasSession ? "cloud.ownKey.switchToCloud" : "cloud.ownKey.signInToCloud")}
                    </DropdownMenu.Item>
                    {hasSession ? (
                        <DropdownMenu.Item className={itemClass} disabled={signingOut} onSelect={(event) => {
                            event.preventDefault();
                            setSigningOut(true);
                            void onSignOutCloud().finally(() => setSigningOut(false));
                        }}>
                            <LogOut className="size-4" aria-hidden />{t("cloud.ownKey.signOutCloud")}
                        </DropdownMenu.Item>
                    ) : null}
                </DropdownMenu.Content>
            </DropdownMenu.Portal>
        </DropdownMenu.Root>
        <BackupDialog open={backingUp} onOpenChange={setBackingUp} />
    </>;
}

/** Top-bar badge and menu when running in Own-key mode (zero Cloud/credit API calls). */
export function registerOwnKeyMenu(options: { hasSession: boolean; email: string | null; onSignOutCloud: () => Promise<void> }) {
    builtinPlugin.extensions.contribute(applicationActions, {
        id: "builtin:fantasmai-account",
        value: {
            transform: ({ target, items }) => {
                if (target.region !== "status") return [...items];
                const style = target.variant === "canvas" ? { color: canvasThemes[useThemeStore.getState().theme].node.text } : undefined;
                return [
                    ...items,
                    { id: "builtin:fantasmai-own-key", type: "content", title: t("workbench:cloud.ownKey.badge"), content: <OwnKeyPill style={style} /> },
                    { id: "builtin:fantasmai-account", type: "content", title: t("workbench:cloud.ownKey.title"), content: <OwnKeyMenu {...options} style={style} /> },
                ];
            },
        },
    });
}
