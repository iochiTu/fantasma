import { createMockAdapter, GatewayError, type ChatProvider, type FetchLike, type GenerationTask, type PollResult, type ProviderAdapter, type ProviderHandle } from "@fantasmai/model-gateway";
import type { CreditPack } from "@fantasmai/contracts";
import { createApp } from "../src/app.ts";
import type { PaymentProvider } from "../src/billing.ts";
import type { BlobStore } from "../src/blobs.ts";
import { testConfig, type ApiConfig } from "../src/config.ts";
import type { Moderator } from "../src/jobs.ts";
import { createServices } from "../src/services.ts";

export const quietLog = { info: () => undefined, error: () => undefined };

/** A provider whose behaviour each test scripts. Records every task it was given. */
export function fakeAdapter(
    provider: string,
    kinds: ("image" | "video")[],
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

export function setup({ config, adapters, fetch, chat, moderator, payments, packs, blobs }: {
    config?: Partial<ApiConfig>;
    adapters?: (now: () => number) => Partial<Record<string, ProviderAdapter>>;
    fetch?: FetchLike;
    /** Text providers by name; the default text models use "openrouter". */
    chat?: Partial<Record<string, ChatProvider>>;
    moderator?: Moderator;
    payments?: PaymentProvider | null;
    packs?: CreditPack[];
    blobs?: BlobStore;
} = {}) {
    let clock = Date.parse("2026-12-04T10:00:00Z");
    const now = () => clock;
    const services = createServices({
        config: testConfig(config),
        adapters: adapters ? adapters(now) : { bfl: createMockAdapter({ provider: "bfl", delayMs: 1000, now }) },
        chat,
        moderator,
        payments,
        packs,
        blobs,
        now,
        fetch,
        log: quietLog,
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
    };
    return { services, app, call, post, advance, now };
}
