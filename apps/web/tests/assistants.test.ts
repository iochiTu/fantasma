import assert from "node:assert/strict";
import { test } from "node:test";
import { chatAssistant, claudeConnectorLink, type ApiKey, type VideoSummary } from "@fantasmai/contracts";
import { answerTo, assistantsOf, chatOf, limitFrom, limitOf, noted, progressOf, standingOf, usableAssistants, type Slip } from "../src/cloud/assistants/state.ts";

const NOW = Date.parse("2026-12-31T12:00:00Z");
const key = (id: string, more: Partial<ApiKey> = {}): ApiKey => ({ id, name: "Claude", hint: "", kind: "app", creditLimit: 100, creditsUsed: 0, createdAt: "2026-12-31T10:00:00.000Z", ...more } as ApiKey);
const used = "2026-12-31T11:55:00.000Z";

test("Claude's form opens with our name and address, and nothing else", () => {
    const link = new URL(claudeConnectorLink("https://api.example.com/mcp"));
    assert.equal(link.origin + link.pathname, "https://claude.ai/customize/connectors");
    assert.deepEqual(Object.fromEntries(link.searchParams), { modal: "add-custom-connector", connectorName: "Fantasmai", connectorUrl: "https://api.example.com/mcp" });
    assert.match(link.search, /connectorUrl=https%3A%2F%2Fapi\.example\.com%2Fmcp/);
});

test("a chat is known by its name, and what lives in a terminal has none to open", () => {
    assert.deepEqual(["Claude", "claude.ai", "ChatGPT", "OpenAI", "Gemini", "Grok", "Claude Desktop"].map(chatAssistant), ["claude", "claude", "chatgpt", "chatgpt", "gemini", "grok", "claude"]);
    for (const name of ["Claude Code", "Claude Code (fantasmai)", "Gemini CLI", "Grok Build", "Codex", "Cursor", "", "Declaude"]) assert.equal(chatOf(name), undefined, name);
    assert.equal(chatOf("Claude"), "https://claude.ai/new");
});

test("connected is said only after its first request", () => {
    assert.deepEqual([standingOf(key("a"), NOW), standingOf(key("a", { lastUsedAt: used }), NOW), standingOf(key("a", { lastUsedAt: used, expiresAt: used }), NOW)], ["allowed", "connected", "expired"]);
    const keys = [key("allowed", { name: "Grok" }), key("old", { lastUsedAt: "2026-12-01T00:00:00.000Z" }), key("new", { lastUsedAt: used }), key("bare", { kind: "key", name: "Script" }), key("cursor", { kind: "key", name: "Cursor", lastUsedAt: "2026-12-30T00:00:00.000Z" })];
    assert.deepEqual(assistantsOf(keys).map(({ id }) => id), ["new", "allowed", "cursor", "old"], "a key nobody used is not an assistant");
    assert.deepEqual(usableAssistants(keys, NOW).map(({ id }) => id), ["new", "cursor"], "one of each name");
});

test("the page moves on by itself: allowed, then the first hello", () => {
    const other = key("chatgpt", { name: "ChatGPT", lastUsedAt: used }), before = noted([other]);
    assert.equal(progressOf([other], before, "claude"), undefined);
    assert.equal(progressOf([other], before, "chatgpt"), undefined, "connected long ago isn't news");
    assert.equal(progressOf([other, key("c")], before, "claude")?.standing, "allowed");
    assert.equal(progressOf([other, key("c", { lastUsedAt: used })], before, "claude")?.standing, "connected");
    assert.equal(progressOf([key("chatgpt", { name: "ChatGPT", lastUsedAt: "2026-12-31T11:59:00.000Z" })], before, "chatgpt")?.standing, "connected", "connected again");
    // Anything else: a key says hello when something uses it, and waits in its form until then.
    const codex = key("k", { kind: "key", name: "Codex" });
    assert.equal(progressOf([other, codex], before, "other"), undefined);
    assert.equal(progressOf([other, { ...codex, lastUsedAt: used }], before, "other")?.key.id, "k");
    assert.equal(progressOf([{ ...other, lastUsedAt: "2026-12-31T11:59:00.000Z" }], before, "other"), undefined, "a chat used meanwhile isn't what is being connected");
});

test("a new assistant starts at 100 credits, and one that is there keeps its limit", () => {
    assert.deepEqual([undefined, null, 100, 500, 60].map((limit) => limitOf(limitFrom(limit))), [100, null, 100, 500, 60]);
    for (const other of ["", "0", "-3", "1.5", "99999999"]) assert.equal(limitOf({ choice: "other", other }), undefined, other);
});

test("the slip goes when that assistant's plan is there", () => {
    const slip = { name: "Claude", at: "2026-12-31T12:00:00.000Z" } as Slip;
    const video = (askedIn: string | undefined, createdAt: string) => ({ askedIn, createdAt, id: `${askedIn}` }) as VideoSummary;
    assert.equal(answerTo(slip, [video("Claude", "2026-12-31T11:00:00.000Z"), video("ChatGPT", "2026-12-31T12:05:00.000Z"), video(undefined, "2026-12-31T12:05:00.000Z")]), undefined);
    assert.ok(answerTo(slip, [video("Claude", "2026-12-31T12:03:00.000Z")]));
    assert.ok(answerTo({ ...slip, name: "" }, [video("Grok", "2026-12-31T12:03:00.000Z")]));
});
