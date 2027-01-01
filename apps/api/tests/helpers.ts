import { after } from "node:test";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { createMockAdapter, GatewayError, type ChatProvider, type FetchLike, type GenerationTask, type PollResult, type ProviderAdapter, type ProviderHandle } from "@fantasmai/model-gateway";
import type { CreditPack } from "@fantasmai/contracts";
import { createApp } from "../src/app.ts";
import type { IdentityAdmin } from "../src/auth.ts";
import type { PaymentProvider } from "../src/billing.ts";
import type { StoreBillingConfig } from "../src/iap.ts";
import type { BlobStore } from "../src/blobs.ts";
import type { MediaModel, ProviderSetup } from "../src/catalog.ts";
import { testConfig, type ApiConfig } from "../src/config.ts";
import type { WebPushSender } from "../src/web-push.ts";
import { lazyDatabase, memoryDatabase, migrate, postgresDatabase, type Database } from "../src/db.ts";
import type { Moderator } from "../src/jobs.ts";
import type { PushSender } from "../src/push.ts";
import type { RemoteFetcher, RemoteOpener } from "../src/remote.ts";
import type { Renderer } from "../src/render.ts";
import { createServices } from "../src/services.ts";

export const quietLog = { info: () => undefined, error: () => undefined };

/**
 * A fresh, migrated database for one test, closed when the test file ends. In-memory PGlite by default;
 * with TEST_DATABASE_URL, a throwaway schema on that Postgres server (dropped afterwards), so the same
 * tests run against real Postgres with real concurrent connections.
 */
export function testDatabase(): Database {
    const url = process.env.TEST_DATABASE_URL;
    const database = url ? postgresSchema(url) : memoryDatabase();
    after(() => database.close());
    return database;
}

function postgresSchema(url: string): Database {
    const schema = `test_${randomUUID().replaceAll("-", "")}`;
    const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}`, max: 5 });
    const database = lazyDatabase(async () => {
        await pool.query(`CREATE SCHEMA ${schema}`);
        const db = postgresDatabase(pool);
        await migrate(db);
        return db;
    });
    return {
        ...database,
        async close() {
            await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => undefined);
            await pool.end();
        },
    };
}

/** A provider whose behaviour each test scripts. Records every task it was given. */
export function fakeAdapter(
    provider: string,
    kinds: ("image" | "video" | "audio")[],
    script: { submit?: (task: GenerationTask, n: number) => ProviderHandle | Promise<ProviderHandle>; poll?: (handle: ProviderHandle) => PollResult | Promise<PollResult> } = {},
): ProviderAdapter & { tasks: GenerationTask[] } {
    const tasks: GenerationTask[] = [];
    return {
        provider,
        mode: "live",
        kinds,
        maxConcurrent: 10,
        pollIntervalMs: 1000,
        tasks,
        async submit(task) {
            tasks.push(task);
            return script.submit ? script.submit(task, tasks.length - 1) : { n: String(tasks.length - 1) };
        },
        async poll(handle) {
            return script.poll ? script.poll(handle) : { state: "pending" };
        },
    };
}

export { GatewayError };

export type Setup = ReturnType<typeof setup>;

export function setup({ config, adapters, providers, models, fetch, chat, moderator, payments, packs, storeBilling, blobs, fetchRemote, openRemote, renderer, identities, pushSender, webPush }: {
    config?: Partial<ApiConfig>;
    adapters?: (now: () => number) => Partial<Record<string, ProviderAdapter>>;
    /** The providers settings define and how keys saved in the admin portal set them up (providerSetupFromEnv). */
    providers?: ProviderSetup;
    /** Media models from settings (CATALOG_MODELS). */
    models?: MediaModel[];
    fetch?: FetchLike;
    /** Text providers by name; the default text models use "openrouter". */
    chat?: Partial<Record<string, ChatProvider>>;
    moderator?: Moderator;
    payments?: PaymentProvider | null;
    packs?: CreditPack[];
    /** In-app purchases (RevenueCat or the mock); off by default. */
    storeBilling?: StoreBillingConfig | null;
    blobs?: BlobStore;
    /** Stands in for downloading images agents give by URL. */
    fetchRemote?: RemoteFetcher;
    /** Stands in for streaming videos agents give by URL. */
    openRemote?: RemoteOpener;
    /** Joins clips for renders; none by default (renders are refused). */
    renderer?: Renderer;
    /** Deletes sign-ins when accounts are deleted; none by default. */
    identities?: IdentityAdmin;
    /** Sends push notifications; none by default. */
    pushSender?: PushSender;
    webPush?: WebPushSender;
} = {}) {
    let clock = Date.parse("2026-12-04T10:00:00Z");
    const now = () => clock;
    const services = createServices({
        config: testConfig(config),
        database: testDatabase(),
        adapters: adapters ? adapters(now) : { bfl: createMockAdapter({ provider: "bfl", delayMs: 1000, now }) },
        providers,
        models,
        chat,
        moderator,
        payments,
        packs,
        storeBilling,
        blobs,
        now,
        fetch,
        log: quietLog,
        fetchRemote,
        openRemote,
        renderer,
        identities: identities ?? null,
        pushSender: pushSender ?? null,
        webPush: webPush ?? null,
    });
    const app = createApp(services);
    const call = (path: string, init: RequestInit & { user?: string } = {}) => {
        const { user = "alice01", headers, ...rest } = init;
        return app.request(path, { ...rest, headers: { Authorization: `Bearer dev_${user}`, "Content-Type": "application/json", ...headers } });
    };
    const post = (path: string, body: unknown, user?: string) => call(path, { method: "POST", body: JSON.stringify(body), user });
    /** Moves the clock forward, then lets the job runner do everything that's due. */
    const advance = async (ms = 0) => {
        clock += ms;
        await services.runner.tick();
        await services.push.idle();
    };
    return { services, app, call, post, advance, now };
}
