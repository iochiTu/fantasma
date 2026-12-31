import {
    billingResponseSchema,
    checkoutResponseSchema,
    creditsResponseSchema,
    packBonusPercent,
    purchaseResponseSchema,
    purchasesResponseSchema,
    renderCredits,
    serverRenderCredits,
    videoClipCredits,
    type BillingResponse,
    type CreditEntry,
    type CreditPack,
    type Purchase,
    type PurchaseResponse,
} from "@fantasmai/contracts";
import { formatMoney, formatNumber, formatRelativeTime } from "@fantasmai/i18n";
import { useDialogReturnFocus } from "@workbench/hooks/use-dialog-return-focus";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@infinite-canvas/plugin-sdk/ui/tabs";
import { LoaderCircle, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { i18n, t } from "@workbench/lib/i18n";
import { CloudApiError, cloudJson } from "./api";
import { catalogEntries } from "./channels";
import { refreshCredits, useCreditStatus, useCredits } from "./credits";
import { takeReturnedPurchase } from "./purchase-link";

// ── Opening the dialog from anywhere (account menu, top bar pill, low-credit notices) ──

export type BillingTab = "buy" | "usage" | "purchases";

let dialogState: { open: boolean; tab: BillingTab } = { open: false, tab: "buy" };
const listeners = new Set<() => void>();
function updateDialog(next: { open: boolean; tab: BillingTab }) {
    dialogState = next;
    listeners.forEach((listener) => listener());
}

export function openBuyCredits(tab: BillingTab = "buy") {
    updateDialog({ open: true, tab });
}

/** Toast options that add a "Buy credits" button, for errors about the balance being too low. */
export function buyCreditsAction() {
    return { action: { label: t("workbench:cloud.billing.title"), onClick: () => openBuyCredits("buy") } };
}

const packCredits = (credits: number) => t("workbench:cloud.billing.packCredits", { count: credits, credits: formatNumber(i18n.language, credits) });
const problemText = (error: unknown) => (error instanceof Error ? error.message : t("errors:INTERNAL"));

export function CreditSummary() {
    const { t } = useTranslation(["workbench", "common"]);
    const { balance, failed } = useCreditStatus();
    if (failed) return <div className="flex flex-wrap items-center gap-2 text-sm">
        <span role="alert">{t("cloud.billing.balanceUnavailable")}</span>
        <Button type="button" variant="outline" className="min-h-10" onClick={() => void refreshCredits()}>{t("common:actions.retry")}</Button>
    </div>;
    return <div className="min-w-0" role="status">
        <strong className="block text-xl leading-tight tabular-nums sm:text-2xl">
            {balance ? t("common:credits.available", { credits: packCredits(balance.available) }) : t("cloud.account.creditsLoading")}
        </strong>
        {balance && balance.held > 0 ? <p className="mt-1 text-sm text-muted-foreground">{t("common:credits.held", { credits: packCredits(balance.held) })}</p> : null}
    </div>;
}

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

// ── Sub-views ──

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

function CreditEstimatorGuide() {
    const { t } = useTranslation(["common"]);
    const items = useMemo(() => {
        const entries = catalogEntries().filter((entry) => entry.enabled);
        const minImage = entries.reduce<number | null>((min, entry) => {
            if (entry.pricing.unit !== "image") return min;
            const c = Math.ceil(entry.pricing.credits);
            return min === null || c < min ? c : min;
        }, null);
        const minVideo = entries.reduce<number | null>((min, entry) => {
            if (entry.pricing.unit !== "second") return min;
            const res = entry.resolutions?.[0] ?? Object.keys(entry.pricing.creditsByResolution)[0];
            const c = res ? videoClipCredits(entry, 6, res) : null;
            return c !== null && (min === null || c < min) ? c : min;
        }, null);
        const minAudio = entries.reduce<number | null>((min, entry) => {
            if (entry.pricing.unit !== "character") return min;
            const c = Math.ceil(entry.pricing.creditsPer1k);
            return min === null || c < min ? c : min;
        }, null);
        const lines: string[] = [];
        if (minImage !== null) lines.push(t("credits.guide.image", { credits: t("credits.amount", { count: minImage }) }));
        if (minVideo !== null) lines.push(t("credits.guide.video", { credits: t("credits.amount", { count: minVideo }) }));
        if (minAudio !== null) lines.push(t("credits.guide.audio", { credits: t("credits.amount", { count: minAudio }) }));
        lines.push(t("credits.guide.render", { credits: t("credits.amount", { count: renderCredits(60) }), server: t("credits.amount", { count: serverRenderCredits(60) }) }));
        return lines;
    }, [t]);
    return (
        <div className="rounded-md bg-muted/60 px-3 py-2.5 text-xs text-muted-foreground">
            <p className="mb-1 font-medium text-foreground">{t("credits.guide.title")}</p>
            <ul className="space-y-0.5">{items.map((line) => <li key={line}>{line}</li>)}</ul>
        </div>
    );
}

function UsageLedgerTab({ active }: { active: boolean }) {
    const { t, i18n } = useTranslation(["common", "errors"]);
    const [entries, setEntries] = useState<CreditEntry[]>();
    const [nextCursor, setNextCursor] = useState<string>();
    const [loadingMore, setLoadingMore] = useState(false);
    const [problem, setProblem] = useState<string>();

    const load = useCallback(async (cursor?: string) => {
        if (cursor) setLoadingMore(true);
        else setProblem(undefined);
        try {
            const url = `/v1/credits?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
            const data = await cloudJson(url, creditsResponseSchema);
            setEntries((prev) => (cursor && prev ? [...prev, ...data.entries] : data.entries));
            setNextCursor(data.nextCursor);
        } catch (error) {
            setProblem(problemText(error));
        } finally {
            setLoadingMore(false);
        }
    }, []);

    useEffect(() => {
        if (active) void load();
    }, [active, load]);

    if (problem && !entries) {
        return <div role="alert" className="flex items-center justify-between gap-2 text-sm text-destructive">
            <span>{problem}</span>
            <Button type="button" size="xs" variant="outline" onClick={() => void load()}>{t("actions.retry")}</Button>
        </div>;
    }
    if (!entries) return <p className="text-sm text-muted-foreground" aria-live="polite">{t("status.loading")}</p>;
    if (!entries.length) return <p className="py-4 text-center text-sm text-muted-foreground">{t("credits.emptyUsage")}</p>;

    return (
        <div className="flex flex-col gap-2">
            <ul className="max-h-72 divide-y divide-border overflow-y-auto pr-1">
                {entries.map((entry) => (
                    <li key={entry.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                        <div className="min-w-0">
                            <p className="truncate font-medium">{t(`credits.reasons.${entry.reason}`)}</p>
                            <p className="text-xs text-muted-foreground">{formatRelativeTime(i18n.language, entry.createdAt)}</p>
                        </div>
                        <span className={`shrink-0 font-semibold tabular-nums ${entry.delta >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-foreground"}`}>
                            {formatNumber(i18n.language, entry.delta, { signDisplay: "exceptZero" })}
                        </span>
                    </li>
                ))}
            </ul>
            {problem ? <p role="alert" className="text-xs text-destructive">{problem}</p> : null}
            {nextCursor ? (
                <Button type="button" size="sm" variant="outline" disabled={loadingMore} onClick={() => void load(nextCursor)}>
                    {loadingMore ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> : null}
                    {t("credits.loadMore")}
                </Button>
            ) : null}
        </div>
    );
}

function PurchasesHistoryTab({ active }: { active: boolean }) {
    const { t, i18n } = useTranslation(["common", "errors"]);
    const [purchases, setPurchases] = useState<Purchase[]>();
    const [nextCursor, setNextCursor] = useState<string>();
    const [loadingMore, setLoadingMore] = useState(false);
    const [problem, setProblem] = useState<string>();

    const load = useCallback(async (cursor?: string) => {
        if (cursor) setLoadingMore(true);
        else setProblem(undefined);
        try {
            const url = `/v1/billing/purchases?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
            const data = await cloudJson(url, purchasesResponseSchema);
            setPurchases((prev) => (cursor && prev ? [...prev, ...data.purchases] : data.purchases));
            setNextCursor(data.nextCursor);
        } catch (error) {
            setProblem(problemText(error));
        } finally {
            setLoadingMore(false);
        }
    }, []);

    useEffect(() => {
        if (active) void load();
    }, [active, load]);

    if (problem && !purchases) {
        return <div role="alert" className="flex items-center justify-between gap-2 text-sm text-destructive">
            <span>{problem}</span>
            <Button type="button" size="xs" variant="outline" onClick={() => void load()}>{t("actions.retry")}</Button>
        </div>;
    }
    if (!purchases) return <p className="text-sm text-muted-foreground" aria-live="polite">{t("status.loading")}</p>;
    if (!purchases.length) return <p className="py-4 text-center text-sm text-muted-foreground">{t("credits.emptyPurchases")}</p>;

    return (
        <div className="flex flex-col gap-2">
            <ul className="max-h-72 divide-y divide-border overflow-y-auto pr-1">
                {purchases.map((purchase) => (
                    <li key={purchase.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                        <div className="min-w-0">
                            <p className="truncate font-medium tabular-nums">{t("credits.amount", { count: purchase.credits })}</p>
                            <p className="text-xs text-muted-foreground">
                                {formatRelativeTime(i18n.language, purchase.paidAt ?? purchase.createdAt)} · {t(`credits.purchaseStatus.${purchase.status}`)}
                            </p>
                        </div>
                        <span className="shrink-0 font-semibold tabular-nums">
                            {formatMoney(i18n.language, purchase.price.amount, purchase.price.currency)}
                        </span>
                    </li>
                ))}
            </ul>
            {problem ? <p role="alert" className="text-xs text-destructive">{problem}</p> : null}
            {nextCursor ? (
                <Button type="button" size="sm" variant="outline" disabled={loadingMore} onClick={() => void load(nextCursor)}>
                    {loadingMore ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> : null}
                    {t("credits.loadMore")}
                </Button>
            ) : null}
        </div>
    );
}

/** Buy credits, inspect credit usage ledger, and view purchase history. */
export function BuyCreditsDialog() {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const state = useSyncExternalStore((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    }, () => dialogState);
    const returnFocus = useDialogReturnFocus();
    const { open, tab } = state;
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
    return <Dialog open={open} onOpenChange={(next) => updateDialog({ open: next, tab })}>
        <DialogContent {...returnFocus} className="workbench-dialog max-h-[90vh] overflow-y-auto sm:max-w-md">
            <DialogHeader>
                <DialogTitle>{t("cloud.billing.title")}</DialogTitle>
                <DialogDescription>{t("cloud.billing.intro")}</DialogDescription>
            </DialogHeader>
            {balance ? <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <span className="font-medium tabular-nums">{t("cloud.billing.balance", { credits: packCredits(balance.available) })}</span>
                {balance.held > 0 ? <span className="text-xs text-muted-foreground tabular-nums">{t("cloud.account.creditsHeld", { held: formatNumber(i18n.language, balance.held) })}</span> : null}
            </div> : null}

            <Tabs value={tab} onValueChange={(next) => updateDialog({ open, tab: next as BillingTab })} className="gap-3">
                <TabsList className="grid w-full grid-cols-3">
                    <TabsTrigger value="buy">{t("common:credits.tabs.buy")}</TabsTrigger>
                    <TabsTrigger value="usage">{t("common:credits.tabs.usage")}</TabsTrigger>
                    <TabsTrigger value="purchases">{t("common:credits.tabs.purchases")}</TabsTrigger>
                </TabsList>

                <TabsContent value="buy" className="flex flex-col gap-3">
                    {!billing && !problem ? <p className="text-sm text-muted-foreground" aria-live="polite">{t("common:status.loading")}</p> : null}
                    {billing && !billing.enabled ? <p className="text-sm text-muted-foreground">{t("errors:PAYMENTS_UNAVAILABLE")}</p> : null}
                    {packs.length ? <div className="flex flex-col gap-2">
                        {packs.map((pack) => <PackButton key={pack.id} pack={pack} base={packs[0]} busy={buying ? (buying === pack.id ? "this" : "other") : null} onBuy={() => void buy(pack)} />)}
                    </div> : null}
                    {buying ? <p className="text-sm text-muted-foreground" aria-live="polite">{t("cloud.billing.opening")}</p> : null}
                    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
                    <CreditEstimatorGuide />
                    {packs.length ? <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                        <ShieldCheck className="mt-px size-3.5 shrink-0" aria-hidden />{t("cloud.billing.stripeNote")}
                    </p> : null}
                    {billing?.enabled && billing.mode !== "live" ? <p className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">{t("cloud.billing.testMode")}</p> : null}
                </TabsContent>

                <TabsContent value="usage">
                    <UsageLedgerTab active={open && tab === "usage"} />
                </TabsContent>

                <TabsContent value="purchases">
                    <PurchasesHistoryTab active={open && tab === "purchases"} />
                </TabsContent>
            </Tabs>
        </DialogContent>
    </Dialog>;
}

let packs: CreditPack[] | undefined;
/** What the smallest pack costs in money, beside whatever offers credits. */
export function PackPrice() {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const [known, setKnown] = useState(packs), smallest = known && [...known].sort((a, b) => a.price.amount - b.price.amount)[0];
    useEffect(() => {
        if (known) return;
        let current = true;
        cloudJson("/v1/billing", billingResponseSchema).then((result) => { packs = result.enabled ? result.packs : []; if (current) setKnown(packs); }, () => undefined);
        return () => { current = false; };
    }, [known]);
    return smallest ? <span className="fm-small">{t("cloud.video.pack", { credits: t("common:credits.amount", { count: smallest.credits }), price: formatMoney(i18n.language, smallest.price.amount, smallest.price.currency) })}</span> : null;
}
