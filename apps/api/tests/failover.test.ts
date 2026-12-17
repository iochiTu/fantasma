import { test } from "node:test";
import assert from "node:assert/strict";
import { generationJobResponseSchema, meResponseSchema, type AdminJob, type AdminPage, type AdminSystem, type GenerationJob } from "@fantasmai/contracts";
import type { PollResult } from "@fantasmai/model-gateway";
import type { ApiConfig } from "../src/config.ts";
import { modelDefinitionsFromEnv } from "../src/catalog.ts";
import { movesToNextRoute } from "../src/jobs.ts";
import { GatewayError, fakeAdapter, setup, type Setup } from "./helpers.ts";

/** An image model with three routes, in order: alpha, then beta (with a field of its own), then gamma. */
const models = modelDefinitionsFromEnv({
    CATALOG_MODELS: JSON.stringify([{
        id: "duo-image", kind: "image", displayName: "Duo Image", capabilities: ["text_to_image"], tier: "fast",
        pricing: { unit: "image", credits: 4 },
        routes: ["alpha:a-img", { provider: "beta", model: "b-img", params: { quality: "hd" } }, "gamma:c-img"],
    }]),
});

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const done: PollResult = { state: "succeeded", output: { url: PNG, contentType: "image/png" } };
type Script = Parameters<typeof fakeAdapter>[2];

/** Each provider scripted by the test; by default it takes the task and finishes it on the first poll. */
function failoverSetup(scripts: { alpha?: Script; beta?: Script; gamma?: Script }, config: Partial<ApiConfig> = {}) {
    const adapters = {
        alpha: fakeAdapter("alpha", ["image"], { poll: () => done, ...scripts.alpha }),
        beta: fakeAdapter("beta", ["image"], { poll: () => done, ...scripts.beta }),
        gamma: fakeAdapter("gamma", ["image"], { poll: () => done, ...scripts.gamma }),
    };
    const s = setup({ models, adapters: () => adapters, config: { admins: ["dev:boss0001"], ...config } });
    return { s, ...adapters };
}

async function start(s: Setup, prompt = "a lighthouse at dusk"): Promise<GenerationJob> {
    const res = await s.post("/v1/generations", { kind: "image", modelId: "duo-image", prompt });
    assert.equal(res.status, 202, await res.clone().text());
    return generationJobResponseSchema.parse(await res.json()).job;
}

const getJob = async (s: Setup, id: string) => generationJobResponseSchema.parse(await (await s.call(`/v1/generations/${id}`)).json()).job;
const credits = async (s: Setup) => meResponseSchema.parse(await (await s.call("/v1/me")).json()).credits;
const admin = async <T>(s: Setup, path: string): Promise<T> => {
    const res = await s.call(path, { user: "boss0001" });
    assert.equal(res.status, 200, await res.clone().text());
    return res.json() as Promise<T>;
};

test("which provider errors move a task to the next route", () => {
    const error = (code: ConstructorParameters<typeof GatewayError>[0], retryable?: boolean) => new GatewayError(code, "", retryable === undefined ? {} : { retryable });
    for (const code of ["PROVIDER_AUTH", "PROVIDER_BALANCE", "NOT_FOUND"] as const) assert.equal(movesToNextRoute(error(code), 1), true, `${code} moves at once`);
    assert.equal(movesToNextRoute(error("PROVIDER_FAILED", false), 1), true, "a refusal that won't pass moves at once");
    for (const code of ["PROVIDER_FAILED", "RATE_LIMITED"] as const) {
        assert.equal(movesToNextRoute(error(code, true), 1), false, `${code} that may pass gets another try first`);
        assert.equal(movesToNextRoute(error(code, true), 2), true, `${code} moves on the second`);
    }
    for (const code of ["MODERATION_BLOCKED", "INVALID_INPUT"] as const) assert.equal(movesToNextRoute(error(code), Infinity), false, `${code} never moves`);
});

test("a task whose provider is out of balance moves to the next route and is charged once", async () => {
    const { s, alpha, beta, gamma } = failoverSetup({ alpha: { submit: () => { throw new GatewayError("PROVIDER_BALANCE", "insufficient balance", { status: 402 }); } } });
    const job = await start(s);
    await s.advance();
    assert.equal(alpha.tasks.length, 1);
    assert.equal((await getJob(s, job.id)).status, "queued", "waiting for the next provider");
    await s.advance();
    assert.equal(beta.tasks.length, 1);
    const [task] = beta.tasks;
    assert.deepEqual([task.model, task.params], ["b-img", { quality: "hd" }], "beta's own model id and params");
    await s.advance(1000);
    const finished = await getJob(s, job.id);
    assert.deepEqual([finished.status, finished.chargedCredits, finished.results.length], ["succeeded", 4, 1]);
    assert.equal(gamma.tasks.length, 0);
    assert.deepEqual(await credits(s), { balance: 96, held: 0, available: 96 });

    const listed = (await admin<AdminPage<AdminJob>>(s, "/v1/admin/jobs")).items.find((item) => item.id === job.id)!;
    assert.equal(listed.provider, "beta", "the job is listed under the provider that served it");
    assert.deepEqual(listed.tasks[0].failovers?.map(({ provider, code, detail }) => ({ provider, code, detail })), [{ provider: "alpha", code: "PROVIDER_BALANCE", detail: "insufficient balance" }]);
    assert.equal(listed.tasks[0].attempts, 0, "attempts start over on the new provider");
});

test("errors that may pass get a second try on the same provider before the task moves", async () => {
    let calls = 0;
    const { s, alpha, beta } = failoverSetup({
        alpha: {
            submit: () => {
                if (calls++ === 0) throw new TypeError("fetch failed");
                throw new GatewayError("PROVIDER_FAILED", "HTTP 503", { status: 503, retryable: true });
            },
        },
    });
    const job = await start(s);
    await s.advance();
    assert.deepEqual([alpha.tasks.length, beta.tasks.length], [1, 0], "a network error is retried where it happened");
    await s.advance(2000);
    assert.deepEqual([alpha.tasks.length, beta.tasks.length], [2, 0], "the second failure moves it");
    await s.advance();
    assert.equal(beta.tasks.length, 1);
    await s.advance(1000);
    assert.equal((await getJob(s, job.id)).status, "succeeded");
});

test("a generation the provider failed moves; a task it is still working on stays", async () => {
    let polls = 0;
    const { s, alpha, beta } = failoverSetup({
        alpha: {
            poll: () => {
                if (polls++ === 0) throw new TypeError("fetch failed");
                return { state: "failed", error: new GatewayError("PROVIDER_FAILED", "generation failed", { retryable: false }) };
            },
        },
    });
    const job = await start(s);
    await s.advance();
    await s.advance(1000);
    assert.equal(beta.tasks.length, 0, "a poll that didn't get through asks the same provider again");
    await s.advance(2000);
    await s.advance();
    assert.deepEqual([alpha.tasks.length, beta.tasks.length], [1, 1], "alpha's failed task was made again on beta");
    await s.advance(1000);
    const finished = await getJob(s, job.id);
    assert.deepEqual([finished.status, finished.chargedCredits], ["succeeded", 4]);
});

test("moderation and input a provider refuses never move to another provider", async () => {
    const { s, beta, gamma } = failoverSetup({
        alpha: {
            submit: (task) => {
                if (task.kind === "image" && task.prompt.includes("broken")) throw new GatewayError("INVALID_INPUT", "bad size", { status: 400 });
                return { n: "0" };
            },
            poll: () => ({ state: "failed", error: new GatewayError("MODERATION_BLOCKED", "flagged") }),
        },
    });
    const refused = await start(s, "a broken request");
    const moderated = await start(s, "a lighthouse at dusk");
    await s.advance();
    await s.advance(1000);
    assert.deepEqual([(await getJob(s, refused.id)).status, (await getJob(s, moderated.id)).errorCode], ["failed", "MODERATION_BLOCKED"]);
    assert.deepEqual([beta.tasks.length, gamma.tasks.length], [0, 0]);
    assert.deepEqual(await credits(s), { balance: 100, held: 0, available: 100 });
});

test("each route is tried once; when all fail the job fails and returns its credits", async () => {
    const refuse = (code: "PROVIDER_AUTH" | "PROVIDER_BALANCE") => ({ submit: () => { throw new GatewayError(code, code.toLowerCase()); } });
    const { s, alpha, beta, gamma } = failoverSetup({ alpha: refuse("PROVIDER_AUTH"), beta: refuse("PROVIDER_BALANCE"), gamma: refuse("PROVIDER_BALANCE") });
    const job = await start(s);
    for (let pass = 0; pass < 4; pass++) await s.advance();
    const finished = await getJob(s, job.id);
    assert.deepEqual([finished.status, finished.errorCode], ["failed", "MODEL_UNAVAILABLE"]);
    assert.deepEqual([alpha.tasks.length, beta.tasks.length, gamma.tasks.length], [1, 1, 1]);
    assert.deepEqual(await credits(s), { balance: 100, held: 0, available: 100 });

    const system = await admin<AdminSystem>(s, "/v1/admin/system");
    const lastHour = system.providers.filter((row) => row.hours === 1).map(({ provider, requests, failed, failedOver }) => [provider, requests, failed, failedOver]);
    assert.deepEqual(lastHour, [["alpha", 1, 1, 1], ["beta", 1, 1, 1], ["gamma", 1, 1, 0]], "each provider failed once; alpha and beta passed it on");
    assert.deepEqual(system.providers.filter((row) => row.hours === 1).map((row) => row.p95Ms === undefined), [true, true, false], "no latency where nothing finished");
});

test("with PROVIDER_FAILOVER=0 a task stays with the provider it was queued for", async () => {
    const { s, beta } = failoverSetup({ alpha: { submit: () => { throw new GatewayError("PROVIDER_BALANCE", "empty"); } } }, { providerFailover: false });
    const job = await start(s);
    await s.advance();
    await s.advance();
    assert.deepEqual([(await getJob(s, job.id)).errorCode, beta.tasks.length], ["MODEL_UNAVAILABLE", 0]);
});
