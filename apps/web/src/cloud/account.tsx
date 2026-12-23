import { formatNumber } from "@fantasmai/i18n";
import { applicationActions } from "@infinite-canvas/plugin-sdk/builtin";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Bot, CircleAlert, Cloud, CloudOff, Coins, CreditCard, FileText, Gift, HardDrive, KeyRound, LogOut, Settings2, ShieldCheck, Trash2, UserRound } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useEffect, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { applicationActionClassName } from "@workbench/components/layout/builtin-application-actions";
import { canvasThemes } from "@workbench/lib/canvas-theme";
import { t } from "@workbench/lib/i18n";
import { builtinPlugin } from "@workbench/lib/plugins/registry";
import { formatStorageBytes } from "@workbench/lib/local-storage-utils";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { useThemeStore } from "@workbench/stores/use-theme-store";
import { ActiveJobsIndicator } from "./active-jobs";
import { GlobalAgentsDialog, openAgentsDialog } from "./agents";
import { BackupDialog } from "./backup";
import { CloudFilesDialog, announceStoragePrice, refreshStorage, sizeText, useStorageStatus } from "./cloud-files";
import { legalUrl } from "./config";
import { BuyCreditsDialog, openBuyCredits } from "./billing";
import { refreshCredits, useCredits } from "./credits";
import { DeleteAccountDialog } from "./delete-account";
import { switchWebMode } from "./mode";
import { NewsTopBarButton } from "./news-sidebar";
import { ReferralDialog } from "./referral";
import { useBrowserStorage } from "./storage";
import { deleteCloudCopy, useCloudCopy } from "./sync";

const itemClass = "flex cursor-pointer items-center gap-2 rounded px-2.5 py-1.5 text-sm outline-none data-highlighted:bg-accent data-disabled:cursor-default data-disabled:opacity-50";

/**
 * Top-bar account menu: who is signed in, credits, that the work lives in this browser (and how much space it uses),
 * Buy credits, Invite friends, Agents & API, Back up and restore, Delete cloud copy (while one is left from before),
 * Sign out, Privacy Policy, Terms of Use and Delete account.
 */
function AccountMenu({ email, onSignOut, onDeleted, style }: { email: string; onSignOut: () => Promise<void>; onDeleted: () => Promise<void>; style?: CSSProperties }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const credits = useCredits();
    const cloudCopy = useCloudCopy();
    const [opened, setOpened] = useState(0);
    const storage = useBrowserStorage(opened);
    const [signingOut, setSigningOut] = useState(false);
    const [inviting, setInviting] = useState(false);
    const [backingUp, setBackingUp] = useState(false);
    const cloudStorage = useStorageStatus();
    const [filesOpen, setFilesOpen] = useState(false);
    useEffect(() => { void announceStoragePrice(() => setFilesOpen(true)); }, []);
    const [deletingCopy, setDeletingCopy] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const title = t("cloud.account.menu");
    const atRisk = storage.persisted === false;
    return <>
    <DropdownMenu.Root onOpenChange={(open) => { if (open) { void refreshCredits(); void refreshStorage(); setOpened((value) => value + 1); } }}>
        <DropdownMenu.Trigger asChild>
            <button type="button" className={`${applicationActionClassName} relative`} style={style} aria-label={title} title={title}>
                <UserRound className="size-4" />
            </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={6} className="workbench-dialog z-[1000] w-72 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg">
                <div className="px-2.5 pt-1.5 pb-2">
                    <p className="text-xs text-muted-foreground">{t("cloud.account.signedInAs")}</p>
                    <p className="truncate text-sm font-medium">{email}</p>
                    <p className="mt-1.5 flex items-center gap-1.5 text-sm" aria-live="polite">
                        <Coins className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                        {credits ? t("cloud.account.credits", { available: formatNumber(i18n.language, credits.available) }) : t("cloud.account.creditsLoading")}
                        {credits?.held ? <span className="text-xs text-muted-foreground">{t("cloud.account.creditsHeld", { held: formatNumber(i18n.language, credits.held) })}</span> : null}
                    </p>
                    <p className={`mt-1.5 flex items-start gap-1.5 text-xs ${atRisk ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>
                        {atRisk ? <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> : <HardDrive className="mt-px size-3.5 shrink-0" aria-hidden />}
                        <span>
                            {storage.usedBytes !== undefined ? t("cloud.account.storageUsed", { used: formatStorageBytes(storage.usedBytes) }) : t("cloud.account.storage")}
                            {atRisk ? <span className="mt-0.5 block">{t("cloud.account.notPersisted")}</span> : null}
                        </span>
                    </p>
                </div>
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                <DropdownMenu.Item className={itemClass} onSelect={() => openBuyCredits()}>
                    <CreditCard className="size-4" aria-hidden />{t("cloud.billing.title")}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={itemClass} onSelect={() => setInviting(true)}>
                    <Gift className="size-4" aria-hidden />{t("common:referral.title")}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={itemClass} onSelect={() => openAgentsDialog()}>
                    <Bot className="size-4" aria-hidden />{t("cloud.agents.title")}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={`${itemClass} ${atRisk ? "font-medium text-amber-700 dark:text-amber-400" : ""}`} onSelect={() => setBackingUp(true)}>
                    <HardDrive className="size-4" aria-hidden />{t("cloud.account.backup")}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={itemClass} onSelect={() => setFilesOpen(true)}>
                    <Cloud className="size-4" aria-hidden />{t("cloud.files.manage")}
                    {cloudStorage ? <span className="ml-auto text-xs text-muted-foreground">{sizeText(cloudStorage.usedBytes)}</span> : null}
                </DropdownMenu.Item>
                {cloudCopy.bytes ? (
                    <DropdownMenu.Item className={itemClass} disabled={cloudCopy.pulling} onSelect={() => setDeletingCopy(true)}>
                        <CloudOff className="size-4" aria-hidden />{t("cloud.account.deleteCloudCopy")}
                    </DropdownMenu.Item>
                ) : null}
                <DropdownMenu.Item className={itemClass} onSelect={() => switchWebMode("own-key")}>
                    <KeyRound className="size-4" aria-hidden />{t("cloud.ownKey.switchToOwnKey")}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={itemClass} disabled={signingOut} onSelect={(event) => {
                    event.preventDefault();
                    setSigningOut(true);
                    void onSignOut().finally(() => setSigningOut(false));
                }}>
                    <LogOut className="size-4" aria-hidden />{signingOut ? t("cloud.account.signingOut") : t("cloud.account.signOut")}
                </DropdownMenu.Item>
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                <DropdownMenu.Item className={itemClass} onSelect={() => window.open(legalUrl("privacy", i18n.language), "_blank", "noopener")}>
                    <ShieldCheck className="size-4" aria-hidden />{t("cloud.account.privacy")}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={itemClass} onSelect={() => window.open(legalUrl("terms", i18n.language), "_blank", "noopener")}>
                    <FileText className="size-4" aria-hidden />{t("cloud.account.terms")}
                </DropdownMenu.Item>
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                <DropdownMenu.Item className={`${itemClass} text-destructive`} disabled={signingOut} onSelect={() => setDeleting(true)}>
                    <Trash2 className="size-4" aria-hidden />{t("cloud.deleteAccount.menu")}
                </DropdownMenu.Item>
            </DropdownMenu.Content>
        </DropdownMenu.Portal>
    </DropdownMenu.Root>
    <ReferralDialog open={inviting} onOpenChange={setInviting} />
    <GlobalAgentsDialog />
    <BackupDialog open={backingUp} onOpenChange={setBackingUp} />
    <CloudFilesDialog open={filesOpen} onOpenChange={setFilesOpen} />
    <DeleteCloudCopyDialog open={deletingCopy} onOpenChange={setDeletingCopy} bytes={cloudCopy.bytes ?? 0} />
    <DeleteAccountDialog open={deleting} onOpenChange={setDeleting} email={email} onDeleted={onDeleted} />
    <BuyCreditsDialog />
    </>;
}

/** Deletes the workspace copy the web app made on the server before work stayed in the browser. */
function DeleteCloudCopyDialog({ open, onOpenChange, bytes }: { open: boolean; onOpenChange: (open: boolean) => void; bytes: number }) {
    const { t } = useTranslation(["workbench", "common"]);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    return <Dialog open={open} onOpenChange={(next) => { if (!busy) { setFailed(false); onOpenChange(next); } }}>
        <DialogContent className="workbench-dialog sm:max-w-md">
            <DialogHeader>
                <DialogTitle>{t("cloud.cloudCopy.title")}</DialogTitle>
                <DialogDescription>{t("cloud.cloudCopy.description", { size: formatStorageBytes(bytes) })}</DialogDescription>
            </DialogHeader>
            {failed ? <p role="alert" className="text-sm text-destructive">{t("cloud.cloudCopy.failed")}</p> : null}
            <DialogFooter className="gap-2 sm:justify-end">
                <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>{t("common:actions.cancel")}</Button>
                <Button type="button" variant="destructive" disabled={busy} onClick={() => {
                    setBusy(true);
                    setFailed(false);
                    void deleteCloudCopy().then(() => onOpenChange(false), () => setFailed(true)).finally(() => setBusy(false));
                }}>{busy ? t("cloud.cloudCopy.deleting") : t("cloud.cloudCopy.delete")}</Button>
            </DialogFooter>
        </DialogContent>
    </Dialog>;
}

function AgentsPill() {
    const { t } = useTranslation(["workbench"]);
    return (
        <button
            type="button"
            onClick={() => openAgentsDialog()}
            aria-label={t("cloud.agents.pillTooltip")}
            title={t("cloud.agents.pillTooltip")}
            className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-linear-to-r from-amber-500 via-orange-500 to-rose-500 px-2.5 text-xs font-semibold text-white shadow-sm transition hover:brightness-110"
        >
            <span className="size-1.5 shrink-0 rounded-full bg-emerald-300 animate-pulse" aria-hidden />
            <Bot className="size-3.5 shrink-0" aria-hidden />
            <span className="hidden sm:inline">{t("cloud.agents.pillLabel")}</span>
        </button>
    );
}

/** Always-visible top-bar pill showing available credits and opening billing & usage. */
function CreditsPill({ style }: { style?: CSSProperties }) {
    const { t, i18n } = useTranslation(["common"]);
    const credits = useCredits();
    const empty = credits !== undefined && credits.available <= 0;
    return (
        <button
            type="button"
            onClick={() => openBuyCredits("buy")}
            style={empty ? undefined : style}
            aria-label={t("credits.openBilling")}
            title={credits ? t("credits.available", { credits: t("credits.amount", { count: credits.available }) }) : t("credits.openBilling")}
            className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium tabular-nums transition-colors ${empty ? "border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/15" : "border-border/70 bg-background/60 text-foreground hover:bg-accent"}`}
        >
            <Coins className="size-3.5 shrink-0" aria-hidden />
            <span>{credits ? formatNumber(i18n.language, credits.available) : "…"}</span>
        </button>
    );
}

/** Adds the credits pill and account menu to the top bar, after upstream's own actions. Built-in contribution ids must start with "builtin:". */
export function registerAccountMenu(email: string, onSignOut: () => Promise<void>, onDeleted: () => Promise<void>) {
    builtinPlugin.extensions.contribute(applicationActions, {
        id: "builtin:fantasmai-account",
        value: {
            transform: ({ target, items }) => {
                if (target.region !== "status") return [...items];
                const style = target.variant === "canvas" ? { color: canvasThemes[useThemeStore.getState().theme].node.text } : undefined;
                return [
                    ...items,
                    { id: "builtin:fantasmai-jobs", type: "content", title: t("common:jobs.title"), content: <ActiveJobsIndicator style={style} /> },
                    { id: "builtin:fantasmai-news", type: "content", title: t("workbench:cloud.shorts.feed.title"), content: <NewsTopBarButton style={style} /> },
                    { id: "builtin:fantasmai-agents", type: "content", title: t("workbench:cloud.agents.pillLabel"), content: <AgentsPill /> },
                    { id: "builtin:fantasmai-credits", type: "content", title: t("common:credits.label"), content: <CreditsPill style={style} /> },
                    { id: "builtin:fantasmai-account", type: "content", title: t("workbench:cloud.account.menu"), content: <AccountMenu email={email} onSignOut={onSignOut} onDeleted={onDeleted} style={style} /> },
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
