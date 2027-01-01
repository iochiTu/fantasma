import { ChevronDown, ChevronRight, ExternalLink, Languages, Plus, SunMoon } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate } from "react-router-dom";
import { refreshCredits } from "../credits";
import { isOwnKeyMode } from "../mode";
import "../video/fm.css";
import { CreditSummary, openBuyCredits } from "../billing";
import { accountNow } from "./account-state";
import { accountIcons, useAccountGroups, useAppChoices } from "./account-menu";
import "./shell.css";

/** Profile: the account's menu as a page, the last tab on a phone. */
export function ProfileRoute() {
    return isOwnKeyMode() ? <Navigate to="/" replace /> : <Profile />;
}

function Profile() {
    const { t } = useTranslation(["workbench"]);
    const groups = useAccountGroups(undefined), choices = useAppChoices();
    useEffect(() => { void refreshCredits(); }, []);
    return <main className="h-full overflow-y-auto"><div className="fm fm-page"><div>
        <header className="flex items-center gap-3">
            <span className="fm-face shrink-0" aria-hidden>{accountNow().email.charAt(0)}</span>
            <div className="min-w-0">
                <h1>{t("cloud.shell.profile")}</h1>
                <p className="fm-quiet mt-1 break-all">{accountNow().email}</p>
            </div>
        </header>
        {groups.map(({ id, entries, choices: withChoices }) => {
            if (id === "money") return <section key={id} className="fm-panel fm-wallet" aria-label={t("cloud.shell.groups.money")}>
                <div className="flex flex-wrap items-center gap-3">
                    <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
                        <img src="/studio/wallet.webp" alt="" className="size-14 shrink-0 object-contain sm:size-16" />
                        <CreditSummary />
                    </div>
                    <button type="button" className="fm-b" data-main onClick={() => openBuyCredits()}><Plus className="size-4" aria-hidden />{t("cloud.shell.addCredits")}</button>
                </div>
                <div className="flex flex-wrap gap-x-6 border-t border-border pt-1">
                    {entries.map(({ id: entry, label, run }) => {
                        const Icon = accountIcons[entry];
                        return <button key={entry} type="button" className="fm-link gap-2" onClick={run}><Icon className="size-4" aria-hidden />{label}</button>;
                    })}
                </div>
            </section>;
            const list = <ul className="fm-list fm-profile">
                {entries.map(({ id: entry, label, detail, danger, disabled, to, run }) => {
                    const Icon = accountIcons[entry];
                    const text = <span className="flex min-w-0 items-center gap-3">{Icon && <Icon className="size-5 shrink-0" aria-hidden />}{label}</span>;
                    return <li key={entry}>{to ? <Link to={to} className="fm-line">{text}<ChevronRight aria-hidden className="fm-quiet size-4 shrink-0" /></Link>
                        : <button type="button" className={`fm-line ${danger ? "fm-bad" : ""}`} disabled={disabled} onClick={run}>{text}{detail ? <span className="fm-quiet fm-small shrink-0">{detail}</span> : entry === "privacy" || entry === "terms" ? <ExternalLink className="fm-quiet size-4 shrink-0" aria-hidden /> : null}</button>}</li>;
                })}
                {withChoices ? choices.map((choice) => <li key={choice.id}><label className="fm-line flex-wrap"><span className="flex items-center gap-3">{choice.id === "language" ? <Languages className="size-5" aria-hidden /> : <SunMoon className="size-5" aria-hidden />}{choice.label}</span>
                    <select className="fm-pick" value={choice.value} onChange={({ target }) => choice.choose(target.value)}>{choice.options.map(({ value, label, lang }) => <option key={value} value={value} lang={lang}>{label}</option>)}</select>
                </label></li>) : null}
            </ul>;
            if (id === "advanced") return <details key={id} className="group">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between font-semibold">
                    {t("cloud.shell.advanced")}<ChevronDown aria-hidden className="size-5 group-open:rotate-180" />
                </summary>
                {list}
            </details>;
            return <section key={id} className="fm-stack">
                <h2>{id === "settings" ? t("cloud.shell.preferences") : t(`cloud.shell.groups.${id}`)}</h2>
                {list}
            </section>;
        })}
    </div></div></main>;
}
