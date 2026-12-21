import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import type { GenerationJob } from "@fantasmai/contracts";
import { jobCanceler, runPaidJob } from "../src/cloud/shorts/paid-jobs";

const store = new Map<string, string>();
let full = false;
Object.assign(globalThis, {
    localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { if (full) throw new Error("QuotaExceededError"); store.set(key, value); },
        removeItem: (key: string) => void store.delete(key),
    },
});

/** The API: one job per Idempotency-Key, and a different request under a used key is refused. `lose` drops that many answers. */
function api() {
    const jobs = new Map<string, { args: string; job: GenerationJob }>();
    const state = { lose: 0, uploads: 0, jobs, canceled: [] as string[], refuse: undefined as string | undefined };
    const fail = (code: string) => Object.assign(new Error(code), { code });
    return Object.assign(state, {
        async start({ idempotencyKey, ...args }: { idempotencyKey: string; prompt: string; ref: string }) {
            if (state.refuse) throw fail(state.refuse);
            const made = jobs.get(idempotencyKey);
            if (made && made.args !== JSON.stringify(args)) throw fail("IDEMPOTENCY_KEY_REUSED");
            const job = made?.job ?? { id: `job_${jobs.size + 1}`, status: "running" } as GenerationJob;
            jobs.set(idempotencyKey, { args: JSON.stringify(args), job });
            if (state.lose-- > 0) throw fail("NETWORK");
            return job;
        },
        finish: async (job: GenerationJob) => {
            if (job.status === "running") job.status = "succeeded";
            return job;
        },
    });
}
type Api = ReturnType<typeof api>;

const ask = (server: Api, prompt = "a fox", options: { wait?: (job: GenerationJob) => Promise<GenerationJob>; signal?: AbortSignal } = {}) => runPaidJob({
    request: ["shp_1", "sht_1", { prompt }],
    prepare: async () => ({ prompt, ref: `ast_${++server.uploads}` }),
    start: server.start,
    wait: options.wait ?? server.finish,
    cancel: (id) => server.canceled.push(id),
    signal: options.signal ?? new AbortController().signal,
});

beforeEach(() => { store.clear(); full = false; });

test("asking again after a lost answer gets the job that was already started", async () => {
    const server = api();
    server.lose = 1;
    await assert.rejects(ask(server), { code: "NETWORK" });
    const { job, saved } = await ask(server);
    assert.equal(job.id, "job_1");
    assert.equal(server.jobs.size, 1, "one job, so one charge");
    assert.equal(server.uploads, 1, "its pictures aren't uploaded again");
    saved();
    assert.equal((await ask(server)).job.id, "job_2", "once the result is stored, asking again makes another");
});

test("a job whose progress or file was lost is picked up too, until its result is stored", async () => {
    const server = api();
    await assert.rejects(ask(server, "a fox", { wait: async () => { throw Object.assign(new Error("offline"), { code: "NETWORK" }); } }));
    assert.equal((await ask(server)).job.id, "job_1");
    assert.equal((await ask(server)).job.id, "job_1", "the file couldn't be stored: `saved` wasn't called");
    assert.equal(server.jobs.size, 1);
});

test("a different request, or another shot's, is a job of its own", async () => {
    const server = api();
    server.lose = 1;
    await assert.rejects(ask(server, "a fox"));
    assert.equal((await ask(server, "a wolf")).job.id, "job_2");
    assert.equal((await ask(server, "a fox")).job.id, "job_1");
});

test("a try that failed or was refused isn't the answer to the next one", async () => {
    const server = api();
    const failing = async (job: GenerationJob) => Object.assign(job, { status: "failed" }) as GenerationJob;
    assert.equal((await ask(server, "a fox", { wait: failing })).job.status, "failed", "reported once");
    assert.equal((await ask(server)).job.id, "job_2");

    // Its answer was lost and it failed meanwhile: that isn't reported, a new one starts at once.
    const second = api();
    second.lose = 1;
    await assert.rejects(ask(second, "a cat"));
    for (const { job } of second.jobs.values()) job.status = "failed";
    assert.equal((await ask(second, "a cat")).job.id, "job_2");

    const third = api();
    third.refuse = "INSUFFICIENT_CREDITS";
    await assert.rejects(ask(third, "a dog"), { code: "INSUFFICIENT_CREDITS" });
    third.refuse = undefined;
    await ask(third, "a dog");
    assert.equal(third.uploads, 2, "nothing was started, so nothing is picked up");
});

test("too many requests while asking again doesn't lose the first job", async () => {
    const server = api();
    server.lose = 1;
    await assert.rejects(ask(server));
    server.refuse = "RATE_LIMITED";
    await assert.rejects(ask(server), { code: "RATE_LIMITED" });
    server.refuse = undefined;
    assert.equal((await ask(server)).job.id, "job_1");
});

test("a stop while the job is starting returns at once and cancels it when it has started", async () => {
    const server = api();
    const controller = new AbortController();
    let answer!: () => void;
    const slow = { ...server, start: async (args: Parameters<Api["start"]>[0]) => { await new Promise<void>((resolve) => { answer = resolve; }); return server.start(args); } };
    const asking = ask(slow, "a fox", { signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 1));
    controller.abort();
    await assert.rejects(asking, { name: "AbortError" });
    assert.deepEqual(server.canceled, []);
    answer();
    await new Promise((resolve) => setTimeout(resolve, 1));
    assert.deepEqual(server.canceled, ["job_1"]);
});

test("it also works while the browser's storage is full, and forgets requests after a day", async () => {
    const server = api();
    full = true;
    server.lose = 1;
    await assert.rejects(ask(server));
    assert.equal((await ask(server)).job.id, "job_1");

    full = false;
    const old = api();
    old.lose = 1;
    await assert.rejects(ask(old, "a bird"));
    const [[key, value]] = store;
    const kept = JSON.parse(value) as Record<string, { at: number }>;
    for (const item of Object.values(kept)) item.at -= 25 * 60 * 60 * 1000;
    store.set(key, JSON.stringify(kept));
    assert.equal((await ask(old, "a bird")).job.id, "job_2");
});

test("stopping a job refreshes the page only once the cancel is through, even when its answer is lost", async () => {
    const steps: string[] = [];
    let answer!: (error?: Error) => void;
    const stop = jobCanceler((jobId) => {
        steps.push(`cancel ${jobId}`);
        return new Promise<void>((resolve, reject) => { answer = (error) => error ? reject(error) : resolve(); });
    }, () => { steps.push("refresh"); });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 1));

    stop("job_1");
    await settle();
    assert.deepEqual(steps, ["cancel job_1"], "asked now, the server would still count the credits as held");
    answer();
    await settle();
    assert.deepEqual(steps, ["cancel job_1", "refresh"]);

    stop("job_2");
    answer(new TypeError("Failed to fetch"));
    await settle();
    assert.deepEqual(steps, ["cancel job_1", "refresh", "cancel job_2", "refresh"]);
});
