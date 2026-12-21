import { test } from "node:test";
import assert from "node:assert/strict";
import { apiErrorSchema, billingResponseSchema, checkoutResponseSchema, creditsResponseSchema, purchaseResponseSchema, purchasesResponseSchema } from "@fantasmai/contracts";
import Stripe from "stripe";
import { mockPayments, parsePacks, stripePayments, WebhookSignatureError, type CheckoutInput, type CheckoutState, type PaymentProvider } from "../src/billing.ts";
import { setup, type Setup } from "./helpers.ts";

const RETURN_URL = "http://localhost:3100/canvas?view=1#top";

/** A payment provider the test drives: checkouts start open and unpaid until the test says otherwise. */
function fakePayments() {
    const sessions = new Map<string, CheckoutState>();
    const created: CheckoutInput[] = [];
    let down = false;
    const provider: PaymentProvider & { created: CheckoutInput[]; sessions: Map<string, CheckoutState>; checks: number; down(value: boolean): void } = {
        name: "stripe",
        mode: "test",
        created,
        sessions,
        checks: 0,
        down(value) { down = value; },
        async createCheckout(input) {
            if (down) throw new Error("payments down");
            created.push(input);
            const id = `cs_${created.length}`;
            sessions.set(id, { id, purchaseId: input.purchaseId, status: "open", paid: false });
            return { id, url: `https://checkout.example/${id}` };
        },
        async getCheckout(id) {
            provider.checks++;
            return sessions.get(id)!;
        },
        async readWebhook(payload, signature) {
            if (signature !== "signed") throw new WebhookSignatureError("bad signature");
            return (JSON.parse(payload) as { checkout?: CheckoutState }).checkout ?? null;
        },
    };
    return provider;
}

const balance = async (s: Setup, user = "alice01") => creditsResponseSchema.parse(await (await s.call("/v1/credits", { user })).json()).credits.balance;
const checkout = (s: Setup, body: Record<string, unknown> = {}, user?: string) => s.post("/v1/billing/checkout", { packId: "pack_500", returnUrl: RETURN_URL, ...body }, user);
const purchase = async (s: Setup, id: string, user?: string) => purchaseResponseSchema.parse(await (await s.call(`/v1/billing/purchases/${id}`, { user })).json());
const webhook = (s: Setup, checkout: CheckoutState | null, signature = "signed") =>
    s.app.request("/v1/billing/webhook", { method: "POST", body: JSON.stringify({ checkout }), headers: { "Stripe-Signature": signature } });

test("packs are listed only where payments are set up", async () => {
    const off = billingResponseSchema.parse(await (await setup().call("/v1/billing")).json());
    assert.deepEqual(off, { enabled: false, packs: [] });
    const refused = await checkout(setup());
    assert.equal(refused.status, 503);
    assert.equal(apiErrorSchema.parse(await refused.json()).error.code, "PAYMENTS_UNAVAILABLE");

    const on = billingResponseSchema.parse(await (await setup({ payments: mockPayments() }).call("/v1/billing")).json());
    assert.equal(on.mode, "mock");
    assert.deepEqual(on.packs.map((pack) => [pack.id, pack.credits, pack.price.amount, pack.price.currency]), [["pack_500", 500, 500, "usd"], ["pack_2200", 2200, 2000, "usd"], ["pack_6000", 6000, 5000, "usd"]]);
});

test("the development mock returns straight to the app, and the purchase is paid when it asks", async () => {
    const s = setup({ payments: mockPayments() });
    const started = await checkout(s);
    assert.equal(started.status, 201, await started.clone().text());
    const { purchase: pending, url } = checkoutResponseSchema.parse(await started.json());
    assert.equal(pending.status, "pending");
    assert.equal(url, `http://localhost:3100/canvas?view=1&purchase=${pending.id}`, "the return URL keeps its query, loses its hash, gains the purchase id");
    assert.equal(await balance(s), 100, "nothing is added before payment");

    const paid = await purchase(s, pending.id);
    assert.equal(paid.purchase.status, "paid");
    assert.equal(paid.credits.balance, 600);
    assert.equal((await purchase(s, pending.id)).credits.balance, 600, "asking again adds nothing");
    const entries = creditsResponseSchema.parse(await (await s.call("/v1/credits")).json()).entries;
    assert.deepEqual(entries.filter((entry) => entry.reason === "purchase").map((entry) => [entry.delta, entry.purchaseId]), [[500, pending.id]]);
});

test("checkout checks the pack, where the payment page may return to, and who's asking", async () => {
    const s = setup({ payments: mockPayments() });
    const fields = async (response: Response) => apiErrorSchema.parse(await response.json()).error.fields;
    assert.deepEqual(await fields(await checkout(s, { packId: "pack_1" })), { packId: ["unknown"] });
    assert.deepEqual(await fields(await checkout(s, { returnUrl: "https://evil.example/" })), { returnUrl: ["origin_not_allowed"] });
    assert.equal((await checkout(s, { returnUrl: "javascript:alert(1)" })).status, 422);
    assert.equal((await checkout(s, { returnUrl: "http://device-b.localhost:3100/" })).status, 201, "any localhost origin in development");

    const prod = setup({ payments: mockPayments(), config: { corsOrigins: ["https://app.fantasmai.com"] } });
    assert.equal((await checkout(prod, { returnUrl: "https://app.fantasmai.com/" })).status, 201);
    assert.equal((await checkout(prod, { returnUrl: "http://localhost:3100/" })).status, 422, "only the configured origins once there are some");

    const { purchase: mine } = checkoutResponseSchema.parse(await (await checkout(s)).json());
    assert.equal((await s.call(`/v1/billing/purchases/${mine.id}`, { user: "bob0001" })).status, 404, "another account's purchase");
});

test("a webhook pays a purchase once; returning afterwards needn't ask the provider", async () => {
    const payments = fakePayments();
    const s = setup({ payments });
    const { purchase: started, url } = checkoutResponseSchema.parse(await (await checkout(s, { packId: "pack_2200" }, "carol01")).json());
    assert.equal(url, "https://checkout.example/cs_1");
    const input = payments.created[0];
    assert.equal(input.productName, "2,200 Fantasmai credits");
    assert.equal(input.successUrl, `http://localhost:3100/canvas?view=1&purchase=${started.id}`);
    assert.equal(input.cancelUrl, "http://localhost:3100/canvas?view=1");
    assert.equal(input.email, undefined, "dev accounts have no email");

    assert.equal((await purchase(s, started.id, "carol01")).purchase.status, "pending", "open and unpaid");
    const paid = { ...payments.sessions.get("cs_1")!, status: "complete" as const, paid: true };
    assert.equal((await webhook(s, paid)).status, 200);
    assert.equal((await webhook(s, paid)).status, 200, "Stripe may send an event twice");
    assert.equal(await balance(s, "carol01"), 2300);
    const checks = payments.checks;
    assert.equal((await purchase(s, started.id, "carol01")).purchase.status, "paid");
    assert.equal(payments.checks, checks, "a paid purchase isn't checked again");
});

test("expired and failed checkouts add nothing, but a payment reported later still counts", async () => {
    const payments = fakePayments();
    const s = setup({ payments });
    const first = checkoutResponseSchema.parse(await (await checkout(s)).json()).purchase;
    await webhook(s, { id: "cs_1", purchaseId: first.id, status: "expired", paid: false });
    assert.equal((await purchase(s, first.id)).purchase.status, "expired");

    const second = checkoutResponseSchema.parse(await (await checkout(s)).json()).purchase;
    await webhook(s, { id: "cs_2", purchaseId: second.id, status: "complete", paid: false, failed: true });
    assert.equal((await purchase(s, second.id)).purchase.status, "failed");
    assert.equal(await balance(s), 100);

    await webhook(s, { id: "cs_1", purchaseId: first.id, status: "complete", paid: true });
    assert.equal((await purchase(s, first.id)).purchase.status, "paid");
    assert.equal(await balance(s), 600);
});

test("webhooks must be signed, and ones for other checkouts are ignored", async () => {
    const payments = fakePayments();
    const s = setup({ payments });
    const { purchase: started } = checkoutResponseSchema.parse(await (await checkout(s)).json());
    const paid: CheckoutState = { id: "cs_1", purchaseId: started.id, status: "complete", paid: true };
    assert.equal((await webhook(s, paid, "forged")).status, 400);
    assert.equal((await s.app.request("/v1/billing/webhook", { method: "POST", body: "{}" })).status, 400, "no signature");
    assert.equal((await webhook(s, { id: "cs_other", purchaseId: "pur_nope", status: "complete", paid: true })).status, 200);
    assert.equal((await webhook(s, { ...paid, purchaseId: "pur_someone_else" })).status, 200);
    assert.equal(await balance(s), 100, "nothing was added");
    assert.equal((await webhook(s, null)).status, 200, "events we don't use are acknowledged");
    assert.equal((await setup().app.request("/v1/billing/webhook", { method: "POST", body: "{}", headers: { "Stripe-Signature": "signed" } })).status, 400, "payments off");
});

test("a provider failure fails the purchase, and checkouts per hour are limited", async () => {
    const payments = fakePayments();
    const s = setup({ payments });
    payments.down(true);
    const refused = await checkout(s);
    assert.equal(refused.status, 503);
    assert.equal(apiErrorSchema.parse(await refused.json()).error.code, "PAYMENTS_UNAVAILABLE");
    payments.down(false);
    for (let i = 1; i < 20; i++) assert.equal((await checkout(s)).status, 201);
    assert.equal((await checkout(s)).status, 429);
});

test("the Stripe provider opens Checkout in the user's language and verifies real webhook signatures", async () => {
    const requests: { url: string; body: URLSearchParams; headers: Headers }[] = [];
    const fakeStripe: typeof globalThis.fetch = async (input, init) => {
        requests.push({ url: String(input), body: new URLSearchParams(String(init?.body ?? "")), headers: new Headers(init?.headers) });
        const session = { id: "cs_test_1", object: "checkout.session", url: "https://checkout.stripe.com/c/pay/cs_test_1", status: "open", payment_status: "unpaid", client_reference_id: null };
        return new Response(JSON.stringify(session), { status: 200, headers: { "Content-Type": "application/json", "Request-Id": "req_1" } });
    };
    const secret = "whsec_test_secret";
    const payments = stripePayments({ secretKey: "sk_test_123", webhookSecret: secret, fetch: fakeStripe });
    assert.equal(payments.mode, "test");
    assert.equal(stripePayments({ secretKey: "sk_live_123" }).mode, "live");
    const s = setup({ payments });
    const started = await s.call("/v1/billing/checkout", { method: "POST", body: JSON.stringify({ packId: "pack_500", returnUrl: "http://localhost:3100/" }), headers: { "Accept-Language": "pt-BR" } });
    assert.equal(started.status, 201, await started.clone().text());
    const { purchase: pending, url } = checkoutResponseSchema.parse(await started.json());
    assert.equal(url, "https://checkout.stripe.com/c/pay/cs_test_1");

    const sent = requests[0];
    assert.equal(sent.url, "https://api.stripe.com/v1/checkout/sessions");
    assert.equal(sent.headers.get("Idempotency-Key"), `checkout_${pending.id}`);
    assert.equal(sent.body.get("mode"), "payment");
    assert.equal(sent.body.get("locale"), "pt-BR");
    assert.equal(sent.body.get("client_reference_id"), pending.id);
    assert.equal(sent.body.get("line_items[0][price_data][unit_amount]"), "500");
    assert.equal(sent.body.get("line_items[0][price_data][currency]"), "usd");
    assert.equal(sent.body.get("line_items[0][price_data][product_data][name]"), "500 créditos do Fantasmai");
    assert.equal(sent.body.get("line_items[0][price_data][product_data][tax_code]"), "txcd_10105001", "Managed Payments needs a tax code");
    assert.equal(sent.body.get("success_url"), `http://localhost:3100/?purchase=${pending.id}`);
    assert.equal(sent.body.get("metadata[purchase_id]"), pending.id);
    assert.equal(sent.body.get("payment_intent_data[metadata][purchase_id]"), pending.id);
    assert.ok(Number(sent.body.get("expires_at")) > 0);

    const payload = JSON.stringify({
        id: "evt_1", object: "event", type: "checkout.session.completed",
        data: { object: { id: "cs_test_1", object: "checkout.session", client_reference_id: pending.id, payment_intent: "pi_test_1", status: "complete", payment_status: "paid" } },
    });
    const post = (body: string, signature: string) => s.app.request("/v1/billing/webhook", { method: "POST", body, headers: { "Stripe-Signature": signature, "Content-Type": "application/json" } });
    assert.equal((await post(payload, await Stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: "whsec_wrong" }))).status, 400);
    assert.equal((await post(payload, await Stripe.webhooks.generateTestHeaderStringAsync({ payload, secret }))).status, 200);
    assert.equal(await balance(s), 600);

    // charge.refunded matches by payment_intent and takes back credits once; replaying checkout.completed does not un-refund.
    const refundPayload = JSON.stringify({
        id: "evt_2", object: "event", type: "charge.refunded",
        data: { object: { id: "ch_test_1", object: "charge", payment_intent: "pi_test_1", refunded: true, amount_refunded: 500 } },
    });
    assert.equal((await post(refundPayload, await Stripe.webhooks.generateTestHeaderStringAsync({ payload: refundPayload, secret }))).status, 200);
    assert.equal(await balance(s), 100);
    assert.equal((await post(payload, await Stripe.webhooks.generateTestHeaderStringAsync({ payload, secret }))).status, 200);
    assert.equal(await balance(s), 100, "replaying completed checkout after refund does not re-credit");
});

test("packs are configured as credits:price in one currency", () => {
    assert.deepEqual(parsePacks("2200:20, 500:4.99", "USD").map((pack) => [pack.id, pack.price.amount, pack.price.currency]), [["pack_500", 499, "usd"], ["pack_2200", 2000, "usd"]], "sorted by size, price in cents");
    assert.deepEqual(parsePacks("500:800", "jpy")[0].price, { amount: 800, currency: "jpy" }, "yen have no smaller unit");
    assert.throws(() => parsePacks("500", "usd"), /credits:price/);
    assert.throws(() => parsePacks("500:5,500:6", "usd"), /same number/);
    assert.throws(() => parsePacks("500:5", "dollars"), /three-letter/);
});

test("credits ledger and purchase history paginate cleanly without since", async () => {
    const s = setup({ payments: mockPayments() });
    for (let i = 0; i < 3; i++) {
        const res = await checkout(s);
        assert.equal(res.status, 201);
        const { purchase: created } = checkoutResponseSchema.parse(await res.json());
        await purchase(s, created.id);
    }

    const p1 = purchasesResponseSchema.parse(await (await s.call("/v1/billing/purchases?limit=2")).json());
    assert.equal(p1.purchases.length, 2);
    assert.ok(p1.nextCursor);
    const p2 = purchasesResponseSchema.parse(await (await s.call(`/v1/billing/purchases?limit=2&cursor=${encodeURIComponent(p1.nextCursor!)}`)).json());
    assert.equal(p2.purchases.length, 1);
    assert.equal(p2.nextCursor, undefined);
    assert.equal(new Set([...p1.purchases, ...p2.purchases].map((p) => p.id)).size, 3);

    const c1 = creditsResponseSchema.parse(await (await s.call("/v1/credits?limit=2")).json());
    assert.equal(c1.entries.length, 2);
    assert.ok(c1.nextCursor);
    const c2 = creditsResponseSchema.parse(await (await s.call(`/v1/credits?limit=2&cursor=${encodeURIComponent(c1.nextCursor!)}`)).json());
    assert.equal(c2.entries.length, 2);
    assert.equal(c2.nextCursor, undefined);
    assert.equal(new Set([...c1.entries, ...c2.entries].map((e) => e.id)).size, 4, "1 signup grant + 3 pack purchases");
});

/** A paid 500-credit purchase of alice's on Stripe, and a way to deliver signed events about it. `disputes`: what Stripe answers when asked for one. */
async function paidOnStripe() {
    const secret = "whsec_test_secret";
    const disputes = new Map<string, Record<string, unknown>>();
    const fakeStripe: typeof globalThis.fetch = async (input) => {
        const url = new URL(String(input));
        const id = url.pathname.match(/^\/v1\/disputes\/(.+)$/)?.[1];
        const found = id ? disputes.get(id) : { id: "cs_1", object: "checkout.session", url: "https://checkout.stripe.com/c/pay/cs_1", status: "open", payment_status: "unpaid" };
        return new Response(JSON.stringify(found ?? { error: { type: "api_error", message: "down" } }), { status: found ? 200 : 400, headers: { "Content-Type": "application/json" } });
    };
    const s = setup({ payments: stripePayments({ secretKey: "sk_test_123", webhookSecret: secret, fetch: fakeStripe }) });
    const { purchase: started } = checkoutResponseSchema.parse(await (await checkout(s)).json());
    const deliver = async (type: string, object: Record<string, unknown>) => {
        const payload = JSON.stringify({ id: `evt_${type}`, object: "event", type, data: { object } });
        const signature = await Stripe.webhooks.generateTestHeaderStringAsync({ payload, secret });
        return (await s.app.request("/v1/billing/webhook", { method: "POST", body: payload, headers: { "Stripe-Signature": signature } })).status;
    };
    assert.equal(await deliver("checkout.session.completed", { id: "cs_1", object: "checkout.session", client_reference_id: started.id, payment_intent: "pi_1", status: "complete", payment_status: "paid" }), 200);
    assert.equal(await balance(s), 600, "100 to start with, and the pack");
    // Tax came on top of the $5.00 pack.
    const refund = (amount: number) => deliver("charge.refunded", { id: "ch_1", object: "charge", payment_intent: "pi_1", amount: 550, amount_refunded: amount, refunded: amount === 550 });
    const dispute = (type: "created" | "closed", current: Record<string, unknown>, event: Record<string, unknown> = current) => {
        disputes.set("dp_1", { id: "dp_1", object: "dispute", payment_intent: "pi_1", currency: "usd", charge: { id: "ch_1", object: "charge", amount: 550, currency: "usd" }, ...current });
        return deliver(`charge.dispute.${type}`, { id: "dp_1", object: "dispute", payment_intent: "pi_1", currency: "usd", charge: "ch_1", ...event });
    };
    return { s, id: started.id, disputes, deliver, refund, dispute };
}

test("a partial refund takes back its share of the credits, and later ones only what they add", async () => {
    const { s, id, refund } = await paidOnStripe();
    assert.equal(await refund(110), 200);
    assert.equal(await balance(s), 500, "a fifth of the payment, tax included, is a fifth of the credits");
    const partly = (await purchase(s, id)).purchase;
    assert.equal(partly.status, "paid", "the rest is still theirs");
    assert.equal(partly.refundedCredits, 100);
    assert.ok(partly.refundedAt);

    assert.equal(await refund(110), 200, "Stripe may send an event twice");
    assert.equal(await balance(s), 500);
    assert.equal(await refund(275), 200);
    assert.equal(await balance(s), 350);
    assert.equal(await refund(110), 200, "or an older one late");
    assert.equal(await balance(s), 350);

    assert.equal(await refund(550), 200);
    assert.equal(await balance(s), 100);
    const refunded = (await purchase(s, id)).purchase;
    assert.equal(refunded.status, "refunded");
    assert.equal(refunded.refundedCredits, 500);
    const { entries } = creditsResponseSchema.parse(await (await s.call("/v1/credits")).json());
    assert.deepEqual(entries.filter((entry) => entry.purchaseId === id).map((entry) => [entry.reason, entry.delta]).reverse(),
        [["purchase", 500], ["purchase_refund", -100], ["purchase_refund", -150], ["purchase_refund", -250]]);
});

test("a dispute takes its share back, and winning it returns the credits once", async () => {
    const { s, id, dispute } = await paidOnStripe();
    assert.equal(await dispute("created", { amount: 550, status: "needs_response" }), 200);
    assert.equal(await balance(s), 100);
    assert.equal((await purchase(s, id)).purchase.status, "refunded");

    assert.equal(await dispute("closed", { amount: 550, status: "won" }), 200);
    assert.equal(await dispute("closed", { amount: 550, status: "won" }), 200);
    assert.equal(await balance(s), 600);
    const won = (await purchase(s, id)).purchase;
    assert.equal(won.status, "paid");
    assert.equal(won.refundedCredits, undefined);
    assert.equal(won.refundedAt, undefined);

    // The event says it was just opened, but Stripe already says it was won.
    assert.equal(await dispute("created", { amount: 550, status: "won" }, { amount: 550, status: "needs_response" }), 200);
    assert.equal(await balance(s), 600);
});

test("a lost dispute keeps the credits, and a refund beside a dispute never takes more than the pack", async () => {
    const { s, id, dispute, refund } = await paidOnStripe();
    await dispute("created", { amount: 275, status: "needs_response" });
    assert.equal(await balance(s), 350, "half the payment is disputed");
    await dispute("closed", { amount: 275, status: "lost" });
    assert.equal(await balance(s), 350);
    await refund(550);
    assert.equal(await balance(s), 100);
    assert.equal((await purchase(s, id)).purchase.refundedCredits, 500);
});

test("a dispute Stripe can't tell us about is left for its retry", async () => {
    const { s, disputes, deliver } = await paidOnStripe();
    disputes.clear();
    assert.ok(await deliver("charge.dispute.created", { id: "dp_9", object: "dispute", payment_intent: "pi_1", amount: 550, currency: "usd", status: "needs_response" }) >= 500);
    assert.equal(await balance(s), 600);
});
