import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { apiErrorSchema, assetListSchema, creditsResponseSchema, generationJobResponseSchema, meResponseSchema, type GenerationJob } from "@fantasmai/contracts";
import { createMockAdapter, type FetchLike } from "@fantasmai/model-gateway";
import { createApp } from "../src/app.ts";
import { ApiError } from "../src/errors.ts";
import { testConfig } from "../src/config.ts";
import type { Probe, Renderer } from "../src/render.ts";
import { createServices } from "../src/services.ts";
import { GatewayError, fakeAdapter, quietLog, setup, type Setup } from "./helpers.ts";

async function job(res: Response): Promise<GenerationJob> {
    assert.ok(res.status < 300, `HTTP ${res.status}: ${await res.clone().text()}`);
    return generationJobResponseSchema.parse(await res.json()).job;
}

async function getJob(s: Setup, id: string, user?: string) {
    return job(await s.call(`/v1/generations/${id}`, { user }));
}

async function credits(s: Setup, user?: string) {
    return meResponseSchema.parse(await (await s.call("/v1/me", { user })).json()).credits;
}

async function error(res: Response) {
    return { status: res.status, ...apiErrorSchema.parse(await res.json()).error };
}

const image = (extra: Record<string, unknown> = {}) => ({ kind: "image", modelId: "flux-2-pro", prompt: "a red fox in snow", ...extra });

test("an image job holds credits, runs, stores its outputs and charges for them", async () => {
    const s = setup();
    const queued = await job(await s.post("/v1/generations", image({ count: 2, aspectRatio: "16:9" })));
    assert.equal(queued.status, "queued");
    assert.equal(queued.heldCredits, 16);
    assert.deepEqual(queued.progress, { done: 0, total: 2 });
    assert.deepEqual(await credits(s), { balance: 100, held: 16, available: 84 });

    await s.advance();
    assert.equal((await getJob(s, queued.id)).status, "running");

    await s.advance(1000);
    const done = await getJob(s, queued.id);
    assert.equal(done.status, "succeeded");
    assert.equal(done.chargedCredits, 16);
    assert.deepEqual(done.progress, { done: 2, total: 2 });
    assert.equal(done.results.length, 2);
    const [first] = done.results;
    assert.equal(first.kind, "image");
    assert.equal(first.contentType, "image/png");
    assert.deepEqual([first.width, first.height], [768, 434], "size read from the stored PNG");
    assert.equal(first.prompt, "a red fox in snow");
    assert.equal(first.jobId, queued.id);
    assert.deepEqual(await credits(s), { balance: 84, held: 0, available: 84 });
    const ledger = creditsResponseSchema.parse(await (await s.call("/v1/credits")).json());
    assert.deepEqual(ledger.entries.map((entry) => [entry.reason, entry.delta]), [["generation", -16], ["signup_grant", 100]]);

    // The signed URL serves the file without an Authorization header.
    const file = await s.app.request(first.url);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get("content-type"), "image/png");
    const bytes = new Uint8Array(await file.arrayBuffer());
    assert.equal(bytes.length, first.bytes);
    assert.deepEqual([...bytes.subarray(1, 4)], [0x50, 0x4e, 0x47]);
});

test("signed file URLs reject tampering and expiry, and serve byte ranges", async () => {
    const s = setup();
    const { id } = await job(await s.post("/v1/generations", image()));
    await s.advance();
    await s.advance(1000);
    const [asset] = (await getJob(s, id)).results;
    const url = new URL(asset.url);

    const ranged = await s.app.request(url.pathname + url.search, { headers: { Range: "bytes=0-7" } });
    assert.equal(ranged.status, 206);
    assert.equal(ranged.headers.get("content-range"), `bytes 0-7/${asset.bytes}`);
    assert.equal((await ranged.arrayBuffer()).byteLength, 8);
    const suffix = await s.app.request(url.pathname + url.search, { headers: { Range: "bytes=-4" } });
    assert.equal(suffix.headers.get("content-range"), `bytes ${asset.bytes - 4}-${asset.bytes - 1}/${asset.bytes}`);
    const unsatisfiable = await s.app.request(url.pathname + url.search, { headers: { Range: `bytes=${asset.bytes + 10}-` } });
    assert.equal(unsatisfiable.status, 416);

    const otherKey = url.pathname.replace(/a_[^.]+/, "a_someone-else");
    assert.equal((await s.app.request(otherKey + url.search)).status, 403);
    const badSig = new URL(url);
    badSig.searchParams.set("sig", "x".repeat(43));
    assert.equal((await s.app.request(badSig.pathname + badSig.search)).status, 403);
    assert.equal((await s.app.request("/v1/files/../../etc/passwd?exp=1&sig=x")).status, 404);

    await s.advance(7 * 3600_000);
    assert.equal((await s.app.request(url.pathname + url.search)).status, 403, "expired");
    const refreshed = (await getJob(s, id)).results[0];
    assert.equal((await s.app.request(refreshed.url)).status, 200, "fetching the job again gives a fresh link");
});

test("only outputs that succeed are charged; a job where all fail returns every credit", async () => {
    const s = setup({
        adapters: () => ({
            bfl: fakeAdapter("bfl", ["image"], {
                poll: (handle) => handle.n === "1"
                    ? { state: "failed", error: new GatewayError("PROVIDER_FAILED", "boom", { retryable: false }) }
                    : { state: "succeeded", output: { url: "data:image/png;base64,iVBORw0KGgo=", contentType: "image/png" } },
            }),
        }),
    });
    const partial = await job(await s.post("/v1/generations", image({ count: 2 })));
    await s.advance();
    await s.advance(1000);
    const done = await getJob(s, partial.id);
    assert.equal(done.status, "succeeded");
    assert.equal(done.chargedCredits, 8);
    assert.equal(done.results.length, 1);
    assert.deepEqual(await credits(s), { balance: 92, held: 0, available: 92 });
});

test("moderation by the provider fails the job with a translated reason and refunds the hold", async () => {
    const s = setup();
    const moderated = await job(await s.post("/v1/generations", image({ prompt: "mock:moderated" })));
    const rejected = await job(await s.post("/v1/generations", image({ prompt: "mock:reject" })));
    await s.advance();
    await s.advance(1000);
    for (const id of [moderated.id, rejected.id]) {
        const done = await getJob(s, id);
        assert.equal(done.status, "failed");
        assert.equal(done.errorCode, "MODERATION_BLOCKED");
        assert.equal(done.chargedCredits, 0);
    }
    assert.deepEqual(await credits(s), { balance: 100, held: 0, available: 100 });
});

test("rate limits and network errors are retried with backoff", async () => {
    let failures = 2;
    const s = setup({
        adapters: () => ({
            bfl: fakeAdapter("bfl", ["image"], {
                submit: () => {
                    if (failures-- > 0) throw new GatewayError("RATE_LIMITED", "busy");
                    return { n: "0" };
                },
                poll: () => ({ state: "succeeded", output: { url: "data:image/png;base64,iVBORw0KGgo=" } }),
            }),
        }),
    });
    const { id } = await job(await s.post("/v1/generations", image()));
    await s.advance();
    assert.equal((await getJob(s, id)).status, "queued", "first try was rate limited");
    await s.advance(1999);
    assert.equal((await getJob(s, id)).status, "queued", "waits 2 s before retrying");
    await s.advance(1);
    await s.advance(4000);
    assert.equal((await getJob(s, id)).status, "running", "third try went through");
    await s.advance(1000);
    assert.equal((await getJob(s, id)).status, "succeeded");
});

test("jobs past their deadline fail and return their credits", async () => {
    const s = setup({ adapters: () => ({ bfl: fakeAdapter("bfl", ["image"]) }) });
    const { id } = await job(await s.post("/v1/generations", image()));
    await s.advance();
    await s.advance(9 * 60_000);
    assert.equal((await getJob(s, id)).status, "running");
    await s.advance(60_000);
    const done = await getJob(s, id);
    assert.equal(done.status, "failed");
    assert.equal(done.errorCode, "PROVIDER_FAILED");
    assert.deepEqual(await credits(s), { balance: 100, held: 0, available: 100 });
});

test("requests are refused when credits run out or too many jobs are running", async () => {
    const s = setup({ config: { signupCredits: 20, maxActiveJobsPerUser: 2 } });
    const broke = await error(await s.call("/v1/generations", { method: "POST", body: JSON.stringify(image({ count: 3 })), headers: { "Accept-Language": "zh-CN" } }));
    assert.deepEqual([broke.status, broke.code, broke.message], [402, "INSUFFICIENT_CREDITS", "积分不足，无法完成此操作。"]);
    await job(await s.post("/v1/generations", image()));
    await job(await s.post("/v1/generations", image()));
    const busy = await error(await s.post("/v1/generations", image()));
    assert.deepEqual([busy.status, busy.code], [429, "RATE_LIMITED"]);
    assert.deepEqual(await credits(s), { balance: 20, held: 16, available: 4 });
});

test("requests are checked against the model and the user's own assets", async () => {
    const s = setup({
        config: { signupCredits: 500 },
        adapters: (now) => ({ bfl: createMockAdapter({ provider: "bfl", delayMs: 0, now }), minimax: fakeAdapter("minimax", ["video"]) }),
    });
    const clip = { kind: "video", modelId: "minimax-h3", prompt: "slow push in", durationSec: 6, resolution: "768p" };
    const badDuration = await error(await s.post("/v1/generations", { ...clip, durationSec: 7, resolution: "4k" }));
    assert.deepEqual([badDuration.status, badDuration.fields], [422, { durationSec: ["unsupported"], resolution: ["unsupported"] }]);
    const wrongKind = await error(await s.post("/v1/generations", { ...clip, modelId: "flux-2-pro" }));
    assert.equal(wrongKind.code, "MODEL_UNAVAILABLE");
    const unknown = await error(await s.post("/v1/generations", image({ modelId: "nope" })));
    assert.equal(unknown.code, "MODEL_UNAVAILABLE");

    // Bob's image can't be used by Alice.
    const bobs = await job(await s.post("/v1/generations", image(), "bob0001"));
    await s.advance();
    await s.advance(1000);
    const [bobImage] = (await getJob(s, bobs.id, "bob0001")).results;
    const stolen = await error(await s.post("/v1/generations", { ...clip, firstFrameAssetId: bobImage.id }));
    assert.deepEqual(stolen.fields, { firstFrameAssetId: ["not_found"] });
    assert.equal((await s.call(`/v1/generations/${bobs.id}`)).status, 404, "nor see Bob's job");
    assert.equal((await s.call(`/v1/assets/${bobImage.id}`)).status, 404);
});

test("image to video: the first frame goes to the provider and becomes the clip's lineage", async () => {
    const downloads: string[] = [];
    const fetch: FetchLike = async (url) => {
        downloads.push(String(url));
        return new Response(new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]), { headers: { "content-type": "video/mp4" } });
    };
    const minimax = fakeAdapter("minimax", ["video"], {
        poll: () => ({ state: "succeeded", output: { url: "https://cdn.minimax.test/v.mp4?sig=1", contentType: "video/mp4", durationSec: 6 } }),
    });
    const s = setup({
        config: { signupCredits: 200 },
        fetch,
        adapters: (now) => ({ bfl: createMockAdapter({ provider: "bfl", delayMs: 0, now }), minimax }),
    });
    const still = await job(await s.post("/v1/generations", image({ aspectRatio: "9:16" })));
    await s.advance();
    await s.advance(1000);
    const [frame] = (await getJob(s, still.id)).results;

    const clip = await job(await s.post("/v1/generations", { kind: "video", modelId: "minimax-h3", prompt: "she turns and smiles", durationSec: 6, resolution: "768p", aspectRatio: "9:16", firstFrameAssetId: frame.id }));
    assert.equal(clip.heldCredits, 72);
    assert.deepEqual(clip.parentAssetIds, [frame.id]);
    await s.advance();
    const task = minimax.tasks[0];
    assert.equal(task.kind, "video");
    assert.ok(task.kind === "video" && task.firstFrame?.url.startsWith("data:image/png;base64,"), "sent inline when the API isn't public");
    assert.equal(task.kind === "video" && task.model, "MiniMax-H3");
    await s.advance(1000);
    const done = await getJob(s, clip.id);
    assert.equal(done.status, "succeeded");
    assert.deepEqual(downloads, ["https://cdn.minimax.test/v.mp4?sig=1"]);
    const [video] = done.results;
    assert.deepEqual([video.kind, video.contentType, video.durationSec, video.parentAssetIds], ["video", "video/mp4", 6, [frame.id]]);
    assert.equal((await credits(s)).balance, 200 - 8 - 72);
});

test("a video records the length of its file, not the length asked for", async () => {
    const measured: number[] = [];
    let measure: (bytes: Uint8Array) => Promise<Probe | null> = async () => ({ durationSec: 2, hasVideo: true, hasAudio: false, width: 144, height: 256 });
    const renderer: Renderer = {
        maxConcurrent: 1, captions: false,
        render: async () => { throw new Error("no renders here"); },
        measure: async (bytes, contentType) => {
            assert.equal(contentType, "video/mp4");
            measured.push(bytes.length);
            return measure(bytes);
        },
    };
    const minimax = fakeAdapter("minimax", ["video"], {
        poll: () => ({ state: "succeeded", output: { url: "data:video/mp4;base64,AAAAGGZ0eXBpc29t", durationSec: 6 } }),
    });
    const s = setup({ config: { signupCredits: 500 }, renderer, adapters: () => ({ minimax }) });
    const clip = { kind: "video", modelId: "minimax-h3", prompt: "slow push in", durationSec: 6, resolution: "768p" };
    const run = async () => {
        const started = await job(await s.post("/v1/generations", clip));
        await s.advance();
        await s.advance(1000);
        return getJob(s, started.id);
    };

    const [short] = (await run()).results;
    assert.deepEqual([short.durationSec, short.width, short.height], [2, 144, 256], "the provider said 6 s; the file is 2 s");
    assert.equal(measured.length, 1);

    // Can't tell (no FFmpeg, a file ffprobe can't read): the provider's number stays.
    measure = async () => null;
    assert.equal((await run()).results[0].durationSec, 6);
    measure = async () => { throw new Error("ffprobe exited with 1"); };
    const fallback = await run();
    assert.equal(fallback.status, "succeeded", "a failed measurement doesn't fail the job");
    assert.equal(fallback.results[0].durationSec, 6);
});

test("a generated clip is moderated on stills across its real length, in one request, never as a whole file", async () => {
    const sampled: number[][] = [];
    const checked: number[] = [];
    const whole: string[] = [];
    let stills: (times: number[]) => Uint8Array[] = (times) => times.map((_, index) => new Uint8Array([index]));
    let block = false;
    const renderer: Renderer = {
        maxConcurrent: 1, captions: false,
        render: async () => { throw new Error("no renders here"); },
        measure: async () => ({ durationSec: 4, hasVideo: true, hasAudio: false, width: 144, height: 256 }),
        sampleFrames: async (_bytes, contentType, times) => {
            assert.equal(contentType, "video/mp4");
            sampled.push(times);
            return stills(times);
        },
    };
    const moderator = {
        checkPrompt: async () => ({ allowed: true }),
        checkMedia: async (_user: string, _bytes: Uint8Array, mime: string) => { whole.push(mime); },
        checkFrames: async (_user: string, frames: Uint8Array[]) => {
            checked.push(frames.length);
            if (block) throw new ApiError("MODERATION_BLOCKED");
        },
    };
    const adapters = () => ({
        minimax: fakeAdapter("minimax", ["video"], {
            poll: () => ({ state: "succeeded", output: { url: "data:video/mp4;base64,AAAAGGZ0eXBpc29t", durationSec: 6 } }),
        }),
    });
    const run = async (s: Setup) => {
        const started = await job(await s.post("/v1/generations", { kind: "video", modelId: "minimax-h3", prompt: "slow push in", durationSec: 6, resolution: "768p" }));
        await s.advance();
        await s.advance(1000);
        return getJob(s, started.id);
    };
    const s = setup({ config: { signupCredits: 500 }, renderer, moderator, adapters });

    assert.equal((await run(s)).status, "succeeded");
    assert.deepEqual(sampled, [[0.5, 1.5, 2.5, 3.5]], "one still per second of the 4 s file, not of the 6 s asked for");
    assert.deepEqual([checked, whole], [[4], []]);
    assert.equal((await credits(s)).available, 500 - 72);

    block = true;
    const blocked = await run(s);
    assert.deepEqual([blocked.status, blocked.errorCode, blocked.chargedCredits, blocked.results.length], ["failed", "MODERATION_BLOCKED", 0, 0]);

    // Nothing to check: refused rather than let through.
    block = false;
    stills = () => [];
    const unreadable = await run(s);
    assert.deepEqual([unreadable.status, unreadable.errorCode, unreadable.chargedCredits], ["failed", "PROVIDER_FAILED", 0]);
    assert.deepEqual([checked, whole], [[4, 4], []]);
    assert.equal((await credits(s)).available, 500 - 72);

    // Without FFmpeg there are no stills to take, so the file itself is checked.
    const blind = setup({ config: { signupCredits: 500 }, moderator, adapters });
    assert.equal((await run(blind)).status, "succeeded");
    assert.deepEqual(whole, ["video/mp4"]);
});

test("speech without a length from the provider is measured from its file", async () => {
    const measured: string[] = [];
    const renderer: Renderer = {
        maxConcurrent: 1, captions: false,
        render: async () => { throw new Error("no renders here"); },
        measure: async (_bytes, contentType) => { measured.push(contentType); return { durationSec: 1.84, hasVideo: false, hasAudio: true }; },
    };
    let durationSec: number | undefined;
    const speech = fakeAdapter("minimax-speech", ["audio"], {
        poll: () => ({ state: "succeeded", output: { url: "data:audio/mpeg;base64,SUQzBAAAAAAA", contentType: "audio/mpeg", ...(durationSec ? { durationSec } : {}) } }),
    });
    const s = setup({ config: { signupCredits: 100 }, renderer, adapters: () => ({ "minimax-speech": speech }) });
    const read = async () => {
        const started = await job(await s.post("/v1/generations", { kind: "audio", modelId: "minimax-speech", text: "The light still turns.", voice: "calm-woman" }));
        await s.advance();
        await s.advance(1000);
        return (await getJob(s, started.id)).results[0];
    };

    assert.equal((await read()).durationSec, 1.84, "an OpenAI-style speech answer carries no length");
    assert.deepEqual(measured, ["audio/mpeg"]);
    durationSec = 2.35;
    assert.equal((await read()).durationSec, 2.35, "MiniMax's own length is kept");
    assert.equal(measured.length, 1);
});

test("with a public media URL, providers get signed links instead of inline bytes", async () => {
    const minimax = fakeAdapter("minimax", ["video"]);
    const s = setup({
        config: { signupCredits: 200, providerMediaBaseUrl: "https://media.example" },
        adapters: (now) => ({ bfl: createMockAdapter({ provider: "bfl", delayMs: 0, now }), minimax }),
    });
    const still = await job(await s.post("/v1/generations", image()));
    await s.advance();
    await s.advance(1000);
    const [frame] = (await getJob(s, still.id)).results;
    await job(await s.post("/v1/generations", { kind: "video", modelId: "minimax-h3", prompt: "pan", durationSec: 4, resolution: "768p", aspectRatio: "1:1", firstFrameAssetId: frame.id }));
    await s.advance();
    const task = minimax.tasks[0];
    assert.ok(task.kind === "video" && task.firstFrame?.url.startsWith("https://media.example/v1/files/"));
});

test("the library lists the user's assets newest first, a page at a time", async () => {
    const s = setup({ adapters: (now) => ({ bfl: createMockAdapter({ provider: "bfl", delayMs: 0, now }) }) });
    for (const prompt of ["one", "two", "three"]) {
        await job(await s.post("/v1/generations", image({ prompt })));
        await s.advance(1000);
        await s.advance(1000);
    }
    const first = assetListSchema.parse(await (await s.call("/v1/assets?limit=2&kind=image")).json());
    assert.deepEqual(first.assets.map((asset) => asset.prompt), ["three", "two"]);
    assert.ok(first.nextCursor);
    const second = assetListSchema.parse(await (await s.call(`/v1/assets?limit=2&cursor=${first.nextCursor}`)).json());
    assert.deepEqual(second.assets.map((asset) => asset.prompt), ["one"]);
    assert.equal(second.nextCursor, null);
    assert.equal(assetListSchema.parse(await (await s.call("/v1/assets", { user: "bob0001" })).json()).assets.length, 0);
    for (const cursor of ["bad", ...["x|asset_1", "2026-13-45T00:00:00.000Z|asset_1", "1|asset_1", "2026-12-04T10:00:00.000Z|a\0b"].map((text) => Buffer.from(text).toString("base64url"))]) {
        for (const list of ["assets", "stories", "credits", "billing/purchases"]) assert.equal((await s.call(`/v1/${list}?cursor=${cursor}`)).status, 422, `${list}: ${cursor}`);
    }
});

test("job events stream to the signed-in user", async () => {
    const s = setup();
    const res = await s.call("/v1/events");
    assert.equal(res.headers.get("content-type"), "text/event-stream");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const readUntil = async (needle: string) => {
        while (!text.includes(needle)) text += decoder.decode((await reader.read()).value);
    };
    await readUntil("event: ping");
    const { id } = await job(await s.post("/v1/generations", image()));
    await readUntil(`"id":"${id}"`);
    assert.match(text, /event: job/);
    await reader.cancel();
});

test("a restarted API picks up jobs where it left off", async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), "fantasmai-api-"));
    try {
        let clock = Date.parse("2026-12-04T10:00:00Z");
        const now = () => clock;
        const boot = () => {
            const services = createServices({ config: testConfig({ dataDir }), adapters: { bfl: createMockAdapter({ provider: "bfl", delayMs: 1000, now }) }, now, log: quietLog });
            return { services, app: createApp(services) };
        };
        const headers = { Authorization: "Bearer dev_alice01", "Content-Type": "application/json" };
        const before = boot();
        const created = await job(await before.app.request("/v1/generations", { method: "POST", headers, body: JSON.stringify(image()) }));
        await before.services.runner.tick();
        await before.services.database.close();

        const after = boot();
        clock += 1000;
        await after.services.runner.tick();
        const done = await job(await after.app.request(`/v1/generations/${created.id}`, { headers }));
        assert.equal(done.status, "succeeded");
        const file = await after.app.request(done.results[0].url);
        assert.equal(file.status, 200, "the file was written to disk");
        await after.services.database.close();
    } finally {
        rmSync(dataDir, { recursive: true, force: true });
    }
});

test("canceling keeps and charges finished outputs, drops the rest and returns their credits", async () => {
    const ready = new Set<string>();
    const png = { url: "data:image/png;base64,iVBORw0KGgo=", contentType: "image/png" };
    const s = setup({ adapters: () => ({ bfl: fakeAdapter("bfl", ["image"], { poll: (handle) => ready.has(handle.n) ? { state: "succeeded", output: png } : { state: "pending" } }) }) });

    // Stopped before anything finished: every credit comes back.
    const early = await job(await s.post("/v1/generations", image({ count: 2 })));
    const canceled = await job(await s.post(`/v1/generations/${early.id}/cancel`, {}));
    assert.deepEqual([canceled.status, canceled.chargedCredits, canceled.progress, canceled.errorCode], ["canceled", 0, { done: 2, total: 2 }, undefined]);
    assert.deepEqual(await credits(s), { balance: 100, held: 0, available: 100 });

    // One of two outputs finished before Stop: it's kept and charged; the other's late result is dropped.
    const partial = await job(await s.post("/v1/generations", image({ count: 2 })));
    await s.advance();
    const [first, second] = (await s.services.store.tasksForJobs([partial.id])).map((task) => task.handle?.n);
    ready.add(first!);
    await s.advance(1000);
    const stopped = await job(await s.post(`/v1/generations/${partial.id}/cancel`, {}));
    assert.deepEqual([stopped.status, stopped.chargedCredits, stopped.results.length], ["canceled", 8, 1]);
    ready.add(second!);
    await s.advance(5000);
    assert.equal((await getJob(s, partial.id)).results.length, 1, "a result arriving after Stop is not kept");
    assert.deepEqual(await credits(s), { balance: 92, held: 0, available: 92 });

    // Finished jobs stay as they are; other people's jobs can't be canceled.
    assert.equal((await job(await s.post(`/v1/generations/${partial.id}/cancel`, {}))).chargedCredits, 8);
    assert.equal((await s.post(`/v1/generations/${partial.id}/cancel`, {}, "bob0001")).status, 404);
});
