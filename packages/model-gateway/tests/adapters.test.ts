import { test } from "node:test";
import assert from "node:assert/strict";
import {
    COMPSHARE_VOICES, compshareLanguage, createBflAdapter, createCompshareSpeechAdapter, createMinimaxAdapter, createMinimaxSpeechAdapter, createMockAdapter, createOpenAISpeechAdapter, GatewayError, MINIMAX_VOICES, minimaxLanguage, mockSpeechSeconds, parseSpeech,
    type FetchLike, type ImageTask, type SpeechTask, type VideoTask,
} from "../src/index.ts";
import { MOCK_CLIP } from "../src/mock-clip.ts";

type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown };

/** A fetch that answers from a script and records every request. */
function scriptedFetch(responses: Array<{ status?: number; body: unknown }>) {
    const calls: Call[] = [];
    const fetch: FetchLike = async (input, init = {}) => {
        const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([key, value]) => [key.toLowerCase(), String(value)]));
        calls.push({ url: String(input), method: init.method ?? "GET", headers, body: init.body ? JSON.parse(String(init.body)) : undefined });
        const next = responses.shift();
        if (!next) throw new Error(`unexpected request to ${String(input)}`);
        return new Response(typeof next.body === "string" ? next.body : JSON.stringify(next.body), { status: next.status ?? 200 });
    };
    return { fetch, calls };
}

const imageTask: ImageTask = {
    kind: "image", model: "flux-2-pro", prompt: "a red fox", aspectRatio: "16:9", width: 1360, height: 768, seed: 7,
    references: [{ url: "https://cdn.example/a.png" }, { url: "data:image/png;base64,AAAA" }], endUserId: "u_1",
};

test("BFL: submits FLUX.2 with x-key and reference images, then polls the returned URL", async () => {
    const { fetch, calls } = scriptedFetch([
        { body: { id: "t1", polling_url: "https://api.us1.bfl.ai/v1/get_result?id=t1", cost: 3 } },
        { body: { id: "t1", status: "Pending" } },
        { body: { id: "t1", status: "Ready", result: { sample: "https://delivery-us1.bfl.ai/r/t1.jpeg" } } },
    ]);
    const bfl = createBflAdapter({ apiKey: "secret", fetch });
    const handle = await bfl.submit(imageTask);
    assert.deepEqual(handle, { id: "t1", pollingUrl: "https://api.us1.bfl.ai/v1/get_result?id=t1" });
    assert.equal(calls[0].url, "https://api.bfl.ai/v1/flux-2-pro");
    assert.equal(calls[0].method, "POST");
    assert.equal(calls[0].headers["x-key"], "secret");
    assert.deepEqual(calls[0].body, {
        prompt: "a red fox", width: 1360, height: 768, output_format: "jpeg", safety_tolerance: 2, seed: 7, user: "u_1",
        input_image: "https://cdn.example/a.png", input_image_2: "data:image/png;base64,AAAA",
    });
    assert.deepEqual(await bfl.poll(handle), { state: "pending" });
    const done = await bfl.poll(handle);
    assert.equal(done.state, "succeeded");
    assert.equal(done.state === "succeeded" && done.output.url, "https://delivery-us1.bfl.ai/r/t1.jpeg");
    assert.equal(calls[2].headers["x-key"], "secret");
});

test("BFL: moderation, failures and HTTP errors are normalized", async () => {
    const { fetch } = scriptedFetch([
        { body: { status: "Content Moderated" } },
        { body: { status: "Error" } },
        { status: 429, body: { detail: "Too many active tasks" } },
        { status: 402, body: { detail: "Insufficient credits" } },
        { status: 422, body: { detail: [{ loc: ["body", "width"], msg: "too small", type: "value_error" }] } },
    ]);
    const bfl = createBflAdapter({ apiKey: "k", fetch });
    const handle = { id: "t", pollingUrl: "https://api.bfl.ai/v1/get_result?id=t" };
    const moderated = await bfl.poll(handle);
    assert.equal(moderated.state === "failed" && moderated.error.code, "MODERATION_BLOCKED");
    const failed = await bfl.poll(handle);
    assert.equal(failed.state === "failed" && failed.error.retryable, false);
    await assert.rejects(bfl.submit(imageTask), (error: GatewayError) => error.code === "RATE_LIMITED" && error.retryable);
    await assert.rejects(bfl.submit(imageTask), (error: GatewayError) => error.code === "PROVIDER_BALANCE" && !error.retryable);
    await assert.rejects(bfl.submit(imageTask), (error: GatewayError) => error.code === "INVALID_INPUT" && error.detail === "too small");
});

test("BFL: never sends the key to a polling URL outside bfl.ai", async () => {
    const { fetch, calls } = scriptedFetch([{ body: { id: "t1", polling_url: "https://evil.example/steal" } }]);
    const bfl = createBflAdapter({ apiKey: "secret", fetch });
    await assert.rejects(bfl.submit(imageTask), /untrusted host/);
    await assert.rejects(bfl.poll({ id: "t1", pollingUrl: "https://bfl.ai.evil.example/x" }), /untrusted host/);
    assert.equal(calls.length, 1, "the bad host was never requested");
});

const videoTask: VideoTask = {
    kind: "video", model: "MiniMax-H3", prompt: "slow push in", durationSec: 6, resolution: "768p", aspectRatio: "9:16",
    references: [], generateAudio: false,
};

test("MiniMax: text-to-video names a ratio; image-to-video tags frames and lets the image set the shape", async () => {
    const { fetch, calls } = scriptedFetch([
        { body: { task_id: "424" } },
        { body: { task_id: "425" } },
    ]);
    const minimax = createMinimaxAdapter({ apiKey: "mm", fetch });
    assert.deepEqual(await minimax.submit(videoTask), { taskId: "424" });
    assert.equal(calls[0].url, "https://api.minimax.io/v2/video_generation");
    assert.equal(calls[0].headers.authorization, "Bearer mm");
    assert.deepEqual(calls[0].body, {
        model: "MiniMax-H3", content: [{ type: "text", text: "slow push in" }], resolution: "768P", duration: 6, ratio: "9:16", generate_audio: false,
    });
    await minimax.submit({ ...videoTask, resolution: "2k", firstFrame: { url: "https://cdn.example/f.png" }, lastFrame: { url: "https://cdn.example/l.png" } });
    assert.deepEqual(calls[1].body, {
        model: "MiniMax-H3",
        content: [
            { type: "text", text: "slow push in" },
            { type: "image_url", image_url: { url: "https://cdn.example/f.png" }, role: "first_frame" },
            { type: "image_url", image_url: { url: "https://cdn.example/l.png" }, role: "last_frame" },
        ],
        resolution: "2K", duration: 6, ratio: "adaptive", generate_audio: false,
    });
    await assert.rejects(minimax.submit({ ...videoTask, firstFrame: { url: "x" }, references: [{ url: "y" }] }), (error: GatewayError) => error.code === "INVALID_INPUT");
    await assert.rejects(minimax.submit({ ...videoTask, resolution: "8k" }), (error: GatewayError) => error.code === "INVALID_INPUT");
});

test("MiniMax: polls task status and maps errors", async () => {
    const { fetch, calls } = scriptedFetch([
        { body: { task: { id: "424", status: "running" } } },
        { body: { task: { id: "424", status: "succeeded", duration: 6, content: { url: "https://minimax-cdn.example/v.mp4" } } } },
        { body: { task: { id: "425", status: "failed", error: { code: "1027", message: "output sensitive" } } } },
        { status: 422, body: { type: "error", error: { type: "unprocessable_entity_error", message: "sensitive (1026)", http_code: 422 } } },
        { status: 529, body: { type: "error", error: { type: "overloaded_error", message: "busy" } } },
        { body: { task_id: "", base_resp: { status_code: 1008, status_msg: "insufficient balance" } } },
    ]);
    const minimax = createMinimaxAdapter({ apiKey: "mm", fetch });
    assert.deepEqual(await minimax.poll({ taskId: "424" }), { state: "pending" });
    assert.equal(calls[0].url, "https://api.minimax.io/v2/query/video_generation/424");
    assert.deepEqual(await minimax.poll({ taskId: "424" }), { state: "succeeded", output: { url: "https://minimax-cdn.example/v.mp4", contentType: "video/mp4", durationSec: 6 } });
    const moderated = await minimax.poll({ taskId: "425" });
    assert.equal(moderated.state === "failed" && moderated.error.code, "MODERATION_BLOCKED");
    await assert.rejects(minimax.submit(videoTask), (error: GatewayError) => error.code === "MODERATION_BLOCKED" && error.status === 422);
    await assert.rejects(minimax.submit(videoTask), (error: GatewayError) => error.code === "PROVIDER_FAILED" && error.retryable);
    await assert.rejects(minimax.submit(videoTask), (error: GatewayError) => error.code === "PROVIDER_BALANCE");
});

test("network failures are retryable", async () => {
    const bfl = createBflAdapter({ apiKey: "k", fetch: async () => { throw new TypeError("fetch failed"); } });
    await assert.rejects(bfl.submit(imageTask), (error: GatewayError) => error.code === "PROVIDER_FAILED" && error.retryable);
});

test("mock: waits, then returns a real PNG scaled to at most 768px", async () => {
    let clock = 1_000;
    const mock = createMockAdapter({ provider: "bfl", delayMs: 500, now: () => clock });
    const handle = await mock.submit(imageTask);
    assert.deepEqual(await mock.poll(handle), { state: "pending" });
    clock += 500;
    const done = await mock.poll(handle);
    assert.equal(done.state, "succeeded");
    if (done.state !== "succeeded") return;
    assert.equal(done.output.width, 768);
    assert.equal(done.output.height, 434);
    const png = Buffer.from(done.output.url.replace("data:image/png;base64,", ""), "base64");
    assert.deepEqual([...png.subarray(1, 4)].map((byte) => String.fromCharCode(byte)).join(""), "PNG");
    assert.equal(png.readUInt32BE(16), 768, "IHDR width");

    const moderated = await mock.poll({ ...(await mock.submit({ ...imageTask, prompt: "x mock:moderated" })), readyAt: "0" });
    assert.equal(moderated.state === "failed" && moderated.error.code, "MODERATION_BLOCKED");
    await assert.rejects(mock.submit({ ...imageTask, prompt: "mock:reject" }), (error: GatewayError) => error.code === "MODERATION_BLOCKED");
    await assert.rejects(mock.submit(videoTask), (error: GatewayError) => error.code === "INVALID_INPUT");
});

test("mock video: waits, then returns a playable MP4 and its real length (not the one asked for)", async () => {
    let clock = 1_000;
    const mock = createMockAdapter({ provider: "minimax", kinds: ["video"], now: () => clock });
    assert.deepEqual(mock.kinds, ["video"]);
    const handle = await mock.submit(videoTask);
    clock += 7_999;
    assert.deepEqual(await mock.poll(handle), { state: "pending" }, "video takes longer than an image");
    clock += 1;
    const done = await mock.poll(handle);
    assert.equal(done.state, "succeeded");
    if (done.state !== "succeeded") return;
    assert.equal(done.output.contentType, "video/mp4");
    assert.equal(done.output.durationSec, MOCK_CLIP.durationSec);
    const mp4 = Buffer.from(done.output.url.replace("data:video/mp4;base64,", ""), "base64");
    assert.equal(mp4.subarray(4, 8).toString("latin1"), "ftyp", "an MP4 starts with an ftyp box");

    const failed = await mock.poll({ ...(await mock.submit({ ...videoTask, prompt: "x mock:fail" })), readyAt: "0" });
    assert.equal(failed.state === "failed" && failed.error.code, "PROVIDER_FAILED");
    await assert.rejects(mock.submit(imageTask), (error: GatewayError) => error.code === "INVALID_INPUT");
});

const speechTask: SpeechTask = { kind: "audio", model: "speech-2.8-hd", text: "Hola, ¿qué tal?", voice: "calm-woman", language: "es" };

test("MiniMax speech: one synchronous call with the mapped voice and language; poll returns the URL at once", async () => {
    const { fetch, calls } = scriptedFetch([
        { body: { data: { audio: "https://cdn.minimax.io/a/1.mp3", status: 2 }, extra_info: { audio_length: 2350 }, base_resp: { status_code: 0, status_msg: "success" } } },
    ]);
    const speech = createMinimaxSpeechAdapter({ apiKey: "secret", fetch });
    assert.deepEqual(speech.kinds, ["audio"]);
    const handle = await speech.submit(speechTask);
    assert.equal(calls[0].url, "https://api.minimax.io/v1/t2a_v2");
    assert.equal(calls[0].headers.authorization, "Bearer secret");
    const body = calls[0].body as Record<string, unknown>;
    assert.equal(body.model, "speech-2.8-hd");
    assert.equal(body.text, "Hola, ¿qué tal?");
    assert.equal(body.language_boost, "Spanish");
    assert.equal(body.output_format, "url");
    assert.deepEqual(body.voice_setting, { voice_id: "English_CalmWoman", speed: 1, vol: 1, pitch: 0 });
    const done = await speech.poll(handle);
    assert.deepEqual(done, { state: "succeeded", output: { url: "https://cdn.minimax.io/a/1.mp3", contentType: "audio/mpeg", durationSec: 2.35 } });
    assert.equal(minimaxLanguage("pt-BR"), "Portuguese");
    assert.equal(minimaxLanguage("zh-CN"), "Chinese");
    assert.equal(minimaxLanguage("xx"), "auto");
});

test("MiniMax speech: hex audio becomes a data URI; status codes map to gateway errors", async () => {
    assert.equal(parseSpeech({ data: { audio: "4944" }, base_resp: { status_code: 0 } }).audio, "data:audio/mpeg;base64,SUQ=");
    const failing = (code: number) => scriptedFetch([{ body: { base_resp: { status_code: code, status_msg: "nope" } } }]).fetch;
    const codeOf = async (code: number) => {
        const error = await createMinimaxSpeechAdapter({ apiKey: "k", fetch: failing(code) }).submit(speechTask).catch((e: GatewayError) => e);
        return [(error as GatewayError).code, (error as GatewayError).retryable];
    };
    assert.deepEqual(await codeOf(1002), ["RATE_LIMITED", true]);
    assert.deepEqual(await codeOf(1004), ["PROVIDER_AUTH", false]);
    assert.deepEqual(await codeOf(1026), ["MODERATION_BLOCKED", false]);
    assert.deepEqual(await codeOf(2013), ["INVALID_INPUT", false]);
    await assert.rejects(createMinimaxSpeechAdapter({ apiKey: "k", fetch: failing(0) }).submit({ ...speechTask, voice: "nobody" }), /unknown voice/);
});

test("OpenAI-style speech: one call to {base}/audio/speech; the bytes come back as a data: URI", async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    let answer = () => new Response(new Uint8Array([0x49, 0x44, 0x33]), { headers: { "content-type": "audio/mp3" } });
    const fetch: FetchLike = async (input, init = {}) => {
        calls.push({ url: String(input), headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
        return answer();
    };
    const speech = createOpenAISpeechAdapter({ apiKey: "secret", baseUrl: "https://gateway.example/v1", provider: "infistar", fetch });
    assert.deepEqual([speech.provider, speech.kinds], ["infistar", ["audio"]]);
    const done = await speech.poll(await speech.submit({ ...speechTask, model: "speech-2.8-turbo" }));
    assert.equal(calls[0].url, "https://gateway.example/v1/audio/speech");
    assert.equal(calls[0].headers.authorization, "Bearer secret");
    assert.deepEqual(calls[0].body, { model: "speech-2.8-turbo", input: "Hola, ¿qué tal?", voice: "English_CalmWoman", response_format: "mp3" });
    assert.deepEqual(done, { state: "succeeded", output: { url: "data:audio/mpeg;base64,SUQz", contentType: "audio/mpeg" } });

    const openai = createOpenAISpeechAdapter({ apiKey: "k", fetch, voices: "openai" });
    await openai.submit({ ...speechTask, voice: "deep-man" });
    assert.equal(calls[1].url, "https://api.openai.com/v1/audio/speech");
    assert.equal(calls[1].body.voice, "onyx");

    // Errors: HTTP status codes, and a 200 that isn't audio.
    const codeOf = async (response: () => Response) => {
        answer = response;
        const error = await speech.submit(speechTask).catch((e: GatewayError) => e) as GatewayError;
        return [error.code, error.retryable, error.message];
    };
    const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    assert.deepEqual((await codeOf(json(401, { error: { message: "Invalid token" } }))).slice(0, 2), ["PROVIDER_AUTH", false]);
    assert.deepEqual((await codeOf(json(429, { error: { message: "slow down" } }))).slice(0, 2), ["RATE_LIMITED", true]);
    const notAudio = await codeOf(json(200, { error: { message: "model not found" } }));
    assert.equal(notAudio[0], "PROVIDER_FAILED");
    assert.match(String(notAudio[2]), /model not found/);
    await assert.rejects(speech.submit({ ...speechTask, voice: "nobody" }), /unknown voice/);
});

test("Compshare speech: a task with one of its voices in the line's language, polled until its WAV is ready", async () => {
    const task = (status: string, more = {}) => ({ body: { task: { task_id: "t/1", status, output_url: "", error_message: "", ...more } } });
    const { fetch, calls } = scriptedFetch([
        { body: { task_id: "t/1", point_cost: 0.12, point_status: "reserved" } }, task("queued"), task("generating"),
        task("succeeded", { output_url: "https://files.example/out.wav" }), task("failed", { error_message: "no luck" }), task("cancelled"), { body: { task_id: "t/1", status: "cancelled" } },
    ]);
    const speech = createCompshareSpeechAdapter({ apiKey: "secret", fetch });
    const handle = await speech.submit({ ...speechTask, model: "indextts2.5", voice: "patient-man", idempotencyKey: "task_1" });
    assert.deepEqual(handle, { taskId: "t/1" });
    assert.deepEqual([calls[0].method, calls[0].url], ["POST", "https://cp.compshare.cn/audio/v1/speech/jobs"]);
    assert.deepEqual([calls[0].headers.authorization, calls[0].headers["idempotency-key"]], ["Bearer secret", "task_1"]);
    const { voiceId, speed } = COMPSHARE_VOICES["patient-man"];
    assert.deepEqual(calls[0].body, { model: "indextts2.5", text: speechTask.text, language: "ES", voice: { source: "preset", voice_id: voiceId }, speed, auto_emotion: true });
    assert.deepEqual([await speech.poll(handle), await speech.poll(handle)], [{ state: "pending" }, { state: "pending" }]);
    assert.equal(calls[1].url, "https://cp.compshare.cn/audio/v1/speech/jobs/t%2F1");
    assert.deepEqual(await speech.poll(handle), { state: "succeeded", output: { url: "https://files.example/out.wav", contentType: "audio/wav" } });
    for (const said of [/no luck/, /cancelled/]) {
        const ended = await speech.poll(handle);
        assert.ok(ended.state === "failed" && ended.error.code === "PROVIDER_FAILED" && !ended.error.retryable);
        assert.match(ended.error.message, said);
    }
    await speech.cancel!(handle);
    assert.deepEqual([calls.at(-1)!.method, calls.at(-1)!.url], ["POST", "https://cp.compshare.cn/audio/v1/speech/jobs/t%2F1/cancel"]);
});

test("Compshare speech: every voice of ours has one of theirs; refusals, and languages it doesn't speak", async () => {
    assert.deepEqual(Object.keys(COMPSHARE_VOICES).sort(), Object.keys(MINIMAX_VOICES).sort());
    const refused = async (answer: { status?: number; body: unknown } | undefined, change: Partial<SpeechTask> = {}) => {
        const { fetch, calls } = scriptedFetch(answer ? [answer] : []);
        const error = await createCompshareSpeechAdapter({ apiKey: "k", fetch }).submit({ ...speechTask, ...change }).catch((e: GatewayError) => e) as GatewayError;
        return [error.code, error.retryable, calls.length];
    };
    assert.deepEqual(await refused({ body: { RetCode: 230, Message: "not enough points" } }), ["PROVIDER_FAILED", false, 1], "an error may come with HTTP 200");
    assert.deepEqual(await refused({ status: 401, body: { error: "invalid api key" } }), ["PROVIDER_AUTH", false, 1]);
    assert.deepEqual(await refused({ status: 502, body: "bad gateway" }), ["PROVIDER_FAILED", true, 1]);
    assert.deepEqual(await refused(undefined, { voice: "nobody" }), ["INVALID_INPUT", false, 0]);
    assert.deepEqual(await refused(undefined, { text: "Bom dia, gente.", language: "pt-BR" }), ["NOT_FOUND", false, 0], "nothing is asked for; another provider may know Portuguese");

    const read = (text: string, language?: string) => compshareLanguage(text, language);
    assert.deepEqual([read("Good morning"), read("Good morning", "en-GB"), read("¿Qué tal?"), read("Buenas", "es-MX")], ["EN", "EN", "ES", "ES"]);
    assert.deepEqual([read("早上好"), read("早上好", "en"), read("東京", "ja"), read("おはよう", "zh-CN"), read("NASA", "ja"), read("صباح الخير")], ["ZH", "ZH", "JA", "JA", "EN", "AR"]);
    assert.deepEqual([read("Bonjour", "fr"), read("Доброе утро"), read("안녕하세요", "en")], [undefined, undefined, undefined]);
});

test("mock speech: a WAV as long as the line takes to say, with mock: failures", async () => {
    let clock = 0;
    const mock = createMockAdapter({ provider: "mock-speech", kinds: ["audio"], now: () => clock });
    const handle = await mock.submit({ ...speechTask, text: "one two three four five six seven eight nine ten eleven" });
    assert.deepEqual(await mock.poll(handle), { state: "pending" });
    clock += 2000;
    const done = await mock.poll(handle);
    assert.equal(done.state, "succeeded");
    if (done.state !== "succeeded") return;
    assert.equal(done.output.contentType, "audio/wav");
    assert.equal(done.output.durationSec, mockSpeechSeconds("one two three four five six seven eight nine ten eleven"));
    const wav = Buffer.from(done.output.url.split(",")[1], "base64");
    assert.equal(wav.subarray(0, 4).toString(), "RIFF");
    assert.equal(wav.readUInt32LE(40), Math.round(done.output.durationSec! * 16000) * 2);
    await assert.rejects(mock.submit({ ...speechTask, text: "mock:reject" }), /mock rejection/);
    const moderated = await mock.submit({ ...speechTask, text: "mock:moderated" });
    clock += 2000;
    assert.equal((await mock.poll(moderated)).state, "failed");
});
