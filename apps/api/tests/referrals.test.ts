import { test } from "node:test";
import assert from "node:assert/strict";
import { apiErrorSchema, checkoutResponseSchema, creditsResponseSchema, generationJobResponseSchema, meResponseSchema, purchaseResponseSchema, redeemReferralResponseSchema, referralResponseSchema } from "@fantasmai/contracts";
import { mockPayments } from "../src/billing.ts";
import { setup, type Setup } from "./helpers.ts";

// testConfig: 100 signup credits; invitee bonus 50, inviter reward 80, at most 3 rewards, 7 days to redeem.

async function referral(s: Setup, user?: string) {
    const res = await s.call("/v1/referrals", { user });
    assert.equal(res.status, 200);
    return referralResponseSchema.parse(await res.json()).referral;
}

async function credits(s: Setup, user?: string) {
    return meResponseSchema.parse(await (await s.call("/v1/me", { user })).json()).credits;
}

async function redeem(s: Setup, code: string, user: string) {
    return s.post("/v1/referrals/redeem", { code }, user);
}

async function error(res: Response) {
    return { status: res.status, ...apiErrorSchema.parse(await res.json()).error };
}

/** Runs one image generation for `user` to the end. */
async function generate(s: Setup, user: string, prompt = "a lighthouse at dusk") {
    const res = await s.post("/v1/generations", { kind: "image", modelId: "flux-2-pro", prompt }, user);
    assert.equal(res.status, 202, await res.clone().text());
    const { job } = generationJobResponseSchema.parse(await res.json());
    await s.advance();
    await s.advance(1000);
    return generationJobResponseSchema.parse(await (await s.call(`/v1/generations/${job.id}`, { user })).json()).job;
}

/** Completes one paid credit-pack purchase for `user` through the mock payment provider. */
async function buyPack(s: Setup, user: string) {
    const started = await s.post("/v1/billing/checkout", { packId: "pack_500", returnUrl: "http://localhost:3100/" }, user);
    assert.equal(started.status, 201, await started.clone().text());
    const { purchase } = checkoutResponseSchema.parse(await started.json());
    const done = purchaseResponseSchema.parse(await (await s.call(`/v1/billing/purchases/${purchase.id}`, { user })).json());
    assert.equal(done.purchase.status, "paid");
    return done.purchase;
}

test("every user gets one stable invite code and sees what inviting earns", async () => {
    const s = setup();
    const first = await referral(s);
    assert.match(first.code, /^[A-HJ-NP-Z2-9]{8}$/);
    assert.equal((await referral(s)).code, first.code);
    assert.notEqual((await referral(s, "bob0001")).code, first.code);
    const { code: _code, redeemBy: _redeemBy, ...rest } = first;
    assert.deepEqual(rest, { inviteeCredits: 50, referrerCredits: 80, maxRewards: 3, invited: 0, rewarded: 0, creditsEarned: 0, canRedeem: true });
    assert.equal(first.redeemBy, "2026-12-11T10:00:00.000Z", "7 days after the account was created");
});

test("a new account gets its bonus at once; the inviter after its first paid purchase", async () => {
    const s = setup({ payments: mockPayments() });
    const { code } = await referral(s, "alice01");
    await credits(s, "bob0001");

    const res = await redeem(s, ` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} `, "bob0001");
    assert.equal(res.status, 200, "case, spaces and dashes don't matter");
    const body = redeemReferralResponseSchema.parse(await res.json());
    assert.deepEqual(body.credits, { balance: 150, held: 0, available: 150 });
    assert.equal(body.referral.redeemedCode, code);
    assert.equal(body.referral.canRedeem, false);
    assert.equal(body.referral.redeemBy, undefined);

    let alice = await referral(s, "alice01");
    assert.deepEqual([alice.invited, alice.rewarded, alice.creditsEarned], [1, 0, 0]);
    assert.equal((await credits(s, "alice01")).balance, 100, "nothing until bob makes a paid purchase");

    // Generations paid from free signup credits do not farm referral rewards.
    assert.equal((await generate(s, "bob0001")).status, "succeeded");
    assert.equal((await credits(s, "alice01")).balance, 100);

    await buyPack(s, "bob0001");
    alice = await referral(s, "alice01");
    assert.deepEqual([alice.invited, alice.rewarded, alice.creditsEarned], [1, 1, 80]);
    assert.equal((await credits(s, "alice01")).balance, 180);
    const ledger = creditsResponseSchema.parse(await (await s.call("/v1/credits", { user: "alice01" })).json());
    assert.deepEqual(ledger.entries.map((entry) => [entry.reason, entry.delta]), [["referral_reward", 80], ["signup_grant", 100]]);

    // Only the first paid purchase rewards the inviter.
    await buyPack(s, "bob0001");
    assert.equal((await credits(s, "alice01")).balance, 180);
});

test("codes that can't be redeemed", async () => {
    const s = setup();
    await credits(s, "alice01");
    await credits(s, "bob0001");
    const { code: aliceCode } = await referral(s, "alice01");

    const malformed = await error(await redeem(s, "nope", "bob0001"));
    assert.equal(malformed.status, 422);
    assert.equal(malformed.code, "REFERRAL_CODE_INVALID");
    assert.deepEqual(malformed.fields, { code: ["format"] });
    assert.deepEqual((await error(await redeem(s, "ZZZZZZZZ", "bob0001"))).fields, { code: ["unknown_code"] });
    assert.deepEqual((await error(await redeem(s, aliceCode, "alice01"))).fields, { code: ["own_code"] });

    assert.equal((await redeem(s, aliceCode, "bob0001")).status, 200);
    const twice = await error(await redeem(s, aliceCode, "bob0001"));
    assert.equal(twice.status, 409);
    assert.equal(twice.code, "REFERRAL_NOT_ELIGIBLE");
    assert.deepEqual(twice.fields, { code: ["already_redeemed"] });
    assert.equal((await credits(s, "bob0001")).balance, 150, "the bonus is paid once");
});

test("only new accounts can redeem, and only an older account's code", async () => {
    const s = setup();
    await credits(s, "alice01");
    await s.advance(60_000);
    await credits(s, "bob0001");
    const { code: bobCode } = await referral(s, "bob0001");
    assert.deepEqual((await error(await redeem(s, bobCode, "alice01"))).fields, { code: ["newer_account"] });

    await s.advance(7 * 24 * 60 * 60 * 1000);
    const late = await error(await redeem(s, (await referral(s, "carol01")).code, "bob0001"));
    assert.equal(late.code, "REFERRAL_NOT_ELIGIBLE");
    assert.deepEqual(late.fields, { code: ["too_late"] });
    assert.equal((await referral(s, "bob0001")).canRedeem, false);
});

test("an inviter is rewarded for at most maxRewards accounts; later ones still get their bonus", async () => {
    const s = setup({ payments: mockPayments() });
    const { code } = await referral(s, "alice01");
    const invitees = ["bob0001", "carol01", "dave001", "erin001"];
    for (const user of invitees) {
        assert.equal((await redeem(s, code, user)).status, 200);
        await buyPack(s, user);
    }
    const alice = await referral(s, "alice01");
    assert.deepEqual([alice.invited, alice.rewarded, alice.creditsEarned], [4, 3, 240]);
    assert.equal((await credits(s, "alice01")).balance, 340);
    assert.equal((await credits(s, "erin001")).balance, 650);
});

test("referral errors are localized", async () => {
    const s = setup();
    const res = await s.call("/v1/referrals/redeem", { method: "POST", body: JSON.stringify({ code: "ZZZZZZZZ" }), headers: { "Accept-Language": "zh-CN" } });
    assert.equal((await error(res)).message, "邀请码无效，请检查后重试。");
});
