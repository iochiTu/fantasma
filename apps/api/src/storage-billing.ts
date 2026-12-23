import { STORAGE_MONTH_DAYS, storageCredits, type StorageStatus } from "@fantasmai/contracts";
import type { ApiConfig } from "./config";
import { ApiError } from "./errors";
import type { Store } from "./store";

const DAY = 86_400_000;
const CHECK_EVERY_MS = 60 * 60_000;
const MONTH = STORAGE_MONTH_DAYS * DAY;

export type StorageBillingSettings = ApiConfig["storageBilling"];

/**
 * Charges credits for files an account keeps past the free amount (STORAGE_BILLING_STARTS; off without it). Once a day it
 * adds up how long each kept file was stored (`storage_meters`), and every 30 days it takes the whole credits that makes
 * (ledger reason "storage"). It errs on the user's side: a file is counted only from when it was saved, one deleted
 * between two counts not at all for that day, and a charge never takes more than the credits there are (the rest is
 * let go, not owed). Files are never deleted for it; without credits, new ones past the free amount are refused.
 */
export class StorageBilling {
    private timer?: NodeJS.Timeout;
    private running: Promise<number> | null = null;

    constructor(private readonly deps: {
        store: Store; now: () => number; log: { error(message: string, context?: unknown): void };
        config: Pick<ApiConfig, "storageBilling" | "assetQuotaBytes" | "paidAssetQuotaBytes">;
    }) {}

    private get active(): boolean {
        const { startsAt } = this.deps.config.storageBilling;
        return startsAt !== null && this.deps.now() >= startsAt;
    }

    private async limitBytes(userId: string): Promise<number> {
        return (await this.deps.store.hasPaidPurchase(userId)) ? this.deps.config.paidAssetQuotaBytes : this.deps.config.assetQuotaBytes;
    }

    async status(userId: string): Promise<StorageStatus> {
        const { store, config: { storageBilling: { startsAt, freeBytes, creditsPerGbMonth } } } = this.deps;
        const [usedBytes, limitBytes, meter] = await Promise.all([store.keptBytes(userId), this.limitBytes(userId), store.storageMeter(userId)]);
        if (startsAt === null) return { usedBytes, limitBytes };
        return {
            usedBytes, limitBytes,
            pricing: {
                freeBytes, creditsPerGbMonth, startsAt: new Date(startsAt).toISOString(), active: this.active,
                monthlyCredits: Math.ceil(storageCredits(usedBytes, { freeBytes, creditsPerGbMonth })),
                ...(this.active && meter ? { accruedCredits: Math.floor(meter.microCredits / 1e6), nextChargeAt: new Date(meter.periodStart + MONTH).toISOString() } : {}),
            },
        };
    }

    /**
     * Checks there is room for a file of `bytes` before it is saved, and returns the account's limit. `keep: false` files
     * count towards the limit but cost nothing, so they need no credits.
     */
    async checkRoom(userId: string, bytes: number, { keep = true }: { keep?: boolean } = {}): Promise<number> {
        const { store, config: { storageBilling: { freeBytes } } } = this.deps;
        const limitBytes = await this.limitBytes(userId);
        if ((await store.assetUsageBytes(userId)) + bytes > limitBytes) throw new ApiError("STORAGE_QUOTA_EXCEEDED");
        if (keep && this.active && (await store.keptBytes(userId)) + bytes > freeBytes && (await store.balance(userId)).available < 1) throw new ApiError("STORAGE_NEEDS_CREDITS");
        return limitBytes;
    }

    /** Counts every account that is due; returns how many credits it charged. Runs never overlap on one server, and the store locks each user, so servers don't count a day twice. */
    run(): Promise<number> {
        this.running ??= this.runOnce().finally(() => { this.running = null; });
        return this.running;
    }

    private async runOnce(): Promise<number> {
        const { store, log, config: { storageBilling: { startsAt, freeBytes, creditsPerGbMonth } } } = this.deps;
        if (startsAt === null || !this.active) return 0;
        let charged = 0;
        for (const userId of await store.storageMetersDue(freeBytes, DAY)) {
            try {
                charged += await store.meterStorage(userId, { freeBytes, creditsPerGbMonth, startsAt, everyMs: DAY, monthMs: MONTH });
            } catch (error) {
                log.error("[storage] an account's storage couldn't be counted", { userId, error });
            }
        }
        return charged;
    }

    start() {
        if (this.timer || this.deps.config.storageBilling.startsAt === null) return;
        const run = () => void this.run().catch((error) => this.deps.log.error("[storage] count failed", { error }));
        this.timer = setInterval(run, CHECK_EVERY_MS);
        this.timer.unref();
        run();
    }

    stop() {
        clearInterval(this.timer);
        this.timer = undefined;
    }
}
