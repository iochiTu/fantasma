import {
    billingResponseSchema,
    checkoutResponseSchema,
    packBonusPercent,
    purchaseResponseSchema,
    type BillingResponse,
    type CreditPack,
    type PurchaseResponse,
} from "@fantasmai/contracts";
import { formatMoney, formatNumber } from "@fantasmai/i18n";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { LoaderCircle, ShieldCheck } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { i18n, t } from "@workbench/lib/i18n";
import { CloudApiError, cloudJson } from "./api";
import { refreshCredits, useCredits } from "./credits";
import { takeReturnedPurchase } from "./purchase-link";

// ── Opening the dialog from anywhere (account menu, "not enough credits" toasts) ──

let dialogOpen = false;
const listeners = new Set<() => void>();
function setDialogOpen(open: boolean) {
    dialogOpen = open;
    listeners.forEach((listener) => listener());
}

export function openBuyCredits() {
    setDialogOpen(true);
}

/** Toast options that add a "Buy credits" button, for errors about the balance being too low. */
export function buyCreditsAction() {
    return { action: { label: t("workbench:cloud.billing.title"), onClick: () => openBuyCredits() } };
}

const packCredits = (credits: number) => t("workbench:cloud.billing.packCredits", { count: credits, credits: formatNumber(i18n.language, credits) });
const problemText = (error: unknown) => (error instanceof Error ? error.message : t("errors:INTERNAL"));

// ── Coming back from the payment page ──

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** After returning from Checkout: says whether the credits arrived. A payment that's still clearing is checked a few more times. */
export async function confirmReturnedPurchase() {
    const id = takeReturnedPurchase();
    if (!id) return;
    let result: PurchaseResponse | undefined;
    for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt) await sleep(2000);
        try {
            result = await cloudJson(`/v1/billing/purchases/${encodeURIComponent(id)}`, purchaseResponseSchema);
        } catch (error) {
            if (error instanceof CloudApiError && error.code === "NOT_FOUND") return; // someone else's link
        }
        if (result && result.purchase.status !== "pending") break;
    }
    void refreshCredits();
    const status = result?.purchase.status;
    if (status === "paid") toast.success(t("workbench:cloud.billing.done", { credits: packCredits(result!.purchase.credits) }), workbenchMessageOptions.success);
    else if (status === "failed" || status === "expired") toast.error(t(`workbench:cloud.billing.${status}`), workbenchMessageOptions.error);
    else toast.info(t(status === "pending" ? "workbench:cloud.billing.pending" : "workbench:cloud.billing.checkFailed"), workbenchMessageOptions.info);
}

// ── The dialog ──

function PackButton({ pack, base, busy, onBuy }: { pack: CreditPack; base: CreditPack; busy: "this" | "other" | null; onBuy: () => void }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const price = formatMoney(i18n.language, pack.price.amount, pack.price.currency);
    const credits = packCredits(pack.credits);
    const bonus = packBonusPercent(pack, base);
    return (
        <button
            type="button"
            disabled={busy !== null}
            onClick={onBuy}
            aria-label={t("cloud.billing.buyPack", { credits, price })}
            className="flex w-full items-center justify-between gap-3 rounded-md border border-border px-4 py-3 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60 disabled:hover:bg-transparent"
        >
            <span className="flex min-w-0 flex-col">
                <span className="text-sm font-medium tabular-nums">{credits}</span>
                {bonus > 0 ? <span className="text-xs text-emerald-700 dark:text-emerald-400">
                    {t("cloud.billing.bonus", { percent: formatNumber(i18n.language, bonus / 100, { style: "percent", signDisplay: "always" }) })}
                </span> : null}
            </span>
            <span className="flex shrink-0 items-center gap-2 text-sm font-semibold tabular-nums">
                {busy === "this" ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : null}{price}
            </span>
        </button>
    );
}

/** Buy credits: the packs on sale; picking one opens Stripe Checkout, which returns to this page. */
export function BuyCreditsDialog() {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const open = useSyncExternalStore((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    }, () => dialogOpen);
    const balance = useCredits();
    const [billing, setBilling] = useState<BillingResponse>();
    const [problem, setProblem] = useState<string>();
    const [buying, setBuying] = useState<string>();
    useEffect(() => {
        if (!open) return;
        let current = true;
        setProblem(undefined);
        setBuying(undefined);
        void refreshCredits();
        cloudJson("/v1/billing", billingResponseSchema)
            .then((result) => { if (current) setBilling(result); })
            .catch((error: unknown) => { if (current) setProblem(problemText(error)); });
        return () => { current = false; };
    }, [open]);

    const buy = async (pack: CreditPack) => {
        setBuying(pack.id);
        setProblem(undefined);
        try {
            const { url } = await cloudJson("/v1/billing/checkout", checkoutResponseSchema, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ packId: pack.id, returnUrl: location.href }),
            });
            location.assign(url); // the browser workspace is saved locally, so leaving the page loses nothing
        } catch (error) {
            setBuying(undefined);
            setProblem(problemText(error));
        }
    };

    const packs = billing?.enabled ? billing.packs : [];
    return <Dialog open={open} onOpenChange={setDialogOpen}>
        <DialogContent className="workbench-dialog sm:max-w-md">
            <DialogHeader>
                <DialogTitle>{t("cloud.billing.title")}</DialogTitle>
                <DialogDescription>{t("cloud.billing.intro")}</DialogDescription>
            </DialogHeader>
            {balance ? <p className="text-sm text-muted-foreground">{t("cloud.billing.balance", { credits: packCredits(balance.available) })}</p> : null}
            {!billing && !problem ? <p className="text-sm text-muted-foreground" aria-live="polite">{t("common:status.loading")}</p> : null}
            {billing && !billing.enabled ? <p className="text-sm text-muted-foreground">{t("errors:PAYMENTS_UNAVAILABLE")}</p> : null}
            {packs.length ? <div className="flex flex-col gap-2">
                {packs.map((pack) => <PackButton key={pack.id} pack={pack} base={packs[0]} busy={buying ? (buying === pack.id ? "this" : "other") : null} onBuy={() => void buy(pack)} />)}
            </div> : null}
            {buying ? <p className="text-sm text-muted-foreground" aria-live="polite">{t("cloud.billing.opening")}</p> : null}
            {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
            {packs.length ? <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <ShieldCheck className="mt-px size-3.5 shrink-0" aria-hidden />{t("cloud.billing.stripeNote")}
            </p> : null}
            {billing?.enabled && billing.mode !== "live" ? <p className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">{t("cloud.billing.testMode")}</p> : null}
        </DialogContent>
    </Dialog>;
}
