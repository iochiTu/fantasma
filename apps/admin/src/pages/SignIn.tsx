import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { authMode, authProblem, DEV_ID, devSignIn, sendCode, signOut, verifyCode } from "../auth";

/** Email code (Supabase), or the development sign-in. `refused`: signed in, but the API turned the account away. */
export function SignIn({ refused }: { refused?: string }) {
    const { t, i18n } = useTranslation("admin");
    const [email, setEmail] = useState("");
    const [code, setCode] = useState("");
    const [sent, setSent] = useState(false);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string>();

    const run = (action: () => Promise<void>) => async (event: FormEvent) => {
        event.preventDefault();
        setBusy(true);
        setProblem(undefined);
        try {
            await action();
        } catch (error) {
            setProblem(t(`signIn.problems.${authProblem(error)}`));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="center">
            <div className="card signin">
                <div className="brand" style={{ padding: 0 }}><span className="brand-mark" aria-hidden />{t("app.title")}</div>
                <div>
                    <h1>{t("signIn.title")}</h1>
                    <p className="muted">{t("signIn.subtitle")}</p>
                </div>
                {refused && (
                    <div className="note error" role="alert">
                        {refused === "ACCOUNT_SUSPENDED" ? t("signIn.suspended") : refused === "UNAUTHENTICATED" ? t("signIn.sessionExpired") : t("signIn.notStaff")}{" "}
                        <button type="button" className="link" onClick={() => void signOut()}>{t("app.signOut")}</button>
                    </div>
                )}
                {(!refused || refused === "UNAUTHENTICATED") && authMode === "dev" && <DevSignIn />}
                {(!refused || refused === "UNAUTHENTICATED") && authMode === "supabase" && !sent && (
                    <form onSubmit={run(async () => { await sendCode(email.trim(), i18n.language); setSent(true); })}>
                        <label className="field"><span>{t("signIn.email")}</span>
                            <input type="email" required autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} />
                        </label>
                        <button type="submit" className="primary" disabled={busy}>{busy ? t("signIn.sending") : t("signIn.sendCode")}</button>
                    </form>
                )}
                {(!refused || refused === "UNAUTHENTICATED") && authMode === "supabase" && sent && (
                    <form onSubmit={run(() => verifyCode(email.trim(), code.trim()))}>
                        <p className="muted" style={{ margin: 0 }}>{t("signIn.codeSent", { email })}</p>
                        <label className="field"><span>{t("signIn.code")}</span>
                            <input inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6,10}" value={code} onChange={(event) => setCode(event.target.value)} autoFocus />
                        </label>
                        <button type="submit" className="primary" disabled={busy}>{busy ? t("signIn.verifying") : t("signIn.verify")}</button>
                        <button type="button" className="link" onClick={() => { setSent(false); setCode(""); }}>{t("signIn.otherEmail")}</button>
                    </form>
                )}
                {problem && <div className="note error" role="alert">{problem}</div>}
            </div>
        </div>
    );
}

function DevSignIn() {
    const { t } = useTranslation("admin");
    const [id, setId] = useState("");
    const valid = DEV_ID.test(id);
    return (
        <form onSubmit={(event) => { event.preventDefault(); if (valid) devSignIn(id); }}>
            <h2>{t("signIn.devTitle")}</h2>
            <p className="muted" style={{ margin: 0 }}>{t("signIn.devHint")}</p>
            <label className="field"><span>{t("signIn.devId")}</span>
                <input value={id} onChange={(event) => setId(event.target.value.trim())} autoComplete="username" aria-invalid={Boolean(id) && !valid} />
                {id && !valid && <small>{t("signIn.devIdInvalid")}</small>}
            </label>
            <button type="submit" className="primary" disabled={!valid}>{t("signIn.continue")}</button>
        </form>
    );
}
