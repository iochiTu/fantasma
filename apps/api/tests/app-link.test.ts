import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { APP_COMMAND_HEADER, APP_COMMAND_TOOLS, appCommandResponseSchema, createdApiKeySchema, meResponseSchema, type AppCommand } from "@fantasmai/contracts";
import { createMockAdapter } from "@fantasmai/model-gateway";
import { apiKeyMayUse } from "../src/agents.ts";
import { LINK_FRESH_MS } from "../src/app-link.ts";
import { setup } from "./helpers.ts";

/** Assistants in the user's open web app: a tool's command reaches one tab, and what that tab makes is charged to the assistant. */

type Answer = { isError?: boolean; content: { type: string; text?: string; data?: string }[]; structuredContent?: Record<string, any> };
type Reply = { result?: Record<string, unknown>; picture?: { data: string; label: string }; problem?: { issue: string; field?: string } };

const LINK = "browser-one";
const CANVAS = "canvas/abc123";
const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

async function agent({ creditLimit = null as number | null } = {}) {
    const s = setup({ adapters: (now) => ({ bfl: createMockAdapter({ provider: "bfl", kinds: ["image"], now, delayMs: 60_000 }) }) });
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json()).user;
    await s.services.store.grantCredits(me.id, 500, "adjustment");
    const { secret, key } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "My Claude", creditLimit })).json());
    const client = new Client({ name: "test-agent", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL("http://api.test/mcp"), { fetch: async (url, init) => s.app.request(String(url), init), requestInit: { headers: { Authorization: `Bearer ${secret}` } } }) as never);
    const raw = async (name: string, args: Record<string, unknown> = {}) => await client.callTool({ name, arguments: args }) as unknown as Answer;
    const call = async (name: string, args: Record<string, unknown> = {}) => { const result = await raw(name, args); assert.ok(!result.isError, `${name}: ${result.content[0]?.text}`); return result.structuredContent!; };
    const refused = async (name: string, args: Record<string, unknown>) => {
        const result = await raw(name, args);
        assert.ok(result.isError, `${name} should be refused`);
        return JSON.parse(result.content[0]!.text!) as { error: { code: string; fields?: Record<string, string[]> }; hint?: string };
    };
    /** A tab with the switch on: claims what it is offered and answers with `reply` (nothing: it never answers). */
    const tab = async (reply: (command: AppCommand) => Reply | null | Promise<Reply | null>, { link = LINK, claims = true, origin = "http://localhost:3100" } = {}) => {
        const controller = new AbortController(), seen: AppCommand[] = [];
        const response = await s.call(`/v1/app-link/events?link=${link}`, { signal: controller.signal, headers: { Origin: origin } });
        assert.equal(response.status, 200);
        const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
        await reader.read();
        const reading = (async () => {
            for (;;) {
                const { done, value } = await reader.read();
                if (done) return;
                for (const [, id] of value.matchAll(/"id":"(ac_[^"]+)"/g)) {
                    if (!claims) continue;
                    const claimed = await s.post(`/v1/app-commands/${id}/claim`, { link });
                    if (claimed.status !== 200) continue;
                    const { command } = appCommandResponseSchema.parse(await claimed.json());
                    seen.push(command);
                    const answer = await reply(command);
                    if (answer) assert.equal((await s.post(`/v1/app-commands/${id}/answer`, { link, ...answer })).status, 204);
                }
            }
        })().catch(() => undefined);
        return { seen, close: async () => { controller.abort(); await reader.cancel().catch(() => undefined); await reading; await tick(); } };
    };
    return { s, me, key, secret, raw, call, refused, tab };
}

test("a tool reaches the open tab and brings its answer back, with the link and what to do next", async () => {
    const { s, call, raw, tab } = await agent();
    const open = await tab((command) => command.tool === "view_app_project" ? { result: { id: CANVAS }, picture: { data: "AAAA", label: "The whole canvas" } }
        : command.tool === "read_app_project" ? { result: { id: CANVAS, items: [], making: 2 } } : { result: { id: CANVAS, title: "Tea house" } });
    try {
        const made = await call("create_app_project", { title: "Tea house" });
        assert.equal(made.title, "Tea house");
        assert.equal(made.link, "http://localhost:3100/canvas/abc123");
        assert.match(made.next, /edit_canvas/);
        assert.equal(open.seen[0]!.from, "My Claude", "the user sees who is asking");
        assert.deepEqual(open.seen[0]!.input, { kind: "canvas", title: "Tea house" });
        assert.match((await call("read_app_project", { id: CANVAS })).next, /waitSeconds/);
        const seen = await raw("view_app_project", { id: CANVAS });
        assert.equal(seen.content.find(({ type }) => type === "image")!.data, "AAAA");
        const { rows } = await s.services.database.query("SELECT status, answer FROM app_commands");
        assert.ok(rows.length === 3 && rows.every((row) => row.status === "done" && row.answer === null), "an answer is kept only until it is read");
    } finally { await open.close(); }
});

test("without a tab the answer is a link, and says why", async () => {
    const { s, call, raw, tab } = await agent();
    s.services.appLink.claimMs = 150;
    const never = await call("edit_canvas", { id: CANVAS, edits: [{ do: "add_text", text: "Hello" }] });
    assert.deepEqual([never.status, never.reason, never.link], ["not_open", "switched_off", "http://localhost:3100/?assistants=link"]);
    assert.match(never.next, /Let my assistants use this browser/);
    assert.match((await call("list_app_projects", {})).next, /get_video without id.*Let my assistants use this browser/s, "what is meant may be in the account");

    const open = await tab(() => ({ result: { id: CANVAS } }), { origin: "http://localhost:3103" });
    await open.close();
    const closed = await call("read_app_project", { id: CANVAS });
    assert.deepEqual([closed.reason, closed.link], ["closed", "http://localhost:3103/canvas/abc123"], "the link leads to the web app that was open last");

    const asleep = await tab(() => null, { claims: false });
    assert.equal((await call("list_app_projects")).reason, "asleep");
    const view = await raw("view_app_project", { id: CANVAS });
    assert.ok(!view.isError && /asleep/.test(view.content[0]!.text!));
    assert.equal(Number((await s.services.database.query("SELECT COUNT(*) AS n FROM app_commands")).rows[0]!.n), 0, "a command nobody took is taken back");
    assert.equal((await s.call("/v1/app-link", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ link: LINK, state: "paused" }) })).status, 204);
    assert.equal((await call("list_app_projects")).reason, "paused");
    await asleep.close();
    await s.advance(LINK_FRESH_MS * 2);
    await s.call("/v1/app-link", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ link: LINK, state: "off" }) });
    assert.equal((await call("list_app_projects")).reason, "switched_off");
});

test("the browser used last answers, and a tab that takes over isn't cut off by the old one closing", async () => {
    const { s, call, tab } = await agent();
    const state = (link: string, value: string) => s.call("/v1/app-link", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ link, state: value }) });
    const laptop = await tab(() => ({ result: { from: "laptop" } }), { link: "the-laptop" });
    await s.advance(1000);
    const desk = await tab(() => ({ result: { from: "desk" } }), { link: "the-desktop" });
    assert.equal((await call("list_app_projects")).from, "desk");
    await s.advance(1000);
    assert.equal((await state("the-laptop", "used")).status, 204);
    assert.equal((await call("list_app_projects")).from, "laptop");
    const second = await tab(() => ({ result: { from: "laptop, second tab" } }), { link: "the-laptop" });
    await laptop.close();
    assert.equal((await call("list_app_projects")).from, "laptop, second tab");
    await second.close();
    await desk.close();
});

test("refusals of the tab carry a hint, and edits that miss something never reach it", async () => {
    const { refused, tab } = await agent();
    const open = await tab(() => ({ problem: { issue: "no_such_item", field: "edits.0.id" } }));
    try {
        const gone = await refused("edit_canvas", { id: CANVAS, edits: [{ do: "change", id: "x", text: "New" }] });
        assert.deepEqual(gone.error.fields, { "edits.0.id": ["no_such_item"] });
        assert.match(gone.hint!, /read_app_project/);
        const incomplete = await refused("edit_canvas", { id: CANVAS, edits: [{ do: "add_text", text: "fine" }, { do: "connect", from: "a" }] });
        assert.deepEqual(incomplete.error.fields, { "edits.1.to": ["missing"] });
        assert.equal(open.seen.length, 1);
    } finally { await open.close(); }
});

test("only the user's own session answers, and only what was asked of that browser", async () => {
    const { s, secret, tab } = await agent();
    for (const [method, path] of [["GET", "/v1/app-link/events"], ["PUT", "/v1/app-link"], ["POST", "/v1/app-commands/x/claim"], ["POST", "/v1/app-commands/x/answer"]]) assert.equal(apiKeyMayUse(method!, path!), false);
    assert.equal((await s.app.request(`/v1/app-link/events?link=${LINK}`, { headers: { Authorization: `Bearer ${secret}` } })).status, 403);
    const open = await tab(() => null, { claims: false });
    const asking = s.services.appLink.ask((await meOf(s)), "list_app_projects", {});
    await tick();
    const id = String((await s.services.database.query("SELECT id FROM app_commands")).rows[0]!.id);
    assert.equal((await s.post(`/v1/app-commands/${id}/claim`, { link: LINK }, "bob-0001")).status, 404, "another account");
    assert.equal((await s.post(`/v1/app-commands/${id}/claim`, { link: "another-one" })).status, 404, "another browser");
    assert.equal((await s.post(`/v1/app-commands/${id}/answer`, { link: LINK, result: {} })).status, 404, "not claimed yet");
    assert.equal((await s.post(`/v1/app-commands/${id}/claim`, { link: LINK })).status, 200);
    assert.equal((await s.post(`/v1/app-commands/${id}/claim`, { link: LINK })).status, 404, "one tab has it");
    assert.equal((await s.post(`/v1/app-commands/${id}/answer`, { link: LINK })).status, 422, "a result or a problem");
    assert.equal((await s.post(`/v1/app-commands/${id}/answer`, { link: LINK, result: { ok: true } })).status, 204);
    assert.equal((await asking).status, "answered");
    await open.close();
    await s.advance(61 * 60_000);
    await s.services.appLink.sweep();
    assert.equal(Number((await s.services.database.query("SELECT COUNT(*) AS n FROM app_commands")).rows[0]!.n), 0);
});

test("what the tab generates for an assistant counts for its key, its cap and maxCredits", async () => {
    const { s, me, call, tab, key } = await agent({ creditLimit: 60 });
    const open = await tab(() => ({ result: { id: CANVAS, status: "started" } }));
    await call("run_app_project", { id: CANVAS, maxCredits: 20 });
    await open.close();
    const [command] = open.seen;
    const image = (prompt: string, id = command!.id) => s.call("/v1/generations", { method: "POST", headers: { "Content-Type": "application/json", [APP_COMMAND_HEADER]: id }, body: JSON.stringify({ kind: "image", modelId: "flux-2-pro", prompt, keep: false }) });
    const first = await image("A fox");
    assert.equal(first.status, 202, await first.clone().text());
    const { rows: [job] } = await s.services.database.query("SELECT api_key_id, held_credits FROM jobs WHERE user_id = $1", [me.id]);
    assert.equal(job!.api_key_id, key.id);
    const each = Number(job!.held_credits);
    // The same request again after a lost answer is the same job, paid for once, also when nothing is left to spend.
    const again = () => s.call("/v1/generations", { method: "POST", headers: { "Content-Type": "application/json", [APP_COMMAND_HEADER]: command!.id, "Idempotency-Key": "canvas-item-1" }, body: JSON.stringify({ kind: "image", modelId: "flux-2-pro", prompt: "A fox in the rain", keep: false }) });
    const sent = await again(), { job: { id: sentId } } = await sent.json() as { job: { id: string } };
    assert.equal(sent.status, 202);
    let made = 2;
    while ((made + 1) * each <= 20) { assert.equal((await image(`Fox ${made}`)).status, 202); made += 1; }
    const over = await image("One too many");
    assert.equal(over.status, 422);
    assert.deepEqual((await over.json() as { error: { fields: unknown } }).error.fields, { maxCredits: ["over_max_credits"] });
    const repeated = await again();
    assert.deepEqual([repeated.status, (await repeated.json() as { job: { id: string } }).job.id], [200, sentId]);
    assert.equal((await image("Another", `ac_${crypto.randomUUID()}`)).status, 422, "a command that isn't there pays for nothing");
    assert.equal((await s.services.store.apiKeyUsage(key.id, me.id))!.creditsUsed, made * each);
    assert.equal((await s.post("/v1/generations", { kind: "image", modelId: "flux-2-pro", prompt: "My own" })).status, 202, "the user's own work isn't limited by it");
});

test("the tools and the tab's commands are the same", async () => {
    const { s, secret } = await agent();
    const client = new Client({ name: "names", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL("http://api.test/mcp"), { fetch: async (url, init) => s.app.request(String(url), init), requestInit: { headers: { Authorization: `Bearer ${secret}` } } }) as never);
    const names = (await client.listTools()).tools.map(({ name }) => name);
    // The story tools speak for change_story.
    for (const tool of APP_COMMAND_TOOLS) assert.equal(names.includes(tool), tool !== "change_story", tool);
});

async function meOf(s: ReturnType<typeof setup>) {
    return meResponseSchema.parse(await (await s.call("/v1/me")).json()).user.id;
}

test("a render the tab makes for an assistant counts for it too, for as long as a long run may take", async () => {
    const { s, me, call, tab, key } = await agent();
    const open = await tab(() => ({ result: { id: "short/s1", status: "started" } }));
    assert.match((await call("run_app_project", { id: "short/s1", maxCredits: 5 })).next, /finished video/);
    await open.close();
    const id = open.seen[0]!.id, hold = (durationSec: number, Idempotency: string) => s.call("/v1/renders/browser", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": Idempotency, [APP_COMMAND_HEADER]: id }, body: JSON.stringify({ durationSec, resolution: "720p", title: "Tea", target: "render", client: "web" }),
    });
    s.advance(5 * 60 * 60_000);
    await s.services.appLink.sweep();
    const first = await hold(30, "one");
    assert.equal(first.status, 201, await first.clone().text());
    const { rows: [held] } = await s.services.database.query("SELECT api_key_id, credits FROM credit_holds WHERE user_id = $1", [me.id]);
    assert.deepEqual([held!.api_key_id, Number(held!.credits)], [key.id, 3]);
    assert.equal((await hold(30, "one")).status, 200, "asked again after a lost answer, it is the same one");
    assert.deepEqual((await (await hold(30, "two")).json() as { error: { fields: unknown } }).error.fields, { maxCredits: ["over_max_credits"] });
    s.advance(2 * 60 * 60_000);
    await s.services.appLink.sweep();
    assert.equal((await hold(5, "three")).status, 422, "after six hours nothing more is charged to it");
});

const record = (version = 3) => ({
    id: "story/st1", projectId: null, title: "Tea house", idea: "A tea house at night", format: "short", aspect: "9:16", targetSec: 60, contentLocale: "en", logline: "", step: "script",
    style: { preset: "cinematic", refAssetIds: [] }, cast: [{ id: "c1", name: "Mia", description: "The owner", refAssetIds: ["file/face"], locked: false, takes: [] }], locations: [], spentCredits: 0, version, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
    scenes: [{ id: "s1", order: 0, title: "Night", summary: "", shots: [{ id: "h1", order: 0, description: "A door", camera: "", durationSec: 5, characterIds: ["c1"], transition: "cut", takes: [], voiceTakes: [], clipTakes: [] }] }], batches: [],
});

test("the story tools change a story of the browser, looking again when the user changed it meanwhile", async () => {
    const { call, refused, tab } = await agent();
    let version = 3, clash = true;
    const answer = () => ({ result: { id: "story/st1", kind: "story", title: "Tea house", making: 0, story: record(version), credits: { keyframes: 8, voiceLines: 0, clips: 30 } } });
    const open = await tab((command) => {
        if (command.tool === "change_story" && clash) { clash = false; version = 7; return { problem: { issue: "story_changed", field: "id" } }; }
        return answer();
    });
    try {
        const { story, link } = await call("get_story", { id: "story/st1" });
        assert.deepEqual([story.id, story.cast[0].refAssetIds, story.missingCredits.clips, link], ["story/st1", ["file/face"], 30, "http://localhost:3100/stories/st1"]);
        assert.match(story.next, /run_app_project/);
        assert.doesNotMatch(story.next, /make_story|render_story/);
        assert.equal((await call("read_app_project", { id: "story/st1" })).story.scenes[0].shots[0].id, "h1");
        const { shot } = await call("update_story_shot", { storyId: "story/st1", shotId: "h1", description: "A red door", keyframeAssetId: "file/door" });
        assert.equal(shot.id, "h1");
        const changes = open.seen.filter(({ tool }) => tool === "change_story").map(({ input }) => input as { what: string; step: string; body: Record<string, any>; shotId?: string });
        assert.deepEqual(changes.map(({ what, body }) => [what, body.version]), [["script", 3], ["script", 7], ["shot", 7]]);
        assert.equal(new Set(changes.map(({ step }) => step)).size, 1, "one step to undo");
        assert.deepEqual([changes[1]!.body.scenes[0].shots[0].description, changes[2]!.shotId, changes[2]!.body.keyframeAssetId], ["A red door", "h1", "file/door"]);
        assert.match((await refused("make_story_takes", { storyId: "story/st1", kind: "keyframe" })).hint ?? "", /run_app_project/);
        assert.match((await refused("render_story", { storyId: "story/st1" })).hint ?? "", /run_app_project/);
    } finally { await open.close(); }
    const { status, link } = await call("update_story", { storyId: "story/st1", title: "New" });
    assert.deepEqual([status, link], ["not_open", "http://localhost:3100/stories/st1"]);
});

test("Shorts and clips say what comes next, and where they are", async () => {
    const { call, tab } = await agent();
    const answers: Record<string, unknown>[] = [
        { id: "short/s1", shots: [{ id: "a", problem: "Too long" }], missing: { clips: 1 } }, { id: "short/s1", shots: [{ id: "a" }], missing: { clips: 1 } }, { id: "short/s1", shots: [{ id: "a" }], missing: { clips: 0 }, videos: [{ file: "file/v" }] },
        { id: "clips/v1", status: "listening", making: 1 }, { id: "clips/v1", clips: [], lines: ["0 [0-4] Hi"], nextFromSec: 90 }, { id: "clips/v1", clips: [{ id: "c" }] },
    ];
    const open = await tab(() => ({ result: answers.shift()! }));
    try {
        assert.match((await call("edit_short", { id: "short/s1", title: "Tea" })).next, /"problem" in a/);
        assert.match((await call("read_app_project", { id: "short/s1" })).next, /price/);
        const made = await call("read_app_project", { id: "short/s1" });
        assert.match(made.next, /videos\[0\]/);
        assert.equal(made.link, "http://localhost:3100/shorts/s1");
        const heard = await call("create_app_project", { kind: "clips", title: "Talk", file: "file/talk" });
        assert.match(heard.next, /writing down/);
        assert.equal(heard.link, "http://localhost:3100/clipping/v1");
        assert.match((await call("read_app_project", { id: "clips/v1" })).next, /fromSec 90/);
        assert.match((await call("edit_clips", { id: "clips/v1", clips: [{ startSec: 0, endSec: 30, title: "Hi" }] })).next, /run_app_project/);
    } finally { await open.close(); }
});
