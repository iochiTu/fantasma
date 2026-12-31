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
import { ChevronDown, LoaderCircle, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { i18n, t } from "@workbench/lib/i18n";
import { CloudApiError, cloudJson } from "./api";
import { catalogEntries } from "./channels";
import { refreshCredits, useCreditStatus } from "./credits";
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
const problemText = (error: unknown) => (error instanceof CloudApiError ? error.message : t("errors:INTERNAL"));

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

function PackOption({ pack, base, selected, onSelect }: { pack: CreditPack; base: CreditPack; selected: boolean; onSelect: () => void }) {
    const { t, i18n } = useTranslation(["workbench"]);
    const bonus = packBonusPercent(pack, base);
    return <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 hover:bg-accent/40 has-checked:border-foreground has-checked:bg-accent/60 has-focus-visible:ring-2 has-focus-visible:ring-ring has-disabled:cursor-default">
        <input type="radio" name="credit-pack" value={pack.id} checked={selected} onChange={onSelect} className="size-4 shrink-0 accent-foreground" />
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
            <span className="font-semibold tabular-nums">{packCredits(pack.credits)}</span>
            {bonus > 0 && <span className="text-sm text-muted-foreground">
                {t("cloud.billing.extra", { percent: formatNumber(i18n.language, bonus / 100, { style: "percent" }) })}
            </span>}
        </span>
        <span className="text-base font-semibold tabular-nums">{formatMoney(i18n.language, pack.price.amount, pack.price.currency)}</span>
    </label>;
}

function CreditEstimatorGuide({ showBonus }: { showBonus: boolean }) {
    const { t } = useTranslation(["common", "workbench"]);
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
        lines.push(t("workbench:cloud.billing.exportExample", { credits: t("credits.amount", { count: renderCredits(60) }), server: t("credits.amount", { count: serverRenderCredits(60) }) }));
        return lines;
    }, [t]);
    return (
        <details className="group/guide rounded-lg bg-muted/50 px-3 text-sm">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 font-medium">
                {t("credits.guide.title")}<ChevronDown className="size-4 shrink-0 group-open/guide:rotate-180" aria-hidden />
            </summary>
            <ul className="list-disc space-y-1 pb-3 pl-4 text-muted-foreground">{items.map((line) => <li key={line}>{line}</li>)}</ul>
            {showBonus && <p className="pb-3 text-muted-foreground">{t("workbench:cloud.billing.bonusHint")}</p>}
        </details>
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
    const { balance, failed } = useCreditStatus();
    const [billing, setBilling] = useState<BillingResponse>();
    const [problem, setProblem] = useState<string>();
    const [selection, setSelection] = useState<CreditPack>();
    const [buying, setBuying] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const checkout = useRef<AbortController | null>(null);

    useEffect(() => {
        if (!open) return;
        void refreshCredits();
        return () => checkout.current?.abort();
    }, [open]);

    useEffect(() => {
        if (!open || tab !== "buy") return;
        const controller = new AbortController();
        const { signal } = controller;
        setBilling(undefined);
        setSelection(undefined);
        setProblem(undefined);
        setBuying(false);
        cloudJson("/v1/billing", billingResponseSchema, { signal })
            .then((result) => { if (!signal.aborted) setBilling(result); })
            .catch((error: unknown) => { if (!signal.aborted) setProblem(problemText(error)); });
        return () => controller.abort();
    }, [open, tab, attempt]);

    const buy = async (pack: CreditPack) => {
        if (buying) return;
        const controller = new AbortController();
        checkout.current = controller;
        setBuying(true);
        setProblem(undefined);
        try {
            const { purchase, url } = await cloudJson("/v1/billing/checkout", checkoutResponseSchema, {
                method: "POST",
                signal: controller.signal,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ packId: pack.id, returnUrl: location.href }),
            });
            if (controller.signal.aborted) return;
            if (purchase.credits !== pack.credits || purchase.price.amount !== pack.price.amount || purchase.price.currency !== pack.price.currency) {
                setBuying(false);
                setBilling(undefined);
                setSelection(undefined);
                setProblem(t("cloud.billing.changed"));
                return;
            }
            location.assign(url);
        } catch (error) {
            if (controller.signal.aborted) return;
            setBuying(false);
            setProblem(problemText(error));
        }
    };

    const packs = billing?.enabled ? billing.packs : [];
    const mock = billing?.mode === "mock";
    const price = selection && formatMoney(i18n.language, selection.price.amount, selection.price.currency);
    const title = tab === "buy" ? t("cloud.billing.title") : tab === "usage" ? t("cloud.shell.creditUsage") : t("cloud.shell.purchases");
    return <Dialog open={open} onOpenChange={(next) => {
        if (!next) {
            checkout.current?.abort();
            setBuying(false);
            setSelection(undefined);
        }
        updateDialog({ open: next, tab });
    }}>
        <DialogContent {...returnFocus} className="workbench-dialog flex max-h-[calc(100dvh-1rem)] max-w-[calc(100%-1rem)] flex-col gap-3 overflow-y-auto bg-card p-4 text-card-foreground sm:max-w-lg sm:p-6 [&>button]:right-2 [&>button]:top-2 [&>button]:size-11">
            <DialogHeader>
                <DialogTitle className="text-base font-medium text-muted-foreground">{title}</DialogTitle>
                <CreditSummary />
                <DialogDescription className="sr-only">{t("cloud.shell.usage")}</DialogDescription>
            </DialogHeader>
            <Tabs value={tab} onValueChange={(next) => updateDialog({ open, tab: next as BillingTab })} className="min-h-0 gap-3">
                <TabsList aria-label={t("cloud.shell.usage")} className="grid h-auto! w-full shrink-0 grid-cols-3 [&>button]:min-h-10 [&>button]:px-1 [&>button]:whitespace-normal">
                    <TabsTrigger disabled={buying} value="buy">{t("common:credits.tabs.buy")}</TabsTrigger>
                    <TabsTrigger disabled={buying} value="usage">{t("common:credits.tabs.usage")}</TabsTrigger>
                    <TabsTrigger disabled={buying} value="purchases">{t("common:credits.tabs.purchases")}</TabsTrigger>
                </TabsList>
                <TabsContent value="buy" className="flex min-h-0 flex-col gap-3">
                    {!billing && !problem && <p role="status">{t("common:status.loading")}</p>}
                    {billing && !packs.length && <p role="status" className="text-muted-foreground">{t("errors:PAYMENTS_UNAVAILABLE")}</p>}
                    {billing?.enabled && (mock || billing.mode === "test") && <p className="rounded-lg bg-amber-500/10 px-3 py-2 font-medium text-amber-800 dark:text-amber-300">{t("cloud.billing.testMode")}</p>}
                    {packs.length > 0 && <div className="min-h-32 space-y-3 overflow-y-auto overscroll-contain px-1 pb-1">
                        <fieldset disabled={buying} className="grid gap-2">
                            <legend className="mb-2">{t("cloud.billing.choose")}</legend>
                            {packs.map((pack) => <PackOption key={pack.id} pack={pack} base={packs[0]} selected={pack === selection}
                                onSelect={() => { setSelection(pack); setProblem(undefined); }} />)}
                        </fieldset>
                        <CreditEstimatorGuide showBonus={packs.some((pack) => packBonusPercent(pack, packs[0]) > 0)} />
                    </div>}
                    {problem && <div role="alert" className="flex flex-wrap items-center gap-2 text-destructive">
                        <span>{problem}</span>
                        {!billing && <Button type="button" variant="outline" className="min-h-10 text-foreground" onClick={() => setAttempt((value) => value + 1)}>{t("common:actions.retry")}</Button>}
                    </div>}
                    {packs.length > 0 && <div className="shrink-0 space-y-2 border-t pt-3">
                        <p role="status" className="text-muted-foreground">
                            {selection && <span className="block font-medium text-foreground">{t("cloud.billing.review", { credits: packCredits(selection.credits), price, currency: selection.price.currency.toUpperCase() })}</span>}
                            {selection && balance && !failed && t("cloud.billing.after", { credits: packCredits(balance.available + selection.credits) })}
                        </p>
                        <Button type="button" className="h-auto min-h-11 w-full whitespace-normal text-base" disabled={!selection || buying} aria-busy={buying} onClick={() => { if (selection) void buy(selection); }}>
                            {buying && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
                            {buying ? t("cloud.billing.opening") : mock ? t("cloud.billing.addTest") : t("cloud.billing.continue")}
                        </Button>
                        {!mock && <p className="flex items-start gap-2 text-sm leading-5 text-muted-foreground">
                            <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />{t("cloud.billing.stripeNote")}
                        </p>}
                    </div>}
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
