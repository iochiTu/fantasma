import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { authProblem, sendCode, verifyCode, type AuthProblem } from "./auth";
import { refreshCredits } from "./credits";
import { syncNow } from "./sync";

const RESEND_AFTER_SEC = 60;

/**
 * In-place OTP re-authentication when a Cloud Sync session expires: refreshes the Supabase session
 * without signing out or wiping unsynced local IndexedDB work, then resumes cloud sync.
 */
export function ReauthDialog({ open, onOpenChange, email }: { open: boolean; onOpenChange: (open: boolean) => void; email: string }) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const [sent, setSent] = useState(false);
    const [code, setCode] = useState("");
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<AuthProblem>();
    const [resendAt, setResendAt] = useState(0);
    const [now, setNow] = useState(Date.now());

    useEffect(() => {
        if (!open) {
            setSent(false);
            setCode("");
            setProblem(undefined);
            setResendAt(0);
        }
    }, [open]);

    useEffect(() => {
        if (!open || !sent) return;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [open, sent]);

    const run = async (action: () => Promise<void>) => {
        setBusy(true);
        setProblem(undefined);
        try {
            await action();
        } catch (error) {
            setProblem(authProblem(error));
        } finally {
            setBusy(false);
        }
    };

    const requestCode = () => run(async () => {
        await sendCode(email.trim().toLowerCase(), i18n.language);
        setSent(true);
        setCode("");
        setResendAt(Date.now() + RESEND_AFTER_SEC * 1000);
        setNow(Date.now());
    });

    const submitCode = () => run(async () => {
        await verifyCode(email.trim().toLowerCase(), code.trim());
        onOpenChange(false);
        toast.success(t("cloud.reauth.done"), workbenchMessageOptions.success);
        void refreshCredits();
        void syncNow();
    });

    const waitSec = Math.max(0, Math.ceil((resendAt - now) / 1000));

    return <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
        <DialogContent className="workbench-dialog sm:max-w-sm">
            <DialogHeader>
                <DialogTitle>{t("cloud.reauth.title")}</DialogTitle>
                <DialogDescription>{sent ? t("cloud.signIn.codeSent", { email }) : t("cloud.reauth.intro", { email })}</DialogDescription>
            </DialogHeader>
            <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void (sent ? submitCode() : requestCode()); }}>
                {!sent ? (
                    <Button type="submit" disabled={busy || !email}>{busy ? t("cloud.signIn.sending") : t("cloud.signIn.sendCode")}</Button>
                ) : (
                    <>
                        <Label htmlFor="cloud-reauth-code">{t("cloud.signIn.codeLabel")}</Label>
                        <Input
                            id="cloud-reauth-code"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            autoFocus
                            maxLength={10}
                            value={code}
                            placeholder="000000"
                            className="text-center text-lg tracking-[0.4em]"
                            onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                        />
                        <Button type="submit" disabled={busy || code.length < 6}>{busy ? t("cloud.signIn.verifying") : t("cloud.signIn.verify")}</Button>
                        <Button type="button" variant="link" className="h-auto self-start px-0" disabled={busy || waitSec > 0} onClick={() => void requestCode()}>
                            {waitSec ? t("cloud.signIn.resendIn", { seconds: waitSec }) : t("cloud.signIn.resend")}
                        </Button>
                    </>
                )}
                {problem ? <p role="alert" className="text-sm text-destructive">{problem === "network" ? t("errors:NETWORK") : t(`cloud.signIn.problems.${problem}`)}</p> : null}
            </form>
        </DialogContent>
    </Dialog>;
}
