import type { AdminMe } from "@fantasmai/contracts";
import { LOCALE_NAMES, SUPPORTED_LOCALES, type Locale } from "@fantasmai/i18n";
import { createContext, useContext, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import { api, ApiError } from "./api";
import { signOut, useSignedIn } from "./auth";
import { chosenLocale, setLocale } from "./i18n";
import { AuditPage } from "./pages/Audit";
import { FeedPage } from "./pages/Feed";
import { JobsPage } from "./pages/Jobs";
import { OverviewPage } from "./pages/Overview";
import { ProvidersPage } from "./pages/Providers";
import { PurchasesPage } from "./pages/Purchases";
import { ReportsPage } from "./pages/Reports";
import { SignIn } from "./pages/SignIn";
import { SystemPage } from "./pages/System";
import { TextRequestsPage } from "./pages/TextRequests";
import { UsagePage } from "./pages/Usage";
import { UserPage } from "./pages/User";
import { UsersPage } from "./pages/Users";
import { ErrorNote } from "./ui";

const MeContext = createContext<AdminMe | null>(null);

/** Who is signed in and what their role lets them do. */
export function useMe(): AdminMe {
    return useContext(MeContext)!;
}

export function App() {
    const signedIn = useSignedIn();
    const [me, setMe] = useState<AdminMe | null>(null);
    const [problem, setProblem] = useState<unknown>();

    useEffect(() => {
        setMe(null);
        setProblem(undefined);
        if (!signedIn) return;
        api<AdminMe>("/v1/admin/me").then(setMe, setProblem);
    }, [signedIn]);

    if (signedIn === null) return null;
    if (!signedIn) return <SignIn />;
    if (problem) {
        const code = problem instanceof ApiError ? problem.code : undefined;
        if (code === "FORBIDDEN" || code === "ACCOUNT_SUSPENDED" || code === "UNAUTHENTICATED") return <SignIn refused={code} />;
        return <div className="center"><ErrorNote error={problem} onRetry={() => location.reload()} /></div>;
    }
    if (!me) return null;
    return (
        <MeContext.Provider value={me}>
            <Shell />
        </MeContext.Provider>
    );
}

function LanguageMenu() {
    const { t, i18n } = useTranslation("common");
    const [choice, setChoice] = useState<Locale | "">(chosenLocale() ?? "");
    return (
        <label className="field">
            <span>{t("language.label")}</span>
            <select value={choice} onChange={(event) => {
                const value = event.target.value as Locale | "";
                setChoice(value);
                setLocale(value || null);
            }} lang={i18n.language}>
                <option value="">{t("language.browser")}</option>
                {SUPPORTED_LOCALES.map((locale) => <option key={locale} value={locale} lang={locale}>{LOCALE_NAMES[locale]}</option>)}
            </select>
        </label>
    );
}

function Shell() {
    const { t } = useTranslation("admin");
    const me = useMe();
    const groups: { title: string; links: [string, string][] }[] = [
        { title: t("nav.monitor"), links: [["/", t("nav.overview")], ["/usage", t("nav.usage")], ["/system", t("nav.system")], ["/providers", t("nav.providers")]] },
        { title: t("nav.people"), links: [["/users", t("nav.users")], ["/reports", t("nav.reports")], ["/purchases", t("nav.purchases")]] },
        { title: t("nav.publish"), links: [["/feed", t("nav.feed")]] },
        { title: t("nav.logs"), links: [["/logs/jobs", t("nav.jobs")], ["/logs/text", t("nav.text")], ["/logs/audit", t("nav.audit")]] },
    ];
    return (
        <div className="shell">
            <a href="#main" className="skip-link">{t("app.skipToContent")}</a>
            <aside className="sidebar">
                <div className="brand"><span className="brand-mark" aria-hidden />{t("app.title")}</div>
                <nav aria-label={t("nav.label")} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                    {groups.map((group) => (
                        <div className="nav-group" key={group.title}>
                            <h3>{group.title}</h3>
                            {group.links.map(([to, label]) => (
                                <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>{label}</NavLink>
                            ))}
                        </div>
                    ))}
                </nav>
                <div className="sidebar-foot">
                    <div>
                        <div title={me.user.id}>{t("app.signedInAs", { name: me.user.email || me.user.displayName || me.user.id })}</div>
                        <div className="faint">{t(`app.role.${me.role}`)}{me.builtIn ? ` · ${t("app.builtIn")}` : ""}</div>
                    </div>
                    <LanguageMenu />
                    <button type="button" onClick={() => void signOut()}>{t("app.signOut")}</button>
                </div>
            </aside>
            <main className="main" id="main">
                <Routes>
                    <Route path="/" element={<OverviewPage />} />
                    <Route path="/usage" element={<UsagePage />} />
                    <Route path="/system" element={<SystemPage />} />
                    <Route path="/providers" element={<ProvidersPage />} />
                    <Route path="/users" element={<UsersPage />} />
                    <Route path="/users/:id" element={<UserPage />} />
                    <Route path="/reports" element={<ReportsPage />} />
                    <Route path="/purchases" element={<PurchasesPage />} />
                    <Route path="/feed" element={<FeedPage />} />
                    <Route path="/logs/jobs" element={<JobsPage />} />
                    <Route path="/logs/text" element={<TextRequestsPage />} />
                    <Route path="/logs/audit" element={<AuditPage />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
            </main>
        </div>
    );
}
