import { assetListSchema, storageSize, storageStatusSchema, type Asset, type StorageStatus } from "@fantasmai/contracts";
import { formatDate, formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { AudioLines, Image as ImageIcon, Loader2, Trash2, Video } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { i18n, t as translate } from "@workbench/lib/i18n";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { cloudFetch, cloudJson } from "./api";
import { isOwnKeyMode } from "./mode";

/**
 * Account menu → Cloud storage: how much the account keeps on the server, what that costs (storage.ts in contracts) and
 * its files, to delete the ones no longer wanted. The web's own work isn't here: it stays in the browser.
 */

let status: StorageStatus | undefined;
const listeners = new Set<() => void>();
const NOTICE_KEY = "fantasmai:storage-notice";

export async function refreshStorage(): Promise<StorageStatus | undefined> {
    if (isOwnKeyMode()) return undefined;
    try {
        status = await cloudJson("/v1/storage", storageStatusSchema);
        listeners.forEach((listener) => listener());
    } catch (error) {
        console.warn("[cloud] storage unavailable", error);
    }
    return status;
}

export function useStorageStatus(): StorageStatus | undefined {
    return useSyncExternalStore((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    }, () => status);
}

export function sizeText(bytes: number): string {
    const { unit, value } = storageSize(bytes);
    return translate(`common:storage.size.${unit}`, { value: formatNumber(i18n.language, value) });
}

const creditsText = (count: number) => translate("common:credits.amount", { count });

/** Tells someone whose files will cost credits once, before charging starts (again if the date moves). */
export async function announceStoragePrice(openFiles: () => void) {
    const pricing = (await refreshStorage())?.pricing;
    if (!pricing || pricing.active || !pricing.monthlyCredits || localStorage.getItem(NOTICE_KEY) === pricing.startsAt) return;
    localStorage.setItem(NOTICE_KEY, pricing.startsAt);
    toast(translate("workbench:cloud.files.notice", { date: formatDate(i18n.language, pricing.startsAt), credits: creditsText(pricing.monthlyCredits) }), {
        ...workbenchMessageOptions.warning, duration: 20_000, action: { label: translate("workbench:cloud.files.noticeAction"), onClick: openFiles },
    });
}

function StorageSummary({ storage }: { storage: StorageStatus }) {
    const { t } = useTranslation(["workbench", "common"]);
    const { pricing } = storage;
    const share = storage.limitBytes ? Math.min(100, (storage.usedBytes / storage.limitBytes) * 100) : 0;
    const price = pricing ? { free: sizeText(pricing.freeBytes), credits: creditsText(pricing.creditsPerGbMonth), date: formatDate(i18n.language, pricing.startsAt) } : undefined;
    return <div className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm">
        <p className="font-medium">{t("common:storage.used", { used: sizeText(storage.usedBytes), limit: sizeText(storage.limitBytes) })}</p>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden><div className="h-full rounded-full bg-primary" style={{ width: `${share}%` }} /></div>
        {pricing && price ? <div className="flex flex-col gap-1 text-muted-foreground">
            <p>{pricing.active ? t("common:storage.price", price) : t("common:storage.starts", price)}</p>
            <p className={pricing.monthlyCredits ? "font-medium text-foreground" : undefined}>
                {!pricing.monthlyCredits ? t("common:storage.within") : t(pricing.active ? "common:storage.monthly" : "common:storage.monthlyFuture", { credits: creditsText(pricing.monthlyCredits) })}
            </p>
            {pricing.nextChargeAt && pricing.accruedCredits !== undefined
                ? <p>{t("common:storage.nextCharge", { date: formatDate(i18n.language, pricing.nextChargeAt), credits: creditsText(pricing.accruedCredits) })}</p> : null}
            <p className="text-xs">{t("common:storage.noCredits")}</p>
        </div> : null}
    </div>;
}

export function CloudFilesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
    const { t } = useTranslation(["workbench", "common"]);
    const storage = useStorageStatus();
    const [assets, setAssets] = useState<Asset[]>();
    const [cursor, setCursor] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [failed, setFailed] = useState(false);
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
    const [confirming, setConfirming] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const load = useCallback((after: string | null) => {
        setLoading(true);
        setFailed(false);
        cloudJson(`/v1/assets?limit=30${after ? `&cursor=${encodeURIComponent(after)}` : ""}`, assetListSchema)
            .then((page) => {
                setAssets((current) => [...(after ? current ?? [] : []), ...page.assets]);
                setCursor(page.nextCursor);
            }, () => setFailed(true))
            .finally(() => setLoading(false));
    }, []);
    useEffect(() => {
        if (!open) return;
        setAssets(undefined);
        setSelected(new Set());
        setConfirming(false);
        void refreshStorage();
        load(null);
    }, [open, load]);

    const chosen = (assets ?? []).filter((asset) => selected.has(asset.id));
    const toggle = (id: string) => {
        setConfirming(false);
        setSelected((current) => new Set(current.has(id) ? [...current].filter((other) => other !== id) : [...current, id]));
    };
    const remove = async () => {
        setDeleting(true);
        const gone = new Set<string>();
        let problem = "";
        for (const { id } of chosen) {
            try {
                await cloudFetch(`/v1/assets/${encodeURIComponent(id)}`, { method: "DELETE" });
                gone.add(id);
            } catch (error) {
                problem = error instanceof Error ? error.message : translate("errors:INTERNAL");
            }
        }
        setAssets((current) => current?.filter((asset) => !gone.has(asset.id)));
        setSelected(new Set(chosen.filter((asset) => !gone.has(asset.id)).map((asset) => asset.id)));
        setConfirming(false);
        setDeleting(false);
        void refreshStorage();
        if (gone.size) toast.success(t("cloud.files.deleted", { count: gone.size }), workbenchMessageOptions.success);
        const left = chosen.length - gone.size;
        if (left) toast.error(t("cloud.files.failed", { count: left, reason: problem }), workbenchMessageOptions.error);
    };

    return <Dialog open={open} onOpenChange={(next) => { if (!deleting) onOpenChange(next); }}>
        <DialogContent className="workbench-dialog flex max-h-[85vh] flex-col sm:max-w-2xl">
            <DialogHeader>
                <DialogTitle>{t("common:storage.title")}</DialogTitle>
                <DialogDescription>{t("common:storage.what")}</DialogDescription>
            </DialogHeader>
            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
                {storage ? <StorageSummary storage={storage} /> : null}
                {failed && !assets ? <div className="flex flex-col items-start gap-2">
                    <p role="alert" className="text-sm text-destructive">{t("cloud.files.load")}</p>
                    <Button type="button" size="sm" variant="outline" onClick={() => load(null)}>{t("common:actions.retry")}</Button>
                </div> : !assets ? <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden />{t("common:status.loading")}</p>
                    : !assets.length && !cursor ? <p className="py-6 text-center text-sm text-muted-foreground">{t("cloud.files.empty")}</p>
                        : <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                            {assets.map((asset) => {
                                const Icon = asset.kind === "video" ? Video : asset.kind === "audio" ? AudioLines : ImageIcon;
                                const name = asset.prompt || t(`assetSources.untitled.${asset.kind}`);
                                return <li key={asset.id}>
                                    <label className={`flex cursor-pointer flex-col gap-1.5 rounded-lg border p-2 ${selected.has(asset.id) ? "border-primary bg-accent" : "border-border"}`}>
                                        <span className="relative flex aspect-video items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground">
                                            {asset.thumbnailUrl || asset.kind === "image" ? <img src={asset.thumbnailUrl ?? asset.url} alt="" className="size-full object-cover" draggable={false}
                                                onError={(event) => { event.currentTarget.style.visibility = "hidden"; }} /> : <Icon className="size-5" aria-hidden />}
                                            <input type="checkbox" className="absolute top-1.5 left-1.5 size-4 cursor-pointer accent-primary" checked={selected.has(asset.id)} disabled={deleting}
                                                aria-label={t("cloud.files.select", { name })} onChange={() => toggle(asset.id)} />
                                        </span>
                                        <span className="truncate text-xs" title={name}>{name}</span>
                                        <span className="text-xs text-muted-foreground">{sizeText(asset.bytes)} · {formatDate(i18n.language, asset.createdAt)}</span>
                                    </label>
                                </li>;
                            })}
                        </ul>}
                {assets && cursor ? <Button type="button" variant="ghost" disabled={loading} onClick={() => load(cursor)}>
                    {loading ? <Loader2 className="animate-spin" aria-hidden /> : null}{t("cloud.files.more")}
                </Button> : null}
                {assets && failed ? <p role="alert" className="text-sm text-destructive">{t("cloud.files.load")}</p> : null}
            </div>
            {chosen.length ? <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                <p className="min-w-0 flex-1 basis-60 text-sm" aria-live="polite">
                    {confirming ? t("cloud.files.confirm", { count: chosen.length })
                        : t("cloud.files.selected", { count: chosen.length, size: sizeText(chosen.reduce((sum, asset) => sum + asset.bytes, 0)) })}
                </p>
                <div className="flex gap-2">
                    {confirming ? <Button type="button" size="sm" variant="outline" disabled={deleting} onClick={() => setConfirming(false)}>{t("common:actions.cancel")}</Button> : null}
                    <Button type="button" size="sm" variant="destructive" disabled={deleting} onClick={() => confirming ? void remove() : setConfirming(true)}>
                        {deleting ? <Loader2 className="animate-spin" aria-hidden /> : <Trash2 aria-hidden />}
                        {deleting ? t("common:actions.deleting") : confirming ? t("common:actions.confirmDelete") : t("cloud.files.delete")}
                    </Button>
                </div>
            </div> : null}
        </DialogContent>
    </Dialog>;
}
