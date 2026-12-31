import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate } from "react-router-dom";
import { refreshCredits } from "../credits";
import { isOwnKeyMode } from "../mode";
import "../video/fm.css";
import { AccountHead, useAccountGroups, useAppChoices } from "./account-menu";
import "./shell.css";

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
        {groups.map(({ id, title, entries, choices: withChoices }) => <section key={id} className="fm-stack" style={{ gap: 4 }}>
            {title ? <h2>{title}</h2> : null}
            <ul className="fm-list">
                {entries.map(({ id: entry, label, detail, danger, disabled, to, run }) => <li key={entry}>
                    {to ? <Link to={to} className="fm-line"><span>{label}</span></Link>
                        : <button type="button" className={`fm-line ${danger ? "fm-bad" : ""}`} disabled={disabled} onClick={run}><span>{label}</span>{detail ? <span className="fm-quiet fm-small">{detail}</span> : null}</button>}
                </li>)}
                {withChoices ? choices.map((choice) => <li key={choice.id}><label className="fm-line"><span>{choice.label}</span>
                    <select className="fm-pick" value={choice.value} onChange={({ target }) => choice.choose(target.value)}>{choice.options.map(({ value, label, lang }) => <option key={value} value={value} lang={lang}>{label}</option>)}</select>
                </label></li>) : null}
            </ul>
        </section>)}
    </div></div></div>;
}
