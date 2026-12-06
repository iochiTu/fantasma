import { test } from "node:test";
import assert from "node:assert/strict";
import { CHAT_PRESETS, GatewayError, chatText, chatUsage, createMockChatProvider, createOpenAICompatibleProvider, type FetchLike } from "../src/index.ts";

type Call = { url: string; headers: Record<string, string>; body: Record<string, unknown> };

function fetchReturning(response: () => Response) {
    const calls: Call[] = [];
    const fetch: FetchLike = async (input, init = {}) => {
        const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([key, value]) => [key.toLowerCase(), String(value)]));
        calls.push({ url: String(input), headers, body: JSON.parse(String(init.body)) });
        return response();
    };
    return { fetch, calls };
}

const sse = (events: unknown[]) => new Response(
    events.map((event) => typeof event === "string" ? `${event}\n\n` : `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n",
    { headers: { "Content-Type": "text/event-stream" } },
);

const chunk = (content: string) => ({ object: "chat.completion.chunk", choices: [{ index: 0, delta: { content }, finish_reason: null }] });

test("OpenRouter: posts Chat Completions with the key and asks for usage", async () => {
    const { fetch, calls } = fetchReturning(() => Response.json({
        id: "gen-1", object: "chat.completion", model: "anthropic/claude-haiku-5.5",
        choices: [{ index: 0, message: { role: "assistant", content: "Hello" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
    }));
    const provider = createOpenAICompatibleProvider({ provider: "openrouter", ...CHAT_PRESETS.openrouter, apiKey: "sk-or-test", fetch });
    const body = await provider.complete({ model: "anthropic/claude-haiku-5.5", messages: [{ role: "user", content: "Hi" }], max_tokens: 64 });
    assert.equal(calls[0].url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(calls[0].headers.authorization, "Bearer sk-or-test");
    assert.deepEqual(calls[0].body, { usage: { include: true }, model: "anthropic/claude-haiku-5.5", messages: [{ role: "user", content: "Hi" }], max_tokens: 64, stream: false });
    assert.equal(chatText(body), "Hello");
    assert.deepEqual(chatUsage(body), { promptTokens: 12, completionTokens: 3 });
});

test("streams chunks, skipping keep-alive comments, and ends with usage", async () => {
    const { fetch, calls } = fetchReturning(() => sse([
        ": OPENROUTER PROCESSING",
        chunk("Hel"),
        chunk("lo"),
        { object: "chat.completion.chunk", choices: [], usage: { prompt_tokens: 5, completion_tokens: 2 } },
    ]));
    const provider = createOpenAICompatibleProvider({ provider: "custom", baseUrl: "http://localhost:11434/v1/", apiKey: "x", fetch });
    const chunks = [];
    for await (const item of provider.stream({ model: "llama", messages: [{ role: "user", content: "Hi" }] })) chunks.push(item);
    assert.equal(calls[0].url, "http://localhost:11434/v1/chat/completions");
    assert.deepEqual(calls[0].body.stream_options, { include_usage: true });
    assert.equal(chunks.map(chatText).join(""), "Hello");
    assert.deepEqual(chatUsage(chunks.at(-1)!), { promptTokens: 5, completionTokens: 2 });
});

test("provider errors are normalized, in the status and inside the stream", async () => {
    const statusError = createOpenAICompatibleProvider({
        provider: "openai", ...CHAT_PRESETS.openai, apiKey: "x",
        fetch: fetchReturning(() => Response.json({ error: { message: "Rate limit reached" } }, { status: 429 })).fetch,
    });
    await assert.rejects(statusError.complete({ model: "m", messages: [] }), (error: GatewayError) => error.code === "RATE_LIMITED" && error.retryable);

    const midStream = createOpenAICompatibleProvider({
        provider: "openrouter", ...CHAT_PRESETS.openrouter, apiKey: "x",
        fetch: fetchReturning(() => sse([chunk("Hi"), { error: { code: 402, message: "Insufficient credits" } }])).fetch,
    });
    const seen: string[] = [];
    await assert.rejects(async () => { for await (const item of midStream.stream({ model: "m", messages: [] })) seen.push(chatText(item)); },
        (error: GatewayError) => error.code === "PROVIDER_BALANCE");
    assert.deepEqual(seen, ["Hi"]);

    const filtered = createOpenAICompatibleProvider({
        provider: "openai", ...CHAT_PRESETS.openai, apiKey: "x",
        fetch: fetchReturning(() => Response.json({ choices: [{ index: 0, message: { content: "" }, finish_reason: "content_filter" }] })).fetch,
    });
    await assert.rejects(filtered.complete({ model: "m", messages: [] }), (error: GatewayError) => error.code === "MODERATION_BLOCKED");
});

test("mock: echoes the last user message in chunks, with usage at the end", async () => {
    const provider = createMockChatProvider({ delayMs: 0 });
    const request = { model: "text-fast", messages: [{ role: "system", content: "Be brief." }, { role: "user", content: [{ type: "text", text: "a lighthouse" }] }] };
    assert.equal(chatText(await provider.complete(request)), "Mock reply: a lighthouse");
    const chunks = [];
    for await (const item of provider.stream(request)) chunks.push(item);
    assert.equal(chunks.map(chatText).join(""), "Mock reply: a lighthouse");
    assert.ok(chatUsage(chunks.at(-1)!)!.completionTokens > 0);
});
