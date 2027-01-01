import { ArrowLeft, FolderOpen, Images, Plus, UserRound } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import { openBuyCredits } from "../billing";
import { useCreditStatus } from "../credits";
import { useVideos } from "../video/api";
import "../video/fm.css";
import { AccountDialogs, AccountMenu } from "./account-menu";
import { Making } from "./making";
import "./shell.css";
import { PLACES, TABS, placeOf, tabOf, today, type Place } from "./state";
import { useToolsShown } from "./tools-shown";

const TAB_ICONS = { create: Plus, projects: FolderOpen, library: Images, profile: UserRound } as const;

/** What is around every page but an open canvas, in Cloud mode (REDESIGN_PLAN.md, "Where everything goes"). `children` is where the page goes. */
export function Shell({ children }: { children: ReactNode }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const { pathname, state } = useLocation(), toolsShown = useToolsShown();
    const page = state?.fromLibrary ? PLACES.library : pathname, place = placeOf(page), tab = tabOf(page);
    const waiting = today(useVideos(true).data?.videos ?? [], Date.now()).needs.length, app = t("common:app.name");
    // The Recipes page names itself.
    useEffect(() => { if (!pathname.startsWith("/recipes")) document.title = waiting ? `(${waiting}) ${app}` : app; }, [waiting, app, pathname, i18n.language]);
    const names: Record<Place | "profile", string> = {
        create: t("cloud.shell.create"), projects: t("cloud.projects.title"), library: t("nav.assets"), assistants: t("cloud.agents.title"), learn: t("cloud.learn.title"), tools: t("cloud.tools.title"), profile: t("cloud.shell.profile"),
    };
    const count = waiting ? <span className="fm-count" aria-label={t("cloud.shell.waiting", { count: waiting })}>{waiting}</span> : null;
    const shown = (Object.keys(PLACES) as Place[]).filter((item) => item !== "tools" || toolsShown);
    return <div className="fm-shell">
        <header className="fm fm-bar">
            <Link to="/" className="fm-brand">{app}</Link>
            <nav aria-label={t("nav.main")}><ul>{shown.map((item) => <li key={item} className={item === "learn" || item === "tools" ? "fm-wide" : undefined}>
                <Link to={PLACES[item]} aria-current={place === item ? "page" : undefined}>{names[item]}{item === "projects" ? count : null}</Link>
            </li>)}</ul></nav>
            <div className="fm-bar-end"><Making /><Credits /><AccountMenu /></div>
        </header>
        {place === "tools" && pathname !== PLACES.tools && <nav className="fm fm-tool-back" data-pinned={toolsShown || undefined}>
            <Link className="fm-link inline-flex min-h-11 items-center gap-2" to={PLACES.tools}><ArrowLeft aria-hidden className="size-4" />{t("cloud.tools.title")}</Link>
        </nav>}
        <div className="fm-slot">{children}</div>
        <nav className="fm fm-tabs" aria-label={t("nav.main")}>{TABS.map((item) => {
            const Icon = TAB_ICONS[item];
            return <Link key={item} to={item === "profile" ? "/profile" : PLACES[item]} aria-current={tab === item ? "page" : undefined}><Icon className="size-6" aria-hidden /><span>{names[item]}</span>{item === "projects" ? count : null}</Link>;
        })}</nav>
        <AccountDialogs />
    </div>;
}

/** "195 credits": opens the packs, what was used and what was bought. */
export function Credits({ style }: { style?: React.CSSProperties }) {
    const { t } = useTranslation(["common"]);
    const { balance: credits, failed } = useCreditStatus();
    if (!credits && !failed) return null;
    return <button type="button" className={`${style ? "fm " : ""}fm-bar-b`} style={style && { ...style, background: "none" }} data-empty={credits && !failed && credits.available <= 0 || undefined} title={t("credits.openBilling")} onClick={() => openBuyCredits("buy")}>{credits && !failed ? t("credits.amount", { count: credits.available }) : t("credits.label")}</button>;
}
