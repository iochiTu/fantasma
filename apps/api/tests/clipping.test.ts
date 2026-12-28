import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CLIPPING_LIMITS, clippingListSchema, clippingProjectResponseSchema, createdApiKeySchema, type ClippingContent, type ClippingProject } from "@fantasmai/contracts";
import { apiKeyMayUse } from "../src/agents.ts";
import { setup } from "./helpers.ts";

/** Long videos kept in the account as text: the web app, the phone and assistants change the same clips. */

const said = ["Welcome to the harbour.", "Everybody plans too much.", "I stopped planning in May.", "It changed how I work.", "Ask me anything about boats."];
const sentences = said.map((text, index) => ({ text, startSec: index * 10, endSec: index * 10 + 9, words: text.split(" ").map((word, at) => ({ at: text.indexOf(word), startSec: index * 10 + at, endSec: index * 10 + at + 0.8 })) }));
const content = (extra: Partial<ClippingContent> = {}): ClippingContent => ({
    title: "Harbour talk", durationSec: 50, language: "en", quality: "fast", createdAt: "2026-12-01T10:00:00.000Z", sentences, pauses: [{ startSec: 9, endSec: 10 }],
    clips: [{ id: "c1", startSec: 10, endSec: 29, title: "Stop planning", reason: "A strong claim", made: true }, { id: "c2", startSec: 40, endSec: 49, title: "Boats" }], ...extra,
});

function phone(s: ReturnType<typeof setup>) {
    const send = (method: string, path: string, body?: unknown) => s.call(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) });
    const project = async (response: Response): Promise<ClippingProject> => { assert.equal(response.status, 200, await response.clone().text()); return clippingProjectResponseSchema.parse(await response.json()).project; };
    const code = async (response: Response) => ((await response.json()) as { error: { code: string } }).error.code;
    return { send, project, code, save: async (version: number, part: Partial<ClippingContent>, id = "v1") => project(await send("PUT", `/v1/clipping/${id}`, { version, content: part })), read: async (id = "v1") => project(await send("GET", `/v1/clipping/${id}`)) };
}

async function agent(s: ReturnType<typeof setup>) {
    const { secret } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "My Claude" })).json());
    const client = new Client({ name: "test-agent", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL("http://api.test/mcp"), { fetch: async (url, init) => s.app.request(String(url), init), requestInit: { headers: { Authorization: `Bearer ${secret}` } } }) as never);
    const raw = async (name: string, args: Record<string, unknown>) => await client.callTool({ name, arguments: args }) as unknown as { isError?: boolean; content: { text: string }[]; structuredContent: Record<string, any> };
    return {
        call: async (name: string, args: Record<string, unknown> = {}) => { const result = await raw(name, args); assert.ok(!result.isError, `${name}: ${result.content[0]?.text}`); return result.structuredContent; },
        refused: async (name: string, args: Record<string, unknown>) => { const result = await raw(name, args); assert.ok(result.isError); return JSON.parse(result.content[0]!.text) as { error: { code: string; fields?: Record<string, string[]> }; hint?: string }; },
    };
}

test("a project is kept part by part, and a change made on an older version is refused", async () => {
    const s = setup(), { send, project, code, save, read } = phone(s);
    const first = await save(0, content());
    assert.deepEqual([first.version, first.sentences.length, first.sentences[1]!.words!.length], [1, 5, 4]);
    assert.equal(await code(await send("PUT", "/v1/clipping/v1", { version: 0, content: content() })), "PROJECT_CHANGED", "made twice");
    assert.equal(await code(await send("PUT", "/v1/clipping/v2", { version: 0, content: { title: "No text" } })), "VALIDATION_FAILED");

    const renamed = await save(1, { title: "Harbour" });
    assert.deepEqual([renamed.version, renamed.title, renamed.sentences.length, renamed.clips.length], [2, "Harbour", 5, 2], "what isn't sent stays");
    const stale = await send("PUT", "/v1/clipping/v1", { version: 1, content: { title: "Old" } });
    assert.deepEqual([stale.status, await code(stale)], [409, "PROJECT_CHANGED"]);

    const { projects: [summary, ...none] } = clippingListSchema.parse(await (await send("GET", "/v1/clipping")).json());
    assert.deepEqual([summary!.title, summary!.clipCount, summary!.madeCount, none.length], ["Harbour", 2, 1, 0]);
    const light = await project(await send("GET", "/v1/clipping/v1?words=false"));
    assert.deepEqual([light.sentences[0]!.words, light.pauses, light.sentences[0]!.text], [undefined, undefined, said[0]]);

    assert.equal((await send("DELETE", "/v1/clipping/v1")).status, 204);
    assert.equal((await send("GET", "/v1/clipping/v1")).status, 404);
    assert.equal((await send("DELETE", "/v1/clipping/v1")).status, 404);
    await save(0, content());
    assert.equal((await read()).version, 1, "made again");
});

test("only its user's own session reaches it, and it goes with the account", async () => {
    const s = setup(), { send, save } = phone(s);
    await save(0, content());
    const other = await s.app.request("/v1/clipping/v1", { headers: { Authorization: "Bearer dev_someoneelse" } });
    assert.equal(other.status, 404);
    for (const method of ["GET", "PUT", "DELETE"]) assert.equal(apiKeyMayUse(method, "/v1/clipping/v1"), false);
    assert.equal((await send("DELETE", "/v1/me", { confirm: true })).status, 200);
    const { rows } = await s.services.database.query("SELECT id FROM clipping_projects");
    assert.equal(rows.length, 0);
});

test("an account keeps so many projects and so much text", async () => {
    const s = setup(), { send, save } = phone(s);
    await save(0, content());
    const { rows: [user] } = await s.services.database.query("SELECT user_id FROM clipping_projects");
    await s.services.database.query("UPDATE clipping_projects SET bytes = $1", [CLIPPING_LIMITS.totalBytes - 100]);
    const full = await send("PUT", "/v1/clipping/v2", { version: 0, content: content() });
    assert.match(await full.text(), /too_much_text/);
    await save(1, { title: "Its own size counts once" });
    await s.services.database.query(`INSERT INTO clipping_projects (user_id, id, title, duration_sec, language, clip_count, made_count, content, bytes, version, created_at, updated_at)
        SELECT $1, 'x' || n, '', 1, 'en', 0, 0, '{}'::jsonb, 1, 1, now(), now() FROM generate_series(1, $2::int) n`, [user!.user_id, CLIPPING_LIMITS.projects - 1]);
    assert.match(await (await send("PUT", "/v1/clipping/v2", { version: 0, content: content() })).text(), /too_many_projects/);
});

test("on the phone a clip is retitled, recut, removed and added, and a word is corrected", async () => {
    const s = setup(), { send, project, code, save } = phone(s);
    await save(0, content());
    const edit = (version: number, edits: object) => send("POST", "/v1/clipping/v1/edits", { version, ...edits });
    const titled = await project(await edit(1, { clips: [{ id: "c1", title: "I stopped planning" }] }));
    assert.deepEqual([titled.clips[0]!.title, titled.clips[0]!.made, titled.changedBy], ["I stopped planning", undefined, undefined], "its video shows the old title");
    const cut = await project(await edit(2, { clips: [{ id: "c1", startSec: 20, endSec: 39 }, { id: "c2", remove: true }, { startSec: 0, endSec: 9, title: "Hello" }] }));
    assert.deepEqual(cut.clips.map(({ title }) => title).sort(), ["Hello", "I stopped planning"]);
    assert.ok(Math.abs(cut.clips.find(({ id }) => id === "c1")!.startSec - 20) < 0.6, "whole sentences");
    const fixed = await project(await edit(3, { corrections: [{ line: 2, text: "I stopped planning in March." }] }));
    assert.deepEqual([fixed.sentences[2]!.text, fixed.corrected, fixed.sentences[2]!.words!.length], ["I stopped planning in March.", true, 5]);
    assert.equal(await code(await edit(1, { clips: [{ id: "c1", title: "Late" }] })), "PROJECT_CHANGED");
    assert.equal(await code(await edit(4, { clips: [{ id: "c1", shows: "both" }] })), "VALIDATION_FAILED", "nobody looked at the picture here");
    assert.equal(await code(await edit(4, {})), "VALIDATION_FAILED");
});

test("with the web app closed an assistant works on the account's copy, and the user takes it back", async () => {
    const s = setup(), { send, project, save, read } = phone(s), { call, refused } = await agent(s), id = "clips/v1";
    const nothing = await call("list_app_projects", {});
    assert.deepEqual([nothing.status, nothing.projects], ["not_open", undefined]);
    await save(0, content());
    const listed = await call("list_app_projects", { kind: "clips" });
    assert.deepEqual(listed.projects.map((item: { id: string; items: number }) => [item.id, item.items]), [[id, 2]]);
    assert.equal((await call("list_app_projects", { kind: "canvas" })).projects, undefined);

    const open = await call("read_app_project", { id });
    assert.equal(open.in, "account");
    assert.equal(open.lines.length, 5);
    assert.equal(open.clips[0].made, true);
    assert.ok(open.clips[1].credits > 0);
    assert.match(open.link, /\/clipping\/v1$/);

    const edited = await call("edit_clips", { id, clips: [{ id: "c1", title: "No more plans" }, { startSec: 30, endSec: 39, title: "It changed me", why: "Short" }], corrections: [{ line: 4, text: "Ask me anything about ships." }] });
    assert.equal(edited.clips.length, 3);
    assert.match(edited.next, /web app/);
    const changed = await read();
    assert.deepEqual([changed.changedBy!.name, changed.sentences[4]!.text, changed.version], ["My Claude", "Ask me anything about ships.", 2]);

    // The user renames one clip meanwhile: taking the assistant's change back keeps that.
    await project(await send("POST", "/v1/clipping/v1/edits", { version: 2, clips: [{ id: "c2", title: "Ships" }] }));
    const back = await project(await send("POST", "/v1/clipping/v1/undo"));
    assert.deepEqual(back.clips.map(({ id: clip, title, made }) => [clip, title, made]), [["c1", "Stop planning", true], ["c2", "Ships", undefined]]);
    assert.deepEqual([back.sentences[4]!.text, back.changedBy, back.corrected], [said[4], undefined, undefined]);
    assert.equal((await project(await send("POST", "/v1/clipping/v1/undo"))).version, back.version, "nothing left to take back");

    const needs = await call("edit_clips", { id, clips: [{ id: "c1", title: "X" }], look: { frame: "fill" } });
    assert.equal(needs.status, "not_open");
    assert.match(needs.next, /Nothing was done/);
    assert.equal((await read()).clips[0]!.title, "Stop planning");
    const wrong = await refused("edit_clips", { id, clips: [{ id: "nope", title: "X" }] });
    assert.ok(wrong.hint);
    assert.equal((await call("read_app_project", { id: "clips/unknown" })).status, "not_open");
    assert.equal((await call("run_app_project", { id })).status, "not_open", "making needs the video");
});

test("after Stop in the web app nothing is changed in the account either, though it can be read", async () => {
    const s = setup(), { save, read } = phone(s), { call } = await agent(s), id = "clips/v1";
    const { user_id: userId } = (await save(0, content()), (await s.services.database.query("SELECT user_id FROM clipping_projects")).rows[0]!);
    await s.services.appLink.connected(String(userId), "browser-one", "stream", "http://localhost:3100", true);
    await s.services.appLink.setState(String(userId), "browser-one", "paused");
    assert.equal((await call("read_app_project", { id })).in, "account");
    const stopped = await call("edit_clips", { id, clips: [{ id: "c1", title: "X" }] });
    assert.deepEqual([stopped.status, stopped.reason, (await read()).version], ["not_open", "paused", 1]);
});
