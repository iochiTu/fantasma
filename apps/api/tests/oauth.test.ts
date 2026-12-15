import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { discoverOAuthServerInfo, extractWWWAuthenticateParams } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { apiErrorSchema, apiKeyListSchema, apiKeyResponseSchema, generationJobResponseSchema, meResponseSchema, type GenerationJob } from "@fantasmai/contracts";
import { createMockAdapter } from "@fantasmai/model-gateway";
import { createApp } from "../src/app.ts";
import { oauthGrant, supabaseAuthenticator } from "../src/auth.ts";
import { testConfig, type ApiConfig } from "../src/config.ts";
import { createServices } from "../src/services.ts";
import { quietLog, testDatabase } from "./helpers.ts";

/**
 * OAuth sign-in for agents: Supabase Auth's OAuth 2.1 server issues user access tokens with a `client_id`
 * claim to apps the user approved (claude.ai and ChatGPT connectors, the MCP Inspector). The API treats them
 * like API keys: agent routes only, charged to and capped by the app's own row.
 */

const PROJECT = "https://abcd1234.supabase.co";
const ISSUER = `${PROJECT}/auth/v1`;
const API = "http://api.test";
const CLIENT = "9b2f6c1e-1111-4000-8000-00000000c1a0";
const OTHER_CLIENT = "9b2f6c1e-2222-4000-8000-00000000c1a0";
const user = { sub: "7f1c3c1e-0000-4000-8000-000000000001", email: "ada@example.com", role: "authenticated", is_anonymous: false, aal: "aal1" };

async function setupOAuth(overrides: Partial<ApiConfig> = {}) {
    let clock = Date.parse("2026-12-04T10:00:00Z");
    const now = () => clock;
    const { privateKey, publicKey } = await generateKeyPair("ES256");
    const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "key-1", alg: "ES256" }] });
    const sign = (claims: JWTPayload & Record<string, unknown>) => new SignJWT({ ...user, ...claims })
        .setProtectedHeader({ alg: "ES256", kid: "key-1" }).setIssuer(ISSUER).setAudience("authenticated")
        .setIssuedAt(Math.floor(clock / 1000)).setExpirationTime(Math.floor(clock / 1000) + 3600).sign(privateKey);
    /** A token as Supabase issues it to an OAuth client: the grant's time stays in `amr` across refreshes. */
    const appToken = (clientId = CLIENT, grantedAt = clock) =>
        sign({ client_id: clientId, scope: "email", amr: [{ method: "oauth_provider/authorization_code", timestamp: Math.floor(grantedAt / 1000) }] });
    const services = createServices({
        config: testConfig({ auth: { mode: "supabase", url: PROJECT }, ...overrides }),
        database: testDatabase(),
        adapters: { bfl: createMockAdapter({ provider: "bfl", delayMs: 1000, now }) },
        auth: supabaseAuthenticator({ url: PROJECT, keys, now }),
        now,
        log: quietLog,
    });
    const app = createApp(services);
    const request = (token: string, path: string, init: RequestInit = {}) =>
        app.request(`${API}${path}`, { ...init, headers: { "Content-Type": "application/json", ...init.headers, Authorization: `Bearer ${token}` } });
    const session = await sign({ amr: [{ method: "otp", timestamp: Math.floor(clock / 1000) }] });
    return {
        app, services, sign, appToken, request, session,
        /** The user's own session (the web app). */
        asUser: (path: string, init: RequestInit = {}) => request(session, path, init),
        tick: async (ms: number) => {
            clock += ms;
            await services.runner.tick();
        },
        now,
    };
}

async function error(res: Response) {
    return { status: res.status, ...apiErrorSchema.parse(await res.json()).error };
}

const image = { kind: "image", modelId: "flux-2-pro", prompt: "a red fox in snow" };

test("protected resource metadata points MCP clients at Supabase Auth, readable from any origin", async () => {
    const s = await setupOAuth();
    const root = await s.app.request(`${API}/.well-known/oauth-protected-resource`, { headers: { Origin: "http://localhost:6274" } });
    assert.equal(root.status, 200);
    assert.equal(root.headers.get("Access-Control-Allow-Origin"), "*");
    assert.deepEqual(await root.json(), {
        resource: API, authorization_servers: [ISSUER], bearer_methods_supported: ["header"], scopes_supported: ["email"], resource_name: "Fantasmai",
    });
    const mcp = await (await s.app.request(`${API}/.well-known/oauth-protected-resource/mcp`)).json() as { resource: string };
    assert.equal(mcp.resource, `${API}/mcp`);

    const preflight = await s.app.request(`${API}/.well-known/oauth-protected-resource/mcp`, {
        method: "OPTIONS", headers: { Origin: "https://claude.ai", "Access-Control-Request-Method": "GET" },
    });
    assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), "*");
    const apiCors = await s.app.request(`${API}/v1/models`, { headers: { Origin: "https://evil.example" } });
    assert.equal(apiCors.headers.get("Access-Control-Allow-Origin"), null, "the rest of the API keeps its origin list");

    const proxied = await (await s.app.request(`${API}/.well-known/oauth-protected-resource/mcp`, { headers: { "X-Forwarded-Proto": "https" } })).json() as { resource: string };
    assert.equal(proxied.resource, "https://api.test/mcp", "behind a TLS-ending proxy the public scheme is used");
    const configured = await setupOAuth({ publicBaseUrl: "https://api.fantasmai.example" });
    assert.equal((await (await configured.app.request(`${API}/.well-known/oauth-protected-resource`)).json() as { resource: string }).resource, "https://api.fantasmai.example");

    const dev = createApp(createServices({ config: testConfig(), database: testDatabase(), adapters: {}, log: quietLog }));
    assert.equal((await dev.request(`${API}/.well-known/oauth-protected-resource`)).status, 404, "no authorization server with the dev sign-in");
    const devChallenge = await dev.request(`${API}/mcp`, { method: "POST" });
    assert.equal(devChallenge.headers.get("WWW-Authenticate"), 'Bearer realm="fantasmai"');
});

test("a 401 names the resource metadata, and the MCP SDK discovers the authorization server from it", async () => {
    const s = await setupOAuth();
    const unsigned = await s.app.request(`${API}/mcp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(unsigned.status, 401);
    assert.equal(unsigned.headers.get("WWW-Authenticate"), `Bearer realm="fantasmai", resource_metadata="${API}/.well-known/oauth-protected-resource/mcp"`);
    const rest = await s.app.request(`${API}/v1/me`);
    assert.equal(rest.headers.get("WWW-Authenticate"), `Bearer realm="fantasmai", resource_metadata="${API}/.well-known/oauth-protected-resource"`);

    const { resourceMetadataUrl } = extractWWWAuthenticateParams(unsigned);
    // Supabase's own metadata stands in for the real project's (RFC 8414 path-inserted URL).
    const authorizationServer = {
        issuer: ISSUER, authorization_endpoint: `${ISSUER}/oauth/authorize`, token_endpoint: `${ISSUER}/oauth/token`,
        registration_endpoint: `${ISSUER}/oauth/clients/register`, response_types_supported: ["code"], code_challenge_methods_supported: ["S256"],
    };
    const seen: string[] = [];
    const info = await discoverOAuthServerInfo(`${API}/mcp`, {
        resourceMetadataUrl,
        fetchFn: async (url, init) => {
            seen.push(String(url));
            if (String(url).startsWith(API)) return s.app.request(String(url), init);
            if (String(url) === `${PROJECT}/.well-known/oauth-authorization-server/auth/v1`) return Response.json(authorizationServer);
            return new Response("not found", { status: 404 });
        },
    });
    assert.equal(String(info.authorizationServerUrl), ISSUER);
    assert.equal(info.resourceMetadata?.resource, `${API}/mcp`);
    assert.equal(info.authorizationServerMetadata?.registration_endpoint, `${ISSUER}/oauth/clients/register`);
    assert.ok(seen.includes(`${API}/.well-known/oauth-protected-resource/mcp`));
});

test("an app's token reaches only the agent routes, and its spending is attributed to the app", async () => {
    const s = await setupOAuth();
    const token = await s.appToken();
    const me = meResponseSchema.parse(await (await s.request(token, "/v1/me")).json());
    const own = meResponseSchema.parse(await (await s.asUser("/v1/me")).json());
    assert.equal(me.user.id, own.user.id, "the app acts for the user who approved it");

    for (const [method, path] of [["GET", "/v1/api-keys"], ["POST", "/v1/api-keys"], ["PUT", `/v1/oauth/apps/${CLIENT}`], ["PATCH", "/v1/me"],
        ["POST", "/v1/billing/checkout"], ["GET", "/v1/sync/workspace.json"], ["POST", "/v1/referrals/redeem"]] as const) {
        const res = await s.request(token, path, { method, body: method === "GET" ? undefined : "{}" });
        assert.equal((await error(res)).code, "FORBIDDEN", `${method} ${path}`);
    }

    const started = generationJobResponseSchema.parse(await (await s.request(token, "/v1/generations", { method: "POST", body: JSON.stringify(image) })).json()).job;
    assert.equal(started.heldCredits, 8);
    await s.asUser("/v1/generations", { method: "POST", body: JSON.stringify(image) }); // the user's own, not the app's

    const apps = apiKeyListSchema.parse(await (await s.asUser("/v1/api-keys")).json()).keys;
    assert.equal(apps.length, 1, "the app is listed once, made on first use");
    assert.deepEqual([apps[0].kind, apps[0].clientId, apps[0].name, apps[0].hint, apps[0].creditLimit, apps[0].creditsUsed], ["app", CLIENT, "", "", null, 8]);
    assert.ok(apps[0].lastUsedAt);

    // A refreshed token (same grant, later issue time) and a second app each keep to their own row.
    await s.tick(30 * 60_000);
    const refreshed = await s.appToken(CLIENT, Date.parse("2026-12-04T10:00:00Z"));
    assert.equal((await s.request(refreshed, "/v1/credits")).status, 200);
    assert.equal((await s.request(await s.appToken(OTHER_CLIENT), "/v1/credits")).status, 200);
    const listed = apiKeyListSchema.parse(await (await s.asUser("/v1/api-keys")).json()).keys;
    assert.deepEqual(listed.map((key) => key.clientId).sort(), [CLIENT, OTHER_CLIENT]);
});

test("the consent screen names the app and sets its cap before its first request", async () => {
    const s = await setupOAuth();
    const consent = (clientId: string, body: unknown) => s.asUser(`/v1/oauth/apps/${clientId}`, { method: "PUT", body: JSON.stringify(body) });
    const named = apiKeyResponseSchema.parse(await (await consent(CLIENT, { name: "  Claude  ", creditLimit: 10 })).json()).key;
    assert.deepEqual([named.kind, named.name, named.creditLimit, named.creditsUsed], ["app", "Claude", 10, 0]);
    assert.equal((await error(await consent("not a client id", { name: "x" }))).code, "VALIDATION_FAILED");
    assert.equal((await error(await consent(CLIENT, { name: "x".repeat(65) }))).code, "VALIDATION_FAILED");

    const token = await s.appToken();
    const first = await s.request(token, "/v1/generations", { method: "POST", body: JSON.stringify(image) });
    assert.equal(first.status, 202);
    const capped = await error(await s.request(token, "/v1/generations", { method: "POST", body: JSON.stringify(image) }));
    assert.deepEqual([capped.status, capped.code], [402, "API_KEY_LIMIT_REACHED"], "the app's cap holds like a key's");
    assert.equal((await s.asUser("/v1/generations", { method: "POST", body: JSON.stringify(image) })).status, 202, "the user's session isn't capped");

    // Approving again (reconnecting the same app) updates the same row; an empty name keeps the old one.
    const again = apiKeyResponseSchema.parse(await (await consent(CLIENT, { name: "", creditLimit: null })).json()).key;
    assert.deepEqual([again.id, again.name, again.creditLimit, again.creditsUsed], [named.id, "Claude", null, 8]);
    const kept = apiKeyResponseSchema.parse(await (await consent(CLIENT, { name: "Claude.ai" })).json()).key;
    assert.deepEqual([kept.name, kept.creditLimit], ["Claude.ai", null], "no creditLimit: the cap stays as it was");
    assert.equal((await s.request(token, "/v1/generations", { method: "POST", body: JSON.stringify(image) })).status, 202);

    // Apps don't count toward the API key limit, and PATCH works on them as on keys.
    const patched = apiKeyResponseSchema.parse(await (await s.asUser(`/v1/api-keys/${named.id}`, { method: "PATCH", body: JSON.stringify({ creditLimit: 500 }) })).json()).key;
    assert.equal(patched.creditLimit, 500);
});

test("disconnecting an app stops its tokens, refreshed ones included, until the user approves it again", async () => {
    const s = await setupOAuth();
    const grantedAt = s.now();
    const token = await s.appToken(CLIENT, grantedAt);
    const job = generationJobResponseSchema.parse(await (await s.request(token, "/v1/generations", { method: "POST", body: JSON.stringify(image) })).json()).job;
    const [app] = apiKeyListSchema.parse(await (await s.asUser("/v1/api-keys")).json()).keys;

    await s.tick(60_000);
    assert.equal((await s.asUser(`/v1/api-keys/${app.id}`, { method: "DELETE" })).status, 204);
    const refused = await s.request(token, "/v1/me");
    assert.equal(refused.status, 401);
    assert.match(refused.headers.get("WWW-Authenticate") ?? "", /resource_metadata=/, "the client is sent to sign in again");
    await s.tick(60_000);
    assert.equal((await s.request(await s.appToken(CLIENT, grantedAt), "/v1/me")).status, 401, "a token refreshed from the old grant is refused too");
    assert.deepEqual(apiKeyListSchema.parse(await (await s.asUser("/v1/api-keys")).json()).keys, [], "a disconnected app isn't listed");
    assert.equal((await s.request(await s.appToken(OTHER_CLIENT, grantedAt), "/v1/me")).status, 200, "other apps are unaffected");

    // The user approves the app again: a new grant, a new row, and the old row keeps what it spent.
    await s.tick(60_000);
    const fresh = await s.appToken(CLIENT, s.now());
    assert.equal((await s.request(fresh, "/v1/me")).status, 200);
    const listed = apiKeyListSchema.parse(await (await s.asUser("/v1/api-keys")).json()).keys.filter((key) => key.clientId === CLIENT);
    assert.equal(listed.length, 1);
    assert.notEqual(listed[0].id, app.id);
    assert.equal(listed[0].creditsUsed, 0);
    const stored = await s.services.store.getJob(job.id, (await s.services.store.ensureUser({ externalId: `supabase:${user.sub}`, locale: "en", signupCredits: 0 })).id);
    assert.equal(stored?.apiKeyId, app.id, "the old job stays attributed to the disconnected app");
});

test("an MCP client signed in through OAuth lists the tools and makes an image", async () => {
    const s = await setupOAuth();
    await s.asUser(`/v1/oauth/apps/${CLIENT}`, { method: "PUT", body: JSON.stringify({ name: "MCP Inspector", creditLimit: 100 }) });
    const token = await s.appToken();
    const transport = new StreamableHTTPClientTransport(new URL(`${API}/mcp`), {
        fetch: async (url, init) => s.app.request(String(url), init),
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    const client = new Client({ name: "oauth-agent", version: "1.0.0" });
    await client.connect(transport);
    const tools = (await client.listTools()).tools.map((tool) => tool.name);
    assert.ok(tools.includes("generate_image") && tools.includes("get_generation"));

    type Structured<T> = { structuredContent?: T; isError?: boolean };
    const started = (await client.callTool({ name: "generate_image", arguments: { prompt: "a fox keyframe", aspectRatio: "9:16" } }) as Structured<{ job: GenerationJob }>).structuredContent!.job;
    assert.equal(started.status, "queued");
    const waiting = client.callTool({ name: "get_generation", arguments: { id: started.id, waitSeconds: 20 } });
    await s.tick(0);
    await s.tick(1000);
    const done = (await waiting as Structured<{ job: GenerationJob }>).structuredContent!.job;
    assert.equal(done.status, "succeeded");
    assert.ok(done.results[0]?.url);

    const account = (await client.callTool({ name: "get_account" }) as Structured<{ apiKey: { name: string; creditLimit: number; creditsUsed: number } }>).structuredContent!;
    assert.deepEqual(account.apiKey, { name: "MCP Inspector", creditLimit: 100, creditsUsed: 8 });
    await client.close();
});

test("the authenticator reports which OAuth client holds a token and when it was granted", async () => {
    assert.equal(oauthGrant({ sub: "u" }), undefined, "the user's own session");
    assert.deepEqual(oauthGrant({ client_id: "c1", iat: 1_800_000_100, amr: [{ method: "oauth_provider/authorization_code", timestamp: 1_800_000_000 }] }),
        { clientId: "c1", authorizedAt: 1_800_000_000_000 });
    assert.deepEqual(oauthGrant({ client_id: "c1", iat: 1_800_000_100, amr: [{ method: "otp", timestamp: 1 }] }), { clientId: "c1", authorizedAt: 0 },
        "without an OAuth amr entry, authorizedAt is 0 so refreshed tokens cannot bypass revocation");

    // Legacy HS256 projects: Supabase checks the token, and its claims say which client holds it.
    const legacy = await new SignJWT({ sub: "u-legacy", role: "authenticated", client_id: "c9", amr: [{ method: "oauth_provider/authorization_code", timestamp: 1_800_000_000 }] })
        .setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode("legacy-secret"));
    const auth = supabaseAuthenticator({
        url: PROJECT, publishableKey: "sb_publishable_test",
        fetch: async () => Response.json({ id: "u-legacy", email: "old@example.com", is_anonymous: false }),
    });
    assert.deepEqual(await auth.authenticate(`Bearer ${legacy}`), { externalId: "supabase:u-legacy", email: "old@example.com", oauth: { clientId: "c9", authorizedAt: 1_800_000_000_000 } });
});
