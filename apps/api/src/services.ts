import { logger } from "./log";
import path from "node:path";
import type { CreditPack } from "@fantasmai/contracts";
import type { ChatProvider, FetchLike, ProviderAdapter } from "@fantasmai/model-gateway";
import { AccountService } from "./account";
import { AssetService } from "./agents";
import { BillingService, DEFAULT_PACKS, parsePacks, type PaymentProvider } from "./billing";
import { StoreBillingService, type StoreBillingConfig } from "./iap";
import { devAuthenticator, supabaseAuthenticator, supabaseIdentityAdmin, type Authenticator, type IdentityAdmin } from "./auth";
import { LocalBlobStore, MemoryBlobStore, type BlobStore } from "./blobs";
import { AppLink } from "./app-link";
import { BlobCleanup } from "./cleanup";
import { StorageBilling } from "./storage-billing";
import { DeviceRenderJobs } from "./device-jobs";
import { DeviceRenderUploads } from "./device-renders";
import { SocialPosting, socialAdapters } from "./social";
import { SpendMonitor } from "./spend";
import { createCatalog, type Catalog, type MediaModel, type ProviderSetup, type Route, type TextModelId, type TextModelSetting } from "./catalog";
import { ProviderSettings } from "./provider-settings";
import type { ApiConfig } from "./config";
import { lazyDatabase, memoryDatabase, openDatabase, type Database } from "./db";
import { JobEvents } from "./events";
import { JobRunner, JobService, allowAllModerator, type Moderator } from "./jobs";
import { PushService, expoPushSender, type PushSender } from "./push";
import { fetchPublicUrl, openPublicUrl, type RemoteFetcher, type RemoteOpener } from "./remote";
import type { Renderer } from "./render";
import { ShortBatchService, ShortService } from "./shorts";
import { BrandService } from "./brand";
import { ClippingService } from "./clipping";
import { FormatService } from "./formats";
import { RecipeService } from "./recipes";
import { ProductionService } from "./productions";
import { VideoWriter } from "./video-writer";
import { VideoService } from "./videos";
import { webPushSender, type WebPushSender } from "./web-push";
import { StoryEdits } from "./story-edits";
import { StoryService } from "./stories";
import { Store } from "./store";
import { TextService } from "./text";

export type Services = {
    config: ApiConfig;
    database: Database;
    store: Store;
    /** The storage, noting each write in `blob_cleanup` first (cleanup.ts). */
    blobs: BlobStore;
    cleanup: BlobCleanup;
    storage: StorageBilling;
    catalog: Catalog;
    /** The media providers settings define, and how they're set up again with keys saved in the admin portal. */
    providers: ProviderSetup;
    /** Provider keys and order staff save in the admin portal. */
    providerSettings: ProviderSettings;
    mediaModeration: boolean;
    events: JobEvents;
    jobs: JobService;
    runner: JobRunner;
    /** Agents' renders made by the user's open web app. */
    deviceJobs: DeviceRenderJobs;
    spend: SpendMonitor;
    text: TextService;
    shorts: ShortService;
    shortBatches: ShortBatchService;
    stories: StoryService;
    billing: BillingService;
    storeBilling: StoreBillingService;
    assets: AssetService;
    /** Videos the phone rendered itself, uploaded to the Library when the user asks. */
    deviceRenders: DeviceRenderUploads;
    /** Makes videos and takes stills from them; none without FFmpeg. */
    renderer?: Renderer | null;
    /** Agents' changes to stories. */
    storyEdits: StoryEdits;
    /** Videos made from start to finish for an assistant. */
    productions: ProductionService; videos: VideoService; formats: FormatService;
    recipes: RecipeService;
    /** The user's logo, colors and handle on their videos. */
    brands: BrandService;
    writer: VideoWriter;
    /** Long videos' words and clips, for users who keep them in the account. */
    clipping: ClippingService;
    /** Assistants working in the user's open web app. */
    appLink: AppLink;
    account: AccountService;
    /** Posting to the user's own TikTok and YouTube accounts. */
    social: SocialPosting;
    push: PushService;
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
    /**
     * The media providers settings define, for the admin portal's Providers page and its keys (providerSetupFromEnv).
     * Default: the adapters given, keys in settings, none of them changeable there.
     */
    providers?: ProviderSetup;
    /** OpenAI-compatible text providers, by name (openrouter, openai, compatible…). */
    chat?: Partial<Record<string, ChatProvider>>;
    textModels?: Record<TextModelId, TextModelSetting>;
    /** Which providers serve each media model, when settings change the built-in order (routesFromEnv). */
    routes?: Partial<Record<string, Route[]>>;
    /** Media models from settings (modelDefinitionsFromEnv). */
    models?: MediaModel[];
    now?: () => number;
    fetch?: FetchLike;
    auth?: Authenticator;
    /** Deletes sign-ins when accounts are deleted. Default: Supabase's admin API when SUPABASE_SECRET_KEY is set. */
    identities?: IdentityAdmin | null;
    moderator?: Moderator;
    /** Where files are kept. Default: local disk under dataDir (memory without one). */
    blobs?: BlobStore;
    /** Sells credit packs; null (the default) means credits can't be bought. */
    payments?: PaymentProvider | null;
    packs?: CreditPack[];
    /** Sells the same packs in the phone apps (App Store, Google Play via RevenueCat); null (the default): not sold. */
    storeBilling?: StoreBillingConfig | null;
    log?: Pick<Console, "info" | "error">;
    /** Downloads images agents give by URL. Default: public addresses only (fetchPublicUrl). */
    fetchRemote?: RemoteFetcher;
    openRemote?: RemoteOpener;
    /** Joins clips into a video (FFmpeg, ffmpegRendererFromEnv). Default null: renders are refused. */
    renderer?: Renderer | null;
    /** Sends push notifications. Default: Expo's push service; null sends none. */
    pushSender?: PushSender | null;
    /** Undefined: from the settings. */
    webPush?: WebPushSender | null;
};

/** Wires the API's parts together. Tests pass fakes for adapters, fetch and the clock. */
export function createServices({ config, database, adapters, providers, chat, textModels, routes, models, now = Date.now, fetch = globalThis.fetch, auth, identities, moderator = allowAllModerator, payments = null, packs = parsePacks(DEFAULT_PACKS, "usd"), storeBilling = null, blobs, log = logger, fetchRemote = fetchPublicUrl, openRemote = openPublicUrl, renderer = null, pushSender, webPush }: ServiceOptions): Services {
    auth ??= config.auth.mode === "supabase"
        ? supabaseAuthenticator({ url: config.auth.url, publishableKey: config.auth.publishableKey, allowLegacyHs256: Boolean(config.auth.allowLegacyHs256), fetch, now })
        : devAuthenticator;
    if (identities === undefined) {
        identities = config.auth.mode === "supabase" && config.auth.secretKey ? supabaseIdentityAdmin({ url: config.auth.url, secretKey: config.auth.secretKey, fetch }) : null;
    }
    database ??= config.databaseUrl || config.dataDir
        ? lazyDatabase(() => openDatabase({ url: config.databaseUrl, ca: config.databaseCaCert, dataDir: config.dataDir }))
        : memoryDatabase();
    const store = new Store(database, now, config.referrals, config.fileCleanup.deleteDelayMs);
    const storage = blobs ?? (config.dataDir ? new LocalBlobStore(path.join(config.dataDir, "files")) : new MemoryBlobStore());
    const cleanup = new BlobCleanup({ store, blobs: storage, now, log, settings: config.fileCleanup, also: () => appLink.sweep() });
    blobs = cleanup.track(storage);
    const db = database;
    providers ??= {
        known: Object.entries(adapters).map(([name, adapter]) => ({ name, protocol: adapter?.mode === "mock" ? "mock" : "custom", keyName: "", keyInSettings: true })),
        adaptersFor: () => adapters,
    };
    const providerSettings = new ProviderSettings({ database, secret: config.providerKeysSecret, now, log });
    const catalog = createCatalog(adapters, {
        chat, textModels, routes, models, log,
        disabled: async () => new Set((await db.query("SELECT id FROM disabled_models")).rows.map((r) => String(r.id))),
        portal: () => providerSettings.load(),
        adaptersFor: providers.adaptersFor,
    });
    const events = new JobEvents();
    const appLink: AppLink = new AppLink({ database, catalog, config, now, log });
    if (pushSender === undefined) pushSender = expoPushSender({ fetch, accessToken: config.expoAccessToken });
    if (webPush === undefined) webPush = config.webPush ? webPushSender(config.webPush, { fetch, now }) : null;
    const push = new PushService({ store, sender: pushSender, web: webPush, log });
    const deviceJobs = new DeviceRenderJobs({ store, events, now, log, wake: () => runner.wake() });
    const runner: JobRunner = new JobRunner({ moderator, store, catalog, blobs, events, config, now, renderer, fetch, log, push, devices: deviceJobs });
    const formats = new FormatService({ database, store, blobs, renderer, moderator, now, log });
    const recipes = new RecipeService(database, now);
    const jobs = new JobService({ store, catalog, blobs, events, config, now, renderer, moderator, wake: () => runner.wake(), devices: deviceJobs });
    const text = new TextService({ store, catalog, config, log, now });
    const shorts = new ShortService({ catalog, text, moderator });
    const stories = new StoryService({ store, catalog, text, moderator, jobs, push, log, formats });
    const shortBatches = new ShortBatchService({ store, catalog, jobs, startAttempts: config.shortClipStartAttempts, push, log });
    const billing = new BillingService({ store, payments, packs, config, now, log });
    const iap = new StoreBillingService({ store, config: storeBilling, packs, now, log });
    const storageBilling = new StorageBilling({ store, now, config, log });
    const assets = new AssetService({ moderator, store, blobs, cleanup, storage: storageBilling, fetchRemote, renderer, config, now, log, formats });
    const storyEdits = new StoryEdits({ stories, catalog });
    const brands = new BrandService({ database, store, blobs, assets, jobs, stories, moderator, renderer, now });
    const clipping = new ClippingService({ database, now });
    const productions = new ProductionService({ database, store, catalog, stories, edits: storyEdits, jobs, assets, formats, recipes, brands, devices: deviceJobs, push, now, log });
    const writer = new VideoWriter({ store, catalog, stories, productions, formats, recipes });
    const videos = new VideoService({ store, catalog, stories, edits: storyEdits, productions, brands, writer, measures: Boolean(renderer?.findCuts && renderer.stillSheet), covers: Boolean(renderer?.drawPicture && renderer.captions), photos: config.videoPhotos });
    runner.setBatchAdvancer(async () => {
        await Promise.all([stories.advanceBatches(), shortBatches.advanceBatches(), productions.advanceAll()]);
    });
    const deviceRenders = new DeviceRenderUploads({ store, blobs, cleanup, storage: storageBilling, renderer, moderator, openRemote });
    const social = new SocialPosting({ database, adapters: socialAdapters(config, fetch, now), secret: config.providerKeysSecret, now, log });
    const account = new AccountService({ store, cleanup, jobs, social, identities, log });
    const spend = new SpendMonitor({ database, now, settings: config.spendAlerts, log });
    return { writer, appLink, config, database, store, blobs, cleanup, storage: storageBilling, catalog, providers, providerSettings, mediaModeration: Boolean(moderator.checkMedia), events, jobs, runner, deviceJobs, spend, text, shorts, shortBatches, stories, storyEdits, productions, videos, formats, recipes, brands, clipping, billing, storeBilling: iap, assets, deviceRenders, renderer, account, social, push, auth, now };
}
