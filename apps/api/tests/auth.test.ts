import { test } from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { apiErrorSchema, meResponseSchema } from "@fantasmai/contracts";
import { createMockAdapter } from "@fantasmai/model-gateway";
import { createApp } from "../src/app.ts";
import { supabaseAuthenticator } from "../src/auth.ts";
import { loadConfig, testConfig } from "../src/config.ts";
import { createServices } from "../src/services.ts";
import { quietLog, testDatabase } from "./helpers.ts";

const PROJECT = "https://abcd1234.supabase.co";
const NOW = Date.parse("2026-12-04T10:00:00Z");

async function signingKeys() {
    const { privateKey, publicKey } = await generateKeyPair("ES256");
    const jwk = { ...(await exportJWK(publicKey)), kid: "key-1", alg: "ES256" };
    const sign = (claims: JWTPayload & Record<string, unknown>, { expiresAt = NOW / 1000 + 3600, issuer = `${PROJECT}/auth/v1`, audience = "authenticated" } = {}) =>
        new SignJWT(claims).setProtectedHeader({ alg: "ES256", kid: "key-1" }).setIssuer(issuer).setAudience(audience).setIssuedAt(NOW / 1000 - 10).setExpirationTime(expiresAt).sign(privateKey);
    return { keys: createLocalJWKSet({ keys: [jwk] }), sign };
}

const user = { sub: "7f1c3c1e-0000-4000-8000-000000000001", email: "ada@example.com", role: "authenticated", is_anonymous: false, aal: "aal1" };

test("Supabase tokens signed with the project's keys sign the user in", async () => {
    const { keys, sign } = await signingKeys();
    const auth = supabaseAuthenticator({ url: PROJECT, keys, now: () => NOW });
    assert.deepEqual(await auth.authenticate(`Bearer ${await sign(user)}`), { externalId: `supabase:${user.sub}`, email: "ada@example.com" });
});

test("expired, foreign, anonymous or tampered tokens are rejected", async () => {
    const { keys, sign } = await signingKeys();
    const other = await signingKeys();
    const auth = supabaseAuthenticator({ url: PROJECT, keys, now: () => NOW });
    const rejected = [
        await sign(user, { expiresAt: NOW / 1000 - 1 }),
        await sign(user, { issuer: "https://someone-else.supabase.co/auth/v1" }),
        await sign(user, { audience: "anon" }),
        await sign({ ...user, is_anonymous: true }),
        await sign({ ...user, role: "service_role" }),
        await other.sign(user),
        (await sign(user)).slice(0, -4) + "AAAA",
        "not-a-jwt",
        `dev_alice01`,
    ];
    for (const token of rejected) assert.equal(await auth.authenticate(`Bearer ${token}`), null, token.slice(0, 40));
    assert.equal(await auth.authenticate(undefined), null);
    assert.equal(await auth.authenticate(`Basic ${await sign(user)}`), null);
});

test("legacy HS256 tokens are checked with Supabase Auth's /user endpoint, briefly cached", async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    let status = 200;
    const fetch = async (url: string, init?: RequestInit) => {
        calls.push({ url, headers: init?.headers as Record<string, string> });
        return new Response(JSON.stringify(status === 200 ? { id: "u-legacy", email: "old@example.com", is_anonymous: false } : { msg: "invalid" }), { status });
    };
    let clock = NOW;
    const legacy = await new SignJWT({ sub: "u-legacy", role: "authenticated" }).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode("legacy-secret"));
    const auth = supabaseAuthenticator({ url: PROJECT, publishableKey: "sb_publishable_test", fetch, now: () => clock });
    assert.deepEqual(await auth.authenticate(`Bearer ${legacy}`), { externalId: "supabase:u-legacy", email: "old@example.com" });
    assert.deepEqual(await auth.authenticate(`Bearer ${legacy}`), { externalId: "supabase:u-legacy", email: "old@example.com" });
    assert.equal(calls.length, 1, "second check came from the cache");
    assert.equal(calls[0].url, `${PROJECT}/auth/v1/user`);
    assert.equal(calls[0].headers.apikey, "sb_publishable_test");
    assert.equal(calls[0].headers.Authorization, `Bearer ${legacy}`);

    clock += 61_000;
    status = 401;
    assert.equal(await auth.authenticate(`Bearer ${legacy}`), null, "revoked session");
    status = 503;
    clock += 61_000;
    await assert.rejects(auth.authenticate(`Bearer ${legacy}`), /HTTP 503/, "an outage fails the request instead of signing the user out");

    const noKey = supabaseAuthenticator({ url: PROJECT, fetch, now: () => clock });
    assert.equal(await noKey.authenticate(`Bearer ${legacy}`), null, "without a publishable key legacy tokens can't be checked");
});

test("the API signs Supabase users in, keeps their email current, and refuses dev tokens", async () => {
    const { keys, sign } = await signingKeys();
    const services = createServices({
        config: testConfig({ auth: { mode: "supabase", url: PROJECT } }),
        database: testDatabase(),
        adapters: { bfl: createMockAdapter({ provider: "bfl" }) },
        auth: supabaseAuthenticator({ url: PROJECT, keys, now: () => NOW }),
        now: () => NOW,
        log: quietLog,
    });
    const app = createApp(services);
    const me = async (token: string) => app.request("/v1/me", { headers: { Authorization: `Bearer ${token}` } });

    const first = meResponseSchema.parse(await (await me(await sign(user))).json());
    assert.equal(first.user.email, "ada@example.com");
    assert.equal(first.credits.balance, 100);
    const renamed = meResponseSchema.parse(await (await me(await sign({ ...user, email: "ada@new.example" }))).json());
    assert.equal(renamed.user.id, first.user.id);
    assert.equal(renamed.user.email, "ada@new.example");
    assert.equal(renamed.credits.balance, 100, "no second signup grant");

    const dev = await me("dev_alice01");
    assert.equal(dev.status, 401);
    assert.equal(apiErrorSchema.parse(await dev.json()).error.code, "UNAUTHENTICATED");
});

test("config picks the sign-in mode and refuses unsafe production settings", () => {
    assert.deepEqual(loadConfig({}).auth, { mode: "dev" });
    assert.deepEqual(loadConfig({ SUPABASE_URL: `${PROJECT}/`, SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x" }).auth, { mode: "supabase", url: PROJECT, publishableKey: "sb_publishable_x" });
    assert.deepEqual(loadConfig({ SUPABASE_URL: PROJECT, AUTH_MODE: "dev" }).auth, { mode: "dev" });
    assert.throws(() => loadConfig({ AUTH_MODE: "supabase" }), /needs SUPABASE_URL/);
    assert.throws(() => loadConfig({ AUTH_MODE: "magic" }), /must be "supabase" or "dev"/);
    assert.throws(() => loadConfig({ NODE_ENV: "production", MEDIA_SIGNING_SECRET: "s" }), /can't run in production/);
    assert.throws(() => loadConfig({ NODE_ENV: "production", SUPABASE_URL: PROJECT }), /MEDIA_SIGNING_SECRET/);
    assert.throws(() => loadConfig({ NODE_ENV: "production", SUPABASE_URL: PROJECT, MEDIA_SIGNING_SECRET: "s" }), /too short/);
    const SECRET = "0123456789abcdef0123456789abcdef";
    assert.throws(() => loadConfig({ NODE_ENV: "production", SUPABASE_URL: PROJECT, MEDIA_SIGNING_SECRET: SECRET }), /PUBLIC_BASE_URL/);
    assert.throws(() => loadConfig({ NODE_ENV: "production", SUPABASE_URL: PROJECT, MEDIA_SIGNING_SECRET: SECRET, PUBLIC_BASE_URL: "http://api.example" }), /PUBLIC_BASE_URL/);
    const safe = { NODE_ENV: "production", SUPABASE_URL: PROJECT, MEDIA_SIGNING_SECRET: SECRET, PUBLIC_BASE_URL: "https://api.example" };
    assert.throws(() => loadConfig(safe), /DATABASE_URL/);
    assert.throws(() => loadConfig({ ...safe, DATABASE_URL: "postgresql://db.example/fantasmai" }), /CORS_ORIGINS/);
    const production = loadConfig({ ...safe, DATABASE_URL: "postgresql://db.example/fantasmai", CORS_ORIGINS: "https://app.example" });
    assert.equal(production.production, true);
    assert.equal(production.databaseUrl, "postgresql://db.example/fantasmai");
    assert.deepEqual(production.corsOrigins, ["https://app.example"]);
    assert.equal(production.auth.mode === "supabase" && production.auth.allowLegacyHs256, undefined, "legacy HS256 off by default");
});
