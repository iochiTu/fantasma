import type { Asset, AssetList } from "@fantasmai/contracts";

/**
 * Brings what the user's agents make on the server (clips, images, speech, videos the server rendered) to this browser's
 * Library: each file once, oldest first, from the moment the setting was turned on. The server keeps its copies, which
 * agents go on using. A file the user deleted here stays deleted.
 *
 * Pure: the API, the Library and the saved progress come in as `AgentFilesHost` (index.ts), so tests can play them.
 */

/** A file may be listed a little after a newer one (two API servers), so this much of the past is looked at again. */
const OVERLAP_MS = 10 * 60_000;
/** Tries a file gets, over as many checks, before it is left on the server (the user can still copy it by hand). */
const MAX_TRIES = 5;

/** What was copied already: everything before `since`, and the files in `done` after it. */
export type AgentFilesProgress = { since: string; done: string[]; failed: Record<string, number> };

export type AgentFilesHost = {
    /** The files agents made, newest first. */
    page(cursor: string | null): Promise<AssetList>;
    /** Saves a file to the Library, unless it is there already. */
    copy(asset: Asset): Promise<unknown>;
    /** Whether the server has no such file any more. */
    isGone(error: unknown): boolean;
    isFull(error: unknown): boolean;
    read(): AgentFilesProgress | undefined;
    write(progress: AgentFilesProgress): void;
    /** The browser has no room left: the user hears of it once, and nothing more is copied until the page opens again. */
    full(): void;
};

const madeAt = (asset: Asset) => Date.parse(asset.createdAt);

export class AgentFiles {
    private running: Promise<void> | undefined;
    private again = false;
    private full = false;

    constructor(private readonly host: AgentFilesHost, private readonly signal: AbortSignal) {}

    /** Looks for new files and copies them. Asked again meanwhile, it looks once more when done. */
    check(): Promise<void> {
        this.again = true;
        return this.running ??= this.run().finally(() => { this.running = undefined; });
    }

    private async run() {
        while (this.again && !this.full && !this.signal.aborted) {
            this.again = false;
            await this.copyNew().catch((error: unknown) => {
                if (!this.signal.aborted) console.warn("[agents] looking for agents' files failed", error);
            });
        }
    }

    private async copyNew() {
        const { host, signal } = this;
        const progress = host.read();
        if (!progress) {
            // Just turned on: what agents made before stays where it is.
            const before = await this.list((newest) => madeAt(newest) - OVERLAP_MS);
            if (!signal.aborted) host.write({ since: new Date(before.length ? madeAt(before[0]!) - OVERLAP_MS : 0).toISOString(), done: before.map(({ id }) => id), failed: {} });
            return;
        }
        const since = Date.parse(progress.since);
        const found = await this.list(() => since);
        const done = new Set(progress.done);
        const failed = { ...progress.failed };
        for (const asset of [...found].reverse()) {
            if (signal.aborted) return;
            if (done.has(asset.id)) continue;
            try {
                await host.copy(asset);
                done.add(asset.id);
            } catch (error) {
                if (signal.aborted) return;
                if (host.isFull(error)) {
                    this.full = true;
                    host.full();
                    break;
                }
                failed[asset.id] = (failed[asset.id] ?? 0) + 1;
                console.warn("[agents] an agent's file couldn't be copied", asset.id, error);
                if (host.isGone(error) || failed[asset.id]! >= MAX_TRIES) done.add(asset.id);
            }
            if (signal.aborted) return;
            // Saved after each file, so closing the page loses nothing.
            host.write({ since: progress.since, done: [...done], failed });
        }
        // Only what may still be asked about is remembered: from the oldest file left to copy, or a little before the newest.
        const waiting = found.filter(({ id }) => !done.has(id));
        const next = found.length ? Math.max(since, Math.min(madeAt(found[0]!) - OVERLAP_MS, ...waiting.map(madeAt))) : since;
        host.write({
            since: new Date(next).toISOString(),
            done: found.filter((asset) => done.has(asset.id) && madeAt(asset) >= next).map(({ id }) => id),
            failed: Object.fromEntries(waiting.flatMap(({ id }) => (failed[id] ? [[id, failed[id]]] : []))),
        });
    }

    /** The files made at or after a time, newest first; `from` gets the newest file there is. */
    private async list(from: (newest: Asset) => number): Promise<Asset[]> {
        const found: Asset[] = [];
        let since: number | undefined;
        let cursor: string | null = null;
        do {
            const { assets, nextCursor }: AssetList = await this.host.page(cursor);
            if (assets[0]) since ??= from(assets[0]);
            const recent = assets.filter((asset) => madeAt(asset) >= since!);
            found.push(...recent);
            cursor = recent.length === assets.length ? nextCursor : null;
        } while (cursor && !this.signal.aborted);
        return found;
    }
}
