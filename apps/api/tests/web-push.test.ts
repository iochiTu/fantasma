import { test } from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { createdApiKeySchema, webPushKeyResponseSchema, type WebPushMessage } from "@fantasmai/contracts";
import { loadConfig } from "../src/config.ts";
import { encryptFor, keysMatch, newWebPushKeys, webPushSender, type WebPushSender, type WebPushTarget } from "../src/web-push.ts";
import { agent, renderer, short } from "./production-helpers.ts";
import { setup, type Setup } from "./helpers.ts";

/** Telling a browser that a video is finished (web-push.ts). */

/** The example of RFC 8291, appendix A. */
const EXAMPLE = {
    message: "When I grow up, I want to be a watermelon", p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg",
    privateKey: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", salt: "DGv6ra1nlYgDCS1FRnbzlw",
    encrypted: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc";
const browser = (endpoint = ENDPOINT, locale = "en") => ({ endpoint, keys: { p256dh: EXAMPLE.p256dh, auth: EXAMPLE.auth }, locale });
const save = (s: Setup, body: unknown, more: { user?: string; headers?: Record<string, string> } = {}) => s.call("/v1/push/web", { method: "PUT", body: JSON.stringify(body), ...more });

function told(answer: (target: WebPushTarget) => "sent" | "gone" = () => "sent"): WebPushSender & { sent: { target: WebPushTarget; message: WebPushMessage }[] } {
    const sent: { target: WebPushTarget; message: WebPushMessage }[] = [];
    return { publicKey: "BPub", sent, send: async (target, message) => { sent.push({ target, message }); return answer(target); } };
}

test("a message is encrypted as the standard's own example", () => {
    assert.equal(encryptFor(EXAMPLE, EXAMPLE.message, { privateKey: Buffer.from(EXAMPLE.privateKey, "base64url"), salt: Buffer.from(EXAMPLE.salt, "base64url") }).toString("base64url"), EXAMPLE.encrypted);
    assert.notDeepEqual(encryptFor(EXAMPLE, "x"), encryptFor(EXAMPLE, "x"), "new keys each time");
});

test("the push service gets a signed request that says who sends it; a browser that is gone is told apart", async () => {
    const keys = { ...newWebPushKeys(), subject: "mailto:push@example.com" }, calls: { url: string; init: RequestInit }[] = [];
    let status = 201;
    const sender = webPushSender(keys, { now: () => Date.UTC(2026, 11, 31), fetch: async (url, init) => { calls.push({ url: String(url), init: init! }); return new Response("no", { status }); } });
    const target = { endpoint: ENDPOINT, p256dh: EXAMPLE.p256dh, auth: EXAMPLE.auth }, message = { title: "t", body: "b", path: "/made/st_1", tag: "x" };
    assert.equal(await sender.send(target, message), "sent");
    const headers = calls[0]!.init.headers as Record<string, string>, [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(headers.Authorization!)!;
    assert.deepEqual([calls[0]!.url, headers["Content-Encoding"], key, calls[0]!.init.redirect], [ENDPOINT, "aes128gcm", keys.publicKey, "error"]);
    const [head, body, signature] = token!.split("."), point = Buffer.from(keys.publicKey, "base64url");
    assert.deepEqual(JSON.parse(Buffer.from(body!, "base64url").toString()), { aud: "https://fcm.googleapis.com", exp: Date.UTC(2026, 11, 31) / 1000 + 43200, sub: "mailto:push@example.com" });
    const publicKey = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } });
    assert.ok(verify("sha256", Buffer.from(`${head}.${body}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature!, "base64url")));
    status = 410;
    assert.equal(await sender.send(target, message), "gone");
    status = 500;
    await assert.rejects(sender.send(target, message), /HTTP 500/);
});

test("the settings need a pair that belongs together and an address to write to", () => {
    const pair = newWebPushKeys(), env = { WEB_PUSH_PUBLIC_KEY: pair.publicKey, WEB_PUSH_PRIVATE_KEY: pair.privateKey };
    assert.ok(keysMatch(pair) && !keysMatch({ ...pair, privateKey: newWebPushKeys().privateKey }));
    assert.equal(loadConfig({} as never).webPush, undefined);
    assert.throws(() => loadConfig(env as never), /WEB_PUSH_SUBJECT/);
    assert.throws(() => loadConfig({ ...env, WEB_PUSH_PRIVATE_KEY: "abc" } as never), /belong together/);
    assert.equal(loadConfig({ ...env, WEB_PUSH_SUBJECT: "https://example.com" } as never).webPush?.publicKey, pair.publicKey);
});

test("only addresses of browsers' push services are kept, for the signed-in user, never for a key", async () => {
    const off = setup();
    assert.deepEqual(webPushKeyResponseSchema.parse(await (await off.call("/v1/push/web")).json()), {});
    assert.equal((await save(off, browser())).status, 404);
    const s = setup({ webPush: told() }), store = s.services.store;
    assert.equal(webPushKeyResponseSchema.parse(await (await s.call("/v1/push/web")).json()).publicKey, "BPub");
    for (const endpoint of ["http://fcm.googleapis.com/x", "https://169.254.169.254/latest", "https://fcm.googleapis.com.evil.example/x", "https://evil.example/https://fcm.googleapis.com/", "https://fcm.googleapis.com@evil.example/x"]) {
        assert.equal((await save(s, browser(endpoint))).status, 422, endpoint);
    }
    assert.equal((await save(s, { ...browser(), keys: { p256dh: "short", auth: EXAMPLE.auth } })).status, 422);
    for (const endpoint of [ENDPOINT, "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=x", "https://web.push.apple.com/x"]) assert.equal((await save(s, browser(endpoint))).status, 204, endpoint);
    const alice = await store.ensureUser({ externalId: "dev:alice01", locale: "en", signupCredits: 0 }), bob = await store.ensureUser({ externalId: "dev:bob0001", locale: "en", signupCredits: 0 });
    assert.equal((await store.webPushBrowsers(alice.id)).length, 4);
    // Somebody else signs in there.
    assert.equal((await save(s, browser(ENDPOINT, "es"), { user: "bob0001" })).status, 204);
    assert.deepEqual([(await store.webPushBrowsers(alice.id)).length, (await store.webPushBrowsers(bob.id)).map(({ locale }) => locale)], [3, ["es"]]);
    const remove = (endpoint: string, user?: string) => s.call("/v1/push/web", { method: "DELETE", body: JSON.stringify({ endpoint }), user });
    await remove(ENDPOINT);
    assert.equal((await store.webPushBrowsers(bob.id)).length, 1, "not alice's to remove");
    await remove(ENDPOINT, "bob0001");
    assert.equal((await store.webPushBrowsers(bob.id)).length, 0);
    const { secret } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "agent" })).json());
    assert.equal((await save(s, browser(), { headers: { Authorization: `Bearer ${secret}` } })).status, 403);
    await s.call("/v1/me", { method: "DELETE", body: JSON.stringify({ confirm: true }) });
    assert.equal((await store.webPushBrowsers(alice.id)).length, 0);
});

test("a finished video is told once to each browser in its language, and one that waits says why", async () => {
    const sender = told((target) => target.endpoint.endsWith("gone") ? "gone" : "sent");
    const { s, me, call, settle } = await agent({ webPush: sender, renderer });
    await save(s, browser());
    await save(s, browser(`${ENDPOINT}-es`, "es"));
    await save(s, browser(`${ENDPOINT}-gone`));
    const plan = await call("plan_video", { ...short, version: "pictures" });
    await call("start_video", { id: plan.video.id, maxCredits: 2000, version: "pictures" });
    assert.equal((await settle(plan.video.id)).video.status, "done");
    await s.services.push.idle();
    assert.equal(sender.sent.length, 3);
    const spanish = sender.sent.find(({ target }) => target.endpoint.endsWith("-es"))!.message;
    assert.deepEqual([spanish.title, spanish.path, spanish.tag], ["Tu video está listo para publicar", `/made/${plan.video.storyId}`, plan.video.id]);
    assert.equal((await s.services.store.webPushBrowsers(me.user.id)).length, 2, "one that is gone is forgotten");

    sender.sent.length = 0;
    const looked = await call("plan_video", { ...short, version: "all_clips" });
    await call("start_video", { id: looked.video.id, maxCredits: 2000, version: "all_clips", showPicturesFirst: true });
    assert.equal((await settle(looked.video.id)).video.status, "waiting");
    await s.services.push.idle();
    assert.deepEqual([sender.sent.length, /pictures are ready/.test(sender.sent.find(({ target }) => target.endpoint === ENDPOINT)!.message.body)], [2, true]);
});
