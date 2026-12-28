import type { BlobStore, FileLink, StreamOptions } from "./blobs";
import type { FileCleanupConfig } from "./config";
import type { Store } from "./store";

// The grace for new files (far longer than any step between writing a file and saving its row), the delay before a
// deleted row's files go, and the sweep's pace are settings: FileCleanupConfig.
/** While one server works through a key, others leave it alone for this long. */
const LEASE_MS = 5 * 60 * 1000;
/** A failed removal waits 1, 2, 4… minutes before the next try, at most this long. */
const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000;
/** Failures after which each further one is logged as an error. */
const REPORT_AFTER_ATTEMPTS = 5;

type CleanupDeps = { store: Store; blobs: BlobStore; now: () => number; log: Pick<Console, "info" | "error">; settings: FileCleanupConfig; /** Something else to clear out with each pass. */ also?: () => Promise<void> };

/** The storage behind a TrackedBlobStore (the System page asks which kind it is). */
export function baseBlobStore(blobs: BlobStore): BlobStore {
    return blobs instanceof TrackedBlobStore ? blobs.inner : blobs;
}

/** A BlobStore that notes every key in `blob_cleanup` before writing it, so a file whose row never gets saved is found and removed. */
export class TrackedBlobStore implements BlobStore {
    readonly open?: (key: string) => Promise<Blob | undefined>;
    readonly stream?: (key: string) => Promise<ReadableStream<Uint8Array> | undefined>;
    readonly presign?: (key: string, options: { now: number; ttlSec: number }) => Promise<FileLink>;
    readonly putStream?: (key: string, body: ReadableStream<Uint8Array>, options: StreamOptions) => Promise<number>;

    constructor(readonly inner: BlobStore, private readonly cleanup: BlobCleanup) {
        if (inner.putStream) {
            this.putStream = async (key, body, options) => {
                await this.cleanup.noteWrite(key);
                return inner.putStream!(key, body, options);
            };
        }
        if (inner.open) this.open = (key) => inner.open!(key);
        if (inner.stream) this.stream = (key) => inner.stream!(key);
        if (inner.presign) this.presign = (key, options) => inner.presign!(key, options);
    }

    async put(key: string, bytes: Uint8Array, contentType?: string): Promise<void> {
        await this.cleanup.noteWrite(key);
        await this.inner.put(key, bytes, contentType);
    }

    read(key: string) {
        return this.inner.read(key);
    }

    delete(key: string) {
        return this.inner.delete(key);
    }
}

/**
 * Removes stored files nothing refers to any more, and keeps trying until they are gone (PLAN.md §4.6). Two kinds of
 * key wait in `blob_cleanup`: files whose row was deleted (recorded in the same transaction, so a crash or a storage
 * error can't lose them), and every new file until a row names it. The sweeper removes due keys that no asset or
 * synced file names, and drops the ones that are named (a write that did get its row).
 */
export class BlobCleanup {
    private timer?: NodeJS.Timeout;
    private sweeping: Promise<number> | null = null;

    constructor(private readonly deps: CleanupDeps) {}

    /** Wraps the storage so every write is noted first. */
    track(blobs: BlobStore): TrackedBlobStore {
        return new TrackedBlobStore(blobs, this);
    }

    noteWrite(key: string): Promise<void> {
        return this.deps.store.noteBlobWrite(key, this.deps.now() + this.deps.settings.writeGraceMs);
    }

    /**
     * Removes the files of rows just deleted (their keys are already in `blob_cleanup`); a key that fails stays there and
     * is retried later. Returns how many failed.
     */
    async removeNow(keys: (string | undefined)[]): Promise<number> {
        const due = [...new Set(keys.filter((key): key is string => Boolean(key)))];
        if (!due.length) return 0;
        const rows = await this.deps.store.blobCleanupRows(due);
        return this.remove(due.map((key) => ({ storageKey: key, attempts: rows.get(key)?.attempts ?? 0 })));
    }

    /** One pass over the due keys; returns how many files it removed or let go. Passes never overlap on one server. */
    sweep(): Promise<number> {
        this.sweeping ??= this.sweepOnce().finally(() => {
            this.sweeping = null;
        });
        return this.sweeping;
    }

    start() {
        const every = this.deps.settings.sweepEveryMs;
        if (this.timer || !every) return;
        const run = () => void this.sweep().catch((error) => this.deps.log.error("[cleanup] sweep failed", { error }));
        this.timer = setInterval(run, every);
        this.timer.unref();
        run();
    }

    stop() {
        clearInterval(this.timer);
        this.timer = undefined;
    }

    private async sweepOnce(): Promise<number> {
        await this.deps.also?.();
        const { store, now } = this.deps;
        // Temporary files (keep: false) their client never deleted: their rows go now, their bytes join the due keys below.
        await store.deleteExpiredAssets(this.deps.settings.batch);
        const due = await store.claimBlobCleanups(now(), this.deps.settings.batch, LEASE_MS);
        if (!due.length) return 0;
        const named = await store.referencedBlobKeys(due.map((row) => row.storageKey));
        // A key a row names is in use: a write that finished after all. Never remove it.
        if (named.size) await store.finishBlobCleanups([...named]);
        const failed = await this.remove(due.filter((row) => !named.has(row.storageKey)));
        return due.length - failed;
    }

    private async remove(rows: { storageKey: string; attempts: number }[]): Promise<number> {
        const { store, blobs, now, log, settings: { concurrency } } = this.deps;
        if (!rows.length) return 0;
        // Just in case a row names one of them again, check right before removing.
        const named = await store.referencedBlobKeys(rows.map((row) => row.storageKey));
        const removed: string[] = [...named];
        let failed = 0;
        const pending = rows.filter((row) => !named.has(row.storageKey));
        for (let start = 0; start < pending.length; start += concurrency) {
            const slice = pending.slice(start, start + concurrency);
            const results = await Promise.allSettled(slice.map((row) => blobs.delete(row.storageKey)));
            for (const [index, result] of results.entries()) {
                const row = slice[index]!;
                if (result.status === "fulfilled") {
                    removed.push(row.storageKey);
                    continue;
                }
                failed++;
                const attempts = row.attempts + 1;
                const message = result.reason instanceof Error ? result.reason.message : String(result.reason);
                await store.retryBlobCleanup(row.storageKey, attempts, now() + Math.min(MAX_BACKOFF_MS, 60_000 * 2 ** (attempts - 1)), message.slice(0, 500));
                if (attempts >= REPORT_AFTER_ATTEMPTS) log.error("[cleanup] a stored file still can't be removed", { storageKey: row.storageKey, attempts, error: message });
            }
        }
        if (removed.length) await store.finishBlobCleanups(removed);
        return failed;
    }
}
