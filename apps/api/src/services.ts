import path from "node:path";
import type { CreditPack } from "@fantasmai/contracts";
import type { ChatProvider, FetchLike, ProviderAdapter } from "@fantasmai/model-gateway";
import { AssetService } from "./agents";
import { BillingService, DEFAULT_PACKS, parsePacks, type PaymentProvider } from "./billing";
import { devAuthenticator, supabaseAuthenticator, type Authenticator } from "./auth";
import { LocalBlobStore, MemoryBlobStore, type BlobStore } from "./blobs";
import { createCatalog, type Catalog, type Route, type TextModelId, type TextModelSetting } from "./catalog";
import type { ApiConfig } from "./config";
import { lazyDatabase, memoryDatabase, openDatabase, type Database } from "./db";
import { JobEvents } from "./events";
import { JobRunner, JobService, allowAllModerator, type Moderator } from "./jobs";
import { fetchPublicUrl, type RemoteFetcher } from "./remote";
import type { Renderer } from "./render";
import { ShortService } from "./shorts";
import { Store } from "./store";
import { TextService } from "./text";

export type Services = {
    config: ApiConfig;
    database: Database;
    store: Store;
    blobs: BlobStore;
    catalog: Catalog;
    events: JobEvents;
    jobs: JobService;
    runner: JobRunner;
    text: TextService;
    shorts: ShortService;
    billing: BillingService;
    assets: AssetService;
    auth: Authenticator;
    now: () => number;
};

export type ServiceOptions = {
    config: ApiConfig;
    /**
     * Where data is kept. Default: DATABASE_URL, else an embedded Postgres under dataDir (in memory without
     * one), opened on first use. Servers open it up front (openDatabase) so a bad setting stops them at start.
     */
    database?: Database;
    adapters: Partial<Record<string, ProviderAdapter>>;
    /** OpenAI-compatible text providers, by name (openrouter, openai, compatible…). */
    chat?: Partial<Record<string, ChatProvider>>;
    textModels?: Record<TextModelId, TextModelSetting>;
    /** Which providers serve each media model, when settings change the built-in order (routesFromEnv). */
    routes?: Partial<Record<string, Route[]>>;
    now?: () => number;
    fetch?: FetchLike;
    auth?: Authenticator;
    moderator?: Moderator;
    /** Where files are kept. Default: local disk under dataDir (memory without one). */
    blobs?: BlobStore;
    /** Sells credit packs; null (the default) means credits can't be bought. */
    payments?: PaymentProvider | null;
    packs?: CreditPack[];
    log?: Pick<Console, "info" | "error">;
    /** Downloads images agents give by URL. Default: public addresses only (fetchPublicUrl). */
    fetchRemote?: RemoteFetcher;
    /** Joins clips into a video (FFmpeg, ffmpegRendererFromEnv). Default null: renders are refused. */
    renderer?: Renderer | null;
};

/** Wires the API's parts together. Tests pass fakes for adapters, fetch and the clock. */
export function createServices({ config, database, adapters, chat, textModels, routes, now = Date.now, fetch = globalThis.fetch, auth, moderator = allowAllModerator, payments = null, packs = parsePacks(DEFAULT_PACKS, "usd"), blobs, log = console, fetchRemote = fetchPublicUrl, renderer = null }: ServiceOptions): Services {
    auth ??= config.auth.mode === "supabase"
        ? supabaseAuthenticator({ url: config.auth.url, publishableKey: config.auth.publishableKey, fetch, now })
        : devAuthenticator;
    database ??= config.databaseUrl || config.dataDir
        ? lazyDatabase(() => openDatabase({ url: config.databaseUrl, ca: config.databaseCaCert, dataDir: config.dataDir }))
        : memoryDatabase();
    const store = new Store(database, now, config.referrals);
    blobs ??= config.dataDir ? new LocalBlobStore(path.join(config.dataDir, "files")) : new MemoryBlobStore();
    const catalog = createCatalog(adapters, { chat, textModels, routes });
    const events = new JobEvents();
    const runner = new JobRunner({ store, catalog, blobs, events, config, now, renderer, fetch, log });
    const jobs = new JobService({ store, catalog, blobs, events, config, now, renderer, moderator, wake: () => runner.wake() });
    const text = new TextService({ store, catalog, config, log });
    const shorts = new ShortService({ catalog, text, moderator });
    const billing = new BillingService({ store, payments, packs, config, now, log });
    const assets = new AssetService({ store, blobs, fetchRemote });
    return { config, database, store, blobs, catalog, events, jobs, runner, text, shorts, billing, assets, auth, now };
}
