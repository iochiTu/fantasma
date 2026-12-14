import { formatNumber, formatRelativeTime } from "@fantasmai/i18n";
import { applicationActions } from "@infinite-canvas/plugin-sdk/builtin";
import { Bot, CircleAlert, Coins, CreditCard, FileText, Gift, KeyRound, LoaderCircle, LogOut, RefreshCw, ShieldCheck, Trash2, UserRound } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useEffect, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { applicationActionClassName } from "@workbench/components/layout/builtin-application-actions";
import { canvasThemes } from "@workbench/lib/canvas-theme";
import { t } from "@workbench/lib/i18n";
import { builtinPlugin } from "@workbench/lib/plugins/registry";
import { useThemeStore } from "@workbench/stores/use-theme-store";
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
function AccountMenu({ email, onSignOut, onDeleted, style }: { email: string; onSignOut: () => Promise<void>; onDeleted: () => Promise<void>; style?: CSSProperties }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const sync = useCloudSync();
    const credits = useCredits();
    const [signingOut, setSigningOut] = useState(false);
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
    <AgentsDialog open={agents} onOpenChange={setAgents} />
    <ReauthDialog open={reauthing} onOpenChange={setReauthing} email={email} />
    <DeleteAccountDialog open={deleting} onOpenChange={setDeleting} email={email} onDeleted={onDeleted} />
    <BuyCreditsDialog />
    </>;
}

/** Adds the account menu to the top bar, after upstream's own actions. Built-in contribution ids must start with "builtin:". */
export function registerAccountMenu(email: string, onSignOut: () => Promise<void>, onDeleted: () => Promise<void>) {
    builtinPlugin.extensions.contribute(applicationActions, {
        id: "builtin:fantasmai-account",
        value: {
            transform: ({ target, items }) => {
                if (target.region !== "status") return [...items];
                const style = target.variant === "canvas" ? { color: canvasThemes[useThemeStore.getState().theme].node.text } : undefined;
                return [...items, { id: "builtin:fantasmai-account", type: "content", title: t("workbench:cloud.account.menu"), content: <AccountMenu email={email} onSignOut={onSignOut} onDeleted={onDeleted} style={style} /> }];
            },
        },
    });
}
