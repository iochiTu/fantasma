import { test } from "node:test";
import assert from "node:assert/strict";
import { apiErrorSchema, meResponseSchema, shortDraftResponseSchema } from "@fantasmai/contracts";
import { createMockAdapter, createMockChatProvider, type ChatProvider, type ChatRequest } from "@fantasmai/model-gateway";
import { draftPrompt, mockDraft, parseDraft } from "../src/shorts.ts";
import { fakeAdapter, setup } from "./helpers.ts";

/** A text provider that answers every request with `reply`. */
function fakeChat(reply: string, usage = { prompt_tokens: 900, completion_tokens: 400 }): ChatProvider & { requests: ChatRequest[] } {
    const requests: ChatRequest[] = [];
    return {
        provider: "openrouter",
        mode: "live",
        requests,
        async complete(request) {
            requests.push(request);
            return { id: "gen-1", object: "chat.completion", model: request.model, choices: [{ index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" }], usage };
        },
        async *stream() { throw new Error("not used"); },
    };
}

const withVideo = (now: () => number) => ({ bfl: createMockAdapter({ provider: "bfl", now }), minimax: fakeAdapter("minimax", ["video"]) });

const draftJson = JSON.stringify({
    title: "El zorro y la luna",
    shots: [
        { prompt: "A red fox looks up at a huge full moon, slow push-in", caption: "Cada noche miraba la luna", durationSec: 5 },
        { prompt: "The fox climbs a snowy hill at night, tracking shot", caption: "Hasta que un día decidió subir", durationSec: 7.5 },
        { prompt: "The fox sits on the hilltop, the moon looks close enough to touch", caption: "", durationSec: 30 },
    ],
});

test("a short is drafted by the text model: shots snapped to the video model's lengths, tokens charged", async () => {
    const chat = fakeChat(`Here you go:\n\`\`\`json\n${draftJson}\n\`\`\``);
    const s = setup({ chat: { openrouter: chat }, adapters: withVideo });
    const res = await s.call("/v1/shorts/draft", { method: "POST", body: JSON.stringify({ idea: "a fox who wants to touch the moon", targetSec: 15, videoModelId: "minimax-h3" }), headers: { "Accept-Language": "es" } });
    assert.equal(res.status, 200, await res.clone().text());
    const { draft, credits } = shortDraftResponseSchema.parse(await res.json());
    assert.equal(draft.title, "El zorro y la luna");
    assert.deepEqual(draft.shots.map((shot) => shot.durationSec), [6, 8, 15], "4, 6, 8, 10 or 15 s only; a tie goes to the longer");
    assert.deepEqual(draft.shots.map((shot) => shot.caption), ["Cada noche miraba la luna", "Hasta que un día decidió subir", ""]);
    assert.ok(credits > 0);
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    assert.deepEqual(me.credits, { balance: 100 - credits, held: 0, available: 100 - credits });

    // The instructions asked for captions in the request's language and JSON back.
    const [request] = chat.requests;
    assert.match(String(request.messages[0].content), /caption: in Spanish/);
    assert.deepEqual(request.response_format, { type: "json_object" });
    assert.equal(request.messages[1].content, "a fox who wants to touch the moon");
});

test("a reply that isn't a usable shot list fails, and the idea and the draft are moderated", async () => {
    const prose = setup({ chat: { openrouter: fakeChat("Sure! Shot one: a fox…") } });
    const failed = apiErrorSchema.parse(await (await prose.post("/v1/shorts/draft", { idea: "a fox" })).json());
    assert.equal(failed.error.code, "PROVIDER_FAILED");

    const moderator = { checkPrompt: async (text: string) => ({ allowed: !text.includes("forbidden") }) };
    const blockedIdea = setup({ chat: { openrouter: fakeChat(draftJson) }, moderator });
    assert.equal(apiErrorSchema.parse(await (await blockedIdea.post("/v1/shorts/draft", { idea: "something forbidden" })).json()).error.code, "MODERATION_BLOCKED");
    const blockedDraft = setup({ chat: { openrouter: fakeChat(draftJson.replace("slow push-in", "forbidden")) }, moderator });
    assert.equal(apiErrorSchema.parse(await (await blockedDraft.post("/v1/shorts/draft", { idea: "a fox" })).json()).error.code, "MODERATION_BLOCKED");

    const unknownModel = setup({ chat: { openrouter: fakeChat(draftJson) } });
    assert.deepEqual(apiErrorSchema.parse(await (await unknownModel.post("/v1/shorts/draft", { idea: "a fox", videoModelId: "nope" })).json()).error.fields, { videoModelId: ["not_found"] });
});

test("without a text provider, development gets a free draft made from the idea", async () => {
    const s = setup({ chat: { openrouter: createMockChatProvider({ provider: "openrouter" }) } });
    const { draft, credits } = shortDraftResponseSchema.parse(await (await s.post("/v1/shorts/draft", { idea: "a fox on the moon", targetSec: 30 })).json());
    assert.equal(credits, 0);
    assert.equal(draft.shots.length, 5);
    assert.ok(draft.shots.every((shot) => shot.prompt.endsWith("a fox on the moon") && shot.durationSec === 6));
});

test("draft replies are tidied: extra shots dropped, long captions cut, too few shots refused", () => {
    const shot = (n: number) => ({ prompt: `shot ${n}`, caption: "x".repeat(120), durationSec: 6 });
    const many = parseDraft(JSON.stringify({ title: "t", shots: Array.from({ length: 11 }, (_, n) => shot(n)) }), [4, 6]);
    assert.equal(many?.shots.length, 8);
    assert.equal(many?.shots[0].caption.length, 90);
    assert.equal(parseDraft(JSON.stringify({ shots: [shot(1), shot(2)] }), [6]), null);
    assert.equal(parseDraft("no json here", [6]), null);
    assert.equal(mockDraft({ idea: "x", targetSec: 60, aspectRatio: "9:16" }, [4, 6, 8, 10, 15]).shots.length, 8);
    assert.match(draftPrompt({ idea: "x", targetSec: 45, aspectRatio: "9:16", contentLocale: "zh-CN" }, [5, 10]), /one of 5, 10\..*45/s);
});
