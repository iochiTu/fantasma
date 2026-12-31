import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { CircleAlert, FolderOpen, LoaderCircle, RefreshCw, Trash2 } from "lucide-react";
import { motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@fantasmai/i18n";
import { currentLocale } from "@workbench/lib/i18n";
import { MOTION_EASE, Skeleton } from "@workbench/components/ui/react-bits";

import type { StorageUsage } from "@infinite-canvas/shared/storage-inspection";
import { storageInspection } from "@workbench/services/storage-inspection/runtime";
import { formatStorageBytes } from "@workbench/lib/local-storage-utils";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { ChannelRemoveConfirmation } from "./channel-remove-confirmation";
import "./config-network.css";
import "./config-local-storage.css";

const assetCategories = new Set(["images", "media", "previews", "library"]);
const assetColor = "light-dark(#4096ff, #3b82f6)";
const otherColor = "var(--storage-tertiary)";

export function ConfigLocalStorage({ signal }: { signal: AbortSignal }) {
    const { t } = useTranslation(["workbench", "common"]);
    const [usage, setUsage] = useState<StorageUsage | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const reading = useRef<AbortSignal | null>(null);

    const refresh = useCallback(async () => {
        if (signal.aborted || reading.current === signal) return;
        reading.current = signal;
        setLoading(true);
        setError("");
        try {
            const result = await storageInspection.usage();
            if (!signal.aborted) setUsage(result);
        } catch (reason) {
            console.error("[storage] read local storage stats", reason);
            if (!signal.aborted) setError(t("storage.readFailed"));
        } finally {
            if (reading.current === signal) reading.current = null;
            if (!signal.aborted) setLoading(false);
        }
    }, [signal]);

    async function cleanup() {
        try {
            const { files, bytes } = await storageInspection.cleanup();
            toast.success(files ? t("storage.cleaned", { count: files, size: formatStorageBytes(bytes) }) : t("storage.nothingToClean"), workbenchMessageOptions.success);
        } catch (reason) {
            console.error("[storage] clean up unused files", reason);
            toast.error(t("storage.cleanFailed"), workbenchMessageOptions.error);
        }
        await refresh();
    }

    useEffect(() => {
        void refresh();
    }, [refresh]);

    const contentBytes = usage?.contentBytes ?? 0;
    const assetBytes = usage ? usage.categories.filter((category) => assetCategories.has(category.id)).reduce((total, category) => total + category.bytes, 0) : 0;
    const otherBytes = Math.max(0, contentBytes - assetBytes);
    const assetPercent = contentBytes > 0 ? (assetBytes / contentBytes) * 100 : 0;
    const otherPercent = 100 - assetPercent;
    const parts = [
        { label: t("storage.assets"), bytes: assetBytes, percent: assetPercent, color: assetColor },
        { label: t("storage.other"), bytes: otherBytes, percent: otherPercent, color: otherColor },
    ];
    const metrics = usage ? [
        { label: t("storage.contentSize"), value: usage.contentBytes, total: null },
        { label: t("storage.used"), value: usage.usedBytes, total: usage.totalBytes },
        { label: t("storage.available"), value: usage.availableBytes, total: null },
    ] : [];

    return (
        <div className="storage-overview settings-network generation-workspace-controls space-y-4" aria-busy={loading}>
            {error && <div role="alert" className="storage-usage-error flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"><CircleAlert aria-hidden className="size-4 shrink-0" />{error}</div>}
            {!usage && loading ? (
                <section role="status" aria-label={t("storage.calculating")} className="rounded-xl border border-(--storage-line) p-3 sm:p-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <Skeleton className="h-5 w-20 rounded" />
                        <div className="flex flex-wrap gap-2">
                            <Skeleton className="h-8 w-24 rounded-md" />
                            <Skeleton className="h-8 w-20 rounded-md" />
                        </div>
                    </div>
                    <div className="mt-6 flex flex-wrap items-center justify-center gap-x-8 gap-y-5 md:justify-start">
                        <Skeleton className="size-28 shrink-0 rounded-full sm:size-40" />
                        <div className="w-full min-w-0 space-y-3 sm:w-60">
                            <Skeleton className="h-4 w-full rounded" />
                            <Skeleton className="h-4 w-4/5 rounded" />
                        </div>
                        <div className="grid w-full gap-4 border-t border-(--storage-line) pt-5 lg:ml-auto lg:w-36 lg:shrink-0 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8">
                            <div className="space-y-1.5"><Skeleton className="h-3 w-14 rounded" /><Skeleton className="h-7 w-24 rounded" /></div>
                            <div className="space-y-1.5"><Skeleton className="h-3 w-14 rounded" /><Skeleton className="h-7 w-28 rounded" /></div>
                            <div className="space-y-1.5"><Skeleton className="h-3 w-14 rounded" /><Skeleton className="h-7 w-24 rounded" /></div>
                        </div>
                    </div>
                </section>
            ) : usage ? (
                <section className="rounded-xl border border-(--storage-line) p-3 sm:p-6" aria-label={t("storage.assetUsage")}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="m-0 text-sm font-semibold">{t("storage.assetUsage")}</h3>
                        <div className="flex min-w-0 flex-wrap items-center gap-1 [&_button]:h-auto [&_button]:min-h-10 [&_button]:max-w-full [&_button]:whitespace-normal">
                            {storageInspection.openFolder && <Button type="button" variant="ghost" onClick={() => void storageInspection.openFolder!()}><FolderOpen aria-hidden className="size-3.5" />{t("storage.openFolder")}</Button>}
                            <ChannelRemoveConfirmation action="remove" question={t("storage.cleanQuestion")} description={t("storage.cleanDescription")} onConfirm={cleanup}>
                                <Button type="button" variant="ghost" disabled={loading}><Trash2 aria-hidden className="size-3.5" />{t("storage.clean")}</Button>
                            </ChannelRemoveConfirmation>
                            <Button type="button" variant="ghost" aria-busy={loading} aria-disabled={loading} onClick={() => void refresh()}>
                                {loading ? <LoaderCircle aria-hidden className="size-3.5 animate-spin" /> : <RefreshCw aria-hidden className="size-3.5" />}{t("storage.refresh")}
                            </Button>
                        </div>
                    </div>
                    <div className="mt-6 flex flex-wrap items-center justify-center gap-x-8 gap-y-5 md:justify-start">
                        <div className="size-28 shrink-0 sm:size-40">
                            <svg viewBox="0 0 120 120" className="size-full -rotate-90" role="img" aria-label={t("storage.chartLabel", { assets: formatStorageBytes(assetBytes), assetPercent: formatStoragePercent(assetPercent), other: formatStorageBytes(otherBytes), otherPercent: formatStoragePercent(otherPercent) })}>
                                <circle cx="60" cy="60" r="50" fill="none" stroke="var(--storage-track)" strokeWidth="16" />
                                {contentBytes > 0 && <>
                                    <motion.circle cx="60" cy="60" r="50" pathLength="100" fill="none" stroke={assetColor} strokeWidth="16" initial={{ strokeDasharray: "0 100" }} animate={{ strokeDasharray: `${assetPercent} ${100 - assetPercent}` }} transition={{ duration: 0.55, ease: MOTION_EASE }} />
                                    <motion.circle cx="60" cy="60" r="50" pathLength="100" fill="none" stroke={otherColor} strokeWidth="16" initial={{ strokeDasharray: "0 100", strokeDashoffset: 0 }} animate={{ strokeDasharray: `${otherPercent} ${100 - otherPercent}`, strokeDashoffset: -assetPercent }} transition={{ duration: 0.55, delay: 0.08, ease: MOTION_EASE }} />
                                </>}
                            </svg>
                        </div>
                        <div className="w-full min-w-0 space-y-3 sm:w-60">
                            {parts.map((part) => (
                                <div key={part.label} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                                    <span className="size-2 shrink-0 rounded-full" style={{ background: part.color }} />
                                    <span>{part.label}</span>
                                    <span className="ml-auto font-medium tabular-nums">{formatStorageBytes(part.bytes)}</span>
                                    <span className="w-14 text-right text-xs text-(--storage-secondary) tabular-nums">{formatStoragePercent(part.percent)}</span>
                                </div>
                            ))}
                        </div>
                        <div className="grid w-full gap-4 border-t border-(--storage-line) pt-5 lg:ml-auto lg:w-auto lg:shrink-0 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8">
                            {metrics.map((metric) => (
                                <div key={metric.label} className="min-w-0">
                                    <div className="text-xs text-(--storage-secondary)">{metric.label}</div>
                                    <div className="mt-0.5 flex flex-wrap items-baseline gap-1.5">
                                        <span className="text-2xl font-semibold tracking-tight tabular-nums">{metric.value === null ? "—" : formatStorageBytes(metric.value)}</span>
                                        {metric.value !== null && metric.total !== null && <span className="text-xs text-(--storage-tertiary) tabular-nums">/ {formatStorageBytes(metric.total)}</span>}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </section>
            ) : null}
        </div>
    );
}

function formatStoragePercent(percent: number) {
    const format = (value: number) => formatNumber(currentLocale(), value / 100, { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (percent > 0 && percent < 0.01) return `< ${format(0.01)}`;
    return format(percent);
}
