import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { apiErrorSchema, assetSchema, generationJobResponseSchema, meResponseSchema, renderRequestSchema, type AssetKind, type GenerationJob } from "@fantasmai/contracts";
import { AI_GENERATED_TAG, RenderError, assText, captionsToAss, ffmpegRendererFromEnv, finalArgs, parseProbe, segmentArgs, type Renderer, type RenderInput, type RenderedVideo } from "../src/render.ts";
import type { AssetRow } from "../src/store.ts";
import { setup, type Setup } from "./helpers.ts";

async function job(res: Response): Promise<GenerationJob> {
    assert.ok(res.status < 300, `HTTP ${res.status}: ${await res.clone().text()}`);
    return generationJobResponseSchema.parse(await res.json()).job;
}

const getJob = async (s: Setup, id: string) => job(await s.call(`/v1/generations/${id}`));
const error = async (res: Response) => ({ status: res.status, ...apiErrorSchema.parse(await res.json()).error });
const credits = async (s: Setup) => meResponseSchema.parse(await (await s.call("/v1/me")).json()).credits;

const CONTENT_TYPES: Record<AssetKind, string> = { video: "video/mp4", audio: "audio/mpeg", image: "image/png" };

/** Stores an asset for the user directly, as if generated earlier. */
async function addAsset(s: Setup, kind: AssetKind, { durationSec, user, bytes = new Uint8Array([1, 2, 3, 4]) }: { durationSec?: number; user?: string; bytes?: Uint8Array } = {}): Promise<AssetRow> {
    const me = meResponseSchema.parse(await (await s.call("/v1/me", { user })).json());
    const id = `a_${randomUUID()}`;
    const storageKey = `${me.user.id}/${id}.${{ video: "mp4", audio: "mp3", image: "png" }[kind]}`;
    await s.services.blobs.put(storageKey, bytes, CONTENT_TYPES[kind]);
    return s.services.store.createAsset({
        id, userId: me.user.id, kind, contentType: CONTENT_TYPES[kind], storageKey, bytes: bytes.length, durationSec,
        width: kind === "audio" ? undefined : 720, height: kind === "audio" ? undefined : 1280, source: "generated", parentAssetIds: [],
    });
}

/** A renderer each test scripts; by default it returns a tiny "video" at once. Records every input. */
function fakeRenderer(render?: (input: RenderInput, signal: AbortSignal, call: number) => Promise<RenderedVideo>, { captions = true } = {}): Renderer & { calls: RenderInput[] } {
    const calls: RenderInput[] = [];
    return {
        maxConcurrent: 1,
        captions,
        calls,
        async render(input, signal) {
            calls.push(input);
            return render ? render(input, signal, calls.length - 1) : { bytes: new Uint8Array([9, 9, 9]), width: 720, height: 1280, durationSec: 22 };
        },
    };
}

/** Lets the runner start due renders, then waits for them to end. */
async function runRenders(s: Setup, ms = 0) {
    await s.advance(ms);
    await s.services.runner.rendersDone();
}

test("a render holds credits, joins the clips and saves a video whose lineage is its clips and music", async () => {
    const renderer = fakeRenderer();
    const s = setup({ renderer });
    const first = await addAsset(s, "video", { durationSec: 15, bytes: new Uint8Array([1, 1]) });
    const second = await addAsset(s, "video", { durationSec: 10 });
    const music = await addAsset(s, "audio");

    const queued = await job(await s.post("/v1/renders", {
        title: "Fox story",
        clips: [{ assetId: first.id }, { assetId: second.id, startSec: 1, endSec: 8 }, { assetId: first.id, endSec: 0.5 }],
        captions: [{ text: "Once upon a time", startSec: 0, endSec: 2.5 }],
        music: { assetId: music.id, volume: 0.4 },
    }));
    assert.equal(queued.kind, "render");
    assert.equal(queued.status, "queued");
    assert.equal(queued.modelId, "render");
    assert.equal(queued.heldCredits, 3, "15 + 7 + 0.5 = 22.5 s: three started 10 s blocks");
    assert.deepEqual(queued.parentAssetIds, [first.id, second.id, music.id]);
    assert.deepEqual(await credits(s), { balance: 100, held: 3, available: 97 });

    await runRenders(s);
    const done = await getJob(s, queued.id);
    assert.equal(done.status, "succeeded");
    assert.equal(done.chargedCredits, 3);
    const [video] = done.results;
    assert.deepEqual([video.kind, video.contentType, video.width, video.height, video.durationSec], ["video", "video/mp4", 720, 1280, 22]);
    assert.deepEqual([video.prompt, video.modelId, video.jobId], ["Fox story", "render", queued.id]);
    assert.deepEqual(video.parentAssetIds, [first.id, second.id, music.id]);
    assert.deepEqual(await credits(s), { balance: 97, held: 0, available: 97 });
    assert.deepEqual([...new Uint8Array(await (await s.app.request(video.url)).arrayBuffer())], [9, 9, 9]);

    // The renderer got the request as sent, the user's assets, and a way to read their files.
    const [input] = renderer.calls;
    assert.equal(input.request.clips.length, 3);
    assert.equal(input.request.music?.volume, 0.4);
    assert.equal(input.assets.size, 3);
    assert.deepEqual([...await input.read(input.assets.get(first.id)!)], [1, 1]);

    // It is in the library with everything else.
    const library = (await (await s.call("/v1/assets?kind=video")).json()) as { assets: unknown[] };
    assert.ok(library.assets.map((item) => assetSchema.parse(item).id).includes(video.id));
});

test("a render checks its clips, music and length before holding anything", async () => {
    const s = setup({ renderer: fakeRenderer() });
    const clip = await addAsset(s, "video", { durationSec: 6 });
    const image = await addAsset(s, "image");
    const unknownLength = await addAsset(s, "video");
    const music = await addAsset(s, "audio");
    const theirs = await addAsset(s, "video", { durationSec: 6, user: "bob0001" });
    const long = await addAsset(s, "video", { durationSec: 160 });

    const refused = await error(await s.post("/v1/renders", {
        clips: [{ assetId: theirs.id }, { assetId: image.id }, { assetId: unknownLength.id }, { assetId: clip.id, startSec: 6 }],
        music: { assetId: clip.id },
    }));
    assert.equal(refused.code, "VALIDATION_FAILED");
    assert.deepEqual(refused.fields, {
        "clips.0.assetId": ["not_found"],
        "clips.1.assetId": ["not_video"],
        "clips.2.assetId": ["no_duration"],
        "clips.3.startSec": ["out_of_range"],
        "music.assetId": ["not_audio"],
    });
    assert.deepEqual((await error(await s.post("/v1/renders", { clips: [{ assetId: long.id }, { assetId: long.id }] }))).fields, { clips: ["too_long"] });
    assert.deepEqual((await error(await s.post("/v1/renders", { clips: [] }))).fields, { clips: ["too_small"] });
    assert.deepEqual((await error(await s.post("/v1/renders", { clips: [{ assetId: clip.id, startSec: 3, endSec: 2 }] }))).fields, { "clips.0.endSec": ["END_BEFORE_START"] });
    assert.deepEqual((await error(await s.post("/v1/renders", { clips: [{ assetId: clip.id }], captions: [{ text: "Hi", startSec: 2, endSec: 1 }] }))).fields, { "captions.0.endSec": ["END_BEFORE_START"] });
    assert.deepEqual(await credits(s), { balance: 100, held: 0, available: 100 });

    // Music is optional, and so are captions.
    assert.equal((await s.post("/v1/renders", { clips: [{ assetId: clip.id }], music: { assetId: music.id } })).status, 202);
});

test("captions and titles are moderated, and need an FFmpeg with libass", async () => {
    const blocked = setup({ renderer: fakeRenderer(), moderator: { checkPrompt: async (text) => ({ allowed: !text.includes("forbidden") }) } });
    const clip = await addAsset(blocked, "video", { durationSec: 4 });
    assert.equal((await error(await blocked.post("/v1/renders", { clips: [{ assetId: clip.id }], captions: [{ text: "something forbidden", startSec: 0, endSec: 1 }] }))).code, "MODERATION_BLOCKED");
    assert.equal((await error(await blocked.post("/v1/renders", { title: "forbidden title", clips: [{ assetId: clip.id }] }))).code, "MODERATION_BLOCKED");

    const noLibass = setup({ renderer: fakeRenderer(undefined, { captions: false }) });
    const other = await addAsset(noLibass, "video", { durationSec: 4 });
    assert.deepEqual((await error(await noLibass.post("/v1/renders", { clips: [{ assetId: other.id }], captions: [{ text: "Hi", startSec: 0, endSec: 1 }] }))).fields, { captions: ["unsupported"] });
});

test("without FFmpeg, renders are refused and nothing is held", async () => {
    const s = setup();
    const clip = await addAsset(s, "video", { durationSec: 4 });
    const refused = await error(await s.post("/v1/renders", { clips: [{ assetId: clip.id }] }));
    assert.deepEqual([refused.status, refused.code], [503, "MODEL_UNAVAILABLE"]);
    assert.deepEqual(await credits(s), { balance: 100, held: 0, available: 100 });
});

test("an Idempotency-Key makes a retried render return the first job", async () => {
    const s = setup({ renderer: fakeRenderer() });
    const clip = await addAsset(s, "video", { durationSec: 4 });
    const send = (body: unknown) => s.call("/v1/renders", { method: "POST", body: JSON.stringify(body), headers: { "Idempotency-Key": "render-1" } });
    const first = await send({ clips: [{ assetId: clip.id }] });
    assert.equal(first.status, 202);
    const again = await send({ clips: [{ assetId: clip.id }] });
    assert.equal(again.status, 200);
    assert.equal((await job(again)).id, (await job(first)).id);
    assert.equal((await error(await send({ clips: [{ assetId: clip.id, endSec: 2 }] }))).code, "IDEMPOTENCY_KEY_REUSED");
});

test("stopping a render kills it and returns its credits", async () => {
    let aborted = false;
    const renderer = fakeRenderer((_input, signal) => new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
            aborted = true;
            reject(new RenderError("aborted"));
        });
    }));
    const s = setup({ renderer });
    const clip = await addAsset(s, "video", { durationSec: 12 });
    const queued = await job(await s.post("/v1/renders", { clips: [{ assetId: clip.id }] }));
    await s.advance();
    assert.equal((await getJob(s, queued.id)).status, "running");
    assert.deepEqual(await credits(s), { balance: 100, held: 2, available: 98 });

    const stopped = await job(await s.call(`/v1/generations/${queued.id}/cancel`, { method: "POST" }));
    assert.equal(stopped.status, "canceled");
    await s.services.runner.rendersDone();
    assert.ok(aborted, "the render was told to stop");
    assert.deepEqual((await getJob(s, queued.id)).results, []);
    assert.deepEqual(await credits(s), { balance: 100, held: 0, available: 100 });
});

test("a render that fails returns its credits; one that was killed starts over", async () => {
    const failing = setup({ renderer: fakeRenderer(async () => { throw new RenderError("ffmpeg exited with 1: Invalid data found"); }) });
    const clip = await addAsset(failing, "video", { durationSec: 4 });
    const bad = await job(await failing.post("/v1/renders", { clips: [{ assetId: clip.id }] }));
    await runRenders(failing);
    const failed = await getJob(failing, bad.id);
    assert.deepEqual([failed.status, failed.errorCode, failed.chargedCredits], ["failed", "RENDER_FAILED", 0]);
    assert.deepEqual(await credits(failing), { balance: 100, held: 0, available: 100 });

    const renderer = fakeRenderer(async (_input, _signal, call) => {
        if (call === 0) throw new RenderError("ffmpeg killed (SIGKILL)", { retryable: true });
        return { bytes: new Uint8Array([7]), width: 720, height: 1280, durationSec: 4 };
    });
    const flaky = setup({ renderer });
    const other = await addAsset(flaky, "video", { durationSec: 4 });
    const queued = await job(await flaky.post("/v1/renders", { clips: [{ assetId: other.id }] }));
    await runRenders(flaky);
    assert.equal((await getJob(flaky, queued.id)).status, "running", "waits before trying again");
    await runRenders(flaky, 2000);
    const done = await getJob(flaky, queued.id);
    assert.deepEqual([done.status, done.results.length, renderer.calls.length], ["succeeded", 1, 2]);
});

test("music can be uploaded: the bytes decide that it is audio", async () => {
    const s = setup();
    const id3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0xff, 0xfb]);
    const response = await s.call("/v1/assets", { method: "POST", body: id3, headers: { "Content-Type": "application/octet-stream" } });
    assert.equal(response.status, 201, await response.clone().text());
    const asset = assetSchema.parse((await response.json()).asset);
    assert.deepEqual([asset.kind, asset.contentType, asset.source], ["audio", "audio/mpeg", "upload"]);
    const wav = new TextEncoder().encode("RIFF\u0000\u0000\u0000\u0000WAVEfmt ");
    const json = await s.post("/v1/assets", { data: Buffer.from(wav).toString("base64") });
    assert.equal(assetSchema.parse((await json.json()).asset).contentType, "audio/wav");
});

// ── FFmpeg command lines ─────────────────────────────────────────────────────

test("each clip becomes a segment fitted to the frame, with its sound or silence", () => {
    const withSound = segmentArgs({ input: "in-0.mp4", startSec: 1.5, durationSec: 4, audio: true, width: 720, height: 1280, output: "seg-0.mp4" });
    const graph = withSound[withSound.indexOf("-filter_complex") + 1];
    assert.match(graph, /scale=720:1280:force_original_aspect_ratio=decrease/);
    assert.match(graph, /pad=720:1280:\(ow-iw\)\/2:\(oh-ih\)\/2:color=black/);
    assert.match(graph, /trim=duration=4\.000/);
    assert.match(graph, /\[0:a\]aresample=48000/);
    assert.deepEqual(withSound.slice(withSound.indexOf("-ss"), withSound.indexOf("-ss") + 6), ["-ss", "1.500", "-t", "4.000", "-i", "in-0.mp4"]);
    const silent = segmentArgs({ input: "in-1.mp4", startSec: 0, durationSec: 2, audio: false, width: 1280, height: 720, output: "seg-1.mp4" });
    assert.match(silent[silent.indexOf("-filter_complex") + 1], /anullsrc=r=48000:cl=stereo,atrim=duration=2\.000\[a\]/);
    assert.ok(!silent.join(" ").includes("[0:a]"));
});

test("the final pass burns in captions and mixes the music under the clips", () => {
    const args = finalArgs({ list: "segments.txt", durationSec: 20, captions: "captions.ass", music: { input: "in-2.mp3", startSec: 3, volume: 0.25 }, output: "out.mp4" });
    const graph = args[args.indexOf("-filter_complex") + 1];
    assert.match(graph, /\[0:v\]subtitles=filename=captions\.ass\[v\]/);
    assert.match(graph, /volume=0\.250/);
    assert.match(graph, /afade=t=out:st=18\.000:d=2\.000/);
    assert.match(graph, /amix=inputs=2:duration=first:dropout_transition=0:normalize=0\[a\]/);
    assert.deepEqual(args.slice(args.indexOf("-stream_loop"), args.indexOf("-stream_loop") + 6), ["-stream_loop", "-1", "-ss", "3.000", "-i", "in-2.mp3"]);
    assert.ok(args.includes("+faststart"));
    assert.equal(args[args.indexOf("-metadata") + 1], `comment=${AI_GENERATED_TAG}`);
    const plain = finalArgs({ list: "segments.txt", durationSec: 5, output: "out.mp4" });
    assert.equal(plain[plain.indexOf("-filter_complex") + 1], "[0:v]null[v];[0:a]anull[a]");
});

test("captions become an ASS file in the output's size; text can't act as style tags", () => {
    assert.equal(assText("Line one\nline {\\b1}two\\N"), "Line one\\Nline ｛\\​b1｝two\\​N");
    const ass = captionsToAss([
        { text: "Second", startSec: 3, endSec: 4 },
        { text: "First", startSec: 0.5, endSec: 2.25 },
        { text: "Past the end", startSec: 10, endSec: 12 },
        { text: "Runs over", startSec: 5, endSec: 9 },
    ], { width: 720, height: 1280, font: "Noto Sans CJK SC", durationSec: 6 });
    assert.match(ass, /PlayResX: 720\nPlayResY: 1280/);
    assert.match(ass, /Style: Default,Noto Sans CJK SC,43,/);
    const dialogue = ass.split("\n").filter((line) => line.startsWith("Dialogue:"));
    assert.deepEqual(dialogue, [
        "Dialogue: 0,0:00:00.50,0:00:02.25,Default,,0,0,0,,First",
        "Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,Second",
        "Dialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,Runs over",
    ]);
});

test("ffprobe output: the video track's length wins over the file's", () => {
    assert.deepEqual(parseProbe({ format: { duration: "6.05" }, streams: [{ codec_type: "audio", duration: "6.05" }, { codec_type: "video", width: 720, height: 1280, duration: "6.000" }] }),
        { durationSec: 6, hasVideo: true, hasAudio: true, width: 720, height: 1280 });
    assert.deepEqual(parseProbe({ format: { duration: "30.2" }, streams: [{ codec_type: "audio" }] }), { durationSec: 30.2, hasVideo: false, hasAudio: true, width: undefined, height: undefined });
});

// ── A real render (needs FFmpeg) ─────────────────────────────────────────────

const ffmpeg = ffmpegRendererFromEnv(process.env);

test("FFmpeg joins a portrait clip with sound and a silent landscape one, with captions and music", { skip: !ffmpeg && "FFmpeg is not installed" }, async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "fantasmai-render-test-"));
    try {
        const make = (file: string, args: string[]) => {
            const result = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args, path.join(dir, file)]);
            assert.equal(result.status, 0, result.stderr?.toString());
            return new Uint8Array(readFileSync(path.join(dir, file)));
        };
        const files = {
            portrait: make("portrait.mp4", ["-f", "lavfi", "-i", "testsrc2=size=320x568:rate=24:duration=2", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"]),
            landscape: make("landscape.mp4", ["-f", "lavfi", "-i", "testsrc2=size=480x270:rate=25:duration=1.5", "-c:v", "libx264", "-pix_fmt", "yuv420p"]),
            music: make("music.wav", ["-f", "lavfi", "-i", "sine=frequency=220:duration=1"]),
        };
        const asset = (id: string, kind: AssetKind, contentType: string): AssetRow => ({
            id, userId: "u", kind, contentType, storageKey: id, bytes: files[id as keyof typeof files].length, source: "upload", parentAssetIds: [], createdAt: "",
        });
        const assets = new Map([asset("portrait", "video", "video/mp4"), asset("landscape", "video", "video/mp4"), asset("music", "audio", "audio/wav")].map((row) => [row.id, row]));
        const request = renderRequestSchema.parse({
            kind: "render",
            clips: [{ assetId: "portrait" }, { assetId: "landscape" }, { assetId: "portrait", startSec: 1.5 }],
            captions: ffmpeg!.renderer.captions ? [{ text: "Hello 你好", startSec: 0, endSec: 1.5 }] : [],
            music: { assetId: "music", volume: 0.3 },
        });
        const video = await ffmpeg!.renderer.render({ request, assets, read: async (row) => files[row.id as keyof typeof files] }, new AbortController().signal);
        assert.deepEqual([video.width, video.height], [720, 1280], "the first clip's shape, at 720p");
        assert.ok(Math.abs(video.durationSec - 4) < 0.15, `2 + 1.5 + 0.5 s, got ${video.durationSec}`);
        const out = path.join(dir, "out.mp4");
        writeFileSync(out, video.bytes);
        const probe = await ffmpeg!.renderer.probe(out, dir, new AbortController().signal);
        assert.deepEqual([probe.hasVideo, probe.hasAudio, probe.width, probe.height], [true, true, 720, 1280]);
        const tags = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format_tags=comment", "-of", "default=nw=1:nk=1", out]).stdout.toString().trim();
        assert.equal(tags, AI_GENERATED_TAG, "the file says it is AI-generated");
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("FFmpeg failures on bad input fail the render rather than retrying it", { skip: !ffmpeg && "FFmpeg is not installed" }, async () => {
    const assets = new Map([["clip", { id: "clip", userId: "u", kind: "video", contentType: "video/mp4", storageKey: "clip", bytes: 4, source: "upload", parentAssetIds: [], createdAt: "" } satisfies AssetRow]]);
    const request = renderRequestSchema.parse({ kind: "render", clips: [{ assetId: "clip" }] });
    await assert.rejects(ffmpeg!.renderer.render({ request, assets, read: async () => new Uint8Array([1, 2, 3, 4]) }, new AbortController().signal),
        (error: unknown) => error instanceof RenderError && !error.retryable);
});
