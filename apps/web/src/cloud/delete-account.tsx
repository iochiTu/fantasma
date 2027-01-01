import { deleteAccountResponseSchema } from "@fantasmai/contracts";
import { useDialogReturnFocus } from "@workbench/hooks/use-dialog-return-focus";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { cloudJson } from "./api";

const GONE = ["files", "work", "credits", "keys"] as const;

/**
 * Account menu → Delete account: what goes and what stays, then the email address typed in to confirm.
 * `onDeleted` signs this browser out and clears its copy of the workspace.
 */
export function DeleteAccountDialog({ open, onOpenChange, email, onDeleted }: { open: boolean; onOpenChange: (open: boolean) => void; email: string; onDeleted: () => Promise<void> }) {
    const { t } = useTranslation(["workbench", "common", "errors"]);
    const returnFocus = useDialogReturnFocus();
    const [typed, setTyped] = useState("");
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string>();
    const confirmed = typed.trim().toLowerCase() === email.trim().toLowerCase() && email !== "";

    async function remove() {
        setBusy(true);
        setProblem(undefined);
        try {
            await cloudJson("/v1/me", deleteAccountResponseSchema, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: true }) });
            await onDeleted();
        } catch (error) {
            setProblem(error instanceof Error ? error.message : t("errors:INTERNAL"));
            setBusy(false);
        }
    }

    const close = () => {
        if (busy) return;
        setTyped("");
        setProblem(undefined);
        onOpenChange(false);
    };
    return <Dialog open={open} onOpenChange={close}>
        <DialogContent {...returnFocus} className="workbench-dialog max-h-[calc(100dvh-2rem)] overflow-y-auto [overflow-wrap:anywhere] max-sm:p-4 sm:max-w-md">
            <DialogHeader>
                <DialogTitle>{t("cloud.deleteAccount.title")}</DialogTitle>
                <DialogDescription>{t("cloud.deleteAccount.goneTitle")}</DialogDescription>
            </DialogHeader>
            <ul className="list-disc space-y-1 pl-5 text-sm">
                {GONE.map((item) => <li key={item}>{t(`cloud.deleteAccount.gone.${item}`)}</li>)}
            </ul>
            <p className="text-sm text-muted-foreground">{t("cloud.deleteAccount.kept")}</p>
            <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); if (confirmed && !busy) void remove(); }}>
                <Label htmlFor="cloud-delete-account-email">{t("cloud.deleteAccount.typeEmail", { email })}</Label>
                <Input id="cloud-delete-account-email" type="email" autoComplete="off" spellCheck={false} value={typed} placeholder={email}
                    onChange={(event) => setTyped(event.target.value)} disabled={busy} />
                {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
                <DialogFooter className="gap-2 pt-2 [&_button]:h-auto [&_button]:min-h-11 [&_button]:whitespace-normal">
                    <Button type="button" variant="outline" disabled={busy} onClick={close}>{t("common:actions.cancel")}</Button>
                    <Button type="submit" variant="destructive" disabled={!confirmed || busy}>{busy ? t("cloud.deleteAccount.deleting") : t("cloud.deleteAccount.delete")}</Button>
                </DialogFooter>
            </form>
        </DialogContent>
    </Dialog>;
}
