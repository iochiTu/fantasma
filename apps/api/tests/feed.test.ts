import { test } from "node:test";
import assert from "node:assert/strict";
import { createdApiKeySchema, feedResponseSchema, type AdminAuditEntry, type AdminFeedItem, type AdminFeedItemInput, type AdminFeedStatus, type AdminPage, type FeedItem } from "@fantasmai/contracts";
import { setup } from "./helpers.ts";

const HOUR = 3_600_000;
const boss = "boss0001";
const feedSetup = () => setup({ config: { admins: [`dev:${boss}`] } });
type S = ReturnType<typeof feedSetup>;

const item = (patch: Partial<AdminFeedItemInput> = {}): AdminFeedItemInput => ({ kind: "trend", title: "Matcha at home", ...patch });
const later = (s: S, ms: number) => new Date(s.now() + ms).toISOString();
const send = (s: S, method: string, path: string, body?: unknown, user = boss) => s.call(path, { method, user, ...(body ? { body: JSON.stringify(body) } : {}) });
const publish = async (s: S, patch: Partial<AdminFeedItemInput> = {}): Promise<AdminFeedItem> => {
    const response = await send(s, "POST", "/v1/admin/feed", item(patch));
    assert.equal(response.status, 201, await response.clone().text());
    return response.json() as Promise<AdminFeedItem>;
};
const read = async (s: S, language?: string): Promise<FeedItem[]> =>
    feedResponseSchema.parse(await (await s.call("/v1/feed", { user: "alice01", ...(language ? { headers: { "Accept-Language": language } } : {}) })).json()).items;
const titles = async (s: S, language?: string) => (await read(s, language)).map((entry) => entry.title);
const listed = async (s: S, status?: AdminFeedStatus) =>
    ((await (await s.call(`/v1/admin/feed${status ? `?status=${status}` : ""}`, { user: boss })).json()) as AdminPage<AdminFeedItem>).items;
const fields = async (response: Response) => ((await response.json()) as { error: { code: string; fields?: Record<string, string[]> } }).error.fields;

test("what an admin publishes reaches signed-in people, with the topic it suggests", async () => {
    const s = feedSetup();
    assert.deepEqual(await read(s), []);
    await publish(s, { summary: "Everyone is whisking.", url: "https://example.com/matcha" });
    await s.advance(HOUR);
    await publish(s, { kind: "idea", genre: "food", title: "One-minute recipes", topic: "A one-minute matcha recipe for beginners" });
    await s.advance(HOUR);
    await publish(s, { kind: "update", title: "Shorts can now be written by hand" });

    const items = await read(s);
    assert.deepEqual(items.map(({ kind, title, topic }) => [kind, title, topic]), [
        ["update", "Shorts can now be written by hand", ""],
        ["idea", "One-minute recipes", "A one-minute matcha recipe for beginners"],
        ["trend", "Matcha at home", "Matcha at home"],
    ]);
    assert.deepEqual(items.map((entry) => entry.genre), [undefined, "food", undefined]);
    assert.deepEqual([items[2].summary, items[2].url], ["Everyone is whisking.", "https://example.com/matcha"]);

    assert.equal((await s.app.request("/v1/feed")).status, 401);
    const { secret } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "Bot" })).json());
    assert.equal((await s.app.request("/v1/feed", { headers: { Authorization: `Bearer ${secret}` } })).status, 403);
});

test("an item shows from its publish time until it expires", async () => {
    const s = feedSetup();
    await publish(s, { title: "Later", publishAt: later(s, HOUR), expiresAt: later(s, 3 * HOUR) });
    assert.deepEqual(await titles(s), []);
    assert.deepEqual((await listed(s, "scheduled")).map((entry) => entry.title), ["Later"]);
    await s.advance(HOUR);
    assert.deepEqual(await titles(s), ["Later"]);
    assert.deepEqual((await listed(s, "live")).map((entry) => entry.status), ["live"]);
    await s.advance(2 * HOUR);
    assert.deepEqual(await titles(s), []);
    assert.deepEqual([(await listed(s, "live")).length, (await listed(s, "expired")).length, (await listed(s)).length], [0, 1, 1]);
});

test("an item in one language is for people using the apps in it", async () => {
    const s = feedSetup();
    await publish(s, { title: "Todos" });
    await publish(s, { title: "Solo en español", locale: "es" });
    assert.deepEqual((await titles(s, "es-MX")).sort(), ["Solo en español", "Todos"]);
    assert.deepEqual(await titles(s, "en"), ["Todos"]);
});

test("items are checked before they are published", async () => {
    const s = feedSetup();
    const refused = async (patch: Record<string, unknown>) => {
        const response = await send(s, "POST", "/v1/admin/feed", { ...item(), ...patch });
        assert.equal(response.status, 422, JSON.stringify(patch));
        return Object.keys((await fields(response)) ?? {});
    };
    assert.deepEqual(await refused({ title: "  " }), ["title"]);
    assert.deepEqual(await refused({ kind: "ad" }), ["kind"]);
    assert.deepEqual(await refused({ url: "http://example.com" }), ["url"]);
    assert.deepEqual(await refused({ url: "javascript:alert(1)" }), ["url"]);
    assert.deepEqual(await refused({ locale: "fr" }), ["locale"]);
    assert.deepEqual(await refused({ expiresAt: later(s, -HOUR) }), ["expiresAt"]);
    assert.deepEqual(await refused({ publishAt: later(s, 2 * HOUR), expiresAt: later(s, HOUR) }), ["expiresAt"]);
    assert.equal((await listed(s)).length, 0);
});

test("an item can be changed and removed, and the audit log says by whom", async () => {
    const s = feedSetup();
    const first = await publish(s);
    await s.advance(HOUR);
    const changed = (await (await send(s, "PUT", `/v1/admin/feed/${first.id}`, item({ title: "Matcha, iced", publishAt: first.publishAt }))).json()) as AdminFeedItem;
    assert.deepEqual([changed.id, changed.title, changed.publishAt, changed.createdAt], [first.id, "Matcha, iced", first.publishAt, first.createdAt]);
    assert.ok(changed.updatedAt > first.updatedAt);
    assert.deepEqual(await titles(s), ["Matcha, iced"]);

    assert.equal((await send(s, "DELETE", `/v1/admin/feed/${first.id}`)).status, 200);
    assert.deepEqual(await titles(s), []);
    assert.equal((await send(s, "DELETE", `/v1/admin/feed/${first.id}`)).status, 404);
    assert.equal((await send(s, "PUT", `/v1/admin/feed/${first.id}`, item())).status, 404);

    const audit = ((await (await s.call("/v1/admin/audit", { user: boss })).json()) as AdminPage<AdminAuditEntry>).items;
    assert.deepEqual(audit.map(({ action, targetId, details }) => [action, targetId, details.title]).sort(), [
        ["feed.create", first.id, "Matcha at home"], ["feed.remove", first.id, "Matcha, iced"], ["feed.update", first.id, "Matcha, iced"],
    ]);
});

test("only admins publish: plain accounts are refused, and operators may only look", async () => {
    const s = feedSetup();
    await publish(s);
    assert.equal((await s.call("/v1/admin/feed", { user: "alice01" })).status, 403);
    assert.equal((await send(s, "POST", "/v1/admin/feed", item(), "alice01")).status, 403);

    const operator = ((await (await s.call("/v1/me", { user: "oper0001" })).json()) as { user: { id: string } }).user.id;
    assert.equal((await send(s, "PUT", `/v1/admin/users/${operator}/role`, { role: "operator" })).status, 200);
    assert.equal((await s.call("/v1/admin/feed", { user: "oper0001" })).status, 200);
    assert.equal((await send(s, "POST", "/v1/admin/feed", item(), "oper0001")).status, 403);
});

test("the staff list pages through items by publish time", async () => {
    const s = feedSetup();
    for (const title of ["One", "Two", "Three"]) {
        await publish(s, { title });
        await s.advance(HOUR);
    }
    const page = async (cursor?: string) => (await (await s.call(`/v1/admin/feed?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { user: boss })).json()) as AdminPage<AdminFeedItem>;
    const first = await page();
    assert.deepEqual(first.items.map((entry) => entry.title), ["Three", "Two"]);
    const second = await page(first.nextCursor!);
    assert.deepEqual([second.items.map((entry) => entry.title), second.nextCursor], [["One"], null]);
});
