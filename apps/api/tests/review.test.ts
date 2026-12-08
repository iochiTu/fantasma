import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { reviewPassword, setUpReviewAccount, supabaseUserAdmin, type UserAdmin } from "../src/review.ts";
import { Store } from "../src/store.ts";
import { testDatabase } from "./helpers.ts";

/** Supabase Auth users in memory, recording what was done to them. */
function fakeAdmin() {
    const users = new Map<string, { id: string; email: string; password: string }>();
    const admin: UserAdmin = {
        async findByEmail(email) {
            return [...users.values()].find((user) => user.email === email.toLowerCase());
        },
        async create(email, password) {
            const user = { id: randomUUID(), email, password };
            users.set(user.id, user);
            return user;
        },
        async setPassword(id, password) {
            users.get(id)!.password = password;
        },
        async remove(id) {
            users.delete(id);
        },
    };
    return { users, admin };
}

const EMAIL = "AppReview@Example.com";

test("the review account is created with its password and topped up to the credits asked for", async () => {
    const { users, admin } = fakeAdmin();
    const store = new Store(testDatabase());
    const account = await setUpReviewAccount({ admin, store, email: EMAIL, password: "first-Pass1", credits: 300, signupCredits: 200 });
    assert.equal(users.size, 1);
    const [user] = users.values();
    assert.deepEqual([user.email, user.password], ["appreview@example.com", "first-Pass1"]);
    assert.equal(account.externalId, `supabase:${user.id}`);
    assert.deepEqual([account.createdSignIn, account.replacedDeleted, account.available, account.added], [true, false, 300, 100]);
    const entries = await store.creditEntries(account.userId);
    assert.deepEqual(entries.map((entry) => [entry.reason, entry.delta]).sort(), [["adjustment", 100], ["signup_grant", 200]]);
});

test("running it again sets a new password and only adds what was spent", async () => {
    const { users, admin } = fakeAdmin();
    const store = new Store(testDatabase());
    const first = await setUpReviewAccount({ admin, store, email: EMAIL, password: "first-Pass1", credits: 300, signupCredits: 200 });
    await store.grantCredits(first.userId, -40, "adjustment");
    const second = await setUpReviewAccount({ admin, store, email: EMAIL, password: "second-Pass2", credits: 300, signupCredits: 200 });
    assert.equal(second.userId, first.userId);
    assert.deepEqual([second.createdSignIn, second.available, second.added], [false, 300, 40]);
    assert.equal([...users.values()][0].password, "second-Pass2");
    // A balance above the target is left alone.
    const third = await setUpReviewAccount({ admin, store, email: EMAIL, password: "third-Pass3", credits: 100, signupCredits: 200 });
    assert.deepEqual([third.available, third.added], [300, 0]);
});

test("a review account a reviewer deleted is made again with a new sign-in", async () => {
    const { users, admin } = fakeAdmin();
    const store = new Store(testDatabase());
    const first = await setUpReviewAccount({ admin, store, email: EMAIL, password: "first-Pass1", credits: 300, signupCredits: 200 });
    // Deleting the account in the app, on an API without SUPABASE_SECRET_KEY: the sign-in stays behind.
    await store.deleteAccount(first.userId);
    const again = await setUpReviewAccount({ admin, store, email: EMAIL, password: "second-Pass2", credits: 300, signupCredits: 200 });
    assert.notEqual(again.userId, first.userId);
    assert.notEqual(again.externalId, first.externalId);
    assert.deepEqual([again.createdSignIn, again.replacedDeleted, again.available], [true, true, 300]);
    assert.equal(users.size, 1);
    // The address already had its signup grant, so the credits come from the top-up alone.
    assert.deepEqual((await store.creditEntries(again.userId)).map((entry) => [entry.reason, entry.delta]), [["adjustment", 300]]);
});

test("generated passwords are 16 letters and digits with both cases", () => {
    for (let i = 0; i < 2000; i++) assert.match(reviewPassword(), /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)[A-Za-z\d]{16}$/);
});

test("the Supabase admin client finds users across pages and sends the secret key", async () => {
    const calls: { url: string; method: string; body?: string; key: string | null }[] = [];
    const page = (n: number, emails: string[]) => ({ users: emails.map((email, i) => ({ id: `id-${n}-${i}`, email })) });
    const filler = Array.from({ length: 1000 }, (_, i) => `user${i}@example.com`);
    const admin = supabaseUserAdmin({
        url: "https://auth.example.com/",
        secretKey: "sb_secret_test",
        fetch: async (url, init) => {
            calls.push({ url, method: init?.method ?? "GET", body: init?.body as string | undefined, key: new Headers(init?.headers).get("apikey") });
            if (url.endsWith("page=1&per_page=1000")) return Response.json(page(1, filler));
            if (url.endsWith("page=2&per_page=1000")) return Response.json(page(2, ["other@example.com", "appreview@example.com"]));
            if (init?.method === "POST") return Response.json({ id: "new-id", email: "x@example.com" });
            return new Response("{}", { status: url.includes("missing") ? 404 : 200 });
        },
    });
    assert.deepEqual(await admin.findByEmail(EMAIL), { id: "id-2-1", email: "appreview@example.com" });
    assert.equal(await admin.findByEmail("nobody@example.com"), undefined);
    assert.equal((await admin.create("x@example.com", "pw")).id, "new-id");
    await admin.setPassword("abc", "pw2");
    await assert.rejects(admin.remove("missing"), /HTTP 404/);
    assert.ok(calls.every((call) => call.key === "sb_secret_test" && call.url.startsWith("https://auth.example.com/auth/v1/admin/users")));
    assert.deepEqual(JSON.parse(calls.find((call) => call.method === "POST")!.body!), { email: "x@example.com", password: "pw", email_confirm: true });
    assert.deepEqual(JSON.parse(calls.find((call) => call.method === "PUT")!.body!), { password: "pw2", email_confirm: true });
});
