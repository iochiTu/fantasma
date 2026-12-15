import { contentReportResponseSchema, REPORT_DETAILS_MAX, REPORT_REASONS, type ReportReason } from "@fantasmai/contracts";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { Flag } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { CloudApiError, cloudJson } from "./api";
import { isOwnKeyMode } from "./mode";

/** Report generated cloud media for safety review (`POST /v1/reports`). */
export function ReportContentButton({ assetId }: { assetId: string }) {
    const { t } = useTranslation(["workbench", "common", "errors"]);
    const [open, setOpen] = useState(false);
    const [reason, setReason] = useState<ReportReason | null>(null);
    const [details, setDetails] = useState("");
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string>();

    useEffect(() => {
        if (!open) {
            setReason(null);
            setDetails("");
            setProblem(undefined);
        }
    }, [open]);

    if (isOwnKeyMode()) return null;

    const submit = async () => {
        if (!reason || busy) return;
        setBusy(true);
        setProblem(undefined);
        try {
            await cloudJson("/v1/reports", contentReportResponseSchema, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ assetId, reason, details: details.trim() }),
            });
            setOpen(false);
            toast.success(t("cloud.report.thanks"), workbenchMessageOptions.success);
        } catch (error) {
            setProblem(error instanceof CloudApiError ? error.message : t("errors:INTERNAL"));
        } finally {
            setBusy(false);
        }
    };

    return <>
        <Button type="button" variant="ghost" size="sm" className="h-auto px-2 py-1 text-xs text-muted-foreground hover:text-foreground" onClick={() => setOpen(true)}>
            <Flag className="size-3.5" aria-hidden />{t("cloud.report.open")}
        </Button>
        <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
            <DialogContent className="workbench-dialog sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>{t("cloud.report.title")}</DialogTitle>
                    <DialogDescription>{t("cloud.report.hint")}</DialogDescription>
                </DialogHeader>
                <div className="flex flex-wrap gap-2">
                    {REPORT_REASONS.map((item) => (
                        <button
                            key={item}
                            type="button"
                            aria-pressed={reason === item}
                            disabled={busy}
                            onClick={() => setReason(item)}
                            className={`rounded-full border px-3 py-1.5 text-xs transition-colors ${reason === item ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`}
                        >
                            {t(`cloud.report.reasons.${item}`)}
                        </button>
                    ))}
                </div>
                <Textarea
                    value={details}
                    onChange={(event) => setDetails(event.target.value)}
                    maxLength={REPORT_DETAILS_MAX}
                    placeholder={t("cloud.report.detailsPlaceholder")}
                    disabled={busy}
                    rows={3}
                />
                {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
                <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>{t("common:actions.cancel")}</Button>
                    <Button type="button" disabled={!reason || busy} onClick={() => void submit()}>
                        {busy ? t("cloud.report.sending") : t("cloud.report.send")}
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    </>;
}
