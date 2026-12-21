import { test } from "node:test";
import assert from "node:assert/strict";
import { apiErrorSchema, creditsResponseSchema, purchaseResponseSchema, purchasesResponseSchema, storeBillingResponseSchema } from "@fantasmai/contracts";
import { signStoreWebhook } from "../src/iap.ts";
import { setup, type Setup } from "./helpers.ts";

const SECRET = "whsec_revenuecat_test";
const live = { mode: "live" as const, webhookSecret: SECRET };

const balance = async (s: Setup, user = "alice01") => creditsResponseSchema.parse(await (await s.call("/v1/credits", { user })).json()).credits.balance;
const userId = async (s: Setup, user = "alice01") => (await s.services.store.ensureUser({ externalId: `dev:${user}`, locale: "en", signupCredits: 0 })).id;

/** A RevenueCat webhook body, as its docs describe it. */
function event(fields: Record<string, unknown>) {
    return {
        api_version: "1.0",
        event: {
            id: `evt_${Math.random().toString(36).slice(2)}`, type: "NON_RENEWING_PURCHASE", product_id: "credits_500", transaction_id: "2000000123",
            store: "APP_STORE", environment: "PRODUCTION", price: 5.4, price_in_purchased_currency: 4.99, currency: "EUR",
            event_timestamp_ms: 0, ...fields,
        },
    };
}

function deliver(s: Setup, body: unknown, { signature, secret = SECRET }: { signature?: string; secret?: string } = {}) {
    const payload = JSON.stringify(body);
    return s.app.request("/v1/billing/store/webhook", {
        method: "POST", body: payload,
        headers: { "Content-Type": "application/json", "X-RevenueCat-Webhook-Signature": signature ?? signStoreWebhook(payload, secret, s.now()) },
    });
}

test("the packs are in-app products where in-app purchases are set up", async () => {
    assert.deepEqual(storeBillingResponseSchema.parse(await (await setup().call("/v1/billing/store")).json()), { enabled: false, products: [] });
    const on = storeBillingResponseSchema.parse(await (await setup({ storeBilling: live }).call("/v1/billing/store")).json());
    assert.equal(on.mode, "live");
    assert.deepEqual(on.products.map((product) => [product.productId, product.packId, product.credits]), [["credits_500", "pack_500", 500], ["credits_2200", "pack_2200", 2200], ["credits_6000", "pack_6000", 6000]]);
});

test("the development mock adds a pack's credits without a store", async () => {
    const s = setup({ storeBilling: { mode: "mock" } });
    const before = await balance(s);
    const response = await s.post("/v1/billing/store/mock", { productId: "credits_2200" });
    assert.equal(response.status, 201);
    const bought = purchaseResponseSchema.parse(await response.json());
    assert.deepEqual([bought.purchase.status, bought.purchase.credits, bought.credits.balance], ["paid", 2200, before + 2200]);

    const unknown = await s.post("/v1/billing/store/mock", { productId: "credits_1" });
    assert.equal(apiErrorSchema.parse(await unknown.json()).error.code, "VALIDATION_FAILED");
    // Only the mock sells without a store.
    assert.equal((await setup({ storeBilling: live }).post("/v1/billing/store/mock", { productId: "credits_500" })).status, 404);
    assert.equal((await setup().post("/v1/billing/store/mock", { productId: "credits_500" })).status, 404);
});

test("only webhooks signed with our secret, and recent, are read", async () => {
    const s = setup({ storeBilling: live });
    const id = await userId(s);
    const before = await balance(s);
    const body = event({ app_user_id: id });
    assert.equal((await deliver(s, body, { signature: "" })).status, 401);
    assert.equal((await deliver(s, body, { secret: "someone else's" })).status, 401);
    assert.equal((await deliver(s, body, { signature: "t=1,v1=00" })).status, 401);
    const old = signStoreWebhook(JSON.stringify(body), SECRET, s.now() - 10 * 60 * 1000);
    assert.equal((await deliver(s, body, { signature: old })).status, 401);
    assert.equal(await balance(s), before);
    // Without in-app purchases nothing is accepted.
    assert.equal((await deliver(setup(), body)).status, 401);
});

test("a purchase adds its credits once, however often it's delivered, and is listed for the app", async () => {
    const s = setup({ storeBilling: live });
    const id = await userId(s);
    const before = await balance(s);
    const since = new Date(s.now()).toISOString();
    const body = event({ app_user_id: id });
    assert.equal((await deliver(s, body)).status, 200);
    assert.equal((await deliver(s, body)).status, 200);
    assert.equal((await deliver(s, event({ app_user_id: id, id: "evt_retry_with_new_id" }))).status, 200);
    assert.equal(await balance(s), before + 500);

    const { purchases } = purchasesResponseSchema.parse(await (await s.call(`/v1/billing/purchases?since=${encodeURIComponent(since)}`)).json());
    assert.equal(purchases.length, 1);
    assert.deepEqual([purchases[0].packId, purchases[0].status, purchases[0].price], ["pack_500", "paid", { amount: 499, currency: "eur" }]);
    const row = (await s.services.store.purchaseByTransaction("app_store", "2000000123"))!;
    assert.equal(row.sandbox, false);
    // Other accounts don't see it; a bad `since` is refused.
    assert.deepEqual(purchasesResponseSchema.parse(await (await s.call(`/v1/billing/purchases?since=${encodeURIComponent(since)}`, { user: "bob0001" })).json()).purchases, []);
    assert.equal((await s.call("/v1/billing/purchases?since=yesterday")).status, 422);

    // The same transaction id from another store is another purchase.
    await deliver(s, event({ app_user_id: id, store: "PLAY_STORE", environment: "SANDBOX" }));
    assert.equal(await balance(s), before + 1000);
    assert.equal((await s.services.store.purchaseByTransaction("play_store", "2000000123"))!.sandbox, true);
});

test("purchases that aren't ours to credit are acknowledged and ignored", async () => {
    const s = setup({ storeBilling: { ...live, allowSandbox: false } });
    const id = await userId(s);
    const before = await balance(s);
    for (const body of [
        event({ app_user_id: id, product_id: "pro_monthly", transaction_id: "t1" }),
        event({ app_user_id: "u_nobody", transaction_id: "t2" }),
        event({ app_user_id: id, environment: "SANDBOX", transaction_id: "t3" }),
        event({ app_user_id: id, type: "INITIAL_PURCHASE", transaction_id: "t4" }),
        event({ app_user_id: id, transaction_id: null }),
        { not: "a RevenueCat event" },
    ]) assert.equal((await deliver(s, body)).status, 200);
    assert.equal(await balance(s), before);

    // A purchase made before logging in to RevenueCat carries our id as an alias.
    await deliver(s, event({ app_user_id: "$RCAnonymousID:abc", original_app_user_id: "$RCAnonymousID:abc", aliases: ["$RCAnonymousID:abc", id], transaction_id: "t5", product_id: "credits_6000:p1" }));
    assert.equal(await balance(s), before + 6000);
});

test("a refund takes the credits back once; a refund of something unknown changes nothing", async () => {
    const s = setup({ storeBilling: live });
    const id = await userId(s);
    const before = await balance(s);
    await deliver(s, event({ app_user_id: id }));
    const refund = event({ app_user_id: id, type: "CANCELLATION", cancel_reason: "CUSTOMER_SUPPORT", price: -5.4 });
    assert.equal((await deliver(s, refund)).status, 200);
    assert.equal((await deliver(s, refund)).status, 200);
    assert.equal(await balance(s), before);
    const row = (await s.services.store.purchaseByTransaction("app_store", "2000000123"))!;
    assert.equal(row.status, "refunded");
    assert.ok(row.refundedAt);
    const { purchases } = purchasesResponseSchema.parse(await (await s.call(`/v1/billing/purchases?since=${encodeURIComponent(new Date(0).toISOString())}`)).json());
    assert.equal(purchases[0].status, "refunded");

    // A purchase delivered again after its refund doesn't add the credits again.
    await deliver(s, event({ app_user_id: id }));
    assert.equal(await balance(s), before);
    // Other cancellations and unknown transactions don't touch the balance.
    await deliver(s, event({ app_user_id: id, transaction_id: "other" }));
    await deliver(s, event({ app_user_id: id, transaction_id: "other", type: "CANCELLATION", cancel_reason: "UNSUBSCRIBE" }));
    await deliver(s, event({ app_user_id: id, transaction_id: "never", type: "CANCELLATION", cancel_reason: "CUSTOMER_SUPPORT" }));
    assert.equal(await balance(s), before + 500);
});

test("deleting the account keeps store purchases for the books, paid or refunded", async () => {
    const s = setup({ storeBilling: live });
    const id = await userId(s);
    await deliver(s, event({ app_user_id: id, transaction_id: "kept" }));
    await deliver(s, event({ app_user_id: id, transaction_id: "refunded" }));
    await deliver(s, event({ app_user_id: id, transaction_id: "refunded", type: "CANCELLATION", cancel_reason: "CUSTOMER_SUPPORT" }));
    await s.services.store.deleteAccount(id);
    assert.equal((await s.services.store.purchaseByTransaction("app_store", "kept"))?.status, "paid");
    assert.equal((await s.services.store.purchaseByTransaction("app_store", "refunded"))?.status, "refunded");
    // Purchases reported for a deleted account add nothing.
    await deliver(s, event({ app_user_id: id, transaction_id: "late" }));
    assert.equal(await s.services.store.purchaseByTransaction("app_store", "late"), undefined);
});

test("sandbox allowlist permits designated review accounts while refusing general sandbox purchases, and REFUND_REVERSED restores credits", async () => {
    const s = setup({ storeBilling: { ...live, allowSandbox: false, sandboxAllowlist: ["review@fantasmai.com"] } });
    const aliceId = await userId(s, "alice01");
    const reviewer = await s.services.store.ensureUser({ externalId: "supabase:rev-1", email: "review@fantasmai.com", locale: "en", signupCredits: 0 });
    await deliver(s, event({ app_user_id: aliceId, environment: "SANDBOX", transaction_id: "sb-blocked" }));
    assert.equal(await s.services.store.purchaseByTransaction("app_store", "sb-blocked"), undefined);
    await deliver(s, event({ app_user_id: reviewer.id, environment: "SANDBOX", transaction_id: "sb-allowed" }));
    assert.equal((await s.services.store.balance(reviewer.id)).balance, 500);

    // REFUND_REVERSED restores a refunded purchase once.
    await deliver(s, event({ app_user_id: reviewer.id, transaction_id: "sb-allowed", type: "CANCELLATION", cancel_reason: "CUSTOMER_SUPPORT" }));
    assert.equal((await s.services.store.balance(reviewer.id)).balance, 0);
    await deliver(s, event({ app_user_id: reviewer.id, transaction_id: "sb-allowed", type: "REFUND_REVERSED" }));
    assert.equal((await s.services.store.balance(reviewer.id)).balance, 500);
    await deliver(s, event({ app_user_id: reviewer.id, transaction_id: "sb-allowed", type: "REFUND_REVERSED" }));
    assert.equal((await s.services.store.balance(reviewer.id)).balance, 500, "idempotent reversal");
    // The store may still refund it for good.
    await deliver(s, event({ app_user_id: reviewer.id, transaction_id: "sb-allowed", type: "CANCELLATION", cancel_reason: "CUSTOMER_SUPPORT" }));
    assert.equal((await s.services.store.balance(reviewer.id)).balance, 0);
});
