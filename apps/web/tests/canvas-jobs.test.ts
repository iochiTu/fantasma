import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import type { GenerationJob, ImageGenerationRequest, SpeechGenerationRequest } from "@fantasmai/contracts";
import { ModelExecutionError, type ModelAsset, type ModelTask } from "@infinite-canvas/shared/model-http";
import { canvasJobs } from "../src/cloud/canvas-jobs";
import { CANVAS_JOBS_KEY } from "../src/cloud/local-data";

const store = new Map<string, string>();
Object.assign(globalThis, {
    localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
        removeItem: (key: string) => void store.delete(key),
    },
});
beforeEach(() => store.clear());

const picture = { kind: "image", modelId: "flux", prompt: "a fox", count: 1 } as ImageGenerationRequest;
const voice = { kind: "audio", modelId: "speech", text: "Hello", voice: "calm-woman" } as SpeechGenerationRequest;
const target = { page: "canvas" as const, projectId: "p1", nodeId: "n1" };
const refusal = (code: string, status?: number) => Object.assign(new Error(code), { code, status });
const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

/** The API: one job per Idempotency-Key, its files gone once deleted. `page()` is a freshly loaded page talking to it. */
function api() {
    const jobs = new Map<string, GenerationJob>();
    const state = { jobs, canceled: [] as string[], saves: 0, discarded: 0, loseAnswers: 0, failReads: [] as Error[], refuse: undefined as Error | undefined, commands: [] as (string | undefined)[], command: undefined as string | undefined };
    const byId = (id: string) => [...jobs.values()].find((job) => job.id === id);
    const page = () => canvasJobs({
        commandOf: () => state.command,
        async start(request, key, { commandId }) {
            state.commands.push(commandId);
            if (state.refuse) throw state.refuse;
            const job = jobs.get(key) ?? { id: `job_${jobs.size + 1}`, kind: request.kind, status: "running", results: [] } as unknown as GenerationJob;
            jobs.set(key, job);
            if (state.loseAnswers-- > 0) throw refusal("NETWORK");
            return { ...job };
        },
        async read(id, signal) {
            signal?.throwIfAborted();
            const error = state.failReads.shift();
            if (error) throw error;
            const job = byId(id);
            if (!job) throw refusal("NOT_FOUND", 404);
            return { ...job };
        },
        async cancel(id) {
            state.canceled.push(id);
            const job = byId(id)!;
            if (job.status === "running") job.status = "canceled";
            return { ...job };
        },
        async save(job) {
            state.saves += 1;
            return job.results.map((asset): ModelAsset => ({ collection: asset.kind === "image" ? "images" : "media", key: `local:${asset.id}`, mimeType: asset.contentType }));
        },
        discard(job) {
            state.discarded += 1;
            byId(job.id)!.results = [];
        },
        failure: (job) => `failed: ${job.errorCode}`,
        changed: () => undefined,
        fail(error, signal) {
            signal?.throwIfAborted();
            throw error instanceof ModelExecutionError ? error : new ModelExecutionError("MODEL_FAILED", (error as Error).message);
        },
    }, 1);
    const finish = () => {
        for (const job of jobs.values()) if (job.status === "running") {
            job.status = "succeeded";
            job.results = [{ id: `ast_${job.id}`, kind: job.kind, contentType: job.kind === "image" ? "image/png" : "audio/wav" }] as unknown as GenerationJob["results"];
        }
    };
    return Object.assign(state, { page, finish });
}

/** What use-canvas-tasks gives the adapter, and what it was told. */
function item(taskId = "task_1") {
    const controller = new AbortController();
    const told = { terminal: 0, receipt: undefined as Promise<ModelTask> | undefined, bound: true };
    return {
        controller, told,
        options: { taskId, target, signal: controller.signal, beforeSubmit: async () => undefined, onTaskSubmission: (receipt: Promise<ModelTask>) => { told.receipt = receipt; }, onTerminal: () => { told.terminal += 1; }, isBound: () => told.bound },
    };
}
/** A wait nobody listens to any more: the page it ran in was reloaded. */
const lost = (promise: Promise<unknown>) => void promise.catch(() => undefined);

for (const [name, request, action] of [["picture", picture, "image"], ["voice line", voice, "audio"]] as const) {
    test(`a ${name} interrupted by a reload is picked up, paid for once`, async () => {
        const server = api();
        lost(server.page().run(request, item().options));
        await tick();
        // Only localStorage and the server outlive the page.
        const waiting = server.page().wait("task_1", { target });
        server.finish();
        const task = await waiting;
        assert.equal(task.status, "completed");
        assert.equal(task.action, action);
        assert.deepEqual(task.target, target);
        const files = [task.result].flat() as ModelAsset[];
        assert.equal(files[0].key, "local:ast_job_1");
        assert.equal(Array.isArray(task.result), action === "image", "a list for images, one file for audio, as the canvas reads them");
        assert.equal(server.jobs.size, 1);
        assert.equal(server.saves, 1, "both pages' waits share the saved file");
        assert.equal(server.discarded, 1, "the server's copy is deleted");
        assert.deepEqual(server.canceled, []);
    });
}

test("a reload before the server answered finds the same job", async () => {
    const server = api();
    server.loseAnswers = 1;
    const first = item();
    await assert.rejects(server.page().run(picture, first.options), { code: "NETWORK" });
    assert.equal(first.told.terminal, 0, "the item keeps its task: the job may exist");
    server.finish();
    assert.equal((await server.page().wait("task_1", { target })).status, "completed");
    assert.equal(server.jobs.size, 1, "one job, so one charge");
});

test("what an assistant asked for stays its own after a reload, even if the server never answered", async () => {
    const server = api();
    server.command = "ac_1";
    server.loseAnswers = 1;
    await assert.rejects(server.page().run(picture, item().options), { code: "NETWORK" });
    server.command = undefined;
    server.finish();
    assert.equal((await server.page().wait("task_1", { target })).status, "completed");
    assert.deepEqual(server.commands, ["ac_1", "ac_1"]);
});

test("Stop while an assistant's item waits for room starts nothing", async () => {
    const server = api();
    const { options, controller } = item();
    const page = server.page();
    server.refuse = refusal("RATE_LIMITED", 429);
    const running = page.run(picture, options);
    controller.abort(new DOMException("task-stop", "AbortError"));
    await assert.rejects(running);
    server.refuse = undefined;
    assert.equal((await page.cancel("task_1", target) as ModelTask).status, "cancelled");
    assert.equal(server.jobs.size, 0);
});

test("a result saved just before a reload is still there after it", async () => {
    const server = api();
    const running = server.page().run(picture, item().options);
    await tick();
    server.finish();
    await running;
    const task = await server.page().wait("task_1", { target });
    assert.equal((task.result as ModelAsset[])[0].key, "local:ast_job_1");
    assert.equal(server.saves, 1);
});

test("nothing is sent when the canvas couldn't save the task", async () => {
    const server = api();
    const { options, told } = item();
    await assert.rejects(server.page().run(picture, { ...options, beforeSubmit: async () => { throw new Error("disk full"); } }), /disk full/);
    assert.equal(server.jobs.size, 0);
    assert.equal(told.terminal, 1);
});

test("Stop cancels, also after a reload", async () => {
    const server = api();
    const { options, told, controller } = item();
    const page = server.page();
    const running = page.run(picture, options);
    await tick();
    controller.abort(new DOMException("task-stop", "AbortError"));
    await assert.rejects(running);
    assert.deepEqual(server.canceled, [], "the canvas asks for the cancel itself, to hear how it ended");
    await told.receipt;
    assert.equal((await page.cancel("task_1", target) as ModelTask).status, "cancelled");
    assert.deepEqual(server.canceled, ["job_1"]);

    lost(server.page().run(voice, item("task_2").options));
    await tick();
    const stopped = await server.page().cancel("task_2", target) as ModelTask;
    assert.equal(stopped.status, "cancelled");
    assert.deepEqual(stopped.target, target);
    assert.deepEqual(server.canceled, ["job_1", "job_2"]);
});

test("Stop just after the job finished keeps what was paid for", async () => {
    const server = api();
    lost(server.page().run(picture, item().options));
    await tick(0);
    server.finish();
    assert.equal((await server.page().cancel("task_1", target) as ModelTask).status, "completed");
});

test("leaving the canvas keeps the job; deleting the item cancels it", async () => {
    const server = api();
    const left = item("left");
    const leaving = server.page().run(picture, left.options);
    const deleted = item("deleted");
    const deleting = server.page().run(picture, deleted.options);
    await tick();
    left.controller.abort();
    deleted.told.bound = false;
    deleted.controller.abort();
    await assert.rejects(leaving);
    await assert.rejects(deleting);
    assert.deepEqual(server.canceled, [server.jobs.get("deleted")!.id]);
    server.finish();
    assert.equal((await server.page().wait("left", { target })).status, "completed");
});

test("a job that failed says why and lets go of the item", async () => {
    const server = api();
    const { options, told } = item();
    const running = server.page().run(picture, options);
    await tick();
    Object.assign([...server.jobs.values()][0], { status: "failed", errorCode: "MODERATION_BLOCKED" });
    await assert.rejects(running, { message: "failed: MODERATION_BLOCKED" });
    assert.equal(told.terminal, 1);
    // The same after a reload.
    let ended: ModelTask | undefined;
    await assert.rejects(server.page().wait("task_1", { target, onTerminalFailure: (task) => { ended = task; } }), { message: "failed: MODERATION_BLOCKED" });
    assert.equal(ended?.status, "failed");
    assert.deepEqual(ended?.target, target);
});

test("a refused request leaves no task, so Retry asks anew", async () => {
    const server = api();
    server.refuse = refusal("INSUFFICIENT_CREDITS", 402);
    const { options, told } = item();
    await assert.rejects(server.page().run(picture, options), { code: "INSUFFICIENT_CREDITS" });
    assert.equal(told.terminal, 1);
    assert.equal(store.get(CANVAS_JOBS_KEY), "{}");
});

test("a dropped connection or a busy server doesn't end the wait; a long outage keeps the task", async () => {
    const server = api();
    server.failReads = [refusal("NETWORK"), refusal("RATE_LIMITED", 429), refusal("INTERNAL", 503)];
    const running = server.page().run(picture, item().options);
    setTimeout(server.finish, 3);
    await running;

    const long = item("long");
    server.failReads = Array.from({ length: 20 }, () => refusal("NETWORK"));
    await assert.rejects(server.page().run(voice, long.options), { code: "NETWORK" });
    assert.equal(long.told.terminal, 0);
    server.failReads = [];
    server.finish();
    assert.equal((await server.page().wait("long", { target })).status, "completed", "checking again finds it");
});

test("an item whose task isn't known here says the generation stopped", async () => {
    let ended = false;
    await assert.rejects(api().page().wait("elsewhere", { target, onTerminalFailure: () => { ended = true; } }), ModelExecutionError);
    assert.equal(ended, true);
});
