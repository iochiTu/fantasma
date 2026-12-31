import { Archive, BookOpen, Bot, ChevronRight, CloudOff, CreditCard, FileText, Gift, KeyRound, Languages, LogOut, Palette, Settings, ShieldCheck, SunMoon, Trash2, Wrench, type LucideIcon } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate } from "react-router-dom";
import { refreshCredits } from "../credits";
import { isOwnKeyMode } from "../mode";
import "../video/fm.css";
import { AccountHead, useAccountGroups, useAppChoices } from "./account-menu";
import "./shell.css";

const icons: Record<string, LucideIcon> = {
    settings: Settings, backup: Archive, usage: CreditCard, invite: Gift, assistants: Bot, learn: BookOpen, tools: Wrench, looks: Palette,
    "own-key": KeyRound, copy: CloudOff, privacy: ShieldCheck, terms: FileText, "sign-out": LogOut, delete: Trash2,
};

/** Profile: the account's menu as a page, the last tab on a phone. */
export function ProfileRoute() {
    return isOwnKeyMode() ? <Navigate to="/" replace /> : <Profile />;
}

function Profile() {
    const { t } = useTranslation(["workbench"]);
    const groups = useAccountGroups(undefined), choices = useAppChoices();
    useEffect(() => { void refreshCredits(); }, []);
    return <div className="h-full overflow-y-auto"><div className="fm fm-page"><div>
        <h1>{t("cloud.shell.profile")}</h1>
        <section className="fm-panel" style={{ gap: 8 }}><AccountHead /></section>
        {groups.map(({ id, title, entries, choices: withChoices }) => <section key={id} className="fm-stack">
            {id === "money" || id === "places" || id === "end" ? <h2>{t(`cloud.shell.groups.${id}`)}</h2> : title ? <h2>{title}</h2> : null}
            <ul className="fm-list fm-profile">
                {entries.map(({ id: entry, label, detail, danger, disabled, to, run }) => {
                    const Icon = icons[entry];
                    const text = <span className="flex min-w-0 items-center gap-3">{Icon && <Icon className="size-5 shrink-0" aria-hidden />}{label}</span>;
                    return <li key={entry}>{to ? <Link to={to} className="fm-line">{text}<ChevronRight aria-hidden className="fm-quiet size-4 shrink-0" /></Link>
                        : <button type="button" className={`fm-line ${danger ? "fm-bad" : ""}`} disabled={disabled} onClick={run}>{text}{detail ? <span className="fm-quiet fm-small shrink-0">{detail}</span> : null}</button>}</li>;
                })}
                {withChoices ? choices.map((choice) => <li key={choice.id}><label className="fm-line flex-wrap"><span className="flex items-center gap-3">{choice.id === "language" ? <Languages className="size-5" aria-hidden /> : <SunMoon className="size-5" aria-hidden />}{choice.label}</span>
                    <select className="fm-pick" value={choice.value} onChange={({ target }) => choice.choose(target.value)}>{choice.options.map(({ value, label, lang }) => <option key={value} value={value} lang={lang}>{label}</option>)}</select>
                </label></li>) : null}
            </ul>
        </section>)}
    </div></div></div>;
}
