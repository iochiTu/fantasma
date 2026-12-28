import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createdApiKeySchema, meResponseSchema } from "@fantasmai/contracts";
import { createMockAdapter, createMockChatProvider, type GenerationTask } from "@fantasmai/model-gateway";
import type { Renderer } from "../src/render.ts";
import { setup, type Setup } from "./helpers.ts";

/** An assistant connected to a server whose models answer in a moment (productions.test.ts, brand.test.ts). */

export type Video = {
    video: { id: string; storyId: string; status: string; step?: string; version: string; lengthSec: number; made?: Record<string, string>; file?: { id: string; url: string }; onUsersComputer?: boolean; errorCode?: string; spentCredits: number; maxCredits?: number };
    script?: { shot: number; shows: string; as: string; voiceover?: string; dialogue?: string; pictureAssetId?: string; videoAssetId?: string }[];
    price?: { total: number; sheets?: number; pictures?: number; voices?: number; clips?: number; joining?: number; script?: number };
    versions?: { version: string; clips: number; credits: number }[]; balance?: number; warnings?: string[]; next: string; joinOnComputer?: { ownShots: unknown[] };
};
export type Refusal = { error: { code: string; fields?: Record<string, string[]> }; hint?: string };

/** Everything made in a moment. `on` sees each picture, clip and voice asked for, and may refuse it. */
export function provider(on: (task: GenerationTask, n: number) => void = () => undefined) {
    const tasks: GenerationTask[] = [];
    return {
        tasks,
        adapters: (now: () => number) => Object.fromEntries((["bfl", "minimax", "minimax-speech"] as const).map((name) => {
            const mock = createMockAdapter({ provider: name, kinds: name === "bfl" ? ["image"] : name === "minimax" ? ["video"] : ["audio"], delayMs: 1000, now });
            return [name, { ...mock, submit: async (task: GenerationTask) => { tasks.push(task); on(task, tasks.length - 1); return mock.submit(task); } }];
        })),
    };
}
export const prompts = (tasks: GenerationTask[]) => tasks.map((task) => ("prompt" in task ? task.prompt : "text" in task ? String(task.text) : ""));

export const renderer: Renderer = {
    // Clips are as long as a short one is; the mock's own file lasts 2 seconds.
    measure: async (_bytes, contentType) => contentType.startsWith("video/") ? { durationSec: 4, width: 720, height: 1280, hasVideo: true, hasAudio: false } : null,
    maxConcurrent: 1, captions: true, render: async () => ({ bytes: new Uint8Array([7, 7]), width: 720, height: 1280, durationSec: 17 }),
    sampleFrames: async (_bytes, _type, times) => times.map((time) => new Uint8Array([Math.round(time)])),
};

export async function connect(s: Pick<Setup, "app">, secret: string) {
    const client = new Client({ name: "test-agent", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL("http://api.test/mcp"), { fetch: async (url, init) => s.app.request(String(url), init), requestInit: { headers: { Authorization: `Bearer ${secret}` } } }));
    return client;
}

export async function agent(options: Partial<NonNullable<Parameters<typeof setup>[0]>> = {}, { credits = 2000, key: body = {} }: { credits?: number; key?: Record<string, unknown> } = {}) {
    const media = provider();
    const s = setup({ chat: { openrouter: createMockChatProvider({ provider: "openrouter" }) }, renderer, adapters: media.adapters, ...options });
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    const signup = (await s.services.store.balance(me.user.id)).available;
    if (credits !== signup) await s.services.store.grantCredits(me.user.id, credits - signup, "adjustment");
    const { secret, key } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "Claude", ...body })).json());
    const client = await connect(s, secret);
    const raw = async (name: string, args: Record<string, unknown> = {}) => await client.callTool({ name, arguments: args }) as unknown as { structuredContent?: unknown; isError?: boolean; content: { text?: string }[] };
    const call = async <T = Video>(name: string, args: Record<string, unknown> = {}) => {
        const result = await raw(name, args);
        assert.ok(!result.isError, `${name}: ${result.content[0]?.text}`);
        return result.structuredContent as T;
    };
    const refused = async (name: string, args: Record<string, unknown>) => {
        const result = await raw(name, args);
        assert.ok(result.isError, `${name} should be refused`);
        return JSON.parse(result.content[0]!.text!) as Refusal;
    };
    /** Lets the server work until the video needs nothing more from it, as when nobody is asking. */
    const settle = async (id: string, passes = 60) => {
        for (let pass = 0; pass < passes; pass++) {
            await s.advance(3000);
            const row = await s.services.productions.get(me.user.id, id);
            if (row.status !== "running") break;
        }
        return call("get_video", { id, script: true });
    };
    const spent = async () => credits - (await s.services.store.balance(me.user.id)).balance;
    return { s, client, me, key, call, refused, settle, spent, media };
}

export const shot = (shows: string, voiceover?: string, more: Record<string, unknown> = {}) => ({ description: shows, voiceover, ...more });
export const short = {
    brief: "Why the sea is salty", targetSec: 20,
    script: { title: "Salt", scenes: [{ shots: [
        shot("Waves on black rocks at dawn", "The sea holds enough salt to bury every city."),
        shot("Rain running down a mountain", "Rain washes it out of the rocks."),
        shot("A river from above", "Rivers carry it down, a little every day."),
        shot("The open sea at night", "The water leaves again. The salt stays."),
    ] }] },
};
