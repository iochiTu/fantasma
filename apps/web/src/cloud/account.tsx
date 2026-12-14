import { formatNumber, formatRelativeTime } from "@fantasmai/i18n";
import { applicationActions } from "@infinite-canvas/plugin-sdk/builtin";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Bot, CircleAlert, Coins, CreditCard, FileText, Gift, HardDrive, KeyRound, LoaderCircle, LogOut, RefreshCw, ShieldCheck, Trash2, UserRound } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useEffect, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { applicationActionClassName } from "@workbench/components/layout/builtin-application-actions";
import { canvasThemes } from "@workbench/lib/canvas-theme";
import { t } from "@workbench/lib/i18n";
import { builtinPlugin } from "@workbench/lib/plugins/registry";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { useThemeStore } from "@workbench/stores/use-theme-store";
import { ActiveJobsIndicator } from "./active-jobs";
import { AgentsDialog } from "./agents";
import { legalUrl } from "./config";
import { BuyCreditsDialog, openBuyCredits } from "./billing";
import { refreshCredits, useCredits } from "./credits";
import { DeleteAccountDialog } from "./delete-account";
import { ReauthDialog } from "./reauth";
import { ReferralDialog } from "./referral";
import { syncNow, useCloudSync } from "./sync";

const itemClass = "flex cursor-pointer items-center gap-2 rounded px-2.5 py-1.5 text-sm outline-none data-highlighted:bg-accent data-disabled:cursor-default data-disabled:opacity-50";

/** Top-bar account menu: who is signed in, credits, how sync is doing, Buy credits, Invite friends, Agents & API, Sync now, Sign out, Privacy Policy, Terms of Use and Delete account. */
function AccountMenu({ email, onSignOut, onDeleted, style }: { email: string; onSignOut: (force?: boolean) => Promise<"unsynced" | void>; onDeleted: () => Promise<void>; style?: CSSProperties }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const sync = useCloudSync();
    const credits = useCredits();
    const [signingOut, setSigningOut] = useState(false);
    const [unsyncedSignOut, setUnsyncedSignOut] = useState(false);
    const [inviting, setInviting] = useState(false);
    const [agents, setAgents] = useState(false);
    const [reauthing, setReauthing] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [, setTick] = useState(0);
    useEffect(() => {
        const timer = setInterval(() => setTick((value) => value + 1), 30_000); // keep "synced 2 minutes ago" current
        return () => clearInterval(timer);
    }, []);
    const status = sync.running ? t("cloud.account.syncing")
        : sync.problem ? t(`cloud.account.problems.${sync.problem}`)
            : sync.lastSyncedAt ? t("cloud.account.synced", { time: formatRelativeTime(i18n.language, sync.lastSyncedAt) })
                : t("cloud.account.notSynced");
    const title = t("cloud.account.menu");
    return <>
    <DropdownMenu.Root onOpenChange={(open) => { if (open) void refreshCredits(); }}>
        <DropdownMenu.Trigger asChild>
            <button type="button" className={`${applicationActionClassName} relative`} style={style} aria-label={title} title={`${title} · ${status}`}>
                <UserRound className="size-4" />
                {sync.running ? <LoaderCircle aria-hidden className="absolute -right-0.5 -bottom-0.5 size-2.5! animate-spin" />
                    : sync.problem ? <span aria-hidden className="absolute right-0.5 bottom-0.5 size-1.5 rounded-full bg-amber-500" /> : null}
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
                    <p className={`mt-1.5 flex items-start gap-1.5 text-xs ${sync.problem && !sync.running ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`} aria-live="polite">
                        {sync.problem && !sync.running ? <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> : null}{status}
                    </p>
                </div>
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                {sync.problem === "auth" && email ? (
                    <DropdownMenu.Item className={`${itemClass} font-medium text-amber-700 dark:text-amber-400`} onSelect={() => setReauthing(true)}>
                        <KeyRound className="size-4" aria-hidden />{t("cloud.account.reauth")}
                    </DropdownMenu.Item>
                ) : null}
                {sync.problem === "quota" ? (
                    <DropdownMenu.Item className={`${itemClass} font-medium text-amber-700 dark:text-amber-400`} onSelect={() => useConfigStore.getState().openConfigDialog(false, "builtin:local-storage")}>
                        <HardDrive className="size-4" aria-hidden />{t("cloud.account.manageStorage")}
                    </DropdownMenu.Item>
                ) : null}
                <DropdownMenu.Item className={itemClass} onSelect={() => openBuyCredits()}>
                    <CreditCard className="size-4" aria-hidden />{t("cloud.billing.title")}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={itemClass} onSelect={() => setInviting(true)}>
                    <Gift className="size-4" aria-hidden />{t("common:referral.title")}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={itemClass} onSelect={() => setAgents(true)}>
                    <Bot className="size-4" aria-hidden />{t("cloud.agents.title")}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={itemClass} disabled={sync.running || signingOut} onSelect={(event) => { event.preventDefault(); void syncNow(); }}>
                    <RefreshCw className={`size-4 ${sync.running ? "animate-spin" : ""}`} aria-hidden />{t("cloud.account.syncNow")}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={itemClass} disabled={signingOut} onSelect={(event) => {
                    event.preventDefault();
                    setSigningOut(true);
                    void onSignOut(false)
                        .then((result) => { if (result === "unsynced") setUnsyncedSignOut(true); })
                        .finally(() => setSigningOut(false));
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
    <AgentsDialog open={agents} onOpenChange={setAgents} />
    <ReauthDialog open={reauthing} onOpenChange={setReauthing} email={email} />
    <DeleteAccountDialog open={deleting} onOpenChange={setDeleting} email={email} onDeleted={onDeleted} />
    <Dialog open={unsyncedSignOut} onOpenChange={setUnsyncedSignOut}>
        <DialogContent className="workbench-dialog sm:max-w-md">
            <DialogHeader>
                <DialogTitle>{t("cloud.account.signOutTitle")}</DialogTitle>
                <DialogDescription>{t("cloud.account.signOutUnsynced")}</DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2 sm:justify-end">
                <Button type="button" variant="outline" disabled={signingOut} onClick={() => setUnsyncedSignOut(false)}>{t("common:actions.cancel")}</Button>
                <Button type="button" variant="secondary" disabled={signingOut} onClick={() => {
                    setSigningOut(true);
                    void onSignOut(false).then((result) => { if (result !== "unsynced") setUnsyncedSignOut(false); }).finally(() => setSigningOut(false));
                }}>{t("cloud.account.retrySync")}</Button>
                <Button type="button" variant="destructive" disabled={signingOut} onClick={() => {
                    setSigningOut(true);
                    void onSignOut(true).finally(() => setSigningOut(false));
                }}>{t("cloud.account.signOutAnyway")}</Button>
            </DialogFooter>
        </DialogContent>
    </Dialog>
    <BuyCreditsDialog />
    </>;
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
export function registerAccountMenu(email: string, onSignOut: (force?: boolean) => Promise<"unsynced" | void>, onDeleted: () => Promise<void>) {
    builtinPlugin.extensions.contribute(applicationActions, {
        id: "builtin:fantasmai-account",
        value: {
            transform: ({ target, items }) => {
                if (target.region !== "status") return [...items];
                const style = target.variant === "canvas" ? { color: canvasThemes[useThemeStore.getState().theme].node.text } : undefined;
                return [
                    ...items,
                    { id: "builtin:fantasmai-jobs", type: "content", title: t("common:jobs.title"), content: <ActiveJobsIndicator style={style} /> },
                    { id: "builtin:fantasmai-credits", type: "content", title: t("common:credits.label"), content: <CreditsPill style={style} /> },
                    { id: "builtin:fantasmai-account", type: "content", title: t("workbench:cloud.account.menu"), content: <AccountMenu email={email} onSignOut={onSignOut} onDeleted={onDeleted} style={style} /> },
                ];
            },
        },
    });
}
