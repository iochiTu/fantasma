import { LOCALE_NAMES, SUPPORTED_LOCALES, type Locale } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { formatStorageBytes } from "@workbench/lib/local-storage-utils";
import { localePreference, setLocale, subscribeLocalePreference } from "@workbench/lib/i18n";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { Archive, BookOpen, Bot, ChartNoAxesColumn, Check, ChevronRight, CloudOff, FileText, Gift, KeyRound, Languages, LogOut, Monitor, Moon, Palette, Plus, ReceiptText, Settings, ShieldCheck, Sun, SunMoon, Trash2, Wrench, type LucideIcon } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { BackupDialog } from "../backup";
import { BuyCreditsDialog, openBuyCredits } from "../billing";
import { announceStoragePrice } from "../cloud-files";
import { legalUrl } from "../config";
import { refreshCredits, useCreditStatus } from "../credits";
import { DeleteAccountDialog } from "../delete-account";
import { switchWebMode } from "../mode";
import { ReferralDialog } from "../referral";
import { useBrowserStorage } from "../storage";
import { useCloudCopy } from "../sync";
import "../video/fm.css";
import { accountNow, openAccountDialog, useAccountDialog } from "./account-state";
import { DeleteCloudCopyDialog } from "./delete-copy";
import "./shell.css";
import { PLACES } from "./state";
import { chooseTheme, useThemeChoice, type ThemeChoice } from "./theme";
import { useToolsShown } from "./tools-shown";

export const accountIcons: Record<string, LucideIcon> = {
    settings: Settings, backup: Archive, usage: ChartNoAxesColumn, purchases: ReceiptText, invite: Gift, assistants: Bot, learn: BookOpen, tools: Wrench, looks: Palette,
    "own-key": KeyRound, copy: CloudOff, privacy: ShieldCheck, terms: FileText, "sign-out": LogOut, delete: Trash2,
};

/**
 * The account's menu, as a list on a phone (profile.tsx) and as the menu under the round button: the same entries in the same order.
 * `narrow`: also in the top bar where there is room for it. `phone`: only in the list.
 */
export type AccountEntry = { id: string; label: string; detail?: string; narrow?: boolean; phone?: boolean; danger?: boolean; disabled?: boolean; to?: string; run?: () => void };
export type AccountGroup = { id: "money" | "settings" | "places" | "advanced" | "end"; title?: string; entries: AccountEntry[]; choices?: boolean };

export function useAccountGroups(opened: unknown): AccountGroup[] {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const storage = useBrowserStorage(opened), copy = useCloudCopy(), toolsShown = useToolsShown(), [leaving, setLeaving] = useState(false);
    const legal = (page: "privacy" | "terms") => () => void window.open(legalUrl(page, i18n.language), "_blank", "noopener");
    return [
        { id: "money", entries: [
            { id: "usage", label: t("cloud.shell.creditUsage"), run: () => openBuyCredits("usage") },
            { id: "purchases", label: t("cloud.shell.purchases"), run: () => openBuyCredits("purchases") },
        ] },
        { id: "settings", choices: true, entries: [
            { id: "settings", label: t("cloud.shell.settings"), run: () => useConfigStore.getState().openConfigDialog(false, "builtin:preferences") },
            { id: "backup", label: t("cloud.account.backup"), run: () => openAccountDialog("backup"), detail: storage.usedBytes === undefined ? undefined : formatStorageBytes(storage.usedBytes) },
        ] },
        { id: "places", entries: [
            { id: "assistants", label: t("cloud.agents.title"), phone: true, to: PLACES.assistants },
            { id: "learn", label: t("cloud.learn.title"), narrow: true, to: PLACES.learn },
            { id: "tools", label: t("cloud.tools.title"), narrow: toolsShown, to: PLACES.tools },
            { id: "invite", label: t("common:referral.title"), run: () => openAccountDialog("invite") },
            { id: "looks", label: t("cloud.looks.title"), to: "/looks" },
        ] },
        { id: "advanced", title: t("cloud.shell.advanced"), entries: [
            { id: "own-key", label: t("cloud.ownKey.switchToOwnKey"), run: () => switchWebMode("own-key") },
            ...(copy.bytes ? [{ id: "copy", danger: true, label: t("cloud.account.deleteCloudCopy"), disabled: copy.pulling, run: () => openAccountDialog("deleteCopy") }] : []),
        ] },
        { id: "end", entries: [
            { id: "privacy", label: t("cloud.account.privacy"), run: legal("privacy") },
            { id: "terms", label: t("cloud.account.terms"), run: legal("terms") },
            { id: "sign-out", label: t(leaving ? "cloud.account.signingOut" : "cloud.account.signOut"), disabled: leaving, run: () => { setLeaving(true); void accountNow().onSignOut().finally(() => setLeaving(false)); } },
            { id: "delete", label: t("cloud.deleteAccount.menu"), danger: true, run: () => openAccountDialog("deleteAccount") },
        ] },
    ];
}

const THEMES: readonly ThemeChoice[] = ["device", "light", "dark"];
const THEME_ICONS = { device: Monitor, light: Sun, dark: Moon };

export function BrowserPreferences() {
    const { t } = useTranslation(["workbench"]);
    const selected = useThemeChoice();
    return <>
        <fieldset className="mb-7">
            <legend className="mb-3 text-base font-semibold">{t("cloud.shell.theme.title")}</legend>
            <div className="flex flex-wrap gap-2">{THEMES.map((value) => {
                const Icon = THEME_ICONS[value];
                return <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm has-checked:border-foreground/50 has-checked:bg-muted has-checked:font-semibold has-focus-visible:ring-2 has-focus-visible:ring-ring">
                    <input type="radio" name="appearance" className="sr-only" checked={value === selected} onChange={() => chooseTheme(value)} />
                    <Icon className="size-4" aria-hidden />{t(`cloud.shell.theme.${value}`)}
                    {value === selected ? <Check className="size-4" aria-hidden /> : null}
                </label>;
            })}</div>
        </fieldset>
        <section className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border bg-muted/40 p-4">
            <p className="min-w-0 flex-1 basis-64 text-sm leading-6">{t("cloud.shell.backupHint")}</p>
            <Button variant="outline" type="button" className="h-auto min-h-11 max-w-full whitespace-normal" onClick={() => openAccountDialog("backup")}><Archive aria-hidden />{t("cloud.account.backup")}</Button>
        </section>
    </>;
}

/** Language and theme: what is chosen, and what there is to choose. */
export function useAppChoices() {
    const { t } = useTranslation(["workbench", "common"]);
    const locale = useSyncExternalStore(subscribeLocalePreference, localePreference), theme = useThemeChoice();
    return [
        { id: "language", label: t("common:language.label"), value: locale ?? "", choose: (value: string) => setLocale(value ? value as Locale : null),
            options: [{ value: "", label: t("common:language.browser"), lang: undefined }, ...SUPPORTED_LOCALES.map((value) => ({ value: value as string, label: LOCALE_NAMES[value], lang: value as string | undefined }))] },
        { id: "theme", label: t("cloud.shell.theme.title"), value: theme as string, choose: (value: string) => chooseTheme(value as ThemeChoice),
            options: THEMES.map((value) => ({ value: value as string, label: t(`cloud.shell.theme.${value}`), lang: undefined })) },
    ];
}

/** The round button at the end of the top bar, and of the canvas's. */
export function AccountMenu({ style }: { style?: CSSProperties }) {
    const { t } = useTranslation(["workbench", "common"]);
    const navigate = useNavigate(), [open, setOpen] = useState(false), [opened, setOpened] = useState(0), { email } = accountNow();
    const { balance, failed } = useCreditStatus();
    const groups = useAccountGroups(opened), choices = useAppChoices(), title = t("cloud.account.menu");
    const afterClose = useRef<() => void>(undefined);
    return <DropdownMenu.Root open={open} onOpenChange={(next) => { setOpen(next); if (next) { void refreshCredits(); setOpened((count) => count + 1); } }}>
        <DropdownMenu.Trigger asChild><button type="button" className="fm fm-bar-b" style={{ ...style, background: "none", padding: "0 6px" }} aria-label={title} title={title}><span className="fm-face" aria-hidden>{email.charAt(0) || "·"}</span></button></DropdownMenu.Trigger>
        <DropdownMenu.Portal><DropdownMenu.Content align="end" sideOffset={6} className="fm fm-menu" style={{ width: 336 }} onCloseAutoFocus={() => {
            // Let the menu restore focus to the account button before opening another dialog.
            if (afterClose.current) queueMicrotask(afterClose.current);
            afterClose.current = undefined;
        }}>
            <DropdownMenu.Item onSelect={() => void navigate("/profile")}>
                <span className="min-w-0">
                    <strong className="block">{t("cloud.shell.profile")}</strong>
                    <span className="fm-small fm-quiet block break-all">{email}</span>
                </span>
                <ChevronRight className="size-4 shrink-0" aria-hidden />
            </DropdownMenu.Item>
            <DropdownMenu.Separator />
            <DropdownMenu.Item onSelect={() => { afterClose.current = () => openBuyCredits("buy"); }}>
                <span className="inline-flex items-center gap-3 font-semibold"><Plus className="size-4 shrink-0" aria-hidden />{t("cloud.shell.addCredits")}</span>
                {balance && !failed && <span className="fm-small fm-quiet text-right">{t("common:credits.amount", { count: balance.available })}</span>}
            </DropdownMenu.Item>
            {groups.map(({ id, title: heading, entries, choices: withChoices }) => {
                const shown = entries.filter(({ phone }) => !phone), narrow = shown.every((entry) => entry.narrow) ? "fm-narrow" : undefined;
                return <div key={id} className={narrow}>
                    {id !== "money" && <DropdownMenu.Separator />}
                    {heading ? <DropdownMenu.Label className="fm-menu-label">{heading}</DropdownMenu.Label> : null}
                    {shown.map(({ id: entry, label, detail, narrow: wide, danger, disabled, to, run }) => {
                        const Icon = accountIcons[entry];
                        return <DropdownMenu.Item key={entry} disabled={disabled} className={[wide ? "fm-narrow" : "", danger ? "fm-bad" : ""].join(" ")}
                        onSelect={() => {
                            if (to) void navigate(to);
                            else if (["settings", "backup", "usage", "purchases", "invite", "delete", "copy"].includes(entry)) afterClose.current = run;
                            else run?.();
                        }}><span className="inline-flex items-center gap-3"><Icon aria-hidden className="size-4 shrink-0" />{label}</span>
                            {detail ? <span className="fm-quiet fm-small">{detail}</span> : null}
                        </DropdownMenu.Item>;
                    })}
                    {withChoices ? choices.map((choice) => <DropdownMenu.Sub key={choice.id}>
                        <DropdownMenu.SubTrigger><span className="inline-flex items-center gap-3">{choice.id === "language" ? <Languages className="size-4" aria-hidden /> : <SunMoon className="size-4" aria-hidden />}{choice.label}</span><ChevronRight className="size-4" aria-hidden /></DropdownMenu.SubTrigger>
                        <DropdownMenu.Portal><DropdownMenu.SubContent sideOffset={4} className="fm fm-menu">
                            <DropdownMenu.RadioGroup value={choice.value} onValueChange={choice.choose}>{choice.options.map(({ value, label, lang }) => <DropdownMenu.RadioItem key={value} value={value} lang={lang}>
                                <span>{label}</span><DropdownMenu.ItemIndicator><Check className="size-4" aria-hidden /></DropdownMenu.ItemIndicator>
                            </DropdownMenu.RadioItem>)}</DropdownMenu.RadioGroup>
                        </DropdownMenu.SubContent></DropdownMenu.Portal>
                    </DropdownMenu.Sub>) : null}
                </div>;
            })}
        </DropdownMenu.Content></DropdownMenu.Portal>
    </DropdownMenu.Root>;
}

/** What the menu opens, once for whatever is around the page: the menu itself, or the canvas's bar. */
export function AccountDialogs() {
    const navigate = useNavigate(), open = useAccountDialog(), copy = useCloudCopy(), { email, onDeleted } = accountNow();
    useEffect(() => { void announceStoragePrice(() => void navigate(`${PLACES.library}?place=account`)); }, [navigate]);
    const change = (next: boolean) => { if (!next) openAccountDialog(undefined); };
    return <>
        <ReferralDialog open={open === "invite"} onOpenChange={change} />
        <BackupDialog open={open === "backup"} onOpenChange={change} />
        <DeleteCloudCopyDialog open={open === "deleteCopy"} onOpenChange={change} bytes={copy.bytes ?? 0} />
        <DeleteAccountDialog open={open === "deleteAccount"} onOpenChange={change} email={email} onDeleted={onDeleted} />
        <BuyCreditsDialog />
    </>;
}
