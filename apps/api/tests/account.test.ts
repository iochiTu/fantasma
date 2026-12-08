import { test } from "node:test";
import assert from "node:assert/strict";
import { apiErrorSchema, assetSchema, contentReportResponseSchema, createdApiKeySchema, deleteAccountResponseSchema, generationJobResponseSchema, meResponseSchema } from "@fantasmai/contracts";
import type { PollResult } from "@fantasmai/model-gateway";
import { supabaseIdentityAdmin } from "../src/auth.ts";
import { MemoryBlobStore } from "../src/blobs.ts";
import { fakeAdapter, setup, testDatabase, type Setup } from "./helpers.ts";
import { Store } from "../src/store.ts";

/** A PNG signature and IHDR header: enough to be stored as an image. */
function png(width = 64, height = 64) {
    const bytes = new Uint8Array(33);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    const view = new DataView(bytes.buffer);
    view.setUint32(16, width);
    view.setUint32(20, height);
    return bytes;
}

async function upload(s: Setup, user = "alice01") {
    const res = await s.call("/v1/assets", { method: "POST", body: png(), user, headers: { "Content-Type": "application/octet-stream" } });
    assert.equal(res.status, 201, await res.clone().text());
    return assetSchema.parse((await res.json()).asset);
}

const errorOf = async (res: Response) => apiErrorSchema.parse(await res.json()).error;
const deleteAccount = (s: Setup, body: unknown = { confirm: true }, user?: string) => s.call("/v1/me", { method: "DELETE", body: JSON.stringify(body), user });

/** An identity provider that records which sign-ins it was asked to delete. */
function fakeIdentities() {
    const deleted: string[] = [];
    return { deleted, async deleteIdentity(externalId: string) { deleted.push(externalId); } };
}

test("deleting an account removes its files, work, keys and sign-in, and turns its identity away", async () => {
    const blobs = new MemoryBlobStore();
    const identities = fakeIdentities();
    const s = setup({ blobs, identities });
    const asset = await upload(s);
    const job = generationJobResponseSchema.parse(await (await s.post("/v1/generations", { kind: "image", modelId: "flux-2-pro", prompt: "a red fox" })).json()).job;
    await s.advance();
    await s.advance(1000);
    assert.equal((await s.call(`/v1/generations/${job.id}`)).status, 200);
    assert.equal((await s.call("/v1/sync/canvas/manifest.json", { method: "PUT", body: "{}" })).status, 201);
    const { secret } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "Claude" })).json());
    assert.equal((await s.post("/v1/reports", { assetId: asset.id, reason: "other" })).status, 201);
    const bob = await upload(s, "bob00001");
    const filesBefore = blobs.files.size;
    assert.ok(filesBefore >= 4, "an upload, a generated image and a sync file for alice, an upload for bob");

    // The body must confirm it, and an API key can't do it.
    assert.equal((await deleteAccount(s, {})).status, 422);
    assert.equal((await s.app.request("/v1/me", { method: "DELETE", body: JSON.stringify({ confirm: true }), headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" } })).status, 403);

    const res = await deleteAccount(s);
    assert.equal(res.status, 200, await res.clone().text());
    deleteAccountResponseSchema.parse(await res.json());
    assert.deepEqual(identities.deleted, ["dev:alice01"]);
    assert.deepEqual([...blobs.files.keys()], [`${(await s.services.store.ensureUser({ externalId: "dev:bob00001", locale: "en", signupCredits: 0 })).id}/${bob.id}.png`], "only bob's file is left");
    assert.ok(filesBefore > blobs.files.size);

    // The session and the key no longer work, and signing in again doesn't bring the account back.
    const me = await s.call("/v1/me");
    assert.equal(me.status, 401);
    assert.equal((await errorOf(me)).code, "UNAUTHENTICATED");
    assert.equal((await s.app.request("/v1/credits", { headers: { Authorization: `Bearer ${secret}` } })).status, 401);
    assert.equal((await deleteAccount(s)).status, 401);

    // Other people are untouched.
    assert.equal((await s.call(`/v1/assets/${bob.id}`, { user: "bob00001" })).status, 200);
});

test("deleting an account stops its running jobs, and their outputs are thrown away", async () => {
    const blobs = new MemoryBlobStore();
    let ready = false;
    const s = setup({
        blobs,
        adapters: () => ({ minimax: fakeAdapter("minimax", ["video"], { poll: (): PollResult => ready ? { state: "succeeded", output: { url: "data:video/mp4;base64,AAAAGGZ0eXBpc29t", durationSec: 6 } } : { state: "pending" } }) }),
    });
    const res = await s.post("/v1/generations", { kind: "video", modelId: "minimax-h3", prompt: "slow push in", durationSec: 6, resolution: "768p" });
    assert.equal(res.status, 202, await res.clone().text());
    await s.advance();
    assert.equal((await deleteAccount(s)).status, 200);
    ready = true;
    await s.advance(60_000);
    assert.equal(blobs.files.size, 0, "the finished clip isn't stored for a deleted account");
});

test("an address whose account was deleted doesn't get the signup grant again; paid purchases stay", async () => {
    const store = new Store(testDatabase());
    const first = await store.ensureUser({ externalId: "supabase:first", email: "Ana@Example.com", locale: "en", signupCredits: 200 });
    const purchase = await store.createPurchase({ userId: first.id, packId: "starter", credits: 500, amount: 500, currency: "usd", provider: "mock" });
    await store.completePurchase(purchase.id);
    const abandoned = await store.createPurchase({ userId: first.id, packId: "starter", credits: 500, amount: 500, currency: "usd", provider: "mock" });
    await store.deleteAccount(first.id);

    const tombstone = await store.ensureUser({ externalId: "supabase:first", email: "ana@example.com", locale: "en", signupCredits: 200 });
    assert.ok(tombstone.deletedAt);
    assert.equal(tombstone.email, undefined, "signing in again doesn't put the address back");
    assert.equal((await store.getPurchase(purchase.id))?.status, "paid");
    assert.equal(await store.getPurchase(abandoned.id), undefined);
    assert.equal((await store.balance(first.id)).balance, 0);

    const again = await store.ensureUser({ externalId: "supabase:second", email: " ANA@example.com", locale: "en", signupCredits: 200 });
    assert.equal((await store.balance(again.id)).balance, 0);
    const someoneElse = await store.ensureUser({ externalId: "supabase:third", email: "bo@example.com", locale: "en", signupCredits: 200 });
    assert.equal((await store.balance(someoneElse.id)).balance, 200);
});

test("a user reports one of their files; a second report replaces the first", async () => {
    const s = setup();
    const asset = await upload(s);
    const first = await s.post("/v1/reports", { assetId: asset.id, reason: "violence", details: "  not what I asked for  " });
    assert.equal(first.status, 201, await first.clone().text());
    const { report } = contentReportResponseSchema.parse(await first.json());
    assert.deepEqual([report.assetId, report.reason], [asset.id, "violence"]);

    const second = contentReportResponseSchema.parse(await (await s.post("/v1/reports", { assetId: asset.id, reason: "hate" })).json()).report;
    assert.deepEqual([second.id, second.reason], [report.id, "hate"]);

    assert.equal((await s.post("/v1/reports", { assetId: asset.id, reason: "boring" })).status, 422);
    assert.deepEqual((await errorOf(await s.post("/v1/reports", { assetId: asset.id, reason: "other" }, "bob00001"))).code, "NOT_FOUND", "only your own files");
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    assert.equal(me.credits.held, 0);
});

test("the Supabase admin call deletes the user by id, and a user already gone is fine", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    let status = 200;
    const admin = supabaseIdentityAdmin({ url: "https://project.supabase.co/", secretKey: "sb_secret_test", fetch: async (url, init) => {
        calls.push({ url, init });
        return new Response("{}", { status });
    } });
    await admin.deleteIdentity("supabase:9b1c4f8e-1d2a-4b7c-8e3f-0a1b2c3d4e5f");
    assert.equal(calls[0].url, "https://project.supabase.co/auth/v1/admin/users/9b1c4f8e-1d2a-4b7c-8e3f-0a1b2c3d4e5f");
    assert.equal(calls[0].init?.method, "DELETE");
    assert.equal(new Headers(calls[0].init?.headers).get("apikey"), "sb_secret_test");
    await admin.deleteIdentity("dev:alice01");
    assert.equal(calls.length, 1, "only Supabase identities");
    status = 404;
    await admin.deleteIdentity("supabase:9b1c4f8e-1d2a-4b7c-8e3f-0a1b2c3d4e5f");
    status = 500;
    await assert.rejects(admin.deleteIdentity("supabase:9b1c4f8e-1d2a-4b7c-8e3f-0a1b2c3d4e5f"));
});
