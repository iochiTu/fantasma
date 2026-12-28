import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
    apiErrorSchema, createdApiKeySchema, deviceRenderClaimResponseSchema, generationJobResponseSchema, meResponseSchema, storyResponseSchema,
    type AssetKind, type GenerationJob, type RenderPlace, type RenderResolution,
} from "@fantasmai/contracts";
import { DEVICE_BUSY_MS, DEVICE_CLAIM_MS, DEVICE_FRESH_MS, DEVICE_LEASE_MS, DEVICE_MAX_LOSSES, DEVICE_WAIT_MS } from "../src/device-jobs.ts";
import { apiKeyMayUse } from "../src/agents.ts";
import type { RenderInput, Renderer } from "../src/render.ts";
import type { AssetRow } from "../src/store.ts";
import { setup, type Setup } from "./helpers.ts";

const TAB = "tab-aaaaaaaa";
const OTHER_TAB = "tab-bbbbbbbb";
const CONTENT_TYPES: Record<AssetKind, string> = { video: "video/mp4", audio: "audio/mpeg", image: "image/png" };

async function job(res: Response): Promise<GenerationJob> {
    assert.ok(res.status < 300, `HTTP ${res.status}: ${await res.clone().text()}`);
    return generationJobResponseSchema.parse(await res.json()).job;
}
const error = async (res: Response) => ({ status: res.status, ...apiErrorSchema.parse(await res.json()).error });
const getJob = async (s: Setup, id: string) => job(await s.call(`/v1/generations/${id}`));
const credits = async (s: Setup) => meResponseSchema.parse(await (await s.call("/v1/me")).json()).credits;

async function addClip(s: Setup, { durationSec = 15, kind = "video", user }: { durationSec?: number; kind?: AssetKind; user?: string } = {}): Promise<AssetRow> {
    const me = meResponseSchema.parse(await (await s.call("/v1/me", { user })).json());
    const id = `a_${randomUUID()}`;
    const storageKey = `${me.user.id}/${id}.${{ video: "mp4", audio: "mp3", image: "png" }[kind]}`;
    await s.services.blobs.put(storageKey, new Uint8Array([1, 2, 3]), CONTENT_TYPES[kind]);
    return s.services.store.createAsset({
        id, userId: me.user.id, kind, contentType: CONTENT_TYPES[kind], storageKey, bytes: 3, durationSec: kind === "image" ? undefined : durationSec,
        width: 720, height: 1280, source: "generated", parentAssetIds: [],
    });
}

function fakeRenderer(): Renderer & { calls: RenderInput[] } {
    const calls: RenderInput[] = [];
    return {
        maxConcurrent: 1, captions: true, calls,
        async render(input) {
            calls.push(input);
            return { bytes: new Uint8Array([9, 9, 9]), width: 720, height: 1280, durationSec: 15 };
        },
    };
}

/** An account with a key, a clip, and (unless told otherwise) an open web app that renders for agents. */
async function agent(options: { renderer?: Renderer; connect?: RenderResolution | false; creditLimit?: number } = {}) {
    const renderer = options.renderer ?? fakeRenderer();
    const s = setup({ renderer });
    const clip = await addClip(s);
    const { secret } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "Claude", creditLimit: options.creditLimit })).json());
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    const connect = (resolution: RenderResolution = "1080p", tab = TAB) => s.services.deviceJobs.connected(me.user.id, tab, resolution);
    if (options.connect !== false) await connect(options.connect);
    const withKey = (path: string, init: RequestInit = {}) =>
        s.app.request(path, { ...init, headers: { "Content-Type": "application/json", ...init.headers, Authorization: `Bearer ${secret}` } });
    const render = (extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
        withKey("/v1/renders", { method: "POST", headers, body: JSON.stringify({ title: "Fox", clips: [{ assetId: clip.id }], ...extra }) });
    const tab = (id: string, action: "claim" | "progress" | "finish" | "release", deviceId = TAB, extra: Record<string, unknown> = {}, user?: string) =>
        s.post(`/v1/renders/device/${id}/${action}`, { deviceId, ...extra }, user);
    /** Lets time pass in steps the runner would see, keeping the tab connected, then waits for server renders. */
    const pass = async (ms: number) => {
        for (let left = ms; left > 0; left -= 15_000) await s.advance(Math.min(left, 15_000));
        await s.services.runner.rendersDone();
    };
    return { s, clip, secret, userId: me.user.id, connect, withKey, render, tab, pass, renderer: renderer as ReturnType<typeof fakeRenderer> };
}

const on = (value: GenerationJob) => [value.status, value.render?.on];

test("an agent's render goes to the user's connected web app, which claims it, reports and keeps the video", async () => {
    const a = await agent();
    const still = await addClip(a.s, { kind: "image" });
    const queued = await job(await a.render({ clips: [{ assetId: a.clip.id }, { assetId: still.id, durationSec: 5 }] }));
    assert.deepEqual(on(queued), ["queued", "device"]);
    // It holds the server's price (twice the web app's), in case no tab makes it.
    assert.deepEqual(await credits(a.s), { balance: 100, held: 4, available: 96 });

    const claimed = deviceRenderClaimResponseSchema.parse(await (await a.tab(queued.id, "claim")).json());
    assert.equal(claimed.job.status, "running");
    assert.equal(claimed.leaseSec, DEVICE_LEASE_MS / 1000);
    assert.deepEqual(claimed.request.clips.map((clip) => clip.assetId), [a.clip.id, still.id]);
    assert.deepEqual(claimed.assets.map((asset) => [asset.kind, asset.contentType]).sort(), [["image", "image/png"], ["video", "video/mp4"]], "the tab can tell a still from a clip");
    assert.equal((await a.s.app.request(claimed.assets[0]!.url)).status, 200, "the files download from their links");

    // Reports keep it past the lease; the server never touches it.
    for (let i = 0; i < 3; i++) {
        await a.s.advance(DEVICE_LEASE_MS - 1000);
        assert.equal((await a.tab(queued.id, "progress")).status, 204);
    }
    const done = await job(await a.tab(queued.id, "finish"));
    assert.deepEqual(on(done), ["succeeded", "device"]);
    assert.deepEqual(done.results, []);
    assert.deepEqual(done.parentAssetIds, [a.clip.id, still.id]);
    assert.equal(done.chargedCredits, 2, "the web app's price");
    // A finish whose answer was lost, sent again: charged once.
    assert.equal((await job(await a.tab(queued.id, "finish"))).status, "succeeded");
    assert.deepEqual(await credits(a.s), { balance: 98, held: 0, available: 98 });
    assert.equal(a.renderer.calls.length, 0);
});

test("without a connected web app nothing changes: agents' renders run on the server", async () => {
    const a = await agent({ connect: false });
    const queued = await job(await a.render());
    assert.deepEqual(on(queued), ["queued", "server"]);
    await a.pass(1);
    const done = await getJob(a.s, queued.id);
    assert.deepEqual([...on(done), done.results.length], ["succeeded", "server", 1]);

    // A tab that went away long enough ago doesn't count either.
    await a.connect();
    await a.s.advance(DEVICE_FRESH_MS + 1000);
    assert.equal((await job(await a.render())).render?.on, "server");
});

test("renderOn decides: server even when connected, device even when not; a session renders on the server", async () => {
    const a = await agent();
    const place = async (renderOn: RenderPlace) => (await job(await a.render({ renderOn }))).render?.on;
    assert.equal(await place("server"), "server");
    assert.equal(await place("auto"), "device");
    const session = await job(await a.s.post("/v1/renders", { clips: [{ assetId: a.clip.id }] }));
    assert.equal(session.render?.on, "server", "the phone's server renders never go to a browser");

    const b = await agent({ connect: false });
    assert.equal((await job(await b.render({ renderOn: "device" }))).render?.on, "device");
});

test("a web app only gets renders it can encode", async () => {
    const a = await agent({ connect: "720p" });
    assert.equal((await job(await a.render({ resolution: "1080p" }))).render?.on, "server");
    assert.equal((await job(await a.render({ resolution: "720p" }))).render?.on, "device");
    await a.s.services.runner.rendersDone();
});

test("the web app needs no FFmpeg on the server", async () => {
    const s = setup();
    const clip = await addClip(s);
    const queued = await job(await s.post("/v1/renders", { clips: [{ assetId: clip.id }], captions: [{ text: "Hi", startSec: 0, endSec: 1 }], renderOn: "device" }));
    assert.deepEqual(on(queued), ["queued", "device"]);
    assert.equal((await error(await s.post("/v1/renders", { clips: [{ assetId: clip.id }] }))).code, "MODEL_UNAVAILABLE");
});

test("one tab wins a render; others, other accounts and agents are refused", async () => {
    const a = await agent();
    const queued = await job(await a.render());
    const answers = await Promise.all([a.tab(queued.id, "claim", TAB), a.tab(queued.id, "claim", OTHER_TAB)]);
    assert.deepEqual(answers.map((res) => res.status).sort(), [200, 404]);
    const winner = answers[0]!.status === 200 ? TAB : OTHER_TAB, loser = winner === TAB ? OTHER_TAB : TAB;
    assert.equal((await a.tab(queued.id, "claim", winner)).status, 200, "the winner may ask again");
    for (const action of ["claim", "progress", "finish", "release"] as const) {
        assert.equal((await a.tab(queued.id, action, loser)).status, 404, `${action} by another tab`);
        assert.equal((await a.tab(queued.id, action, winner, {}, "mallory1")).status, 404, `${action} by another account`);
        const path = `/v1/renders/device/${queued.id}/${action}`;
        assert.equal(apiKeyMayUse("POST", path), false);
        assert.equal((await error(await a.withKey(path, { method: "POST", body: JSON.stringify({ deviceId: winner }) }))).code, "FORBIDDEN", `${action} by an agent`);
    }
    assert.equal((await a.tab(queued.id, "claim", "short")).status, 422);
    assert.equal((await getJob(a.s, queued.id)).status, "running");
    assert.equal((await credits(a.s)).held, 4);
});

test("a render no tab claims goes to the server after a minute, and is charged once", async () => {
    const a = await agent();
    const queued = await job(await a.render());
    await a.pass(DEVICE_CLAIM_MS - 10_000);
    assert.deepEqual(on(await getJob(a.s, queued.id)), ["queued", "device"]);
    await a.pass(20_000);
    await a.pass(1);
    const done = await getJob(a.s, queued.id);
    assert.deepEqual([...on(done), done.results.length], ["succeeded", "server", 1]);
    assert.equal((await a.tab(queued.id, "claim")).status, 404, "too late for the tab");
    assert.deepEqual(await credits(a.s), { balance: 96, held: 0, available: 96 }, "the server's price");
});

test("while a tab is busy with one render the next waits its turn, for a while", async () => {
    const a = await agent();
    const first = await job(await a.render());
    await a.tab(first.id, "claim");
    const second = await job(await a.render());
    const busy = async (ms: number) => {
        for (let left = ms; left > 0; left -= 60_000) {
            await a.pass(Math.min(left, 60_000));
            assert.equal((await a.tab(first.id, "progress")).status, 204);
        }
    };
    await busy(DEVICE_BUSY_MS - 60_000);
    assert.deepEqual(on(await getJob(a.s, second.id)), ["queued", "device"]);
    await busy(120_000);
    assert.equal((await getJob(a.s, second.id)).render?.on, "server");
    assert.deepEqual(on(await getJob(a.s, first.id)), ["running", "device"]);
});

test("a tab that goes quiet loses its render to the server, and a late finish is refused", async () => {
    const a = await agent();
    const queued = await job(await a.render());
    await a.tab(queued.id, "claim");
    await a.pass(DEVICE_LEASE_MS - 15_000);
    assert.equal((await getJob(a.s, queued.id)).status, "running");
    await a.pass(30_000);
    await a.pass(1);
    assert.equal((await a.tab(queued.id, "progress")).status, 404, "told to stop");
    assert.equal((await a.tab(queued.id, "finish")).status, 404);
    const done = await getJob(a.s, queued.id);
    assert.deepEqual([...on(done), done.results.length], ["succeeded", "server", 1]);
    assert.deepEqual(await credits(a.s), { balance: 96, held: 0, available: 96 }, "the server's price");
    assert.equal(a.renderer.calls.length, 1);
});

test("a tab can give a render back: the server makes it at once", async () => {
    const a = await agent();
    const queued = await job(await a.render());
    await a.tab(queued.id, "claim");
    assert.equal((await a.tab(queued.id, "release", TAB, { reason: "closing" })).status, 204);
    await a.pass(1);
    await a.pass(1);
    assert.deepEqual(on(await getJob(a.s, queued.id)), ["succeeded", "server"]);
    assert.equal((await a.tab(queued.id, "release")).status, 404);
});

test("renderOn device waits again after a loss, fails after three, and never reaches the server", async () => {
    const a = await agent();
    const queued = await job(await a.render({ renderOn: "device" }));
    for (let loss = 1; loss <= DEVICE_MAX_LOSSES; loss++) {
        assert.equal((await a.tab(queued.id, "claim")).status, 200, `claim ${loss}`);
        if (loss === 1) await a.pass(DEVICE_LEASE_MS + 15_000);
        else assert.equal((await a.tab(queued.id, "release")).status, 204);
        assert.equal((await getJob(a.s, queued.id)).status, loss < DEVICE_MAX_LOSSES ? "queued" : "failed");
    }
    const failed = await getJob(a.s, queued.id);
    assert.deepEqual([...on(failed), failed.errorCode, failed.chargedCredits], ["failed", "device", "RENDER_FAILED", 0]);
    assert.equal(a.renderer.calls.length, 0);
    assert.deepEqual(await credits(a.s), { balance: 100, held: 0, available: 100 });
});

test("renderOn device fails uncharged when no web app opens for two hours; one claimed late still gets its time", async () => {
    const a = await agent({ connect: false });
    const forgotten = await job(await a.render({ renderOn: "device" }));
    const late = await job(await a.render({ renderOn: "device" }));
    await a.s.advance(DEVICE_WAIT_MS - 60_000);
    assert.deepEqual(on(await getJob(a.s, forgotten.id)), ["queued", "device"]);
    assert.equal((await a.tab(late.id, "claim")).status, 200);
    await a.s.advance(61_000);
    const failed = await getJob(a.s, forgotten.id);
    assert.deepEqual([failed.status, failed.errorCode, failed.chargedCredits], ["failed", "RENDER_FAILED", 0]);
    assert.equal((await a.tab(late.id, "progress")).status, 204);
    assert.equal((await job(await a.tab(late.id, "finish"))).status, "succeeded");
});

test("canceling works while a render waits and while a tab makes it", async () => {
    const a = await agent();
    const waiting = await job(await a.render());
    assert.equal((await job(await a.s.call(`/v1/generations/${waiting.id}/cancel`, { method: "POST" }))).status, "canceled");
    assert.equal((await a.tab(waiting.id, "claim")).status, 404);

    const running = await job(await a.render());
    await a.tab(running.id, "claim");
    assert.equal((await job(await a.withKey(`/v1/generations/${running.id}/cancel`, { method: "POST" }))).status, "canceled");
    assert.equal((await a.tab(running.id, "progress")).status, 404, "tells the tab to stop");
    assert.equal((await a.tab(running.id, "finish")).status, 404);
    await a.pass(DEVICE_LEASE_MS * 2);
    assert.equal(a.renderer.calls.length, 0);
    assert.deepEqual(await credits(a.s), { balance: 100, held: 0, available: 100 });
});

test("an Idempotency-Key returns the same device render, and its credits count against the key's cap", async () => {
    const a = await agent({ creditLimit: 5 });
    const first = await a.render({}, { "Idempotency-Key": "r-1" });
    assert.equal(first.status, 202);
    const again = await a.render({}, { "Idempotency-Key": "r-1" });
    assert.equal(again.status, 200);
    const { id } = await job(first);
    assert.equal((await job(again)).id, id);
    assert.equal((await error(await a.render({ renderOn: "server" }, { "Idempotency-Key": "r-1" }))).code, "IDEMPOTENCY_KEY_REUSED");
    assert.equal((await error(await a.render())).code, "API_KEY_LIMIT_REACHED", "4 held of 5");
    await a.tab(id, "claim");
    await a.tab(id, "finish");
    assert.equal((await error(await a.render())).code, "API_KEY_LIMIT_REACHED", "2 spent of 5, and the next holds 4");
});

test("the event stream connects a web app and offers it the renders waiting; an agent can't connect as one", async () => {
    const a = await agent({ connect: false });
    const waiting = await job(await a.render({ renderOn: "device" }));
    const controller = new AbortController();
    const stream = await a.s.call(`/v1/events?renderDevice=${TAB}&renderMax=1080p`, { signal: controller.signal });
    assert.equal(stream.status, 200);
    const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
    let text = "";
    const until = async (id: string) => { while (!text.includes(id)) text += (await reader.read()).value ?? ""; };
    await until(waiting.id);
    const next = await job(await a.render());
    assert.equal(next.render?.on, "device", "connected by the stream");
    await until(next.id);
    await reader.cancel();
    controller.abort();

    assert.equal((await error(await a.withKey(`/v1/events?renderDevice=${TAB}`))).code, "FORBIDDEN");
    assert.equal((await a.s.call("/v1/events?renderDevice=x")).status, 422);
});

/** A story of one shot with a keyframe and a line to caption, ready for an animatic or a render. */
async function storyWithKeyframe(a: Awaited<ReturnType<typeof agent>>) {
    const created = storyResponseSchema.parse(await (await a.s.post("/v1/stories", { idea: "A fox finds a lantern" })).json()).story;
    const still = await addClip(a.s, { kind: "image" });
    const written = await a.s.call(`/v1/stories/${created.id}/script`, {
        method: "PUT",
        body: JSON.stringify({
            version: created.version,
            scenes: [{
                title: "Forest", summary: "A fox",
                shots: [{ description: "The fox walks", camera: "slow pan", durationSec: 4, characterIds: [], voiceover: "A cold night", transition: "cut" }],
            }],
        }),
    });
    assert.equal(written.status, 200, await written.clone().text());
    const saved = storyResponseSchema.parse(await written.json()).story;
    const picked = await a.s.call(`/v1/stories/${created.id}/shots/${saved.scenes[0]!.shots[0]!.id}`, { method: "PATCH", body: JSON.stringify({ version: saved.version, keyframeAssetId: still.id }) });
    assert.equal(picked.status, 200, await picked.clone().text());
    const read = async () => storyResponseSchema.parse(await (await a.s.call(`/v1/stories/${created.id}`)).json()).story;
    /** Starts the animatic or render with the agent's key and answers its job. */
    const start = async (what: "animatic" | "render", body: Record<string, unknown> = {}, headers: Record<string, string> = {}) => {
        const started = await a.withKey(`/v1/stories/${created.id}/${what}`, { method: "POST", headers, body: JSON.stringify(body) });
        assert.ok(started.status < 300, await started.clone().text());
        return getJob(a.s, (await started.json() as { jobId: string }).jobId);
    };
    return { id: created.id, read, start };
}

test("an agent's story render goes to the web app too: the take stays on the story, without a file", async () => {
    const a = await agent();
    const story = await storyWithKeyframe(a);
    for (const what of ["animatic", "render"] as const) {
        const queued = await story.start(what);
        assert.deepEqual(on(queued), ["queued", "device"]);
        const claimed = deviceRenderClaimResponseSchema.parse(await (await a.tab(queued.id, "claim")).json());
        assert.deepEqual(claimed.request.captions.map((cue) => cue.text), ["A cold night"]);
        assert.deepEqual([(await story.read())[what]?.status, (await story.read())[what]?.renderedOn], ["running", undefined]);
        assert.equal((await a.tab(queued.id, "finish")).status, 200);
        const take = (await story.read())[what];
        assert.deepEqual([take?.status, take?.assetId, take?.renderedOn, take?.credits], ["succeeded", undefined, "device", 1]);
    }
    assert.equal((await story.read()).spentCredits, 2, "what the web app made counts in the story's cost");
    assert.equal(a.renderer.calls.length, 0);

    // The newest one is the story's: a later server render has its file here again.
    await a.s.advance(1000);
    const onServer = await story.start("render", { renderOn: "server" });
    assert.equal(onServer.render?.on, "server");
    await a.pass(1);
    const take = (await story.read()).render;
    assert.deepEqual([take?.status, Boolean(take?.assetId), take?.renderedOn], ["succeeded", true, undefined]);
});

test("the user's own story renders, and an agent's without a connected web app, stay on the server", async () => {
    const a = await agent();
    const story = await storyWithKeyframe(a);
    const own = await a.s.post(`/v1/stories/${story.id}/render`, {});
    assert.equal(own.status, 202, await own.clone().text());
    assert.equal((await getJob(a.s, (await own.json() as { jobId: string }).jobId)).render?.on, "server", "the phone plays them from the server");

    const b = await agent({ connect: false });
    const other = await storyWithKeyframe(b);
    assert.equal((await other.start("render")).render?.on, "server");
    assert.equal((await other.start("animatic", { renderOn: "device" })).render?.on, "device", "waits for one when asked to");
});

test("a finished story render whose file was deleted isn't taken for one the web app made", async () => {
    const a = await agent();
    const story = await storyWithKeyframe(a);
    await story.start("render", { renderOn: "server" });
    await a.pass(1);
    const { render } = await story.read();
    assert.ok(render?.assetId);
    assert.equal((await a.s.call(`/v1/assets/${render.assetId}`, { method: "DELETE" })).status, 204);
    assert.equal((await story.read()).render, undefined);
});

test("a story render keeps its captions for the web app, and is made without them by a server that can't burn them in", async () => {
    const renderer = { ...fakeRenderer(), captions: false };
    const a = await agent({ renderer });
    const story = await storyWithKeyframe(a);
    const queued = await story.start("render", {}, { "Idempotency-Key": "story-1" });
    assert.equal((await a.tab(queued.id, "claim")).status, 200);
    assert.equal((await a.tab(queued.id, "release", TAB, { reason: "closing" })).status, 204);
    await a.pass(1);
    assert.deepEqual(on(await getJob(a.s, queued.id)), ["succeeded", "server"]);
    assert.deepEqual(a.renderer.calls.map((call) => call.request.captions), [[]]);
    assert.equal((await story.start("render", {}, { "Idempotency-Key": "story-1" })).id, queued.id, "sent again: the same render, wherever it was made");

    // Any other render asked for with captions isn't made without them.
    const plain = await job(await a.render({ captions: [{ text: "Hi", startSec: 0, endSec: 1 }] }));
    assert.equal(plain.render?.on, "device");
});

test("phones hear of a story render only when its video is on the server", async () => {
    const sent: string[] = [];
    const a = await agent();
    a.s.services.push.jobFinished = async (finished) => { sent.push(finished.id); };
    const story = await storyWithKeyframe(a);
    const here = await story.start("render");
    await a.tab(here.id, "claim");
    await a.tab(here.id, "finish");
    const late = await story.start("animatic", { renderOn: "device" });
    await a.s.advance(DEVICE_WAIT_MS + 1000);
    assert.equal((await getJob(a.s, late.id)).status, "failed");
    const server = await story.start("render", { renderOn: "server" });
    await a.pass(1);
    assert.deepEqual(sent, [server.id]);
});

test("over MCP, render_video says where the video is", async () => {
    const a = await agent();
    const client = new Client({ name: "test-agent", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL("http://api.test/mcp"), {
        fetch: async (url, init) => a.s.app.request(String(url), init),
        requestInit: { headers: { Authorization: `Bearer ${a.secret}` } },
    }));
    const call = async (name: string, args: Record<string, unknown>) => ((await client.callTool({ name, arguments: args })) as unknown as { structuredContent: { job: GenerationJob } }).structuredContent.job;
    const queued = await call("render_video", { clips: [{ assetId: a.clip.id }] });
    assert.deepEqual(on(queued), ["queued", "device"]);
    await a.tab(queued.id, "claim");
    await a.tab(queued.id, "finish");
    const done = await call("get_generation", { id: queued.id });
    assert.deepEqual([...on(done), done.results], ["succeeded", "device", []]);
    assert.equal((await call("render_video", { clips: [{ assetId: a.clip.id }], renderOn: "server" })).render?.on, "server");
    await client.close();
});

test("deleting the account stops its waiting render and forgets its web apps", async () => {
    const a = await agent();
    const queued = await job(await a.render());
    const res = await a.s.call("/v1/me", { method: "DELETE", body: JSON.stringify({ confirm: true }) });
    assert.ok(res.status < 300, await res.text());
    assert.equal(await a.s.services.store.getJob(queued.id), undefined);
    assert.equal(await a.s.services.store.hasRenderDevice(a.userId, ["720p", "1080p"], 0), false);
});

test("a render too long for the server is a web app's or nobody's", async () => {
    const a = await agent();
    const footage = await addClip(a.s, { durationSec: 290 });
    // Ten minutes, for which the account's credits are enough at the web app's price.
    const long = { clips: [{ assetId: footage.id }, { assetId: footage.id }], title: "Long" };
    const queued = await job(await a.render(long, { "Idempotency-Key": "long-1" }));
    assert.deepEqual(on(queued), ["queued", "device"]);
    assert.equal((await credits(a.s)).held, 58, "one credit per 10 s: it never goes to the server");
    assert.equal((await job(await a.render(long, { "Idempotency-Key": "long-1" }))).id, queued.id, "sent again, it is the same render");
    await a.s.advance(DEVICE_CLAIM_MS + 5000);
    await a.s.advance(DEVICE_BUSY_MS);
    assert.deepEqual(on(await getJob(a.s, queued.id)), ["queued", "device"]);
    assert.equal(a.renderer.calls.length, 0);
    assert.equal((await a.tab(queued.id, "claim")).status, 200);

    // Nobody there, or the server asked for: refused before anything is held.
    await a.s.advance(1000);
    for (const extra of [{ renderOn: "server" }, {}]) {
        if (!extra.renderOn) await a.s.services.store.touchRenderDevice(a.userId, TAB, "720p", 0);
        const refused = await error(await a.render({ ...long, resolution: "1080p", ...extra }));
        assert.deepEqual([refused.status, refused.fields], [422, { clips: ["needs_computer"] }]);
    }
    const many = await error(await a.render({ clips: Array.from({ length: 61 }, () => ({ assetId: a.clip.id, endSec: 1 })), renderOn: "server" }));
    assert.deepEqual(many.fields, { clips: ["needs_computer"] });
    const endless = await error(await a.render({ clips: Array.from({ length: 6 }, () => ({ assetId: footage.id })), renderOn: "device" }));
    assert.deepEqual(endless.fields, { clips: ["too_long"] });
});
