import { test } from "node:test";
import assert from "node:assert/strict";
import {
    createCompshareImageAdapter, createFalAdapter, createMinimaxAdapter, createOpenAIImageAdapter, createProviderAdapter, encodePng, GatewayError, imageInfo, knownProviders, providerConfigsFromEnv,
    type FetchLike, type ImageTask, type VideoTask,
} from "../src/index.ts";

type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown };

/** A fetch that answers by "METHOD url" from a table (a list is answered in order) and records requests. */
function routedFetch(routes: Record<string, unknown[]>) {
    const calls: Call[] = [];
    const fetch: FetchLike = async (input, init = {}) => {
        const url = String(input);
        const method = init.method ?? "GET";
        const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([key, value]) => [key.toLowerCase(), String(value)]));
        const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
        calls.push({ url, method, headers, body });
        const queue = routes[`${method} ${url}`];
        const next = queue?.shift();
        if (next === undefined) throw new Error(`unexpected ${method} ${url}`);
        if (next instanceof Response) return next;
        const { status = 200, json } = next as { status?: number; json: unknown };
        return new Response(JSON.stringify(json), { status });
    };
    return { fetch, calls };
}

const videoTask: VideoTask = {
    kind: "video", model: "MiniMax-H3", prompt: "slow push in", durationSec: 6, resolution: "768p", aspectRatio: "9:16",
    references: [], generateAudio: false, idempotencyKey: "task_1",
};

test("minimax-v2 on Compshare: keeps the base path, sends mute_audio and the idempotency key, ends on blocked", async () => {
    const base = "https://cp.compshare.cn/minimax";
    const { fetch, calls } = routedFetch({
        [`POST ${base}/v2/video_generation`]: [{ json: { task_id: "t1" } }, { json: { RetCode: 8039, Message: "insufficient points" } }],
        [`GET ${base}/v2/query/video_generation/t1`]: [
            { json: { task: { id: "t1", status: "moderating", estimated_remaining_seconds: -1 } } },
            { json: { task: { id: "t1", status: "blocked", error: { code: "generation_failed", message: "content blocked" } } } },
        ],
    });
    const compshare = createMinimaxAdapter({ provider: "compshare", apiKey: "sk-ml-x", baseUrl: base, audioField: "mute_audio", fetch });
    assert.equal(compshare.provider, "compshare");
    assert.deepEqual(await compshare.submit(videoTask), { taskId: "t1" });
    assert.equal(calls[0].headers["idempotency-key"], "task_1");
    assert.equal(calls[0].headers.authorization, "Bearer sk-ml-x");
    assert.deepEqual(calls[0].body, { model: "MiniMax-H3", content: [{ type: "text", text: "slow push in" }], resolution: "768P", duration: 6, ratio: "9:16", mute_audio: true });
    assert.deepEqual(await compshare.poll({ taskId: "t1" }), { state: "pending" });
    const blocked = await compshare.poll({ taskId: "t1" });
    assert.equal(blocked.state === "failed" && blocked.error.code, "MODERATION_BLOCKED");
    await assert.rejects(compshare.submit(videoTask), (error: GatewayError) => error.code === "PROVIDER_FAILED" && /8039/.test(error.detail));
});

const png = encodePng(3, 2, new Uint8Array(3 * 2 * 4));
const imageTask: ImageTask = {
    kind: "image", model: "MiniMax-H3-Image", prompt: "a cabin in the mist", aspectRatio: "16:9", width: 1360, height: 768,
    references: [], idempotencyKey: "task_2",
};

test("compshare-image: text-to-image makes one task with an idempotency key; poll reads output_url", async () => {
    const base = "https://cp.compshare.cn";
    const { fetch, calls } = routedFetch({
        [`POST ${base}/image/v1/tasks`]: [{ json: { task_id: "img1" } }],
        [`GET ${base}/image/v1/tasks/img1`]: [
            { json: { task: { task_id: "img1", status: "generating" } } },
            { json: { task: { task_id: "img1", status: "succeeded", input: { width: 1376, height: 768 }, output_url: "https://out.example/a.png" } } },
        ],
    });
    const adapter = createCompshareImageAdapter({ apiKey: "sk-ml-x", fetch });
    assert.deepEqual(await adapter.submit(imageTask), { taskId: "img1" });
    assert.equal(calls[0].headers["idempotency-key"], "task_2");
    assert.deepEqual(calls[0].body, { model: "MiniMax-H3-Image", prompt: "a cabin in the mist", aspect_ratio: "16:9", resolution: "1K" });
    assert.deepEqual(await adapter.poll({ taskId: "img1" }), { state: "pending" });
    assert.deepEqual(await adapter.poll({ taskId: "img1" }), { state: "succeeded", output: { url: "https://out.example/a.png", contentType: "image/png", width: 1376, height: 768 } });
    await assert.rejects(adapter.submit({ ...imageTask, aspectRatio: "7:3" }), (error: GatewayError) => error.code === "INVALID_INPUT");
});

test("compshare-image: reference images are uploaded and registered, then passed by asset id", async () => {
    const base = "https://cp.compshare.cn";
    const { fetch, calls } = routedFetch({
        "GET https://files.example/ref.png?sig=1": [new Response(new Uint8Array(png))],
        [`POST ${base}/image/v1/upload_urls`]: [
            { json: { object_key: "k1", upload_url: "https://ufile.example/k1", authorization: "UCloud pub:sig1", bucket: "b", region: "cn-sh2" } },
            { json: { object_key: "k2", upload_url: "https://ufile.example/k2", authorization: "UCloud pub:sig2", bucket: "b", region: "cn-sh2" } },
        ],
        "PUT https://ufile.example/k1": [{ json: {} }],
        "PUT https://ufile.example/k2": [{ json: {} }],
        [`POST ${base}/image/v1/assets`]: [{ json: { reference: { asset_id: "a1" } } }, { json: { reference: { asset_id: "a2" } } }],
        [`POST ${base}/image/v1/tasks`]: [{ json: { task_id: "img2" } }],
    });
    const adapter = createCompshareImageAdapter({ apiKey: "sk-ml-x", resolution: "2K", fetch });
    const dataUri = `data:image/png;base64,${Buffer.from(png).toString("base64")}`;
    await adapter.submit({ ...imageTask, references: [{ url: "https://files.example/ref.png?sig=1" }, { url: dataUri }] });

    const uploadRequest = calls.find((call) => call.url.endsWith("/upload_urls"))!;
    assert.deepEqual(uploadRequest.body, { file_name: "reference-1.png", content_type: "image/png", file_size: png.length });
    const put = calls.find((call) => call.method === "PUT")!;
    assert.equal(put.headers.authorization, "UCloud pub:sig1", "the upload carries their signature, not our key");
    assert.equal(put.headers.ufile_indicated_region, "cn-sh2");
    assert.equal(put.headers["content-type"], "image/png");
    const register = calls.find((call) => call.url.endsWith("/assets"))!;
    assert.deepEqual(register.body, { object_key: "k1", file_name: "reference-1.png", content_type: "image/png", file_size: png.length, width: 3, height: 2 });
    const created = calls.find((call) => call.url.endsWith("/image/v1/tasks"))!;
    assert.deepEqual(created.body, {
        model: "MiniMax-H3-Image", prompt: "a cabin in the mist", aspect_ratio: "16:9", resolution: "2K", reference_images: [{ asset_id: "a1" }, { asset_id: "a2" }],
    });
});

test("compshare-image: blocked and failed tasks, and references that aren't images", async () => {
    const base = "https://cp.compshare.cn";
    const { fetch } = routedFetch({
        [`GET ${base}/image/v1/tasks/x`]: [
            { json: { task: { status: "blocked", error_code: "moderation_blocked", error_message: "nope" } } },
            { json: { task: { status: "failed", error_code: "generation_failed" } } },
        ],
    });
    const adapter = createCompshareImageAdapter({ apiKey: "k", fetch });
    const blocked = await adapter.poll({ taskId: "x" });
    assert.equal(blocked.state === "failed" && blocked.error.code, "MODERATION_BLOCKED");
    const failed = await adapter.poll({ taskId: "x" });
    assert.equal(failed.state === "failed" && failed.error.code, "PROVIDER_FAILED");
    await assert.rejects(adapter.submit({ ...imageTask, references: [{ url: "data:text/plain;base64,aGVsbG8=" }] }), (error: GatewayError) => error.code === "INVALID_INPUT");
});

test("imageInfo reads PNG, JPEG and WebP sizes", () => {
    assert.deepEqual(imageInfo(png), { contentType: "image/png", extension: "png", width: 3, height: 2 });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x20, 0x00, 0x40, 0x03, 0, 0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(imageInfo(jpeg), { contentType: "image/jpeg", extension: "jpg", width: 64, height: 32 });
    const webp = new Uint8Array(40);
    webp.set(new TextEncoder().encode("RIFF"), 0);
    webp.set(new TextEncoder().encode("WEBPVP8X"), 8);
    const view = new DataView(webp.buffer);
    view.setUint32(24, 99, true);
    view.setUint32(27, 49, true);
    assert.deepEqual(imageInfo(webp), { contentType: "image/webp", extension: "webp", width: 100, height: 50 });
    assert.equal(imageInfo(new TextEncoder().encode("hello")), undefined);
});

test("providers come from presets that need only a key, or PROVIDER_<NAME> settings", () => {
    const configs = providerConfigsFromEnv({
        COMPSHARE_H3_API_KEY: "sk-ml-x",
        PROVIDER_PACKY: "minimax-v2 https://cf.api.fan audio=mute_audio concurrency=3",
        PROVIDER_PACKY_API_KEY: "pk",
        PROVIDER_SELF_HOSTED: "compshare-image https://gpu.internal",
        PROVIDER_SELF_HOSTED_API_KEY: "local",
    });
    assert.deepEqual(configs.map(({ name, protocol, baseUrl }) => [name, protocol, baseUrl]), [
        ["compshare", "minimax-v2", "https://cp.compshare.cn/minimax"],
        ["compshare-image", "compshare-image", "https://cp.compshare.cn"],
        ["compshare-speech", "compshare-speech", "https://cp.compshare.cn"],
        ["packy", "minimax-v2", "https://cf.api.fan"],
        ["self-hosted", "compshare-image", "https://gpu.internal"],
    ]);
    assert.deepEqual(configs[0].options, { audio: "mute_audio" });
    const packy = createProviderAdapter(configs[3]);
    assert.equal(packy.provider, "packy");
    assert.equal(packy.maxConcurrent, 3);
    const minimax = providerConfigsFromEnv({ MINIMAX_API_KEY: "m", MINIMAX_BASE_URL: "https://api.minimaxi.com" });
    assert.deepEqual(minimax.map((c) => [c.name, c.protocol, c.baseUrl]), [
        ["minimax", "minimax-v2", "https://api.minimaxi.com"],
        ["minimax-speech", "minimax-speech", "https://api.minimaxi.com"],
    ]);
    assert.deepEqual(createProviderAdapter(minimax[1]).kinds, ["audio"]);

    const infistar = providerConfigsFromEnv({ PROVIDER_INFISTAR: "openai-speech https://infistar.example/v1", PROVIDER_INFISTAR_API_KEY: "i" });
    assert.deepEqual(infistar.map((c) => [c.name, c.protocol, c.baseUrl]), [["infistar", "openai-speech", "https://infistar.example/v1"]]);
    assert.deepEqual(createProviderAdapter(infistar[0]).kinds, ["audio"]);
    assert.throws(() => createProviderAdapter(providerConfigsFromEnv({ PROVIDER_X: "openai-speech https://x.example voices=klingon", PROVIDER_X_API_KEY: "k" })[0]), /voices must be one of/);

    const resellers = providerConfigsFromEnv({
        FAL_KEY: "f", OPENAI_API_KEY: "o",
        PROVIDER_NEWAPI: "openai-image https://reseller.example/v1 sizes=exact", PROVIDER_NEWAPI_API_KEY: "n",
    });
    assert.deepEqual(resellers.map((c) => [c.name, c.protocol, c.baseUrl]), [
        ["fal", "fal", undefined], ["openai-image", "openai-image", undefined], ["newapi", "openai-image", "https://reseller.example/v1"],
    ]);
    assert.deepEqual(resellers.map((c) => createProviderAdapter(c).kinds), [["image", "video"], ["image"], ["image"]]);
    assert.throws(() => createProviderAdapter(providerConfigsFromEnv({ PROVIDER_X: "openai-image https://x.example sizes=huge", PROVIDER_X_API_KEY: "k" })[0]), /sizes must be one of/);

    assert.throws(() => providerConfigsFromEnv({ PROVIDER_X: "smoke-signals https://x.example", PROVIDER_X_API_KEY: "k" }), /unknown protocol/);
    const secret = "0123456789abcdef".repeat(4);
    assert.throws(() => providerConfigsFromEnv({ PROVIDER_OOPS: secret, PROVIDER_OOPS_API_KEY: "k" }), (error: Error) => !error.message.includes(secret.slice(4)), "a long value isn't printed");
    // The API's own PROVIDER_ settings are not providers.
    const own = { PROVIDER_FAILOVER: "0", PROVIDER_KEYS_SECRET: secret, PROVIDER_MEDIA_BASE_URL: "https://media.example", BFL_API_KEY: "b" };
    assert.deepEqual(providerConfigsFromEnv(own).map((config) => config.name), ["bfl"]);
    assert.ok(knownProviders(own).every((provider) => !["failover", "keys-secret", "media-base-url"].includes(provider.name)));
    assert.throws(() => providerConfigsFromEnv({ PROVIDER_X: "minimax-v2" , PROVIDER_X_API_KEY: "k" }), /must look like/);
    assert.throws(() => providerConfigsFromEnv({ PROVIDER_X: "minimax-v2 https://x.example" }), /PROVIDER_X_API_KEY/);
    assert.throws(() => createProviderAdapter(providerConfigsFromEnv({ PROVIDER_X: "minimax-v2 https://x.example audio=loud", PROVIDER_X_API_KEY: "k" })[0]), /audio must be one of/);
});

test("known providers name the setting each key goes in, keyed or not; a custom one may wait for its key", () => {
    const env = { PROVIDER_PACKY: "minimax-v2 https://cf.api.fan", PROVIDER_FAL: "fal https://fal.example", MINIMAX_API_KEY: "m" };
    const known = new Map(knownProviders(env).map((provider) => [provider.name, provider]));
    assert.deepEqual(known.get("minimax"), { name: "minimax", protocol: "minimax-v2", baseUrl: undefined, keyName: "MINIMAX_API_KEY" });
    assert.equal(known.get("minimax-speech")?.keyName, "MINIMAX_API_KEY", "presets may share a key");
    assert.equal(known.get("compshare-image")?.keyName, "COMPSHARE_H3_API_KEY");
    assert.deepEqual(known.get("packy"), { name: "packy", protocol: "minimax-v2", baseUrl: "https://cf.api.fan", keyName: "PROVIDER_PACKY_API_KEY" });
    assert.deepEqual(known.get("fal"), { name: "fal", protocol: "fal", baseUrl: "https://fal.example", keyName: "PROVIDER_FAL_API_KEY" }, "a custom provider replaces the preset");

    assert.throws(() => providerConfigsFromEnv(env), /PROVIDER_PACKY_API_KEY/);
    const skipped = providerConfigsFromEnv({ ...env, FAL_KEY: "f" }, { missingKeys: "skip" });
    assert.deepEqual(skipped.map((config) => config.name).sort(), ["minimax", "minimax-speech"], "packy waits for its key; fal's preset key doesn't serve the custom fal");
    const keyed = providerConfigsFromEnv({ ...env, PROVIDER_PACKY_API_KEY: "p" }, { missingKeys: "skip" });
    assert.deepEqual(keyed.find((config) => config.name === "packy")?.apiKey, "p");
});

test("openai-image: generations without references, b64 answers become a data: URI with their size", async () => {
    const base = "https://reseller.example/v1";
    const { fetch, calls } = routedFetch({
        [`POST ${base}/images/generations`]: [
            { json: { created: 1, data: [{ b64_json: png.toString("base64") }] } },
            { json: { data: [{ url: "https://cdn.reseller.example/out.png" }] } },
            { status: 400, json: { error: { message: "Your request was rejected as a result of our safety system.", code: "moderation_blocked" } } },
            { status: 401, json: { error: { message: "bad key" } } },
        ],
    });
    const images = createOpenAIImageAdapter({ apiKey: "secret", baseUrl: base, provider: "newapi", fetch });
    const task: ImageTask = { ...imageTask, references: [], aspectRatio: "16:9", width: 1360, height: 768, endUserId: "u_1", params: { quality: "medium" } };
    const done = await images.poll(await images.submit(task));
    assert.equal(calls[0].headers.authorization, "Bearer secret");
    assert.deepEqual(calls[0].body, { model: task.model, prompt: task.prompt, n: 1, size: "1536x1024", user: "u_1", quality: "medium" });
    assert.deepEqual(done, { state: "succeeded", output: { url: `data:image/png;base64,${png.toString("base64")}`, contentType: "image/png", width: 3, height: 2 } });
    assert.deepEqual(await images.poll(await images.submit(task)), { state: "succeeded", output: { url: "https://cdn.reseller.example/out.png" } });
    const blocked = await images.submit(task).catch((error: GatewayError) => error);
    assert.equal((blocked as GatewayError).code, "MODERATION_BLOCKED");
    assert.equal(((await images.submit(task).catch((error: GatewayError) => error)) as GatewayError).code, "PROVIDER_AUTH");

    const exact = createOpenAIImageAdapter({ apiKey: "k", baseUrl: base, fetch: routedFetch({ [`POST ${base}/images/generations`]: [{ json: { data: [{ url: "https://x.example/a.png" }] } }] }).fetch, sizes: "exact" });
    await exact.submit(task);
    const none = routedFetch({ [`POST ${base}/images/generations`]: [{ json: { data: [{ url: "https://x.example/a.png" }] } }] });
    await createOpenAIImageAdapter({ apiKey: "k", baseUrl: base, fetch: none.fetch, sizes: "none" }).submit({ ...task, params: { aspect_ratio: "16:9" } });
    assert.equal((none.calls[0].body as Record<string, unknown>).size, undefined);
    assert.equal((none.calls[0].body as Record<string, unknown>).aspect_ratio, "16:9");
});

test("openai-image: references go to /images/edits as uploaded files", async () => {
    const base = "https://api.openai.com/v1";
    const { fetch, calls } = routedFetch({
        "GET https://bucket.example/ref.png?sig=1": [new Response(new Uint8Array(png))],
        [`POST ${base}/images/edits`]: [{ json: { data: [{ b64_json: png.toString("base64") }] } }],
    });
    const images = createOpenAIImageAdapter({ apiKey: "k", fetch });
    const task: ImageTask = { ...imageTask, model: "gpt-image-1", references: [{ url: "https://bucket.example/ref.png?sig=1" }, { url: `data:image/png;base64,${png.toString("base64")}` }] };
    const done = await images.poll(await images.submit(task));
    assert.equal(done.state, "succeeded");
    const form = calls[1].body as FormData;
    assert.ok(form instanceof FormData);
    assert.deepEqual([form.get("model"), form.get("n"), form.get("size")], ["gpt-image-1", "1", "1536x1024"]);
    const files = form.getAll("image[]") as File[];
    assert.equal(files.length, 2);
    assert.deepEqual(files.map((file) => [file.type, file.size]), [["image/png", png.length], ["image/png", png.length]]);
    assert.equal(calls[1].headers["content-type"], undefined, "fetch sets the multipart boundary itself");
});

test("fal: queues with the shared field names and route params, polls status_url, reads response_url", async () => {
    const queue = "https://queue.fal.run";
    const app = `${queue}/fal-ai/kling-video/requests/r1`;
    const { fetch, calls } = routedFetch({
        [`POST ${queue}/fal-ai/kling-video/v2.1/standard/image-to-video`]: [{ json: { request_id: "r1", status_url: `${app}/status`, response_url: app } }],
        [`GET ${app}/status`]: [{ json: { status: "IN_QUEUE", queue_position: 2 } }, { json: { status: "IN_PROGRESS" } }, { json: { status: "COMPLETED" } }],
        [`GET ${app}`]: [{ json: { video: { url: "https://v3.fal.media/files/clip.mp4", content_type: "video/mp4" } } }],
    });
    const fal = createFalAdapter({ apiKey: "secret", fetch });
    const task: VideoTask = {
        ...videoTask, model: "fal-ai/kling-video/v2.1/standard/image-to-video", durationSec: 5, firstFrame: { url: "https://bucket.example/frame.png" },
        params: { negative_prompt: "blur", resolution: null },
    };
    const handle = await fal.submit(task);
    assert.equal(calls[0].headers.authorization, "Key secret");
    assert.deepEqual(calls[0].body, {
        prompt: "slow push in", duration: "5", aspect_ratio: "9:16", generate_audio: false, image_url: "https://bucket.example/frame.png", negative_prompt: "blur",
    }, "params add fields and can take one away");
    assert.deepEqual(await fal.poll(handle), { state: "pending" });
    assert.deepEqual(await fal.poll(handle), { state: "pending" });
    assert.deepEqual(await fal.poll(handle), { state: "succeeded", output: { url: "https://v3.fal.media/files/clip.mp4", contentType: "video/mp4" } });
    assert.equal(calls.at(-1)!.headers.authorization, "Key secret");
});

test("fal: images, refused prompts, and URLs outside fal never get the key", async () => {
    const queue = "https://queue.fal.run";
    const app = `${queue}/fal-ai/flux-2/requests/r2`;
    const { fetch, calls } = routedFetch({
        [`POST ${queue}/fal-ai/flux-2/edit`]: [
            { json: { request_id: "r2", status_url: `${app}/status`, response_url: app } },
            { json: { request_id: "r3", status_url: "https://evil.example/status", response_url: "https://evil.example/r" } },
        ],
        [`GET ${app}/status`]: [{ json: { status: "COMPLETED" } }, { json: { status: "COMPLETED" } }],
        [`GET ${app}`]: [
            { json: { images: [{ url: "https://v3.fal.media/files/a.jpg", width: 1360, height: 768, content_type: "image/jpeg" }] } },
            { status: 422, json: { detail: [{ msg: "Image flagged by the content checker", type: "content_policy_violation" }] } },
        ],
    });
    const fal = createFalAdapter({ apiKey: "k", fetch });
    const task: ImageTask = { ...imageTask, model: "fal-ai/flux-2/edit", aspectRatio: "16:9", width: 1360, height: 768, seed: 3, references: [{ url: "https://bucket.example/r.png" }] };
    const handle = await fal.submit(task);
    assert.deepEqual(calls[0].body, {
        prompt: task.prompt, num_images: 1, image_size: { width: 1360, height: 768 }, aspect_ratio: "16:9", enable_safety_checker: true, seed: 3,
        image_urls: ["https://bucket.example/r.png"],
    });
    assert.deepEqual(await fal.poll(handle), { state: "succeeded", output: { url: "https://v3.fal.media/files/a.jpg", contentType: "image/jpeg", width: 1360, height: 768 } });
    const refused = await fal.poll(handle);
    assert.equal(refused.state === "failed" && refused.error.code, "MODERATION_BLOCKED");
    await assert.rejects(fal.submit(task), /refusing to send the key to evil.example/);
    await assert.rejects(fal.submit({ kind: "audio", model: "x", text: "hi", voice: "calm-woman" }), /images and video/);
});
