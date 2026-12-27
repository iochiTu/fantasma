import assert from "node:assert/strict";
import { test } from "node:test";
import { SOCIAL_TICKET_HEADER, type SocialPostRequest } from "@fantasmai/contracts";
import { loadConfig, type ApiConfig } from "../src/config.ts";
import { PIECE_BYTES, pieceCount } from "../src/social-platforms.ts";
import { setup, type Setup } from "./helpers.ts";

const ORIGIN = "http://localhost:3100";
const social: ApiConfig["social"] = { mock: false, tiktok: { clientKey: "tk-key", clientSecret: "tk-secret", audited: false }, youtube: { clientId: "yt-id", clientSecret: "yt-secret" } };
type Asked = { url: string; method: string; headers: Headers; body: string; bytes: number };

/** Stands in for TikTok and YouTube. `answers` replaces what one address answers. */
function platforms(answers: Record<string, (asked: Asked) => Response | undefined> = {}) {
    const asked: Asked[] = [];
    let renewals = 0;
    const json = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
    const ok = { code: "ok", message: "" };
    const fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
        const url = String(input), raw = init.body as string | Uint8Array | undefined;
        const request = { url, method: init.method ?? "GET", headers: new Headers(init.headers), body: typeof raw === "string" ? raw : "", bytes: typeof raw === "string" ? 0 : raw?.byteLength ?? 0 };
        asked.push(request);
        for (const [part, answer] of Object.entries(answers)) if (url.includes(part)) { const given = answer(request); if (given) return given; }
        if (url.includes("tiktokapis.com/v2/oauth/token")) return json({ access_token: `tk-access-${renewals++}`, expires_in: 7200, refresh_token: `tk-refresh-${renewals}`, scope: "user.info.basic,video.publish", open_id: "o" });
        if (url.includes("creator_info")) return json({ data: { creator_nickname: "Ana Cocina", creator_username: "ana.cocina", privacy_level_options: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"], comment_disabled: false, duet_disabled: true, stitch_disabled: false, max_video_post_duration_sec: 300 }, error: ok });
        if (url.includes("video/init")) return json({ data: { publish_id: "v_pub.123", upload_url: "https://upload.tiktok.test/v?x=1" }, error: ok });
        if (url.includes("upload.tiktok.test")) return new Response(null, { status: 206 });
        if (url.includes("status/fetch")) return json({ data: { status: "PUBLISH_COMPLETE" }, error: ok });
        if (url.includes("oauth2.googleapis.com/token")) return json({ access_token: "yt-access", expires_in: 3600, refresh_token: "yt-refresh", scope: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly" });
        if (url.includes("/youtube/v3/channels")) return json({ items: [{ snippet: { title: "Ana's kitchen" } }] });
        if (url.includes("uploadType=resumable")) return new Response(null, { headers: { Location: "https://upload.youtube.test/session" } });
        if (url.includes("upload.youtube.test")) return /-(\d+)\/(\d+)$/.exec(request.headers.get("Content-Range")!)!.slice(1).map(Number).reduce((last, total) => total - last) === 1 ? json({ id: "yt_video-1" }, 201) : new Response(null, { status: 308 });
        if (url.includes("/youtube/v3/videos")) return json({ items: [{ status: { uploadStatus: "processed", privacyStatus: "private" } }] });
        return new Response(null, { status: 200 });
    };
    return { asked, fetch, json, to: (part: string) => asked.filter(({ url }) => url.includes(part)) };
}

const origin = { Origin: ORIGIN };
async function connect({ call }: Setup, platform: "tiktok" | "youtube", user = "alice01") {
    const { url } = await (await call(`/v1/social/${platform}/connect`, { method: "POST", headers: origin, user })).json() as { url: string };
    const state = new URL(url).searchParams.get("state")!;
    return { url: new URL(url), state, finish: (as = user, change: Record<string, string> = {}) => call(`/v1/social/${platform}/finish`, { method: "POST", headers: origin, user: as, body: JSON.stringify({ code: "the-code", state, ...change }) }) };
}
const mp4 = (bytes: number) => { const file = new Uint8Array(bytes); file.set(new TextEncoder().encode("ftypisom"), 4); return file; };
const tiktokPost = (bytes: number): SocialPostRequest => ({ platform: "tiktok", bytes, durationSec: 20, text: "The secret is butter #cooking", audience: "SELF_ONLY", comments: true, duets: false, stitches: false, ownBrand: false, paidPartnership: false, madeWithAi: true });
const send = (host: Setup, ticket: string, body: BodyInit, user?: string) => host.call("/v1/social/video", { method: "PUT", headers: { [SOCIAL_TICKET_HEADER]: ticket, "Content-Type": "video/mp4" }, body, user });
const problem = async (response: Response) => { const { error } = await response.json() as { error: { code: string; fields?: Record<string, string[]> } }; return [response.status, error.code, error.fields?.platform?.[0] ?? null]; };

test("posting is off until a platform's keys are set", async () => {
    const { call } = setup();
    assert.deepEqual(await (await call("/v1/social")).json(), { platforms: [], accounts: [] });
    assert.equal((await call("/v1/social/tiktok/connect", { method: "POST", headers: origin })).status, 404);
    assert.equal((await call("/v1/social/youtube/options")).status, 404);
});

test("settings that would half work are refused", () => {
    const base = { DATABASE_URL: "postgres://x", SUPABASE_URL: "https://s.test", MEDIA_SIGNING_SECRET: "m".repeat(32), PUBLIC_BASE_URL: "https://api.test", CORS_ORIGINS: "https://app.test", NODE_ENV: "production" };
    assert.throws(() => loadConfig({ TIKTOK_CLIENT_KEY: "k" }), /TIKTOK_CLIENT_SECRET/);
    assert.throws(() => loadConfig({ ...base, YOUTUBE_CLIENT_ID: "i", YOUTUBE_CLIENT_SECRET: "s" }), /PROVIDER_KEYS_SECRET/);
    assert.throws(() => loadConfig({ ...base, SOCIAL_MOCK: "1" }), /SOCIAL_MOCK/);
    assert.deepEqual(loadConfig({ ...base }).social, { mock: false });
    assert.equal(loadConfig({ ...base, PROVIDER_KEYS_SECRET: "p".repeat(32), TIKTOK_CLIENT_KEY: "k", TIKTOK_CLIENT_SECRET: "s", TIKTOK_AUDITED: "1" }).social.tiktok?.audited, true);
});

test("connects a TikTok account, and never shows or stores its tokens in the open", async () => {
    const web = platforms(), host = setup({ config: { social }, fetch: web.fetch }), { url, finish } = await connect(host, "tiktok");
    assert.equal(url.origin + url.pathname, "https://www.tiktok.com/v2/auth/authorize/");
    assert.deepEqual(["client_key", "scope", "redirect_uri", "response_type"].map((name) => url.searchParams.get(name)), ["tk-key", "user.info.basic,video.publish", `${ORIGIN}/connect/tiktok`, "code"]);
    const text = await (await finish()).text();
    assert.equal(JSON.parse(text).account.name, "Ana Cocina");
    const listed = await (await host.call("/v1/social")).text();
    assert.deepEqual(JSON.parse(listed).platforms, ["tiktok", "youtube"]);
    assert.equal(JSON.parse(listed).accounts.length, 1);
    const [row] = (await host.services.database.query("SELECT * FROM social_accounts")).rows;
    for (const shown of [text, listed, JSON.stringify(row)]) assert.doesNotMatch(shown, /tk-access|tk-refresh|tk-secret/);
    const asked = new URLSearchParams(web.to("oauth/token")[0]!.body);
    assert.deepEqual([asked.get("grant_type"), asked.get("code"), asked.get("redirect_uri"), asked.get("client_secret")], ["authorization_code", "the-code", `${ORIGIN}/connect/tiktok`, "tk-secret"]);
});

test("only who began can finish, in time, from this site", async () => {
    const web = platforms(), host = setup({ config: { social }, fetch: web.fetch }), begun = await connect(host, "tiktok");
    assert.equal((await begun.finish("mallory")).status, 422, "a stranger's browser can't connect their account to alice's");
    assert.equal((await begun.finish("alice01", { state: begun.state.replace(/.$/, (last) => (last === "A" ? "B" : "A")) })).status, 422);
    assert.equal((await host.call("/v1/social/youtube/finish", { method: "POST", headers: origin, body: JSON.stringify({ code: "c", state: begun.state }) })).status, 422);
    assert.equal((await host.call("/v1/social/tiktok/connect", { method: "POST", headers: { Origin: "https://evil.example" } })).status, 403);
    await host.advance(16 * 60_000);
    assert.equal((await begun.finish()).status, 422);
    assert.equal(web.to("oauth/token").length, 0, "the platform was never asked");
});

test("an account that didn't allow posting isn't connected", async () => {
    const web = platforms({ "oauth/token": () => web.json({ access_token: "a", expires_in: 10, scope: "user.info.basic" }) }), host = setup({ config: { social }, fetch: web.fetch });
    assert.deepEqual(await problem(await (await connect(host, "tiktok")).finish()), [422, "SOCIAL_REFUSED", "notAllowed"]);
    assert.deepEqual((await (await host.call("/v1/social")).json() as { accounts: unknown[] }).accounts, []);
});

test("agents can't reach any of it", async () => {
    const host = setup({ config: { social }, fetch: platforms().fetch });
    const { secret } = await (await host.post("/v1/api-keys", { name: "agent" })).json() as { secret: string };
    for (const [method, path] of [["GET", ""], ["POST", "/tiktok/connect"], ["POST", "/posts"], ["PUT", "/video"], ["DELETE", "/tiktok"]] as const) {
        assert.equal((await host.call(`/v1/social${path}`, { method, headers: { Authorization: `Bearer ${secret}`, ...origin }, ...(method === "GET" ? {} : { body: "{}" }) })).status, 403, path);
    }
});

test("posts to TikTok: as chosen, in pieces, and before the review only for the user's eyes", async () => {
    const web = platforms(), host = setup({ config: { social }, fetch: web.fetch });
    await (await connect(host, "tiktok")).finish();
    const options = await (await host.call("/v1/social/tiktok/options")).json() as Record<string, unknown>;
    assert.deepEqual([options.audiences, options.privateOnly, options.duetsOff, options.maxDurationSec], [["SELF_ONLY"], true, true, 300]);

    const bytes = PIECE_BYTES * 2 + 1234, { ticket } = await (await host.post("/v1/social/posts", tiktokPost(bytes))).json() as { ticket: string };
    assert.doesNotMatch(ticket, /upload\.tiktok/);
    const asked = JSON.parse(web.to("video/init")[0]!.body);
    assert.deepEqual(asked.source_info, { source: "FILE_UPLOAD", video_size: bytes, chunk_size: PIECE_BYTES, total_chunk_count: 2 });
    assert.deepEqual(asked.post_info, { title: "The secret is butter #cooking", privacy_level: "SELF_ONLY", disable_comment: false, disable_duet: true, disable_stitch: true, brand_organic_toggle: false, brand_content_toggle: false, is_aigc: true });
    assert.deepEqual(await (await send(host, ticket, mp4(bytes))).json(), { id: "v_pub.123" });
    assert.deepEqual(web.to("upload.tiktok.test").map(({ headers, bytes: sent }) => [headers.get("Content-Range"), sent]), [
        [`bytes 0-${PIECE_BYTES - 1}/${bytes}`, PIECE_BYTES], [`bytes ${PIECE_BYTES}-${bytes - 1}/${bytes}`, PIECE_BYTES + 1234],
    ]);
    assert.deepEqual(await (await host.call("/v1/social/tiktok/posts/v_pub.123")).json(), { state: "posted", url: "https://www.tiktok.com/@ana.cocina" });
    // Nothing of it stays here.
    assert.equal((await host.services.database.query("SELECT * FROM assets")).rows.length, 0);
});

test("posts to YouTube, and says who can really see it", async () => {
    const web = platforms(), host = setup({ config: { social }, fetch: web.fetch }), { url, finish } = await connect(host, "youtube");
    assert.deepEqual([url.searchParams.get("access_type"), url.searchParams.get("prompt")], ["offline", "consent"]);
    await finish();
    const request: SocialPostRequest = { platform: "youtube", bytes: 500, durationSec: 20, title: "Butter", description: "How to", audience: "PUBLIC", madeForKids: false, madeWithAi: false };
    assert.equal((await host.post("/v1/social/posts", { ...request, title: "a < b" })).status, 422, "YouTube refuses these characters");
    assert.equal((await host.post("/v1/social/posts", { ...request, audience: undefined })).status, 422, "nothing is chosen for the user");
    const { ticket } = await (await host.post("/v1/social/posts", request)).json() as { ticket: string };
    const [asked] = web.to("uploadType=resumable");
    assert.deepEqual(JSON.parse(asked!.body), { snippet: { title: "Butter", description: "How to" }, status: { privacyStatus: "public", selfDeclaredMadeForKids: false, containsSyntheticMedia: false } });
    assert.equal(asked!.headers.get("X-Upload-Content-Length"), "500");
    assert.deepEqual(await (await send(host, ticket, mp4(500))).json(), { id: "yt_video-1" });
    assert.deepEqual(await (await host.call("/v1/social/youtube/posts/yt_video-1")).json(), { state: "posted", url: "https://www.youtube.com/watch?v=yt_video-1", audience: "PRIVATE" });
});

test("a wrong or shorter file, somebody else's ticket and an old one publish nothing", async () => {
    const web = platforms(), host = setup({ config: { social }, fetch: web.fetch });
    await (await connect(host, "tiktok")).finish();
    const { ticket } = await (await host.post("/v1/social/posts", tiktokPost(500))).json() as { ticket: string };
    assert.equal((await send(host, ticket, new Uint8Array(500))).status, 422, "not a video");
    assert.equal((await send(host, ticket, mp4(499))).status, 422);
    assert.equal((await send(host, ticket, mp4(501))).status, 422);
    assert.equal((await send(host, ticket, mp4(500), "mallory")).status, 422);
    assert.equal((await send(host, "", mp4(500))).status, 422);
    await host.advance(61 * 60_000);
    assert.equal((await send(host, ticket, mp4(500))).status, 422);
    assert.equal(web.to("upload.tiktok.test").length, 0);
});

test("TikTok's reasons reach the user, and an outage is said to be one", async () => {
    let answer: (() => Response) | undefined;
    const web = platforms({ "video/init": () => answer?.() }), host = setup({ config: { social }, fetch: web.fetch });
    await (await connect(host, "tiktok")).finish();
    const refuse = (code: string) => () => web.json({ data: {}, error: { code, message: "no" } }, 403);
    for (const [code, expected] of [["unaudited_client_can_only_post_to_private_accounts", "privateAccountNeeded"], ["spam_risk_too_many_posts", "tooManyPosts"], ["reached_active_user_cap", "appLimit"], ["something_new", "other"]] as const) {
        answer = refuse(code);
        assert.deepEqual(await problem(await host.post("/v1/social/posts", tiktokPost(500))), [422, "SOCIAL_REFUSED", expected]);
    }
    answer = () => { throw new TypeError("fetch failed"); };
    assert.deepEqual(await problem(await host.post("/v1/social/posts", tiktokPost(500))), [502, "SOCIAL_UNAVAILABLE", null]);
    // The user took the permission back in TikTok.
    answer = refuse("access_token_invalid");
    assert.deepEqual(await problem(await host.post("/v1/social/posts", tiktokPost(500))), [409, "SOCIAL_NOT_CONNECTED", null]);
    assert.deepEqual((await (await host.call("/v1/social")).json() as { accounts: unknown[] }).accounts, []);
});

test("a token that ran out is renewed once, however many ask", async () => {
    const web = platforms(), host = setup({ config: { social }, fetch: web.fetch });
    await (await connect(host, "tiktok")).finish();
    await host.advance(3 * 60 * 60_000);
    const answers = await Promise.all(Array.from({ length: 4 }, () => host.call("/v1/social/tiktok/options")));
    assert.deepEqual(answers.map(({ status }) => status), [200, 200, 200, 200]);
    const renewals = web.to("oauth/token").map(({ body }) => new URLSearchParams(body)).filter((body) => body.get("grant_type") === "refresh_token");
    assert.deepEqual(renewals.map((body) => body.get("refresh_token")), ["tk-refresh-1"]);
    // The next one uses what the last renewal gave.
    await host.advance(3 * 60 * 60_000);
    await host.call("/v1/social/tiktok/options");
    assert.equal(new URLSearchParams(web.to("oauth/token").at(-1)!.body).get("refresh_token"), "tk-refresh-2");
});

test("disconnecting and deleting the account take the permission back", async () => {
    const web = platforms(), host = setup({ config: { social }, fetch: web.fetch });
    await (await connect(host, "tiktok")).finish();
    await (await connect(host, "youtube")).finish();
    assert.equal((await host.call("/v1/social/tiktok", { method: "DELETE" })).status, 204);
    assert.equal(new URLSearchParams(web.to("oauth/revoke")[0]!.body).get("token"), "tk-access-0");
    assert.equal((await host.call("/v1/me", { method: "DELETE", body: JSON.stringify({ confirm: true }) })).status, 200);
    assert.equal(new URLSearchParams(web.to("googleapis.com/revoke")[0]!.body).get("token"), "yt-refresh");
    assert.equal((await host.services.database.query("SELECT * FROM social_accounts")).rows.length, 0);
});

test("pieces suit both platforms", () => {
    assert.deepEqual([1, PIECE_BYTES, PIECE_BYTES * 2 - 1, PIECE_BYTES * 2, PIECE_BYTES * 10 + 5].map(pieceCount), [1, 1, 1, 2, 10]);
    assert.equal(PIECE_BYTES % (256 * 1024), 0);
});
