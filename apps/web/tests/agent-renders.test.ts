import { test } from "node:test";
import assert from "node:assert/strict";
import type { DeviceRenderClaimResponse, GenerationJob } from "@fantasmai/contracts";
import { AgentRenderer, type ActiveAgentRender, type AgentRenderHost } from "../src/cloud/agent-renders/renderer.ts";
import { readEventStream } from "../src/cloud/sse.ts";

class Gone extends Error {}
class Unsupported extends Error {}

const job = (id: string, change: Partial<GenerationJob> = {}): GenerationJob => ({
    id, kind: "render", modelId: "render", status: "queued", prompt: "Fox", heldCredits: 1, results: [], createdAt: "2026-01-01T00:00:00.000Z", render: { on: "device" }, ...change,
} as GenerationJob);

const video = { blob: new Blob(["mp4"]), width: 1280, height: 720, durationSec: 1 };
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };

/** A browser and an API that answer as told, noting what happened in `log`. Renders wait for `finishRender`. */
function fake(change: Partial<AgentRenderHost> = {}) {
    const log: string[] = [];
    const shown: (ActiveAgentRender | undefined)[] = [];
    const state = { now: 0, finishRender: () => {}, progress: (_value: number) => {} };
    const host: AgentRenderHost = {
        claim: async (id) => { log.push(`claim ${id}`); return { job: job(id, { status: "running" }) } as DeviceRenderClaimResponse; },
        progress: async (id) => { log.push(`progress ${id}`); },
        finish: async (id) => { log.push(`finish ${id}`); },
        release: async (id, reason) => { log.push(`release ${id} ${reason}`); },
        isGone: (error) => error instanceof Gone,
        isUnsupported: (error) => error instanceof Unsupported,
        render: (claim, { signal, onProgress }) => new Promise((resolve, reject) => {
            log.push(`render ${claim.job.id}`);
            state.progress = onProgress;
            state.finishRender = () => resolve({ ...video, durationSec: 5 });
            signal.addEventListener("abort", () => reject(new Error("stopped")));
        }),
        findSaved: async () => undefined,
        save: async (claim) => { log.push(`save ${claim.job.id}`); return `file-${claim.job.id}`; },
        discard: async (id) => { log.push(`discard ${id}`); },
        changed: (active) => { shown.push(active && { ...active }); },
        done: (claim) => { log.push(`done ${claim.job.id}`); },
        now: () => state.now,
        pause: async () => { log.push("pause"); },
        ...change,
    };
    return { log, shown, state, renderer: new AgentRenderer(host) };
}

test("a waiting render is claimed, made, saved and only then reported", async () => {
    const f = fake();
    f.renderer.offer(job("a"));
    f.renderer.offer(job("a")); // offered again at the next ping
    await settle();
    f.state.progress(0.4);
    assert.equal(f.shown.at(-1)?.progress, 0.4);
    f.state.finishRender();
    await settle();
    assert.deepEqual(f.log, ["claim a", "render a", "save a", "finish a", "done a"]);
    assert.equal(f.shown.at(-1), undefined);
});

test("only device renders that wait are taken, one at a time", async () => {
    const f = fake();
    f.renderer.offer(job("image", { kind: "image", render: undefined }));
    f.renderer.offer(job("server", { render: { on: "server" } }));
    f.renderer.offer(job("running", { status: "running" }));
    f.renderer.offer(job("a"));
    f.renderer.offer(job("b"));
    f.renderer.offer(job("c"));
    await settle();
    assert.deepEqual(f.log, ["claim a", "render a"]);
    f.renderer.offer(job("b", { render: { on: "server" } })); // the server took it meanwhile
    f.state.finishRender();
    await settle();
    assert.deepEqual(f.log.slice(5), ["claim c", "render c"]);
    f.state.finishRender(); // its report timer would keep the test running
    await settle();
});

test("a render another tab claimed is skipped quietly", async () => {
    const f = fake({ claim: async () => { throw new Gone(); } });
    f.renderer.offer(job("a"));
    await settle();
    assert.deepEqual(f.log, []);
});

test("reports go out with the renderer's progress even when timers don't run", async () => {
    const f = fake();
    f.renderer.offer(job("a"));
    await settle();
    f.state.now = 10_000;
    f.state.progress(0.1);
    f.state.now = 31_000;
    f.state.progress(0.2);
    f.state.progress(0.3);
    await settle();
    assert.deepEqual(f.log.filter((line) => line.startsWith("progress")), ["progress a"]);
    f.state.finishRender();
    await settle();
});

test("a canceled render stops, saving and reporting nothing", async () => {
    for (const stop of ["event", "report"] as const) {
        const f = fake(stop === "report" ? { progress: async () => { throw new Gone(); } } : {});
        f.renderer.offer(job("a"));
        await settle();
        if (stop === "event") f.renderer.offer(job("a", { status: "canceled" }));
        else { f.state.now = 31_000; f.state.progress(0.5); }
        await settle();
        assert.deepEqual(f.log, ["claim a", "render a"], stop);
        assert.equal(f.shown.at(-1), undefined);
    }
});

test("a render canceled while it is being claimed isn't started", async () => {
    let answer = () => {};
    const f = fake({ claim: (id) => new Promise((resolve) => { answer = () => resolve({ job: job(id, { status: "running" }) } as DeviceRenderClaimResponse); }) });
    f.renderer.offer(job("a"));
    f.renderer.offer(job("a", { status: "canceled" }));
    answer();
    await settle();
    assert.deepEqual(f.log, []);
    assert.equal(f.shown.at(-1), undefined);
});

test("a report that can't reach the server doesn't stop the render", async () => {
    const f = fake({ progress: async () => { throw new Error("offline"); } });
    f.renderer.offer(job("a"));
    await settle();
    f.state.now = 31_000;
    f.state.progress(0.5);
    await settle();
    f.state.finishRender();
    await settle();
    assert.equal(f.log.at(-1), "done a");
});

test("a render that can't be made here is given back, saying why", async () => {
    for (const [error, reason] of [[new Unsupported(), "unsupported"], [new Error("decode"), "failed"]] as const) {
        const f = fake({ render: async () => { throw error; } });
        f.renderer.offer(job("a"));
        await settle();
        assert.deepEqual(f.log, ["claim a", `release a ${reason}`]);
    }
    const full = fake({ render: async () => video, save: async () => { throw new Error("storage is full"); } });
    full.renderer.offer(job("a"));
    await settle();
    assert.deepEqual(full.log, ["claim a", "release a failed"]);
});

test("a render or save that gets stuck is given back, and the next one goes on", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    let saved = (_id: string) => {};
    const f = fake({ save: (claim) => claim.job.id === "b" ? new Promise((resolve) => { saved = resolve; }) : Promise.resolve(`file-${claim.job.id}`) });
    const minutes = async (count: number) => { for (let i = 0; i < count * 2; i++) { f.state.now += 30_000; t.mock.timers.tick(30_000); await settle(); } };
    const last = () => f.log.filter((line) => !line.startsWith("progress")).slice(-3);
    for (const id of ["a", "b", "c"]) f.renderer.offer(job(id));
    await settle();
    await minutes(4);
    f.state.progress(0.5); // slow, but moving
    await minutes(4);
    assert.ok(!f.log.some((line) => line.startsWith("release")));
    await minutes(1);
    assert.deepEqual(last(), ["release a failed", "claim b", "render b"]);
    f.state.finishRender();
    await settle();
    await minutes(5);
    assert.deepEqual(last(), ["release b failed", "claim c", "render c"]);
    saved("late");
    await settle();
    assert.equal(f.log.at(-1), "discard late", "a save that ends after all isn't kept");
    f.state.finishRender();
    await settle();
    assert.equal(f.log.at(-1), "done c");
});

test("a video the server no longer wants is dropped; one it can't be told about stays", async () => {
    const instant = { render: async () => video };
    const refused = fake({ ...instant, finish: async () => { throw new Gone(); } });
    refused.renderer.offer(job("a"));
    await settle();
    assert.deepEqual(refused.log, ["claim a", "save a", "discard file-a"]);

    let tries = 0;
    const offline = fake({ ...instant, finish: async () => { if (++tries < 3) throw new Error("offline"); } });
    offline.renderer.offer(job("a"));
    await settle();
    assert.deepEqual(offline.log, ["claim a", "save a", "pause", "pause", "done a"]);

    const never = fake({ ...instant, finish: async () => { throw new Error("offline"); } });
    never.renderer.offer(job("a"));
    for (let i = 0; i < 10; i++) await settle();
    assert.ok(!never.log.some((line) => line.startsWith("discard") || line.startsWith("release") || line.startsWith("done")));
});

test("a video saved before the page closed is reported, not made again", async () => {
    const f = fake({ findSaved: async (id) => `saved-${id}` });
    f.renderer.offer(job("a"));
    await settle();
    assert.deepEqual(f.log, ["claim a", "finish a", "done a"]);
});

test("the server's own 'succeeded' doesn't undo a finished render", async () => {
    let answer = () => {};
    const f = fake({ render: async () => video, finish: () => new Promise<void>((resolve) => { answer = resolve; }) });
    f.renderer.offer(job("a"));
    await settle();
    f.renderer.offer(job("a", { status: "succeeded" }));
    answer();
    await settle();
    assert.equal(f.log.at(-1), "done a");
});

test("turning it off finishes the render being made and takes no more", async () => {
    const f = fake();
    f.renderer.offer(job("a"));
    f.renderer.offer(job("b"));
    await settle();
    let closed = false;
    const closing = f.renderer.close().then(() => { closed = true; });
    f.renderer.offer(job("c"));
    await settle();
    assert.equal(closed, false);
    f.state.finishRender();
    await closing;
    assert.deepEqual(f.log, ["claim a", "render a", "save a", "finish a", "done a"]);
});

test("an event stream is read across chunk borders, pings included, until told to stop", async () => {
    const parts = ["event: ping\ndata: \n\nevent: jo", "b\ndata: {\"a\":1}\n", "\ndata: [DONE]\n\ndata: late\n\n"];
    const body = new ReadableStream<Uint8Array>({ start(controller) { for (const part of parts) controller.enqueue(new TextEncoder().encode(part)); controller.close(); } });
    const seen: string[] = [];
    await readEventStream(new Response(body), ({ event, data }) => {
        seen.push(`${event}:${data}`);
        return data !== "[DONE]";
    });
    assert.deepEqual(seen, ["ping:", "job:{\"a\":1}", "message:[DONE]"]);
});
