import { test } from "node:test";
import assert from "node:assert/strict";
import { apiErrorSchema, generationJobListSchema, generationJobResponseSchema, meResponseSchema, shortBatchResponseSchema, shortDraftResponseSchema } from "@fantasmai/contracts";
import { createMockAdapter, createMockChatProvider, type ChatProvider, type ChatRequest, type PollResult } from "@fantasmai/model-gateway";
import type { PushMessage, PushSender } from "../src/push.ts";
import { draftPrompt, mockDraft, parseDraft } from "../src/shorts.ts";
import { fakeAdapter, setup, type Setup } from "./helpers.ts";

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

// ── Clip batches ────────────────────────────────────────────────────────────

/** A video provider whose clips finish once `state.done` is set, and a push sender that records what it sent. */
function batchSetup(state: { done: boolean }, extra: Parameters<typeof setup>[0] = {}) {
    const sent: PushMessage[] = [];
    const pushSender: PushSender = { async send(messages) { sent.push(...messages); return messages.map(() => ({ ok: true })); } };
    const s = setup({
        config: { signupCredits: 1000 },
        pushSender,
        adapters: () => ({
            minimax: fakeAdapter("minimax", ["video"], {
                poll: (): PollResult => state.done ? { state: "succeeded", output: { url: "data:video/mp4;base64,AAAAGGZ0eXBpc29t", durationSec: 6 } } : { state: "pending" },
            }),
        }),
        ...extra,
    });
    return { s, sent };
}

const clipRequest = (prompt: string, durationSec = 6) => ({ kind: "video", modelId: "minimax-h3", prompt, durationSec, resolution: "768p", aspectRatio: "9:16", referenceAssetIds: [], generateAudio: false });
const clips = (count: number, prefix = "shot") => Array.from({ length: count }, (_, index) => ({ key: `${prefix}-${index + 1}`, request: clipRequest(`clip ${index + 1}: a paper boat in the rain`) }));
const submit = (s: Setup, body: unknown, key?: string, user?: string) =>
    s.call("/v1/shorts/batches", { method: "POST", body: JSON.stringify(body), user, headers: key ? { "Idempotency-Key": key } : {} });
const batchOf = async (res: Response) => shortBatchResponseSchema.parse(await res.json()).batch;
const jobCount = async (s: Setup) => generationJobListSchema.parse(await (await s.call("/v1/generations")).json()).jobs.length;
const available = async (s: Setup) => meResponseSchema.parse(await (await s.call("/v1/me")).json()).credits.available;

test("a short's clips start on the server as room allows, a resubmission starts nothing twice, and one push says they're ready", async () => {
    const state = { done: false };
    const { s, sent } = batchSetup(state);
    assert.equal((await s.call("/v1/push/devices", { method: "PUT", body: JSON.stringify({ token: "ExponentPushToken[es]", platform: "ios", locale: "es" }) })).status, 204);

    // An older app already started shot 1 itself, with the shot's key: the batch follows that job instead of paying again.
    const early = await s.call("/v1/generations", { method: "POST", body: JSON.stringify(clipRequest("clip 1: a paper boat in the rain")), headers: { "Idempotency-Key": "shot-1" } });
    assert.equal(early.status, 202, await early.clone().text());
    const earlyJob = generationJobResponseSchema.parse(await early.json()).job;
    const before = await available(s);

    const body = { title: "Paper boat", clips: clips(6) };
    const res = await submit(s, body, "batch-1");
    assert.equal(res.status, 202, await res.clone().text());
    const batch = await batchOf(res);
    assert.equal(batch.status, "running");
    assert.equal(batch.credits, 6 * 6 * 12, "the whole short's price, as accepted");
    assert.equal(batch.clips[0]!.jobId, earlyJob.id);
    assert.deepEqual(batch.clips.map((clip) => clip.status), ["started", "started", "started", "started", "waiting", "waiting"], "4 running jobs per account");
    assert.equal(await jobCount(s), 4);
    assert.equal(before - await available(s), 3 * 6 * 12, "only the clips it started are held");

    // The answer was lost and the phone tries again: the same batch, nothing new.
    const again = await submit(s, body, "batch-1");
    assert.equal(again.status, 200);
    assert.equal((await batchOf(again)).id, batch.id);
    assert.equal(await jobCount(s), 4);
    assert.equal((await batchOf(await s.call("/v1/shorts/batches?key=batch-1"))).id, batch.id, "found by its key");
    assert.equal((await s.call("/v1/shorts/batches?key=batch-1", { user: "bob00001" })).status, 404);
    const reused = apiErrorSchema.parse(await (await submit(s, { clips: clips(2, "other") }, "batch-1")).json());
    assert.equal(reused.error.code, "IDEMPOTENCY_KEY_REUSED");

    // The phone is closed. As clips finish, the server starts the rest, then pushes once.
    state.done = true;
    for (let i = 0; i < 5; i++) {
        await s.advance(60_000);
        await s.services.shortBatches.advanceBatches(); // the runner does this without waiting once a job finishes
    }
    await s.services.push.idle();
    const done = await batchOf(await s.call(`/v1/shorts/batches/${batch.id}`));
    assert.equal(done.status, "completed");
    assert.ok(done.clips.every((clip) => clip.status === "started" && clip.jobId));
    assert.equal(await jobCount(s), 6);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.title, "Los clips de tu corto están listos");
    assert.equal(sent[0]!.data.path, "/short-story");
    assert.match(sent[0]!.body, /^Paper boat · 6 de 6/);
    assert.equal(before - await available(s), 5 * 6 * 12, "each clip charged once");

    // Someone else can't see or stop it.
    assert.equal((await s.call(`/v1/shorts/batches/${batch.id}`, { user: "bob00001" })).status, 404);
    assert.equal((await s.call(`/v1/shorts/batches/${batch.id}/cancel`, { method: "POST", user: "bob00001" })).status, 404);
});

test("a batch is checked and priced before anything starts; a blocked clip fails alone; Stop drops waiting clips and stops running ones", async () => {
    const state = { done: false };
    const moderator = { checkPrompt: async (text: string) => ({ allowed: !text.includes("forbidden") }) };
    const { s, sent } = batchSetup(state, { moderator });

    const invalid = apiErrorSchema.parse(await (await submit(s, { clips: [{ key: "bad-1", request: clipRequest("a boat", 5) }] })).json());
    assert.equal(invalid.error.code, "VALIDATION_FAILED");
    assert.ok(invalid.error.fields?.["clips.0.request.durationSec"]);
    const duplicate = await submit(s, { clips: [{ key: "same", request: clipRequest("a") }, { key: "same", request: clipRequest("b") }] });
    assert.equal(duplicate.status, 422);
    const poor = setup({ adapters: () => ({ minimax: fakeAdapter("minimax", ["video"]) }) });
    const tooMuch = apiErrorSchema.parse(await (await submit(poor, { clips: clips(3) })).json());
    assert.equal(tooMuch.error.code, "INSUFFICIENT_CREDITS", "100 credits can't pay for three 72-credit clips");
    assert.equal(await jobCount(poor), 0);

    const before = await available(s);
    const list = clips(6);
    list[1]!.request.prompt = "something forbidden";
    const batch = await batchOf(await submit(s, { clips: list, notify: false }));
    assert.deepEqual(batch.clips.map((clip) => clip.status), ["started", "failed", "started", "started", "started", "waiting"]);
    assert.equal(batch.clips[1]!.errorCode, "MODERATION_BLOCKED");

    const stopped = await batchOf(await s.post(`/v1/shorts/batches/${batch.id}/cancel`, { stopStarted: true }));
    assert.equal(stopped.status, "canceled");
    assert.equal(stopped.clips[5]!.status, "canceled");
    for (const clip of stopped.clips.filter((entry) => entry.jobId)) {
        const job = generationJobResponseSchema.parse(await (await s.call(`/v1/generations/${clip.jobId}`)).json()).job;
        assert.equal(job.status, "canceled");
    }
    assert.equal(await available(s), before, "nothing was charged");
    state.done = true;
    await s.advance(60_000);
    assert.equal(await jobCount(s), 4, "a stopped batch starts nothing more");
    assert.equal(sent.length, 0);
});

test("discarding a short drops its waiting clips and lets the started ones finish into the Library", async () => {
    const state = { done: false };
    const { s } = batchSetup(state);
    const batch = await batchOf(await submit(s, { clips: clips(6), notify: false }));
    const dropped = await batchOf(await s.call(`/v1/shorts/batches/${batch.id}/cancel`, { method: "POST" }));
    assert.equal(dropped.status, "canceled");
    assert.deepEqual(dropped.clips.map((clip) => clip.status), ["started", "started", "started", "started", "canceled", "canceled"]);
    state.done = true;
    for (let i = 0; i < 3; i++) await s.advance(60_000);
    const jobs = generationJobListSchema.parse(await (await s.call("/v1/generations")).json()).jobs;
    assert.deepEqual(jobs.map((job) => job.status), ["succeeded", "succeeded", "succeeded", "succeeded"]);
    const again = await batchOf(await s.post(`/v1/shorts/batches/${batch.id}/cancel`, { stopStarted: true }));
    assert.equal(again.status, "canceled", "stopping a stopped batch changes nothing");
});

test("when credits run out after a batch was accepted, its waiting clips fail with the reason and the started ones finish", async () => {
    const state = { done: false };
    const { s } = batchSetup(state);
    const batch = await batchOf(await submit(s, { clips: clips(6), notify: false }));
    assert.equal(batch.clips.filter((clip) => clip.status === "waiting").length, 2);
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    await s.services.store.grantCredits(me.user.id, -(me.credits.available - 10), "adjustment");

    state.done = true;
    for (let i = 0; i < 4; i++) {
        await s.advance(60_000);
        await s.services.shortBatches.advanceBatches();
    }
    const done = await batchOf(await s.call(`/v1/shorts/batches/${batch.id}`));
    assert.equal(done.status, "completed", "four clips were made");
    assert.equal(done.errorCode, "INSUFFICIENT_CREDITS");
    assert.deepEqual(done.clips.slice(4).map((clip) => [clip.status, clip.errorCode]), [["failed", "INSUFFICIENT_CREDITS"], ["failed", "INSUFFICIENT_CREDITS"]]);
    assert.equal(await jobCount(s), 4);
});
