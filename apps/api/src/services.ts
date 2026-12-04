import path from "node:path";
import type { FetchLike, ProviderAdapter } from "@fantasmai/model-gateway";
import { devAuthenticator, type Authenticator } from "./auth";
import { LocalBlobStore, MemoryBlobStore, type BlobStore } from "./blobs";
import { createCatalog, type Catalog } from "./catalog";
import type { ApiConfig } from "./config";
import { openDatabase } from "./db";
import { JobEvents } from "./events";
import { JobRunner, JobService, allowAllModerator, type Moderator } from "./jobs";
import { Store } from "./store";

export type Services = {
    config: ApiConfig;
    store: Store;
    blobs: BlobStore;
    catalog: Catalog;
    events: JobEvents;
    jobs: JobService;
    runner: JobRunner;
    auth: Authenticator;
    now: () => number;
};

export type ServiceOptions = {
    config: ApiConfig;
    adapters: Partial<Record<string, ProviderAdapter>>;
    now?: () => number;
    fetch?: FetchLike;
    auth?: Authenticator;
    moderator?: Moderator;
    log?: Pick<Console, "info" | "error">;
};

/** Wires the API's parts together. Tests pass fakes for adapters, fetch and the clock. */
export function createServices({ config, adapters, now = Date.now, fetch = globalThis.fetch, auth = devAuthenticator, moderator = allowAllModerator, log = console }: ServiceOptions): Services {
    const store = new Store(openDatabase(config.dataDir), now);
    const blobs = config.dataDir ? new LocalBlobStore(path.join(config.dataDir, "files")) : new MemoryBlobStore();
    const catalog = createCatalog(adapters);
    const events = new JobEvents();
    const runner = new JobRunner({ store, catalog, blobs, events, config, now, fetch, log });
    const jobs = new JobService({ store, catalog, blobs, events, config, now, moderator, wake: () => runner.wake() });
    return { config, store, blobs, catalog, events, jobs, runner, auth, now };
}
