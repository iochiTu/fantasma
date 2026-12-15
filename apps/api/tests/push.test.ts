import { test } from "node:test";
import assert from "node:assert/strict";
import { apiErrorSchema, createdApiKeySchema, generationJobResponseSchema } from "@fantasmai/contracts";
import type { PollResult } from "@fantasmai/model-gateway";
import { expoPushSender, MAX_PUSH_DEVICES, type PushMessage, type PushSender, type PushTicket } from "../src/push.ts";
import { fakeAdapter, setup, type Setup } from "./helpers.ts";

const token = (name: string) => `ExponentPushToken[${name}]`;

/** Records what would have gone to Expo; `answer` decides each message's ticket. */
function fakeSender(answer: (message: PushMessage) => PushTicket = () => ({ ok: true })): PushSender & { sent: PushMessage[] } {
    const sent: PushMessage[] = [];
    return {
        sent,
        async send(messages) {
            sent.push(...messages);
            return messages.map(answer);
        },
    };
}

const saveDevice = (s: Setup, body: unknown, user?: string) => s.call("/v1/push/devices", { method: "PUT", body: JSON.stringify(body), user });
const removeDevice = (s: Setup, body: unknown, user?: string) => s.call("/v1/push/devices", { method: "DELETE", body: JSON.stringify(body), user });

/** A video provider whose clips finish (or fail) once `state.done` is set. */
function videoSetup(sender: PushSender, state: { done: boolean; fail?: boolean }) {
    return setup({
        config: { signupCredits: 1000 },
        pushSender: sender,
        adapters: () => ({
            minimax: fakeAdapter("minimax", ["video"], {
                poll: (): PollResult => !state.done ? { state: "pending" }
                    : state.fail ? { state: "failed", error: { code: "PROVIDER_FAILED", detail: "boom", retryable: false } as never }
                        : { state: "succeeded", output: { url: "data:video/mp4;base64,AAAAGGZ0eXBpc29t", durationSec: 6 } },
            }),
        }),
    });
}

async function startClip(s: Setup, extra: Record<string, unknown> = {}) {
    const res = await s.post("/v1/generations", { kind: "video", modelId: "minimax-h3", prompt: "a paper boat sails through a rainy city", durationSec: 6, resolution: "768p", ...extra });
    assert.equal(res.status, 202, await res.clone().text());
    return generationJobResponseSchema.parse(await res.json()).job;
}

test("phones are saved per account, move when another account signs in, and can be removed", async () => {
    const s = setup();
    assert.equal((await saveDevice(s, { token: token("a"), platform: "ios", locale: "en" })).status, 204);
    assert.equal((await saveDevice(s, { token: "not-a-token", platform: "ios", locale: "en" })).status, 422);
    assert.equal((await saveDevice(s, { token: token("a"), platform: "web", locale: "en" })).status, 422);
    const store = s.services.store;
    const alice = await store.ensureUser({ externalId: "dev:alice01", locale: "en", signupCredits: 0 });
    const bob = await store.ensureUser({ externalId: "dev:bob0001", locale: "en", signupCredits: 0 });
    assert.deepEqual(await store.pushDevices(alice.id), [{ token: token("a"), locale: "en" }]);

    // The same phone signs in to bob: it's his now, in his app language.
    assert.equal((await saveDevice(s, { token: token("a"), platform: "ios", locale: "es" }, "bob0001")).status, 204);
    assert.deepEqual(await store.pushDevices(alice.id), []);
    assert.deepEqual(await store.pushDevices(bob.id), [{ token: token("a"), locale: "es" }]);

    // Alice can't remove bob's phone; bob can.
    assert.equal((await removeDevice(s, { token: token("a") })).status, 204);
    assert.equal((await store.pushDevices(bob.id)).length, 1);
    assert.equal((await removeDevice(s, { token: token("a") }, "bob0001")).status, 204);
    assert.deepEqual(await store.pushDevices(bob.id), []);

    // Only the newest phones are kept.
    for (let n = 0; n < MAX_PUSH_DEVICES + 2; n++) {
        await s.advance(1000);
        await saveDevice(s, { token: token(`p${n}`), platform: "android", locale: "en" });
    }
    const kept = await store.pushDevices(alice.id);
    assert.equal(kept.length, MAX_PUSH_DEVICES);
    assert.ok(!kept.some((device) => device.token === token("p0")), "the oldest phone was dropped");
});

test("API keys can't register phones", async () => {
    const s = setup();
    const created = await s.post("/v1/api-keys", { name: "agent" });
    const { secret } = createdApiKeySchema.parse(await created.json());
    const res = await s.call("/v1/push/devices", { method: "PUT", body: JSON.stringify({ token: token("a"), platform: "ios", locale: "en" }), headers: { Authorization: `Bearer ${secret}` } });
    assert.equal(res.status, 403);
});

test("a job that asked to notify sends one notification per phone, in that phone's language, opening the result", async () => {
    const sender = fakeSender();
    const state = { done: false };
    const s = videoSetup(sender, state);
    await saveDevice(s, { token: token("en"), platform: "ios", locale: "en" });
    await saveDevice(s, { token: token("es"), platform: "android", locale: "es" });

    const quiet = await startClip(s);
    const loud = await startClip(s, { notify: true });
    await s.advance();
    assert.equal(sender.sent.length, 0, "nothing until the jobs finish");
    state.done = true;
    await s.advance(60_000);
    await s.advance(60_000);

    const job = generationJobResponseSchema.parse(await (await s.call(`/v1/generations/${loud.id}`)).json()).job;
    assert.equal(job.status, "succeeded");
    assert.equal(sender.sent.length, 2, "only the job that asked notifies, once per phone");
    const byToken = new Map(sender.sent.map((message) => [message.to, message]));
    assert.deepEqual(byToken.get(token("en")), {
        to: token("en"),
        title: "Your video is ready",
        body: "a paper boat sails through a rainy city",
        data: { jobId: loud.id, status: "succeeded", path: `/asset/${job.results[0]!.id}` },
        sound: "default",
    });
    assert.equal(byToken.get(token("es"))!.title, "Tu video está listo");
    assert.ok(!sender.sent.some((message) => message.data.jobId === quiet.id));

    // Finishing again (another pass) sends nothing more.
    await s.advance(60_000);
    assert.equal(sender.sent.length, 2);
});

test("a failed job says why; canceled jobs say nothing; dead tokens are forgotten", async () => {
    const sender = fakeSender((message) => (message.to === token("gone") ? { ok: false, error: "DeviceNotRegistered" } : { ok: true }));
    const state = { done: false, fail: true };
    const s = videoSetup(sender, state);
    await saveDevice(s, { token: token("live"), platform: "ios", locale: "en" });
    await saveDevice(s, { token: token("gone"), platform: "ios", locale: "en" });

    const canceled = await startClip(s, { notify: true });
    const failing = await startClip(s, { notify: true });
    await s.advance();
    assert.equal((await s.post(`/v1/generations/${canceled.id}/cancel`, {})).status, 200);
    state.done = true;
    await s.advance(60_000);

    assert.equal(sender.sent.length, 2);
    assert.ok(sender.sent.every((message) => message.data.jobId === failing.id));
    assert.equal(sender.sent[0]!.title, "Your video couldn't be made");
    assert.match(sender.sent[0]!.body, /generation service failed/);
    assert.deepEqual(sender.sent[0]!.data, { jobId: failing.id, status: "failed" });

    const alice = await s.services.store.ensureUser({ externalId: "dev:alice01", locale: "en", signupCredits: 0 });
    assert.deepEqual((await s.services.store.pushDevices(alice.id)).map((device) => device.token), [token("live")]);
});

test("a notification that can't be sent doesn't hurt the job; deleting the account forgets its phones", async () => {
    const state = { done: false };
    const s = videoSetup({ send: async () => { throw new Error("Expo is down"); } }, state);
    await saveDevice(s, { token: token("a"), platform: "ios", locale: "en" });
    const job = await startClip(s, { notify: true });
    await s.advance();
    state.done = true;
    await s.advance(60_000);
    const done = generationJobResponseSchema.parse(await (await s.call(`/v1/generations/${job.id}`)).json()).job;
    assert.equal(done.status, "succeeded");

    const alice = await s.services.store.ensureUser({ externalId: "dev:alice01", locale: "en", signupCredits: 0 });
    assert.equal((await s.call("/v1/me", { method: "DELETE", body: JSON.stringify({ confirm: true }) })).status, 200);
    assert.deepEqual(await s.services.store.pushDevices(alice.id), []);
    assert.equal(apiErrorSchema.parse(await (await saveDevice(s, { token: token("a"), platform: "ios", locale: "en" })).json()).error.code, "UNAUTHENTICATED");
});

test("Expo's push service gets the messages in batches, with the access token, and its tickets are read", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const sender = expoPushSender({
        accessToken: "expo-secret",
        fetch: async (url, init) => {
            calls.push({ url: String(url), init: init! });
            const batch = JSON.parse(String(init!.body)) as PushMessage[];
            return Response.json({ data: batch.map((message) => message.to === token("dead")
                ? { status: "error", message: "not registered", details: { error: "DeviceNotRegistered" } }
                : { status: "ok", id: "ticket" }) });
        },
    });
    const message = (to: string): PushMessage => ({ to, title: "t", body: "b", data: { jobId: "j", status: "succeeded" }, sound: "default" });
    const tickets = await sender.send([...Array.from({ length: 100 }, (_, n) => message(token(`n${n}`))), message(token("dead"))]);
    assert.equal(calls.length, 2, "Expo takes 100 messages per request");
    assert.equal(calls[0]!.url, "https://exp.host/--/api/v2/push/send");
    assert.equal((calls[0]!.init.headers as Record<string, string>).Authorization, "Bearer expo-secret");
    assert.equal(tickets.length, 101);
    assert.deepEqual(tickets[100], { ok: false, error: "DeviceNotRegistered", message: "not registered" });
    assert.ok(tickets.slice(0, 100).every((ticket) => ticket.ok));

    const down = expoPushSender({ fetch: async () => new Response("nope", { status: 503 }) });
    await assert.rejects(down.send([message(token("a"))]), /HTTP 503/);
});

test("failed Story renders deep-link to /story/:id instead of /short-story", async () => {
    const sender = fakeSender();
    const s = setup({
        pushSender: sender,
        renderer: { maxConcurrent: 1, captions: false, async render() { throw new Error("boom"); } },
    });
    const me = await s.services.store.ensureUser({ externalId: "dev:alice01", locale: "en", signupCredits: 100 });
    await saveDevice(s, { token: token("story"), platform: "ios", locale: "en" });
    const img = await s.services.store.createAsset({
        id: "a_kf1", userId: me.id, kind: "image", contentType: "image/png", storageKey: "k", bytes: 4, width: 100, height: 100, source: "generated", parentAssetIds: [],
    });
    const created = await s.services.store.createStory(me.id, {
        projectId: null, title: "Moon", idea: "Moon", format: "long", aspect: "16:9", targetSec: 60, contentLocale: "en", logline: "", step: "storyboard", style: { preset: "cinematic", palette: "", lighting: "", lens: "", negative: "", refAssetIds: [] }, cast: [], locations: [],
    });
    const scripted = await s.services.store.writeStory({
        userId: me.id, storyId: created.id, version: created.version,
        scenes: [{ id: "sc_1", title: "S1", summary: "", shots: [{ id: "sh_1", description: "Shot", camera: "", durationSec: 4, characterIds: [], transition: "cut" }] }],
    });
    assert.ok(scripted.ok);
    const picked = await s.services.store.writeStory({
        userId: me.id, storyId: created.id, version: scripted.story.version,
        shotPick: { shotId: "sh_1", keyframeAssetId: img.id },
    });
    assert.ok(picked.ok);
    const rendered = await s.post(`/v1/stories/${created.id}/render`, {});
    assert.equal(rendered.status, 202);
    for (let i = 0; i < 6; i++) {
        await s.advance(60_000);
        await s.services.runner.rendersDone();
    }
    await s.services.push.idle();
    assert.equal(sender.sent.length, 1);
    assert.equal(sender.sent[0]!.data.path, `/story/${created.id}`);
});
