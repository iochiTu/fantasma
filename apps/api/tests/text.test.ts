import { test } from "node:test";
import assert from "node:assert/strict";
import { apiErrorSchema, creditsResponseSchema } from "@fantasmai/contracts";
import { createMockChatProvider, type ChatProvider, type ChatRequest } from "@fantasmai/model-gateway";
import { textModelsFromEnv } from "../src/catalog.ts";
import { ApiError } from "../src/errors.ts";
import { createChatModerator } from "../src/moderation.ts";
import { estimatePromptTokens } from "../src/text.ts";
import { GatewayError, quietLog, setup } from "./helpers.ts";

/** A text provider that answers from a script and records every request. */
function fakeChat(reply: { text?: string; usage?: { prompt_tokens: number; completion_tokens: number }; error?: GatewayError; failAfter?: number } = {}) {
    const requests: ChatRequest[] = [];
    const { text = "Hello there", usage = { prompt_tokens: 1_000, completion_tokens: 200 } } = reply;
    const provider: ChatProvider & { requests: ChatRequest[] } = {
        provider: "openrouter",
        mode: "live",
        requests,
        async complete(request) {
            requests.push(request);
            if (reply.error) throw reply.error;
            return { id: "gen-1", object: "chat.completion", model: request.model, choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }], usage };
        },
        async *stream(request) {
            requests.push(request);
            if (reply.error && reply.failAfter === undefined) throw reply.error;
            const words = text.split(" ");
            for (const [index, word] of words.entries()) {
                if (reply.error && index === reply.failAfter) throw reply.error;
                yield { id: "gen-1", object: "chat.completion.chunk", model: request.model, choices: [{ index: 0, delta: { content: index ? ` ${word}` : word }, finish_reason: null }] };
            }
            yield { id: "gen-1", object: "chat.completion.chunk", model: request.model, choices: [], usage };
        },
    };
    return provider;
}

const credits = async (s: ReturnType<typeof setup>, user = "alice01") => creditsResponseSchema.parse(await (await s.call("/v1/credits", { user })).json()).credits;
const chat = (s: ReturnType<typeof setup>, body: Record<string, unknown>, user?: string) =>
    s.post("/v1/chat/completions", { model: "text-quality", messages: [{ role: "user", content: "Say hello" }], ...body }, user);

/** The data: payloads of a server-sent event stream. */
async function events(response: Response) {
    return (await response.text()).split("\n\n").map((event) => event.replace(/^data: ?/, "")).filter(Boolean);
}

test("text models are listed once a provider can run them", async () => {
    const off = setup();
    const offModels = (await (await off.call("/v1/models")).json()).models as { id: string; enabled: boolean; pricing: { unit: string } }[];
    assert.deepEqual(offModels.filter((model) => model.pricing.unit === "token").map((model) => [model.id, model.enabled]), [["text-fast", false], ["text-quality", false]]);
    const on = setup({ chat: { openrouter: fakeChat() } });
    const onModels = (await (await on.call("/v1/models")).json()).models as { id: string; enabled: boolean; provider: string }[];
    assert.ok(onModels.find((model) => model.id === "text-fast")?.enabled);
    assert.ok(!JSON.stringify(onModels).includes("claude"), "clients never see the provider's model id");
});

test("a completion uses the provider's model, keeps ours in the reply and charges the tokens used", async () => {
    const provider = fakeChat({ usage: { prompt_tokens: 10_000, completion_tokens: 2_000 } });
    const s = setup({ chat: { openrouter: provider } });
    const response = await chat(s, { max_tokens: 999_999, temperature: 0.2, tools: [{ type: "function", function: { name: "noop", parameters: { type: "object" } } }] });
    assert.equal(response.status, 200, await response.clone().text());
    const body = await response.json();
    assert.equal(body.model, "text-quality");
    assert.equal(body.choices[0].message.content, "Hello there");
    const sent = provider.requests[0];
    assert.equal(sent.model, "anthropic/claude-sonnet-5.5");
    assert.equal(sent.max_tokens, 16_000, "capped at the model's limit");
    assert.equal(sent.temperature, 0.2, "other fields pass through");
    assert.equal((sent.tools as unknown[]).length, 1);
    assert.match(String(sent.user), /^u_/, "an opaque user id, never an email");
    // 10k prompt tokens at 300/M + 2k completion tokens at 1500/M = 3 + 3.
    assert.deepEqual(await credits(s), { balance: 94, held: 0, available: 94 });
});

test("streaming relays chunks as server-sent events and charges when it ends", async () => {
    const s = setup({ chat: { openrouter: fakeChat({ text: "one two three", usage: { prompt_tokens: 100, completion_tokens: 3 } }) } });
    const response = await chat(s, { model: "text-fast", stream: true });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
    const data = await events(response);
    assert.equal(data.at(-1), "[DONE]");
    const chunks = data.slice(0, -1).map((item) => JSON.parse(item));
    assert.ok(chunks.every((chunk) => chunk.model === "text-fast"));
    assert.equal(chunks.map((chunk) => chunk.choices[0]?.delta?.content ?? "").join(""), "one two three");
    assert.deepEqual(await credits(s), { balance: 99, held: 0, available: 99 }, "a tiny request still costs one credit");
});

test("a request needs credits for its longest possible reply, and holds them while it runs", async () => {
    let release!: () => void;
    let reached!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const atProvider = new Promise<void>((resolve) => { reached = resolve; });
    const slow = fakeChat();
    const original = slow.complete;
    slow.complete = async (request, options) => { reached(); await gate; return original(request, options); };
    const s = setup({ chat: { openrouter: slow } });
    // 16,000 output tokens at 1500/M hold 24 credits (plus the prompt), out of 100.
    const running = chat(s, {});
    await atProvider;
    const during = await credits(s);
    assert.equal(during.held, 25);
    release();
    assert.equal((await running).status, 200);
    assert.equal((await credits(s)).held, 0);

    const poor = setup({ chat: { openrouter: fakeChat() }, config: { signupCredits: 10 } });
    const refused = await chat(poor, {});
    assert.equal(refused.status, 402);
    assert.equal(apiErrorSchema.parse(await refused.json()).error.code, "INSUFFICIENT_CREDITS");
    assert.equal((await chat(poor, { max_tokens: 2_000 })).status, 200, "asking for a shorter reply fits");
});

test("provider failures: before the stream a JSON error and no charge, during it an error event and the tokens used", async () => {
    const down = setup({ chat: { openrouter: fakeChat({ error: new GatewayError("PROVIDER_FAILED", "upstream 500") }) } });
    const failed = await chat(down, { stream: true });
    assert.equal(failed.status, 502);
    assert.equal(apiErrorSchema.parse(await failed.json()).error.code, "PROVIDER_FAILED");
    assert.deepEqual(await credits(down), { balance: 100, held: 0, available: 100 });

    const rejected = setup({ chat: { openrouter: fakeChat({ error: new GatewayError("INVALID_INPUT", "bad tool schema") }) } });
    assert.equal((await chat(rejected, {})).status, 422);

    const midway = setup({ chat: { openrouter: fakeChat({ text: "one two three four", error: new GatewayError("PROVIDER_FAILED", "lost"), failAfter: 2 }) } });
    const data = await events(await chat(midway, { stream: true }));
    assert.equal(apiErrorSchema.parse(JSON.parse(data.at(-1)!)).error.code, "PROVIDER_FAILED");
    assert.equal((await credits(midway)).balance, 99, "what was generated before the failure is charged (estimated)");
});

test("a request that outlives its hold is still charged after the user makes another one", async () => {
    let release!: () => void;
    let reached!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const atProvider = new Promise<void>((resolve) => { reached = resolve; });
    const provider = fakeChat({ usage: { prompt_tokens: 10_000, completion_tokens: 2_000 } });
    const original = provider.complete;
    let calls = 0;
    provider.complete = async (request, options) => {
        if (calls++ === 0) { reached(); await gate; }
        return original(request, options);
    };
    const s = setup({ chat: { openrouter: provider } });
    const slow = chat(s, {});
    await atProvider;
    await s.advance(16 * 60_000);
    assert.equal((await credits(s)).held, 0, "it no longer holds credits");
    assert.equal((await chat(s, {})).status, 200);
    assert.equal((await credits(s)).balance, 94);
    release();
    assert.equal((await slow).status, 200);
    assert.equal((await credits(s)).balance, 88, "both are charged");
    assert.equal(Number((await s.services.database.query("SELECT COUNT(*) AS n FROM text_requests")).rows[0].n), 2, "and both are in the usage log");
});

test("the hold counts everything a request sends, not only what isn't called an image", () => {
    const long = "x".repeat(300_000);
    const holdFor = (body: Record<string, unknown>) => estimatePromptTokens({ messages: [{ role: "user", content: "hi" }], ...body }).hold;
    const user = (content: unknown) => ({ messages: [{ role: "user", content }] });
    assert.ok(holdFor(user([{ type: "image_url", image_url: { url: `data:image/png;base64,${long}` } }])) < 2_000, "an image counts flat, whatever its size");
    assert.ok(holdFor(user([{ type: "file", file: { file_data: `data:image/png;base64,${long}` } }])) < 2_000, "also when it is sent as a file");
    assert.ok(holdFor(user(`data: ${long}`)) >= 100_000, "text that starts like a data link is text");
    assert.ok(holdFor(user([{ type: "text", text: `data:${long}` }])) >= 100_000);
    assert.ok(holdFor(user([{ type: "file", file: { file_data: `data:application/pdf;base64,${long}` } }])) >= 100_000, "a document counts by its size");
    assert.ok(holdFor({ response_format: { type: "json_schema", json_schema: { name: "a", schema: { description: long } } } }) >= 100_000);
    assert.ok(holdFor({ tools: [{ type: "function", function: { name: "a", parameters: { type: "image_url", description: long } } }] }) >= 100_000);
    // Without the provider's count, a file is charged like an image, as before: its size says little about its tokens.
    assert.ok(estimatePromptTokens(user([{ type: "file", file: { file_data: `data:application/pdf;base64,${long}` } }])).charge < 2_000);
});

test("unknown or non-text models are refused", async () => {
    const s = setup({ chat: { openrouter: fakeChat() } });
    assert.equal((await chat(s, { model: "flux-2-pro" })).status, 503);
    assert.equal((await chat(s, { model: "gpt-nope" })).status, 503);
    assert.equal((await chat(s, { messages: [] })).status, 422);
});

test("prompt moderation runs before credits are held and fails open", async () => {
    const verdicts: string[] = [];
    const judge = fakeChat();
    judge.complete = async (request) => {
        const prompt = JSON.stringify(request.messages.at(-1));
        verdicts.push(prompt);
        if (prompt.includes("down")) throw new GatewayError("PROVIDER_FAILED", "timeout");
        return { choices: [{ index: 0, message: { content: prompt.includes("gore") ? "BLOCK graphic gore" : "ALLOW" } }] };
    };
    const s = setup({ moderator: createChatModerator({ provider: judge, model: "anthropic/claude-haiku-5.5", log: quietLog }) });
    const blocked = await s.post("/v1/generations", { kind: "image", modelId: "flux-2-pro", prompt: "explicit gore scene" });
    assert.equal(blocked.status, 422);
    assert.equal(apiErrorSchema.parse(await blocked.json()).error.code, "MODERATION_BLOCKED");
    assert.deepEqual(await credits(s), { balance: 100, held: 0, available: 100 });
    assert.equal((await s.post("/v1/generations", { kind: "image", modelId: "flux-2-pro", prompt: "a lighthouse at dawn" })).status, 202);
    assert.equal((await s.post("/v1/generations", { kind: "image", modelId: "flux-2-pro", prompt: "moderation is down" })).status, 202);
    assert.equal(verdicts.length, 3);
    assert.match(verdicts[1], /<prompt>\\na lighthouse at dawn\\n<\/prompt>/, "the prompt is wrapped as data, not instructions");
});

test("a render's stills go to media moderation in one request, and one blocked still blocks the video", async () => {
    const judge = fakeChat({ text: "ALLOW" });
    const moderator = createChatModerator({ provider: judge, model: "google/gemini-flash", log: quietLog });
    await moderator.checkFrames!("u_1", [new Uint8Array([1]), new Uint8Array([2]), new Uint8Array([3])]);
    assert.equal(judge.requests.length, 1);
    const parts = judge.requests[0]!.messages.at(-1)!.content as { type: string; text?: string; image_url?: { url: string } }[];
    assert.deepEqual(parts.map((part) => part.type), ["text", "image_url", "image_url", "image_url"]);
    assert.match(parts[0]!.text!, /3 stills, taken in order across one video/);
    assert.equal(parts[1]!.image_url!.url, "data:image/jpeg;base64,AQ==");

    const strict = createChatModerator({ provider: fakeChat({ text: "BLOCK graphic gore" }), model: "google/gemini-flash", log: quietLog });
    await assert.rejects(strict.checkFrames!("u_1", [new Uint8Array([1])]), (error: unknown) => error instanceof ApiError && error.code === "MODERATION_BLOCKED");
});

test("text tiers are configured as provider:model with a price", () => {
    const defaults = textModelsFromEnv({});
    assert.deepEqual(defaults["text-fast"], { provider: "openrouter", providerModel: "anthropic/claude-haiku-5.5", inputPer1M: 15, outputPer1M: 75 });
    const custom = textModelsFromEnv({ TEXT_QUALITY_MODEL: "compatible:deepseek-chat", TEXT_QUALITY_CREDITS: "5,20" });
    assert.deepEqual(custom["text-quality"], { provider: "compatible", providerModel: "deepseek-chat", inputPer1M: 5, outputPer1M: 20 });
    assert.throws(() => textModelsFromEnv({ TEXT_FAST_MODEL: "openai:gpt-5.6-luna" }), /TEXT_FAST_CREDITS/);
    assert.throws(() => textModelsFromEnv({ TEXT_FAST_MODEL: "gpt" }), /provider:model|openrouter:/);
    assert.deepEqual(textModelsFromEnv({ TEXT_FAST_MODEL: "openrouter:anthropic/claude-haiku-5.5" })["text-fast"].inputPer1M, 15, "the default model keeps its price");
});

test("the development mock answers in the OpenAI format", async () => {
    const s = setup({ chat: { openrouter: createMockChatProvider({ delayMs: 0 }) } });
    const body = await (await chat(s, { model: "text-fast", messages: [{ role: "user", content: [{ type: "text", text: "a red fox" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] }] })).json();
    assert.equal(body.choices[0].message.content, "Mock reply: a red fox");
});

test("chat allowlist strips side-channel provider fields and rejects hosted tools", async () => {
    const provider = fakeChat();
    const s = setup({ chat: { openrouter: provider } });
    const res = await chat(s, { plugins: [{ id: "web" }], modalities: ["image", "text"], usage: { include: false }, temperature: 0.5 });
    assert.equal(res.status, 200);
    const sent = provider.requests[0];
    assert.equal(sent.plugins, undefined);
    assert.equal(sent.modalities, undefined);
    assert.equal(sent.usage, undefined);
    assert.equal(sent.temperature, 0.5);
    const hostedTool = await chat(s, { tools: [{ type: "web_search_preview" }] });
    assert.equal(hostedTool.status, 422);
});

test("zero-credit accounts are rejected before prompt moderation runs", async () => {
    let checks = 0;
    const s = setup({ config: { signupCredits: 0 }, moderator: { checkPrompt: async () => { checks++; return { allowed: true }; } } });
    const res = await s.post("/v1/generations", { kind: "image", modelId: "flux-2-pro", prompt: "spam moderation" });
    assert.equal(res.status, 402);
    assert.equal(checks, 0, "moderation LLM must not run when the account cannot afford the job");
});
