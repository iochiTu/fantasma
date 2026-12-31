import { useDialogReturnFocus } from "@workbench/hooks/use-dialog-return-focus";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { formatStorageBytes } from "@workbench/lib/local-storage-utils";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { deleteCloudCopy } from "../sync";

/** Deletes the workspace copy the web app made on the server before work stayed in the browser. */
export function DeleteCloudCopyDialog({ open, onOpenChange, bytes }: { open: boolean; onOpenChange: (open: boolean) => void; bytes: number }) {
    const { t } = useTranslation(["workbench", "common"]);
    const returnFocus = useDialogReturnFocus();
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    return <Dialog open={open} onOpenChange={(next) => { if (!busy) { setFailed(false); onOpenChange(next); } }}>
        <DialogContent {...returnFocus} className="workbench-dialog max-h-[calc(100dvh-2rem)] overflow-y-auto max-sm:p-4 sm:max-w-md">
            <DialogHeader>
                <DialogTitle>{t("cloud.cloudCopy.title")}</DialogTitle>
                <DialogDescription>{t("cloud.cloudCopy.description", { size: formatStorageBytes(bytes) })}</DialogDescription>
            </DialogHeader>
            {failed ? <p role="alert" className="text-sm text-destructive">{t("cloud.cloudCopy.failed")}</p> : null}
            <DialogFooter className="gap-2 sm:justify-end [&_button]:h-auto [&_button]:min-h-11 [&_button]:whitespace-normal">
                <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>{t("common:actions.cancel")}</Button>
                <Button type="button" variant="destructive" disabled={busy} onClick={() => {
                    setBusy(true);
                    setFailed(false);
                    void deleteCloudCopy().then(() => onOpenChange(false), () => setFailed(true)).finally(() => setBusy(false));
                }}>{busy ? t("cloud.cloudCopy.deleting") : t("cloud.cloudCopy.delete")}</Button>
            </DialogFooter>
        </DialogContent>
    </Dialog>;
}
