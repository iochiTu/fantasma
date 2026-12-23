import { test } from "node:test";
import assert from "node:assert/strict";
import { BYTES_PER_GB, apiErrorSchema, creditsResponseSchema, meResponseSchema, storageStatusSchema } from "@fantasmai/contracts";
import { loadConfig } from "../src/config.ts";
import { setup } from "./helpers.ts";

const DAY = 86_400_000;
const START = Date.parse("2026-12-04T10:00:00Z"); // the test clock's start
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));

type Options = { startsAt?: number | null; credits?: number };

async function account({ startsAt = START, credits = 100 }: Options = {}) {
    const s = setup({ config: { signupCredits: credits, assetQuotaBytes: 50 * BYTES_PER_GB, storageBilling: { startsAt, creditsPerGbMonth: 5, freeBytes: 2 * BYTES_PER_GB } } });
    const { user } = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    let n = 0;
    const keep = (gb: number, { temporary = false } = {}) => s.services.store.createAsset({
        id: `a_${++n}`, userId: user.id, kind: "video", contentType: "video/mp4", storageKey: `${user.id}/a_${n}.mp4`, bytes: Math.round(gb * BYTES_PER_GB), source: "generated", parentAssetIds: [],
        ...(temporary ? { expiresAt: new Date(s.services.now() + 90 * DAY).toISOString() } : {}),
    });
    /** Lets days pass with the count running hourly, as the server's timer does. */
    const days = async (count: number) => {
        let charged = 0;
        for (let day = 0; day < count; day++) { await s.advance(DAY); charged += await s.services.storage.run(); }
        return charged;
    };
    const ledger = async () => creditsResponseSchema.parse(await (await s.call("/v1/credits")).json());
    const status = async () => storageStatusSchema.parse(await (await s.call("/v1/storage")).json());
    return { ...s, user, keep, days, ledger, status };
}

test("storage is free, and says no price, without a start date", async () => {
    const a = await account({ startsAt: null });
    await a.keep(10);
    assert.equal(await a.days(40), 0);
    assert.equal((await a.ledger()).credits.balance, 100);
    assert.deepEqual(await a.status(), { usedBytes: 10 * BYTES_PER_GB, limitBytes: 50 * BYTES_PER_GB });
});

test("files past the free amount are charged once every 30 days", async () => {
    const a = await account();
    await a.keep(6);
    await a.keep(8, { temporary: true }); // never charged
    await a.services.storage.run(); // counting starts here
    assert.equal(await a.days(29), 0);
    const before = await a.status();
    assert.equal(before.usedBytes, 6 * BYTES_PER_GB);
    assert.equal(before.pricing?.monthlyCredits, 20);
    assert.equal(before.pricing?.accruedCredits, 19);
    assert.equal(before.pricing?.nextChargeAt, new Date(START + 30 * DAY).toISOString());
    assert.equal(await a.days(1), 20, "4 GB past the free 2 GB, at 5 credits");
    const { credits, entries } = await a.ledger();
    assert.equal(credits.balance, 80);
    assert.deepEqual([entries[0].reason, entries[0].delta], ["storage", -20]);
    assert.equal(await a.days(30), 20, "and again for the next 30 days");
    assert.equal(await a.services.storage.run(), 0, "running again the same day charges nothing");
});

test("the free amount costs nothing", async () => {
    const a = await account();
    await a.keep(2);
    assert.equal(await a.days(65), 0);
    assert.equal((await a.status()).pricing?.monthlyCredits, 0);
    assert.equal(await a.services.store.storageMeter(a.user.id), undefined);
});

test("a file counts from when it was saved, and not after it is deleted", async () => {
    const a = await account();
    const first = await a.keep(4); // 2 GB past the free amount: 10 credits a month
    await a.services.storage.run();
    await a.days(14);
    await a.advance(DAY / 2);
    const second = await a.keep(6); // counts for half of this day
    await a.advance(DAY / 2);
    await a.services.storage.run();
    const accrued = (await a.services.store.storageMeter(a.user.id))!.microCredits / 1e6;
    assert.ok(Math.abs(accrued - (15 * 10 / 30 + 0.5 * 30 / 30)) < 0.001, `accrued ${accrued}`);
    await a.services.store.deleteAsset(a.user.id, second.id);
    await a.services.store.deleteAsset(a.user.id, first.id);
    assert.equal(await a.days(15), 5, "what was stored is still charged at the end of the 30 days");
    assert.equal(await a.days(31), 0);
    assert.equal(await a.services.store.storageMeter(a.user.id), undefined, "nothing is left to count");
});

test("nothing before the start date, or while the count wasn't running, is charged", async () => {
    const a = await account({ startsAt: START + 10 * DAY });
    await a.keep(8);
    assert.equal(await a.days(9), 0);
    const announced = (await a.status()).pricing;
    assert.deepEqual([announced?.active, announced?.monthlyCredits, announced?.accruedCredits], [false, 30, undefined]);
    assert.equal(await a.services.store.storageMeter(a.user.id), undefined);
    await a.days(3);
    const micro = async () => (await a.services.store.storageMeter(a.user.id))!.microCredits;
    const counted = await micro();
    assert.ok(counted > 0 && counted <= 2e6);
    await a.advance(20 * DAY); // the server was down
    await a.services.storage.run();
    assert.equal(await micro(), counted);
});

test("a charge takes at most the credits there are, and the rest isn't owed", async () => {
    const a = await account({ credits: 12 });
    await a.keep(6);
    await a.services.storage.run();
    assert.equal(await a.days(30), 12);
    assert.equal((await a.ledger()).credits.balance, 0);
    await a.services.store.grantCredits(a.user.id, 500, "adjustment");
    assert.equal(await a.days(1), 0, "credits bought later don't pay for the month before");
    assert.equal(await a.days(29), 20);
});

test("without credits, new files past the free amount are refused, and nothing is deleted", async () => {
    const a = await account({ credits: 0 });
    const upload = (query = "") => a.call(`/v1/assets${query}`, { method: "POST", body: PNG, headers: { "Content-Type": "image/png" } });
    assert.equal((await upload()).status, 201, "within the free amount");
    await a.keep(3);
    const refused = await upload();
    assert.equal(refused.status, 402);
    assert.equal(apiErrorSchema.parse(await refused.json()).error.code, "STORAGE_NEEDS_CREDITS");
    assert.equal((await upload("?keep=false")).status, 201, "temporary files cost nothing");
    await a.days(35);
    assert.ok((await a.status()).usedBytes > 3 * BYTES_PER_GB);
    await a.services.store.grantCredits(a.user.id, 5, "adjustment");
    assert.equal((await upload()).status, 201);
});

test("suspended accounts aren't charged, and deleting an account ends the count", async () => {
    const a = await account();
    await a.keep(6);
    await a.days(3);
    const counted = (await a.services.store.storageMeter(a.user.id))!.microCredits;
    await a.services.database.query("UPDATE users SET suspended_at = now() WHERE id = $1", [a.user.id]);
    assert.equal(await a.days(40), 0);
    assert.equal((await a.services.store.storageMeter(a.user.id))!.microCredits, counted);
    await a.services.database.query("UPDATE users SET suspended_at = NULL WHERE id = $1", [a.user.id]);
    await a.services.store.deleteAccount(a.user.id);
    assert.equal(await a.services.store.storageMeter(a.user.id), undefined);
    assert.equal(await a.days(31), 0);
});

test("two servers counting at once charge once", async () => {
    const a = await account();
    await a.keep(6);
    await a.services.storage.run();
    await a.days(29);
    await a.advance(DAY);
    const options = { freeBytes: 2 * BYTES_PER_GB, creditsPerGbMonth: 5, startsAt: START, everyMs: DAY, monthMs: 30 * DAY };
    const charged = await Promise.all([a.services.store.meterStorage(a.user.id, options), a.services.store.meterStorage(a.user.id, options)]);
    assert.deepEqual(charged.sort((x, y) => x - y), [0, 20]);
    assert.equal((await a.ledger()).credits.balance, 80);
});

test("the start date must be a real date, and a price of 0 keeps storage free", () => {
    const load = (env: Record<string, string>) => loadConfig(env as NodeJS.ProcessEnv).storageBilling;
    assert.deepEqual(load({}), { startsAt: null, creditsPerGbMonth: 5, freeBytes: 2 * BYTES_PER_GB });
    assert.equal(load({ STORAGE_BILLING_STARTS: "2027-03-01" }).startsAt, Date.parse("2027-03-01"));
    assert.equal(load({ STORAGE_BILLING_STARTS: "2027-03-01", STORAGE_CREDITS_PER_GB_MONTH: "0" }).startsAt, null);
    for (const wrong of ["1", "true", "March", "2027-13-45"]) assert.throws(() => load({ STORAGE_BILLING_STARTS: wrong }), /STORAGE_BILLING_STARTS/);
});
