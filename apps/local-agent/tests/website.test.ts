import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { localJobStateSchema, localStatusSchema, type LocalJobState } from "@fantasmai/contracts";
import { studioHere } from "../src/ai-clips";
import type { Comfy } from "../src/comfy";
import { LocalJobs } from "../src/jobs";
import { Computer } from "../src/performance";
import { Website, websiteOrigins } from "../src/website";
import { PNG, fakeComfy } from "./fake-comfy";

const WEB = "https://app.example";

async function website(t: TestContext, find: () => Promise<Comfy | undefined>) {
    const home = await mkdtemp(join(tmpdir(), "fantasmai-site-"));
    t.after(() => rm(home, { recursive: true, force: true }));
    const facts = () => ({ processor: "Intel", cores: 16, memoryGb: 64, system: "Windows", arch: "x64" });
    const computer = new Computer(home, { cloud: false, facts, testVideos: async () => ({}), studio: studioHere(find) });
    const site = new Website({ computer, jobs: new LocalJobs(), origins: [WEB], find });
    const { port, close } = await site.listen(0);
    t.after(close);
    const call = (path: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { Origin: WEB, ...init.headers } });
    const post = (path: string, body: unknown) => call(path, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
    const ended = async (id: string): Promise<LocalJobState> => {
        for (;;) {
            const job = localJobStateSchema.parse(await (await call(`/v1/jobs/${id}?wait=5`)).json());
            if (job.status !== "queued" && job.status !== "running") return job;
        }
    };
    return { port, call, post, ended, close, computer };
}

test("only our own web app is answered, at this address", async (t) => {
    const { port, call } = await website(t, async () => undefined);
    const asked = (headers: Record<string, string>, method = "GET", path = "/v1/status") => new Promise<{ status?: number; headers: Record<string, unknown> }>((resolve, reject) => {
        request({ host: "127.0.0.1", port, path, method, headers }, (answer) => { answer.resume(); resolve({ status: answer.statusCode, headers: answer.headers }); }).on("error", reject).end();
    });
    assert.equal((await asked({ Origin: WEB })).status, 200);
    for (const Origin of ["https://evil.example", "null", `${WEB}.evil.example`, "http://app.example"]) {
        const refused = await asked({ Origin });
        assert.deepEqual([refused.status, refused.headers["access-control-allow-origin"]], [403, undefined], Origin);
    }
    assert.equal((await asked({})).status, 403, "a page of this server's own, an image, a link");
    assert.equal((await asked({ Origin: WEB, Host: `evil.example:${port}` })).status, 403, "a name that was made to lead here");
    const preflight = await asked({ Origin: WEB, "Access-Control-Request-Method": "POST", "Access-Control-Request-Private-Network": "true" }, "OPTIONS", "/v1/jobs");
    assert.deepEqual([preflight.status, preflight.headers["access-control-allow-origin"], preflight.headers["access-control-allow-private-network"]], [204, WEB, "true"]);
    assert.equal((await asked({ Origin: "https://evil.example", "Access-Control-Request-Method": "POST" }, "OPTIONS", "/v1/jobs")).status, 403);
    assert.equal((await call("/v1/anything")).status, 404);
});

test("the web app's address comes from the build or the user, and is https or this computer", () => {
    assert.deepEqual(websiteOrigins(["https://a.example/path", undefined, "", "http://localhost:3100", "https://a.example"]), ["https://a.example", "http://localhost:3100"]);
    assert.throws(() => websiteOrigins(["http://a.example", undefined]), /isn't known here/);
});

test("what is missing is said, one thing at a time", async (t) => {
    const { state, find } = await fakeComfy(t);
    let open = false;
    const { call, post, computer } = await website(t, async () => open ? find() : undefined);
    const status = async () => {
        const found = localStatusSchema.parse(await (await call("/v1/status")).json());
        return { ...found, needs: Object.fromEntries(found.models.map(({ id, needs }) => [id, needs?.what])) };
    };
    assert.deepEqual((await status()).needs, { "flux-2-klein": "comfyui", "wan-2.2": "comfyui", "minimax-h3": "licence" });
    const refused = await post("/v1/jobs", { model: "flux-2-klein", prompt: "A fox", aspectRatio: "9:16" });
    assert.deepEqual([refused.status, await refused.json()], [409, { error: "not_ready" }]);
    open = true;
    state.files = false;
    const { models, graphics } = await status(), needs = models[0]!.needs;
    assert.match(graphics!.name, /RTX 4090/);
    assert.ok(needs?.what === "files" && needs.files.length === 3 && needs.gb > 10);
    state.files = true;
    assert.deepEqual((await status()).needs, { "flux-2-klein": undefined, "wan-2.2": undefined, "minimax-h3": "licence" });
    assert.equal((await post("/v1/jobs", { model: "minimax-h3", prompt: "A fox", aspectRatio: "9:16" })).status, 409, "not before its conditions are accepted");
    await post("/v1/licences/minimax-h3", {});
    assert.equal((await status()).needs["minimax-h3"], undefined);
    assert.equal(await computer.accepted("minimax-h3"), true);
});

test("a picture from two others, then a clip from it", async (t) => {
    const { state, find } = await fakeComfy(t);
    const { call, post, ended } = await website(t, find);
    const upload = async (body: BodyInit) => call("/v1/pictures", { method: "POST", body });
    const ids: string[] = [];
    for (let at = 0; at < 2; at++) ids.push((await (await upload(PNG)).json() as { id: string }).id);
    assert.deepEqual([(await upload("#!/bin/sh")).status, (await upload(Buffer.concat([PNG, Buffer.alloc(26 * 1024 ** 2)])).catch(() => ({ status: 413 }))).status], [415, 413]);

    state.picture = true;
    const started = await post("/v1/jobs", { model: "flux-2-klein", prompt: "The woman from image 1", aspectRatio: "16:9", references: ids });
    assert.equal(started.status, 201);
    const { id } = await started.json() as LocalJobState, job = await ended(id);
    assert.deepEqual([job.status, job.contentType, "path" in job], ["succeeded", "image/png", false]);
    assert.equal(state.uploads, 2);
    const file = await call(`/v1/jobs/${id}/file`);
    assert.equal(file.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), PNG);
    await call(`/v1/jobs/${id}`, { method: "DELETE" });
    assert.equal((await call(`/v1/jobs/${id}/file`)).status, 404, "gone once the web app has it");

    state.picture = false;
    const clip = await (await post("/v1/jobs", { model: "wan-2.2", prompt: "She turns", aspectRatio: "16:9", references: [ids[0]], seconds: 4, resolution: "480p" })).json() as LocalJobState;
    assert.equal((await ended(clip.id)).contentType, "video/mp4");
    assert.deepEqual((await localStatus(call)).models.map(({ resolutions }) => resolutions), [undefined, ["720p", "480p"], ["768p", "480p"]]);
    assert.equal(state.graphs.at(-1)!.start!.inputs.height, 480);
    assert.deepEqual((await localStatus(call)).models.map(({ tookSec }) => typeof tookSec), ["number", "number", "undefined"], "real work is measured");

    await post("/v1/licences/minimax-h3", {});
    for (const sound of [undefined, false]) {
        const { id } = await (await post("/v1/jobs", { model: "minimax-h3", prompt: "Waves", aspectRatio: "16:9", seconds: 5, sound })).json() as LocalJobState;
        assert.equal((await ended(id)).status, "succeeded");
        assert.equal("audio" in state.graphs.at(-1)!.clip!.inputs, sound !== false);
    }

    for (const [body, status] of [
        [{ model: "wan-2.2", prompt: "x", aspectRatio: "16:9", seconds: 9 }, 400], [{ model: "wan-2.2", prompt: "x", aspectRatio: "16:9", references: ids }, 400],
        [{ model: "other", prompt: "x", aspectRatio: "16:9" }, 400], [{ model: "wan-2.2", prompt: " ", aspectRatio: "16:9" }, 400], [{ model: "flux-2-klein", prompt: "x", aspectRatio: "16:9", references: ["../../etc/passwd"] }, 415],
    ] as const) assert.equal((await post("/v1/jobs", body)).status, status, JSON.stringify(body));
    assert.equal((await call("/v1/jobs/l_unknown")).status, 404);
});
const localStatus = async (call: (path: string) => Promise<Response>) => localStatusSchema.parse(await (await call("/v1/status")).json());

test("a stopped job stops in ComfyUI, and closing leaves no files", async (t) => {
    const { state, find } = await fakeComfy(t), before = await temporary();
    state.never = true;
    const { call, post, ended, close } = await website(t, find);
    const { id } = await (await post("/v1/jobs", { model: "wan-2.2", prompt: "x", aspectRatio: "9:16" })).json() as LocalJobState;
    while (!state.running) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal((await call(`/v1/jobs/${id}/file`)).status, 409);
    await call(`/v1/jobs/${id}`, { method: "DELETE" });
    assert.equal((await ended(id)).status, "canceled");
    assert.ok(state.stopped.some((said) => said.startsWith("/interrupt")));
    state.never = false;
    state.error = "Allocation on device 0 would exceed allowed memory";
    const failed = await (await post("/v1/jobs", { model: "wan-2.2", prompt: "x", aspectRatio: "9:16" })).json() as LocalJobState;
    assert.match((await ended(failed.id)).error!, /ran out of memory/);
    await call("/v1/pictures", { method: "POST", body: PNG });
    assert.ok((await temporary()).length > before.length);
    await close();
    assert.deepEqual(await temporary(), before);
});
const temporary = async () => (await readdir(tmpdir())).filter((name) => name.startsWith("fantasmai-website-")).sort();
