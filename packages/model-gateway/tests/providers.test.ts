import { test } from "node:test";
import assert from "node:assert/strict";
import {
    createCompshareImageAdapter, createMinimaxAdapter, createProviderAdapter, encodePng, GatewayError, imageInfo, providerConfigsFromEnv,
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
        ["packy", "minimax-v2", "https://cf.api.fan"],
        ["self-hosted", "compshare-image", "https://gpu.internal"],
    ]);
    assert.deepEqual(configs[0].options, { audio: "mute_audio" });
    const packy = createProviderAdapter(configs[2]);
    assert.equal(packy.provider, "packy");
    assert.equal(packy.maxConcurrent, 3);
    const minimax = providerConfigsFromEnv({ MINIMAX_API_KEY: "m", MINIMAX_BASE_URL: "https://api.minimaxi.com" });
    assert.deepEqual(minimax.map((c) => [c.name, c.protocol, c.baseUrl]), [
        ["minimax", "minimax-v2", "https://api.minimaxi.com"],
        ["minimax-speech", "minimax-speech", "https://api.minimaxi.com"],
    ]);
    assert.deepEqual(createProviderAdapter(minimax[1]).kinds, ["audio"]);

    assert.throws(() => providerConfigsFromEnv({ PROVIDER_X: "smoke-signals https://x.example", PROVIDER_X_API_KEY: "k" }), /unknown protocol/);
    assert.throws(() => providerConfigsFromEnv({ PROVIDER_X: "minimax-v2" , PROVIDER_X_API_KEY: "k" }), /must look like/);
    assert.throws(() => providerConfigsFromEnv({ PROVIDER_X: "minimax-v2 https://x.example" }), /PROVIDER_X_API_KEY/);
    assert.throws(() => createProviderAdapter(providerConfigsFromEnv({ PROVIDER_X: "minimax-v2 https://x.example audio=loud", PROVIDER_X_API_KEY: "k" })[0]), /audio must be one of/);
});
