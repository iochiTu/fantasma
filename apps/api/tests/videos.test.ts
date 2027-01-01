import { test } from "node:test";
import assert from "node:assert/strict";
import { apiErrorSchema, assetListSchema, meResponseSchema, videoResponseSchema, videosResponseSchema, type Video } from "@fantasmai/contracts";
import type { ChatProvider, ChatRequest } from "@fantasmai/model-gateway";
import { agent, provider, renderer, short, shot } from "./production-helpers.ts";
import { setup, type Setup } from "./helpers.ts";

/** The user's own pages for whole videos (/v1/videos, videos.ts): one sentence, one price, one video, whoever asked. */

/** A PNG signature and IHDR header: enough to be recognized and measured. */
const PNG = (() => {
    const bytes = Buffer.alloc(64);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(bytes);
    bytes.write("IHDR", 12, "ascii");
    bytes.writeUInt32BE(400, 16);
    bytes.writeUInt32BE(160, 20);
    return new Uint8Array(bytes);
})();
const SCENES = ["The bees", "The smoke"];
/** A text model that is paid for: an outline of two scenes, then two shots for each. `hold` keeps an answer back until it is let go. */
function writer({ hold, fail }: { hold?: (n: number) => Promise<void> | undefined; fail?: (n: number) => boolean } = {}): ChatProvider & { requests: ChatRequest[] } {
    const requests: ChatRequest[] = [];
    return {
        provider: "openrouter", mode: "live", requests,
        async complete(request) {
            const n = requests.push(request);
            await hold?.(n);
            const system = String(request.messages[0]!.content), outline = !SCENES.some((scene) => String(request.messages[1]!.content).startsWith(scene));
            const content = fail?.(n) ? "Sorry." : JSON.stringify(outline || !system
                ? { title: "Smoke and Honey", logline: "A beekeeper at dusk", cast: [], locations: [], scenes: SCENES.map((title) => ({ title, summary: `${title} at dusk`, targetSec: 15 })) }
                : { shots: ["Hives in low sun", "Hands with a smoker"].map((description) => ({ description, camera: "close-up", durationSec: 6, voiceover: "They know the smoke before they know her.", characters: [], transition: "cut" })) });
            return { id: `gen-${n}`, object: "chat.completion", model: request.model, choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 1500, completion_tokens: 600 } };
        },
        async *stream() { throw new Error("not used"); },
    };
}
const WISH = { brief: "A beekeeper who calms her bees with smoke at dusk", targetSec: 24 };
const video = async (res: Response): Promise<Video> => {
    assert.ok(res.ok, `${res.status} ${await res.clone().text()}`);
    return videoResponseSchema.parse(await res.json()).video;
};
const ask = (s: Setup, key = "one", body: unknown = WISH, user?: string) => s.call("/v1/videos", { method: "POST", body: JSON.stringify(body), headers: { "Idempotency-Key": key }, user });
const read = async (s: Setup, id: string, user?: string) => video(await s.call(`/v1/videos/${id}`, { user }));
/** Until nobody is writing or making it any more. */
async function until(s: Setup, id: string, ended: (now: Video) => boolean, passes = 80): Promise<Video> {
    for (let pass = 0; pass < passes; pass++) {
        const now = await read(s, id);
        if (ended(now)) return now;
        await s.advance(3000);
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`still ${(await read(s, id)).status}`);
}
const errorOf = async (res: Response) => apiErrorSchema.parse(await res.json()).error;
const planOf = (s: Setup, id: string) => until(s, id, ({ status }) => status !== "writing");
const paid = (options: Parameters<typeof writer>[0] = {}, more: Parameters<typeof setup>[0] = {}) => {
    const chat = writer(options), media = provider();
    return { chat, media, s: setup({ chat: { openrouter: chat }, renderer, adapters: media.adapters, ...more }) };
};
const spentOf = async (s: Setup) => {
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    return s.services.config.signupCredits - me.credits.balance;
};

test("a new account gets a finished video from one sentence, within its free credits", async () => {
    const { s, chat } = paid();
    const asked = await video(await ask(s));
    assert.equal(asked.status, "writing");
    assert.deepEqual([asked.shots, asked.versions, asked.goOn, asked.askedIn], [[], [], undefined, undefined]);
    const plan = await planOf(s, asked.id);
    assert.deepEqual([plan.status, plan.title, plan.shots.length, plan.version, plan.writtenHere, plan.writing], ["planned", "Smoke and Honey", 4, "pictures", true, undefined]);
    assert.equal(chat.requests.length, 3, "the outline, and the shots of each scene");
    assert.equal(plan.writingCredits, await spentOf(s), "what writing cost is what was charged");
    assert.equal(plan.spent, plan.writingCredits);
    const [listed] = videosResponseSchema.parse(await (await s.call("/v1/videos")).json()).videos;
    assert.deepEqual([listed!.frames, listed!.made], [[], { pictures: [0, 4], voices: [0, 4], clips: [0, 0] }], "a plan says what is still to be made");
    const [cheapest] = plan.versions;
    assert.deepEqual([cheapest!.version, cheapest!.clips, cheapest!.maxCredits], ["pictures", 0, cheapest!.credits + plan.writingCredits], "the button shows what is still charged");
    assert.ok(plan.versions.slice(1).every((version, index) => version.credits > plan.versions[index]!.credits));

    const started = await video(await s.post(`/v1/videos/${plan.id}/start`, { maxCredits: cheapest!.maxCredits, version: "pictures", showPicturesFirst: true }));
    assert.deepEqual([started.status, started.agreed?.credits, started.agreed?.where], ["running", cheapest!.maxCredits, undefined]);
    const done = await until(s, plan.id, ({ status }) => status !== "running");
    assert.deepEqual([done.status, done.warnings, done.onDevice, Boolean(done.file?.url)], ["done", [{ code: "length", seconds: 17, asked: 24 }].slice(0, done.warnings.length), false, true], JSON.stringify(done));
    assert.ok(done.shots.every((item) => item.picture?.url && item.as === "picture"));
    assert.deepEqual(done.made, { pictures: [4, 4], voices: [4, 4], clips: [0, 0] });
    assert.equal(done.spent, await spentOf(s));
    assert.ok(done.spent <= cheapest!.maxCredits && done.spent < 200, `${done.spent} credits`);

    // By its story, which the page's address names, and in the list.
    assert.equal((await read(s, done.storyId)).id, done.id);
    const list = videosResponseSchema.parse(await (await s.call("/v1/videos")).json());
    assert.deepEqual(list.videos.map(({ id, title, status, finished }) => ({ id, title, status, finished })), [{ id: done.id, title: "Smoke and Honey", status: "done", finished: true }]);
    assert.ok(list.videos[0]!.coverUrl && list.usual.pictures! > 30 && list.usual.pictures! < 100, JSON.stringify(list.usual));
    assert.equal(list.videos[0]!.frames, undefined, "a finished one has its cover");
    assert.ok(list.companies.includes("OpenRouter") && list.companies.includes("Black Forest Labs"), list.companies.join());
});

test("asking again after a lost answer finds the same plan, and pays once", async () => {
    let letGo = () => {};
    const held = new Promise<void>((resolve) => { letGo = resolve; });
    const { s, chat } = paid({ hold: (n) => n === 1 ? held : undefined });
    // The first answer never arrives; the page asks again with the same key, twice at once.
    const lost = await video(await ask(s, "mine"));
    const again = await Promise.all([ask(s, "mine"), ask(s, "mine")].map(async (res) => video(await res)));
    assert.deepEqual(again.map(({ id, status }) => [id, status]), [[lost.id, "writing"], [lost.id, "writing"]]);
    letGo();
    const plan = await planOf(s, lost.id);
    assert.equal(chat.requests.length, 3);
    assert.equal(await spentOf(s), plan.writingCredits);
    assert.equal((await s.services.stories.list((await s.services.productions.db.latest((await meResponseSchema.parse(await (await s.call("/v1/me")).json())).user.id, 5))[0]!.userId, 10)).length, 1);
    // Later still, and from another account the same key is another request.
    assert.equal((await video(await ask(s, "mine"))).id, plan.id);
    assert.notEqual((await video(await ask(s, "mine", WISH, "bobbob02"))).id, plan.id);
    assert.equal((await errorOf(await s.post("/v1/videos", WISH))).code, "VALIDATION_FAILED", "a key is needed");
});

test("two requests with one key at the same moment make one plan", async () => {
    const { s, chat } = paid();
    const [a, b] = await Promise.all([ask(s, "k"), ask(s, "k")].map(async (res) => video(await res)));
    assert.equal(a!.id, b!.id);
    await planOf(s, a!.id);
    assert.equal(chat.requests.length, 3);
});

test("a script that fails says what it cost, and is written on from where it was", async () => {
    let broken = true;
    const { s, chat } = paid({ fail: (n) => broken && n === 3 });
    const failed = await planOf(s, (await video(await ask(s))).id);
    assert.deepEqual([failed.status, failed.errorCode, failed.shots.length, failed.writing?.scenes], ["failed", "PROVIDER_FAILED", 0, SCENES]);
    assert.equal(failed.spent, await spentOf(s), "an answer nobody could use was charged too, and is said");
    broken = false;
    assert.equal((await video(await s.post(`/v1/videos/${failed.id}/start`, {}))).status, "writing");
    const plan = await planOf(s, failed.id);
    assert.deepEqual([plan.status, plan.shots.length, chat.requests.length], ["planned", 4, 4], "only the scene that was missing is asked for again");
    assert.equal(plan.writingCredits, await spentOf(s));
});

test("writing can be stopped, and nothing more is asked for", async () => {
    let letGo = () => {};
    const held = new Promise<void>((resolve) => { letGo = resolve; });
    const { s, chat } = paid({ hold: () => held });
    const { id } = await video(await ask(s));
    assert.equal((await video(await s.post(`/v1/videos/${id}/stop`, {}))).status, "stopped");
    letGo();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await s.advance(3000);
    assert.deepEqual([(await read(s, id)).status, chat.requests.length], ["stopped", 1]);
    assert.equal((await s.call(`/v1/videos/${id}`, { method: "DELETE" })).status, 204);
    assert.equal((await s.call(`/v1/videos/${id}`)).status, 404);
    assert.equal(videosResponseSchema.parse(await (await s.call("/v1/videos")).json()).videos.length, 0);
});

test("a server that dies while it writes is replaced, and what it had is kept", async () => {
    let letGo = () => {};
    const dead = new Promise<void>((resolve) => { letGo = resolve; });
    const { s, chat } = paid({ hold: (n) => n === 2 || n === 3 ? dead : undefined });
    const { id } = await video(await ask(s));
    while (chat.requests.length < 3) await new Promise((resolve) => setTimeout(resolve, 5));
    // The lease of the one that hangs runs out; another server (here: the next one to claim it) goes on.
    const row = (await s.services.productions.db.open()).length;
    assert.equal(row, 0, "nobody takes it while its lease lasts");
    await s.services.database.query("UPDATE productions SET lease = 'gone', lease_until = 0 WHERE id = $1", [id]);
    letGo();
    const plan = await planOf(s, id);
    assert.equal(plan.status, "planned");
    assert.equal(chat.requests.length, 5, "the outline wasn't asked for again");
});

test("at most three plans are written at once", async () => {
    let letGo = () => {};
    const held = new Promise<void>((resolve) => { letGo = resolve; });
    const { s } = paid({ hold: () => held });
    for (const key of ["a", "b", "c"]) await video(await ask(s, key));
    assert.equal((await errorOf(await ask(s, "d"))).code, "RATE_LIMITED");
    assert.equal((await video(await ask(s, "a"))).status, "writing", "asking again for one of them isn't a fourth");
    letGo();
    await new Promise((resolve) => setTimeout(resolve, 100));
});

test("a plan made by an assistant can be agreed to on the web, and stays the assistant's", async () => {
    const { s, call, key } = await agent();
    const plan = await call("plan_video", { ...short, maxCredits: 150 }), { id, storyId } = plan.video;
    const seen = await read(s, storyId);
    assert.deepEqual([seen.id, seen.status, seen.askedIn, seen.writtenHere, seen.version], [id, "planned", "Claude", false, "some_clips"]);
    const chosen = seen.versions.find(({ version }) => version === "some_clips")!;
    assert.equal(chosen.credits, plan.price!.total, "the same price as the assistant was told");
    const words = await video(await s.call(`/v1/videos/${id}`, { method: "PATCH", body: JSON.stringify({ title: "The salt", shots: [{ id: seen.shots[1]!.id, line: "Rain takes it from the rocks." }] }) }));
    assert.deepEqual([words.title, words.shots[1]!.line, words.status], ["The salt", "Rain takes it from the rocks.", "planned"]);
    await video(await s.post(`/v1/videos/${id}/start`, { maxCredits: words.versions[0]!.maxCredits, version: "pictures" }));
    // It is charged to the user, so the assistant's own limit isn't touched, and disconnecting it stops nothing.
    assert.equal((await s.call(`/v1/api-keys/${key.id}`, { method: "DELETE" })).status, 204);
    const done = await until(s, id, ({ status }) => status !== "running");
    assert.deepEqual([done.status, done.askedIn, done.agreed?.where], ["done", "Claude", undefined], JSON.stringify(done));
    const made = assetListSchema.parse(await (await s.call("/v1/assets?agentMade=true&limit=100")).json()).assets;
    assert.ok(made.some((asset) => asset.id === done.file!.id && asset.agentMade), "its files are still the assistant's work");
    assert.equal(videosResponseSchema.parse(await (await s.call("/v1/videos")).json()).videos[0]!.askedIn, "Claude");
});

test("what an assistant starts says where it was agreed to", async () => {
    const { s, call } = await agent();
    const plan = await call("plan_video", { ...short, version: "pictures" });
    await call("start_video", { id: plan.video.id, maxCredits: 150 });
    const seen = await read(s, plan.video.id);
    assert.deepEqual([seen.agreed?.credits, seen.agreed?.where], [150, "Claude"]);
});

test("the finished video stays while a change is planned", async () => {
    const { s, call, settle } = await agent();
    const plan = await call("plan_video", { ...short, version: "pictures" });
    await call("start_video", { id: plan.video.id, maxCredits: plan.price!.total });
    const done = await settle(plan.video.id);
    await call("change_video", { id: plan.video.id, shots: [{ shot: 2, note: "darker" }] });
    const seen = await read(s, plan.video.id);
    assert.deepEqual([seen.status, seen.file?.id], ["planned", done.video.file!.id]);
    assert.ok(seen.goOn!.credits < plan.price!.total);
});

test("pictures are looked at first, and going on costs what the button says", async () => {
    const { s, call } = await agent();
    const plan = await call("plan_video", { ...short, version: "pictures" }), { id } = plan.video;
    const clips = (await read(s, id)).versions.find(({ version }) => version === "some_clips")!;
    await video(await s.post(`/v1/videos/${id}/start`, { maxCredits: clips.maxCredits, version: "some_clips", showPicturesFirst: true }));
    const waiting = await until(s, id, ({ status }) => status !== "running");
    assert.deepEqual([waiting.status, waiting.waitingFor, waiting.made.pictures, waiting.made.clips], ["waiting", "pictures", [4, 4], [0, clips.clips]]);
    assert.ok(waiting.goOnWithPictures!.credits < waiting.goOn!.credits);
    await video(await s.post(`/v1/videos/${id}/start`, { maxCredits: waiting.goOn!.maxCredits }));
    const done = await until(s, id, ({ status }) => status !== "running");
    assert.equal(done.status, "done");
    assert.ok(done.spent <= waiting.goOn!.maxCredits);
    assert.equal(done.shots.filter(({ as }) => as === "clip").length, clips.clips);
});

test("what the user notes about a video is kept, and it can be waited for", async () => {
    const { s, call } = await agent();
    const { video: { id } } = await call("plan_video", short), before = await read(s, id);
    const waiting = s.call(`/v1/videos/${id}?since=${encodeURIComponent(before.updatedAt)}&wait=20`);
    await s.advance(1000);
    const posted = [{ platform: "tiktok", at: "2026-12-30T12:00:00.000Z" }];
    await video(await s.call(`/v1/videos/${id}`, { method: "PATCH", body: JSON.stringify({ marks: { posted } }) }));
    assert.deepEqual((await video(await waiting)).marks.posted, posted, "the waiting page hears of it");
    const post = { title: "Salt", description: "Why?", tags: "#sea", sayAi: true };
    assert.deepEqual((await video(await s.call(`/v1/videos/${id}`, { method: "PATCH", body: JSON.stringify({ marks: { post } }) }))).marks, { posted, post });
});

test("the routes are the user's own: no key, and nobody else", async () => {
    const { s, call } = await agent();
    const { video: { id } } = await call("plan_video", { ...short, script: { scenes: [{ shots: [shot("A dog", "Hello there.")] }] } });
    const { secret } = await (await s.post("/v1/api-keys", { name: "Script" })).json() as { secret: string };
    for (const path of ["/v1/videos", `/v1/videos/${id}`]) assert.equal((await s.app.request(path, { headers: { Authorization: `Bearer ${secret}` } })).status, 403);
    for (const [method, path] of [["GET", ""], ["PATCH", ""], ["DELETE", ""], ["POST", "/start"], ["POST", "/stop"]] as const) {
        assert.equal((await s.call(`/v1/videos/${id}${path}`, { method, user: "mallory", ...(method === "GET" || method === "DELETE" ? {} : { body: "{}" }) })).status, 404, `${method} ${path}`);
    }
});

/** A finished video of pictures and lines, as an assistant had it made. */
async function finished(options: Parameters<typeof agent>[0] = {}) {
    const a = await agent(options);
    const plan = await a.call("plan_video", { ...short, version: "pictures" });
    await a.call("start_video", { id: plan.video.id, maxCredits: plan.price!.total });
    await a.settle(plan.video.id);
    a.media.tasks.length = 0;
    return { ...a, first: await read(a.s, plan.video.id) };
}

test("a cover is free, made from the shot the user chose, and stays with the video until the file is deleted", async () => {
    const drawn: { words: string[]; files: string[] }[] = [];
    const draws: typeof renderer = { ...renderer, drawPicture: async ({ words }, files) => { drawn.push({ words: words.map(({ text }) => text.replace(/\n/g, " ")), files: Object.keys(files).filter((name) => files[name as "picture"]) }); return PNG; } };
    const { s, first } = await finished({ renderer: draws });
    const make = (body: unknown, user?: string) => s.call(`/v1/videos/${first.id}/cover`, { method: "POST", body: JSON.stringify(body), user });
    const before = await spentOf(s), shotId = first.shots[1]!.id;
    await s.advance(1000);
    const covered = await video(await make({ shotId, title: " Why so salty? ", badge: "Part 1", theme: "minimal" }));
    assert.deepEqual(drawn, [{ words: ["Part 1", "Why so salty?"], files: ["picture"] }]);
    assert.deepEqual([covered.cover?.kind, covered.cover?.prompt, covered.cover?.parentAssetIds, covered.status], ["image", "Why so salty?", [first.shots[1]!.picture!.id], "done"]);
    assert.ok(covered.updatedAt > first.updatedAt && covered.cover?.url, "whoever follows the video hears of it");
    assert.equal(await spentOf(s), before);

    // The newest one is shown; the one before stays in the Library.
    const again = await video(await make({ shotId: first.shots[0]!.id, title: "Salt", badge: "" }));
    assert.deepEqual([drawn[1]!.words, again.cover!.id === covered.cover!.id], [["Salt"], false]);
    const library = assetListSchema.parse(await (await s.call("/v1/assets?limit=50")).json()).assets.map(({ id }) => id);
    assert.ok(library.includes(covered.cover!.id) && library.includes(again.cover!.id));
    assert.equal((await s.call(`/v1/assets/${again.cover!.id}`, { method: "DELETE" })).status, 204);
    assert.equal((await read(s, first.id)).cover, undefined);

    assert.deepEqual((await errorOf(await make({ shotId: "sh_none", title: "x" }))).fields, { shotId: ["no_such_shot"] });
    for (const body of [{}, { shotId, title: "  " }, { shotId, title: "x".repeat(91) }, { shotId, title: "x", theme: "neon" }, { shotId, title: "x", pictureAssetId: "a_1" }]) assert.equal((await make(body)).status, 422, JSON.stringify(body));
    assert.equal((await make({ shotId, title: "x" }, "mallory")).status, 404);
});

test("covers are offered only where the server can draw words", async () => {
    const offered = async (s: Setup) => videosResponseSchema.parse(await (await s.call("/v1/videos")).json()).covers;
    assert.equal(await offered(setup({ renderer: { ...renderer, drawPicture: async () => PNG } })), true);
    assert.equal(await offered(setup({ renderer: { ...renderer, captions: false, drawPicture: async () => null } })), false, "FFmpeg without libass");
    assert.equal(await offered(setup()), false);
});

const change = (s: Setup, id: string, body: unknown, key = "change") => s.call(`/v1/videos/${id}/change`, { method: "POST", body: JSON.stringify(body), headers: { "Idempotency-Key": key } });

test("changing shot 2 of a finished video pays for that picture and the joining, and version 1 still plays", async () => {
    const { s, me, first, spent, media } = await finished(), before = await spent();
    const next = await video(await change(s, first.id, { shots: [{ id: first.shots[1]!.id, redraw: "darker, at night" }] }));
    assert.deepEqual([next.status, next.number, next.title, next.askedIn, next.scriptIn], ["planned", 2, first.title, undefined, "Claude"]);
    assert.deepEqual(next.shots.map(({ todo }) => todo), [undefined, ["picture"], undefined, undefined], "no line is read again");
    assert.equal(next.goOn!.credits, 8 + 2 * Math.ceil(next.lengthSec / 10), "a picture, and the server's joining");
    assert.deepEqual(next.copies.map(({ number, storyId, finished: made }) => [number, storyId, made]), [[1, first.storyId, true], [2, next.storyId, false]]);
    assert.equal(await spent(), before, "nothing is charged before it is agreed to");
    assert.equal((await s.services.stories.get(me.user.id, next.storyId)).spentCredits ?? 0, 0, "what the first one cost isn't counted again");

    await video(await s.post(`/v1/videos/${next.id}/start`, { maxCredits: next.goOn!.maxCredits }));
    const done = await until(s, next.id, ({ status }) => status !== "running");
    assert.equal(done.status, "done", JSON.stringify(done));
    assert.equal(media.tasks.length, 1);
    assert.equal(await spent() - before, done.spent);
    assert.ok(done.spent <= next.goOn!.credits);
    const again = await read(s, first.id);
    assert.deepEqual([again.status, again.file?.id, again.shots.map((item) => item.picture?.id)], ["done", first.file!.id, first.shots.map((item) => item.picture?.id)]);
    assert.notEqual(done.file!.id, first.file!.id);
    assert.deepEqual(done.shots.map((item, index) => item.picture!.id === first.shots[index]!.picture!.id), [true, false, true, true]);
    const list = videosResponseSchema.parse(await (await s.call("/v1/videos")).json()).videos;
    assert.deepEqual(list.map(({ id, number, versionOf }) => ({ id, number, versionOf })).sort((a, b) => a.number - b.number), [{ id: first.id, number: 1, versionOf: undefined }, { id: next.id, number: 2, versionOf: first.id }]);
});

test("a change asked for twice is one version; not wanted, it goes and the video stays", async () => {
    const { s, first } = await finished();
    const body = { shots: [{ id: first.shots[3]!.id, line: "The salt never leaves." }, { id: first.shots[2]!.id, leaveOut: true }], captions: "karaoke", music: "none" };
    const next = await video(await change(s, first.id, body, "same")), again = await video(await change(s, first.id, body, "same"));
    assert.equal(again.id, next.id);
    assert.deepEqual([next.shots.length, next.shots.map(({ todo }) => todo ?? [])], [3, [[], [], ["voice"]]]);
    assert.equal(next.shots[2]!.line, "The salt never leaves.");
    // Another change before it is made is a change of that version, not a third one.
    const more = await video(await change(s, next.id, { shots: [{ id: next.shots[0]!.id, move: true }] }, "more"));
    assert.deepEqual([more.id, more.number, more.shots[0]!.todo, more.shots[0]!.as], [next.id, 2, ["clip"], "clip"]);
    assert.ok(more.goOn!.credits > next.goOn!.credits);
    assert.equal((await s.call(`/v1/videos/${next.id}`, { method: "DELETE" })).status, 204);
    const left = await read(s, first.id);
    assert.deepEqual([left.copies, left.file?.id], [[], first.file!.id]);
    for (const [bad, field] of [[{}, undefined], [{ shots: [{ id: first.shots[0]!.id }] }, undefined], [{ shots: first.shots.map(({ id }) => ({ id, leaveOut: true })) }, "shots"]] as const) {
        const error = await errorOf(await change(s, first.id, bad, `bad-${Object.keys(bad).length}-${field ?? ""}`));
        assert.equal(error.code, "VALIDATION_FAILED");
        if (field) assert.deepEqual(error.fields?.[field], ["none_left"]);
    }
    assert.equal((await errorOf(await s.post(`/v1/videos/${first.id}/change`, { captions: "off" }))).code, "VALIDATION_FAILED", "a key is needed");
});

test("another look or voice in a version of a version makes everything drawn or read again", async () => {
    const { s, first } = await finished();
    const second = await video(await change(s, first.id, { captions: "off" }, "a"));
    assert.ok(second.shots.every(({ todo }) => !todo), "captions cost no more than the joining");
    await video(await s.post(`/v1/videos/${second.id}/start`, { maxCredits: second.goOn!.maxCredits }));
    assert.equal((await until(s, second.id, ({ status }) => status !== "running")).status, "done");
    const third = await video(await change(s, second.id, { look: "watercolor", voice: "deep-man" }, "b"));
    assert.deepEqual([third.number, third.copies.length], [3, 3]);
    assert.ok(third.shots.every(({ todo }) => todo?.join() === "picture,voice"), JSON.stringify(third.shots));
});

test("a pasted script is used as it is: nothing is written, and nothing charged for it", async () => {
    const { s, chat } = paid();
    const plan = await video(await ask(s, "pasted", { brief: "Shot 1: hives in low sun", script: { title: "Smoke", shots: [{ shows: "Hives in low sun", line: "They know the smoke." }, { line: "Then they know her." }, { shows: "Only a picture" }] } }));
    assert.deepEqual([plan.status, plan.title, plan.pasted, plan.writtenHere, plan.writingCredits, plan.spent], ["planned", "Smoke", true, false, 0, 0]);
    assert.deepEqual(plan.shots.map(({ shows, line }) => [shows, line]), [["Hives in low sun", "They know the smoke."], ["Then they know her.", "Then they know her."], ["Only a picture", undefined]]);
    assert.deepEqual([chat.requests.length, await spentOf(s)], [0, 0]);
    assert.ok(plan.versions[0]!.credits > 0);
    assert.equal((await video(await ask(s, "pasted", WISH))).id, plan.id, "the same key finds it");
});

test("photos of a product are followed by every picture it is in", async () => {
    const { s, media } = paid();
    const upload = async (user?: string) => (await (await s.call("/v1/assets", { method: "POST", body: Buffer.from(PNG), headers: { "Content-Type": "image/png" }, user })).json() as { asset: { id: string } }).asset.id;
    const photos = [await upload()];
    const plan = await planOf(s, (await video(await ask(s, "ad", { ...WISH, kind: "ad", photos }))).id);
    assert.deepEqual([plan.status, plan.fromPhotos], ["planned", true]);
    await video(await s.post(`/v1/videos/${plan.id}/start`, { maxCredits: plan.versions[0]!.maxCredits, version: "pictures" }));
    assert.equal((await until(s, plan.id, ({ status }) => status !== "running")).status, "done");
    const drawn = media.tasks.filter((task) => task.kind === "image");
    assert.equal(drawn.length, 4, "no sheet is drawn of what the photos show");
    assert.ok(drawn.every((task) => task.kind === "image" && task.references?.length), JSON.stringify(drawn.map((task) => Object.keys(task))));
    // The same with a script of one's own.
    const own = await video(await ask(s, "own", { brief: "My new bottle", photos, script: { shots: [{ shows: "The bottle", line: "Look." }] } }));
    const [person] = (await s.services.stories.get(meResponseSchema.parse(await (await s.call("/v1/me")).json()).user.id, own.storyId)).cast;
    assert.deepEqual(person!.refAssetIds, photos);
    const theirs = await upload("bobbob02");
    assert.deepEqual((await errorOf(await ask(s, "theirs", { ...WISH, photos: [theirs] }))).code, "VALIDATION_FAILED");
    const off = paid({}, { config: { videoPhotos: false } }).s;
    assert.deepEqual((await errorOf(await ask(off, "off", { ...WISH, photos }))).fields?.photos, ["not_offered"]);
    assert.equal(videosResponseSchema.parse(await (await off.call("/v1/videos")).json()).photos, false);
});

test("notes left for an assistant reach it, and are gone once it says they are done", async () => {
    const { s, call, settle } = await agent();
    const plan = await call("plan_video", short), { id } = plan.video;
    await call("start_video", { id, maxCredits: plan.price!.total });
    await settle(id);
    const notes = { text: "Shot 2: darker, at night", at: "2026-01-05T12:00:00.000Z" };
    assert.deepEqual((await video(await s.call(`/v1/videos/${id}`, { method: "PATCH", body: JSON.stringify({ marks: { notes } }) }))).marks.notes, notes);

    type Noted = { userNotes?: string; notesNext?: string; video: { id: string } };
    const list = await call<{ videos: Noted[]; next: string }>("get_video");
    assert.equal(list.videos[0]!.userNotes, notes.text, "so an assistant that is only told to do the notes finds the video");
    assert.match(list.next, /userNotes/);
    const found = await call<Noted>("get_video", { id });
    assert.equal(found.userNotes, notes.text);
    assert.match(found.notesNext!, /change_video with notesDone true/);

    // Another change leaves them; the one that does them takes them off the video they were on, though it is made as a copy.
    await call("change_video", { id, copy: true, shots: [{ shot: 1, note: "wider" }] });
    assert.ok((await read(s, id)).marks.notes);
    const done = await call<Noted>("change_video", { id, copy: true, shots: [{ shot: 2, note: "darker, at night" }], notesDone: true });
    assert.notEqual(done.video.id, id);
    assert.equal(done.userNotes, undefined);
    assert.equal((await read(s, id)).marks.notes, null);
    assert.equal((await call<Noted>("get_video", { id })).userNotes, undefined);
});

test("the post text an assistant shows is kept with the video, but never over the user's own words", async () => {
    const { s, call } = await agent();
    const { video: { id } } = await call("plan_video", short);
    await call("show_video", { id });
    assert.equal((await read(s, id)).marks.post, undefined, "nothing was written");
    await call("show_video", { id, caption: "Every sip is a mountain.", hashtags: ["sea", "#salt"] });
    assert.deepEqual((await read(s, id)).marks.post, { title: "Salt", description: "Every sip is a mountain.", tags: "#sea #salt", sayAi: true, by: "Claude" });
    await call("show_video", { id, caption: "Salt, explained.", hashtags: Array.from({ length: 15 }, (_, index) => `averylongtagnumber${index}`) });
    const again = (await read(s, id)).marks.post!;
    assert.equal(again.description, "Salt, explained.");
    assert.ok(again.tags.length <= 200 && again.tags.split(" ").every((tag) => /^#averylongtagnumber\d+$/.test(tag)), "whole tags only");

    const mine = { title: "Salt", description: "My own words", tags: "", sayAi: false };
    await s.call(`/v1/videos/${id}`, { method: "PATCH", body: JSON.stringify({ marks: { post: mine } }) });
    await call("show_video", { id, caption: "Something else" });
    assert.deepEqual((await read(s, id)).marks.post, mine);
});

test("disconnecting an assistant stops the videos it is making, and nothing more is charged", async () => {
    const { s, call, key, spent } = await agent();
    const plan = await call("plan_video", short), { id } = plan.video, waits = (await call("plan_video", { ...short, brief: "Another one about salt" })).video.id;
    await call("start_video", { id, maxCredits: plan.price!.total });
    const listed = async () => (await (await s.call("/v1/api-keys")).json() as { keys: { id: string; videos: number }[] }).keys.find((one) => one.id === key.id);
    assert.equal((await listed())!.videos, 2);
    assert.equal((await s.call(`/v1/api-keys/${key.id}`, { method: "DELETE" })).status, 204);
    assert.equal((await read(s, id)).status, "stopped");
    assert.equal((await read(s, waits)).status, "planned", "a plan costs nothing and stays");
    for (let pass = 0; pass < 10; pass++) await s.advance(3000);
    assert.equal(await spent(), 0);
    // The user can have it made after all, now as their own.
    const now = await read(s, id);
    assert.equal(now.askedIn, "Claude");
    await video(await s.post(`/v1/videos/${id}/start`, { maxCredits: now.goOn!.maxCredits }));
    assert.equal((await until(s, id, ({ status }) => status !== "running")).status, "done");
});
