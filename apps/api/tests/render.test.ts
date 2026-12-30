import { brandMark } from "@fantasmai/contracts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import {
    BROWSER_RENDER_HOLD_TTL_MS, BROWSER_RENDER_PROVIDER, RENDER_MODEL_ID, apiErrorSchema, assetSchema, browserRenderSettleResponseSchema,
    assetListSchema, assetResponseSchema, browserRenderStartResponseSchema, createdApiKeySchema, generationJobResponseSchema, meResponseSchema,
    animaticPlan, renderRequestSchema, shotNeedsKeyframe, storyRenderPlan, storyResponseSchema,
    type AdminJob, type AdminOverview, type AdminPage, type AdminUsage, type AssetKind, type GenerationJob,
} from "@fantasmai/contracts";
import { AI_GENERATED_TAG, FfmpegRenderer, RenderError, assText, captionsToAss, clipModerationFrameTimes, crossfadeArgs, ffmpegRendererFromEnv, finalArgs, safeInputs, loudnessGainDb, moderationFrameTimes, parseLoudness, parseProbe, sampleFrameArgs, segmentArgs, type Renderer, type RenderInput, type RenderedVideo } from "../src/render.ts";
import { GatewayError, createMockAdapter, type ChatProvider } from "@fantasmai/model-gateway";
import { ApiError } from "../src/errors.ts";
import { imageDimensions } from "../src/media.ts";
import { createChatModerator } from "../src/moderation.ts";
import type { AssetRow } from "../src/store.ts";
import { quietLog, setup, type Setup } from "./helpers.ts";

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
    assert.equal(queued.heldCredits, 6, "15 + 7 + 0.5 = 22.5 s: three started 10 s blocks, 2 credits each on the server");
    assert.deepEqual(queued.parentAssetIds, [first.id, second.id, music.id]);
    assert.deepEqual(await credits(s), { balance: 100, held: 6, available: 94 });

    await runRenders(s);
    const done = await getJob(s, queued.id);
    assert.equal(done.status, "succeeded");
    assert.equal(done.chargedCredits, 6);
    const [video] = done.results;
    assert.deepEqual([video.kind, video.contentType, video.width, video.height, video.durationSec], ["video", "video/mp4", 720, 1280, 22]);
    assert.deepEqual([video.prompt, video.modelId, video.jobId], ["Fox story", "render", queued.id]);
    assert.deepEqual(video.parentAssetIds, [first.id, second.id, music.id]);
    assert.deepEqual(await credits(s), { balance: 94, held: 0, available: 94 });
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
        "clips.1.durationSec": ["required"],
        "clips.2.assetId": ["no_duration"],
        "clips.3.startSec": ["out_of_range"],
        "music.assetId": ["not_audio"],
    });
    assert.deepEqual((await error(await s.post("/v1/renders", { clips: [{ assetId: long.id }, { assetId: long.id }] }))).fields, { clips: ["needs_computer"] }, "over 5 minutes");
    assert.deepEqual((await error(await s.post("/v1/renders", { clips: Array.from({ length: 10 }, () => ({ assetId: long.id })) }))).fields, { clips: ["too_long"] }, "over 25");
    assert.deepEqual((await error(await s.post("/v1/renders", { clips: [] }))).fields, { clips: ["too_small"] });
    assert.deepEqual((await error(await s.post("/v1/renders", { clips: [{ assetId: clip.id, startSec: 3, endSec: 2 }] }))).fields, { "clips.0.endSec": ["END_BEFORE_START"] });
    assert.deepEqual((await error(await s.post("/v1/renders", { clips: [{ assetId: clip.id }], captions: [{ text: "Hi", startSec: 2, endSec: 1 }] }))).fields, { "captions.0.endSec": ["END_BEFORE_START"] });
    assert.deepEqual(await credits(s), { balance: 100, held: 0, available: 100 });

    // Music is optional, and so are captions.
    assert.equal((await s.post("/v1/renders", { clips: [{ assetId: clip.id }], music: { assetId: music.id } })).status, 202);
});

test("stills are held for their durationSec; voice lines lie over clips and join the lineage", async () => {
    const renderer = fakeRenderer();
    const s = setup({ renderer });
    const still = await addAsset(s, "image");
    const clip = await addAsset(s, "video", { durationSec: 6 });
    const line = await addAsset(s, "audio", { durationSec: 2 });

    const refused = await error(await s.post("/v1/renders", {
        clips: [
            { assetId: still.id, durationSec: 3, startSec: 1 },
            { assetId: clip.id, durationSec: 3 },
            { assetId: clip.id, motion: "none" },
            { assetId: still.id, durationSec: 2, voiceAssetId: clip.id },
            { assetId: still.id, durationSec: 2, voiceAssetId: "a_nope" },
        ],
    }));
    assert.deepEqual(refused.fields, {
        "clips.0.startSec": ["not_for_images"],
        "clips.1.durationSec": ["only_for_images"],
        "clips.2.durationSec": ["only_for_images"],
        "clips.3.voiceAssetId": ["not_audio"],
        "clips.4.voiceAssetId": ["not_found"],
    });
    assert.deepEqual((await error(await s.post("/v1/renders", { clips: [{ assetId: still.id, durationSec: 61 }] }))).fields, { "clips.0.durationSec": ["too_big"] });

    const queued = await job(await s.post("/v1/renders", {
        clips: [{ assetId: still.id, durationSec: 4.5, voiceAssetId: line.id }, { assetId: clip.id, voiceAssetId: line.id }, { assetId: still.id, durationSec: 5, motion: "none" }],
    }));
    assert.equal(queued.heldCredits, 4, "4.5 + 6 + 5 = 15.5 s: two blocks at the server's price");
    assert.deepEqual(queued.parentAssetIds, [still.id, clip.id, line.id]);
    await runRenders(s);
    assert.equal((await getJob(s, queued.id)).status, "succeeded");
    assert.equal(renderer.calls[0].assets.get(line.id)?.kind, "audio");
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
    assert.deepEqual(await credits(s), { balance: 100, held: 4, available: 96 });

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

/** A fake renderer that also samples stills: one byte each, recording the times it was asked for. */
function samplingRenderer(durationSec: number) {
    const sampled: number[][] = [];
    const renderer = Object.assign(fakeRenderer(async () => ({ bytes: new Uint8Array([9, 9, 9]), width: 720, height: 1280, durationSec })), {
        sampled,
        async sampleFrames(_bytes: Uint8Array, _type: string, times: number[]) {
            sampled.push(times);
            return times.map((_, index) => new Uint8Array([index]));
        },
    });
    return renderer;
}

test("a finished render is moderated on stills taken across it, in one request, never as a whole file", async () => {
    const renderer = samplingRenderer(22);
    const frames: number[] = [];
    const media: string[] = [];
    let block = false;
    const s = setup({
        renderer,
        moderator: {
            checkPrompt: async () => ({ allowed: true }),
            checkMedia: async (_user, _bytes, mime) => { media.push(mime); },
            checkFrames: async (_user, stills) => {
                frames.push(stills.length);
                if (block) throw new ApiError("MODERATION_BLOCKED");
            },
        },
    });
    const clip = await addAsset(s, "video", { durationSec: 22 });
    const allowed = await job(await s.post("/v1/renders", { clips: [{ assetId: clip.id }] }));
    await runRenders(s);
    assert.equal((await getJob(s, allowed.id)).status, "succeeded");
    assert.deepEqual(renderer.sampled, [[2.2, 6.6, 11, 15.4, 19.8]], "one still per 5 s, each in the middle of its stretch");
    assert.deepEqual([frames, media], [[5], []]);
    const balance = (await credits(s)).balance;

    block = true;
    const blocked = await job(await s.post("/v1/renders", { clips: [{ assetId: clip.id }] }));
    await runRenders(s);
    await runRenders(s, 60_000);
    const failed = await getJob(s, blocked.id);
    assert.deepEqual([failed.status, failed.errorCode, failed.chargedCredits, failed.results.length, renderer.calls.length], ["failed", "MODERATION_BLOCKED", 0, 0, 2]);
    assert.deepEqual(await credits(s), { balance, held: 0, available: balance });
});

test("a moderator without checkFrames checks each still as an image; without stills the render fails", async () => {
    const renderer = samplingRenderer(8);
    const media: string[] = [];
    const moderator = { checkPrompt: async () => ({ allowed: true }), checkMedia: async (_user: string, _bytes: Uint8Array, mime: string) => { media.push(mime); } };
    const s = setup({ renderer, moderator });
    const clip = await addAsset(s, "video", { durationSec: 8 });
    const done = await job(await s.post("/v1/renders", { clips: [{ assetId: clip.id }] }));
    await runRenders(s);
    assert.equal((await getJob(s, done.id)).status, "succeeded");
    assert.deepEqual(media, ["image/jpeg", "image/jpeg"]);

    const blind = setup({ renderer: fakeRenderer(), moderator });
    const other = await addAsset(blind, "video", { durationSec: 4 });
    const unchecked = await job(await blind.post("/v1/renders", { clips: [{ assetId: other.id }] }));
    await runRenders(blind);
    const failed = await getJob(blind, unchecked.id);
    assert.deepEqual([failed.status, failed.errorCode, failed.chargedCredits], ["failed", "RENDER_FAILED", 0]);
});

test("moderation stills: one per 5 s, at most twelve, inside the video; each a short seek and a small JPEG", () => {
    assert.deepEqual(moderationFrameTimes(4), [2]);
    assert.deepEqual(moderationFrameTimes(10), [2.5, 7.5]);
    const long = moderationFrameTimes(292);
    assert.equal(long.length, 12);
    assert.ok(long[0]! > 0 && long.at(-1)! < 292 && long.every((time, index) => index === 0 || time > long[index - 1]!));
    assert.deepEqual(moderationFrameTimes(0), [0]);
    // A clip fresh from a provider is looked at more closely: every second, up to the same number of stills.
    assert.deepEqual(clipModerationFrameTimes(4), [0.5, 1.5, 2.5, 3.5]);
    assert.equal(clipModerationFrameTimes(15).length, 12);
    const args = sampleFrameArgs("in.mp4", 12.3456, "frame-0.jpg");
    assert.ok(args.indexOf("-ss") < args.indexOf("-i"), "seeks before opening the input");
    assert.deepEqual(args.slice(args.indexOf("-ss"), args.indexOf("-ss") + 4), ["-ss", "12.346", "-i", "in.mp4"]);
    assert.match(args[args.indexOf("-vf") + 1]!, /scale='min\(768,iw\)':'min\(768,ih\)':force_original_aspect_ratio=decrease/);
    assert.equal(args.at(-1), "frame-0.jpg");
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

test("a still is looped and pushed in slowly, or held still; a voice line is mixed over the segment's sound", () => {
    const zoom = segmentArgs({ input: "in-0.png", startSec: 0, durationSec: 3, audio: false, width: 1280, height: 720, output: "seg-0.mp4", still: "zoom_in", voice: "in-1.wav" });
    assert.deepEqual(zoom.slice(zoom.indexOf("-loop"), zoom.indexOf("-loop") + 10), ["-loop", "1", "-framerate", "30", "-t", "3.000", "-i", "in-0.png", "-i", "in-1.wav"]);
    const graph = zoom[zoom.indexOf("-filter_complex") + 1];
    assert.match(graph, /scale=2560:1440:force_original_aspect_ratio=decrease/, "twice the size, so the zoom is smooth");
    assert.match(graph, /zoompan=z='1\+0\.1\*on\/90'/);
    assert.match(graph, /s=1280x720:fps=30/);
    assert.match(graph, /anullsrc=r=48000:cl=stereo,atrim=duration=3\.000\[base\]/);
    assert.match(graph, /\[1:a\]aresample=48000.*apad,atrim=duration=3\.000/);
    assert.match(graph, /\[base\]\[line\]amix=inputs=2:duration=first:dropout_transition=0:normalize=0\[a\]/);

    const held = segmentArgs({ input: "in-0.png", startSec: 0, durationSec: 2, audio: true, width: 720, height: 720, output: "seg-1.mp4", still: "none" });
    assert.deepEqual(held.slice(held.indexOf("-i") - 0, held.indexOf("-i") + 2), ["-i", "in-0.png"]);
    assert.ok(!held.includes("-loop") && !held.includes("-ss"));
    const heldGraph = held[held.indexOf("-filter_complex") + 1];
    assert.match(heldGraph, /tpad=stop_mode=clone:stop_duration=2\.000/);
    assert.ok(!heldGraph.includes("zoompan") && !heldGraph.includes("[0:a]"), "a still has no sound of its own");

    const clipWithLine = segmentArgs({ input: "in-2.mp4", startSec: 0, durationSec: 4, audio: true, width: 720, height: 1280, output: "seg-2.mp4", voice: "in-1.wav" });
    assert.match(clipWithLine[clipWithLine.indexOf("-filter_complex") + 1], /\[0:a\]aresample.*\[base\];\[1:a\]/);
});

test("the final pass burns in captions and mixes the music under the clips", () => {
    const args = finalArgs({ list: "segments.txt", durationSec: 20, captions: "captions.ass", music: { input: "in-2.mp3", startSec: 3, volume: 0.25 }, output: "out.mp4" });
    const graph = args[args.indexOf("-filter_complex") + 1];
    assert.match(graph, /\[0:v\]subtitles=filename=captions\.ass\[v\]/);
    assert.match(graph, /volume=0\.250/);
    assert.match(graph, /afade=t=out:st=18\.000:d=2\.000/);
    assert.match(graph, /amix=inputs=2:duration=first:dropout_transition=0:normalize=0,anull\[a\]/);
    assert.doesNotMatch(graph, /sidechaincompress/, "music is ducked only when asked");
    assert.deepEqual(args.slice(args.indexOf("-stream_loop"), args.indexOf("-stream_loop") + 6), ["-stream_loop", "-1", "-ss", "3.000", "-i", "in-2.mp3"]);
    assert.ok(args.includes("+faststart"));
    assert.equal(args[args.indexOf("-metadata") + 1], `comment=${AI_GENERATED_TAG}`);
    const plain = finalArgs({ list: "segments.txt", durationSec: 5, output: "out.mp4" });
    assert.equal(plain[plain.indexOf("-filter_complex") + 1], "[0:v]null[v];[0:a]anull[a]");
});

test("ducked music is pushed down by the clips' sound, and the mix is levelled in two passes", () => {
    const music = { input: "in-2.mp3", startSec: 0, volume: 0.35, duck: true };
    const ducked = finalArgs({ list: "segments.txt", durationSec: 20, music, output: "out.mp4", level: -3.25 });
    const graph = ducked[ducked.indexOf("-filter_complex") + 1];
    assert.match(graph, /\[0:a\]asplit=2\[clips\]\[key\]/);
    assert.match(graph, /\[bed\]\[key\]sidechaincompress=[^[]*\[m\]/);
    assert.match(graph, /\[clips\]\[m\]amix=[^[]*,volume=-3\.25dB\[a\]/);
    // The measuring run: sound only, loudnorm's report, nothing written.
    const measure = finalArgs({ list: "segments.txt", durationSec: 20, captions: "captions.ass", music, output: "out.mp4", measure: true });
    assert.match(measure[measure.indexOf("-filter_complex") + 1], /loudnorm=I=-16:TP=-1\.5:LRA=11:print_format=json\[a\]$/);
    assert.doesNotMatch(measure.join(" "), /subtitles|out\.mp4/);
    assert.deepEqual(measure.slice(-3), ["-f", "null", "-"]);

    assert.deepEqual(parseLoudness('[Parsed_loudnorm_0 @ 0x1]\n{\n\t"input_i" : "-23.40",\n\t"input_tp" : "-9.10",\n\t"input_lra" : "3.0"\n}\n'), { integrated: -23.4, truePeak: -9.1 });
    assert.equal(parseLoudness("no report"), null);
    assert.equal(loudnessGainDb({ integrated: -23.4, truePeak: -9.1 }), 7.4, "turned up to -16 LUFS");
    assert.equal(loudnessGainDb({ integrated: -20, truePeak: -2 }), 4, "also when a short peak then has to be limited");
    const limited = finalArgs({ list: "segments.txt", durationSec: 20, output: "out.mp4", level: 4, limit: true });
    assert.match(limited[limited.indexOf("-filter_complex") + 1], /volume=4\.00dB,aresample=192000,alimiter=limit=0\.8414:[^,]*level=0[^,]*,aresample=48000\[a\]$/);
    assert.equal(loudnessGainDb({ integrated: -9, truePeak: 0.5 }), -7, "too loud: turned down");
    assert.equal(loudnessGainDb({ integrated: -Infinity, truePeak: -Infinity }), 0, "silence is left alone");
    assert.equal(loudnessGainDb({ integrated: -70, truePeak: -50 }), 0);
});

test("a run of crossfades becomes one segment: each picture fades into the next while the sound crossfades", () => {
    const args = crossfadeArgs({
        inputs: [{ file: "seg-1.mp4", durationSec: 4 }, { file: "seg-2.mp4", durationSec: 3 }, { file: "seg-3.mp4", durationSec: 0.6 }],
        overlaps: [0, 0.5, 0.3],
        output: "run-1.mp4",
    });
    assert.deepEqual(args.filter((_, index) => args[index - 1] === "-i"), ["seg-1.mp4", "seg-2.mp4", "seg-3.mp4"]);
    assert.deepEqual(args[args.indexOf("-filter_complex") + 1].split(";"), [
        "[0:v][1:v]xfade=transition=fade:duration=0.500:offset=3.500[v1]",
        "[0:a][1:a]acrossfade=d=0.500:c1=tri:c2=tri[a1]",
        "[v1][2:v]xfade=transition=fade:duration=0.300:offset=6.200[v]",
        "[a1][2:a]acrossfade=d=0.300:c1=tri:c2=tri[a]",
    ]);
    assert.equal(args[args.indexOf("-t") + 1], "6.800", "4 + 3 + 0.6 less the two overlaps");
});

test("captions become an ASS file in the output's size; text can't act as style tags", () => {
    assert.equal(assText("Line one\nline {\\b1}two\\N"), "Line one\\Nline ｛\\​b1｝two\\​N");
    // Carriage returns are line breaks too: a caption can't add a line of its own to the file.
    assert.equal(assText("One\rDialogue: 0,0:00:00.00,9:00:00.00,Default,,0,0,0,,Two\r\nThree"), "One\\NDialogue: 0,0:00:00.00,9:00:00.00,Default,,0,0,0,,Two\\NThree");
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

    const styledTop = captionsToAss([{ text: "Hook", startSec: 0, endSec: 2 }], {
        width: 720, height: 1280, font: "Noto Sans CJK SC", durationSec: 5,
        style: { position: "top", size: "large", color: "#FFE600", outlineColor: "#001122" },
    });
    assert.match(styledTop, /Style: Default,Noto Sans CJK SC,54,&H0000E6FF,&H00FFFFFF,&H00221100,&H80000000,-1,0,0,0,100,100,0,0,1,4,1,8,/);
    const styledCenter = captionsToAss([{ text: "Mid", startSec: 0, endSec: 2 }], {
        width: 720, height: 1280, font: "Noto Sans CJK SC", durationSec: 5,
        style: { position: "center", size: "small", color: "#FFFFFF", outlineColor: "#101010" },
    });
    assert.match(styledCenter, /Style: Default,Noto Sans CJK SC,32,&H00FFFFFF,&H00FFFFFF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,5,/);
});

test("ffprobe output: the video track's length wins over the file's", () => {
    assert.deepEqual(parseProbe({ format: { duration: "6.05" }, streams: [{ codec_type: "audio", duration: "6.05" }, { codec_type: "video", width: 720, height: 1280, duration: "6.000" }] }),
        { durationSec: 6, hasVideo: true, hasAudio: true, width: 720, height: 1280 });
    assert.deepEqual(parseProbe({ format: { duration: "30.2" }, streams: [{ codec_type: "audio" }] }), { durationSec: 30.2, hasVideo: false, hasAudio: true, width: undefined, height: undefined });
});

test("FFmpeg and ffprobe only get local files as inputs, so a crafted upload can't make them fetch a URL", async () => {
    assert.deepEqual(safeInputs(["-y", "-ss", "1", "-i", "a.mp4", "-i", "b.mp3", "out.mp4"]),
        ["-y", "-ss", "1", "-protocol_whitelist", "file", "-max_pixels", "64000000", "-i", "a.mp4", "-protocol_whitelist", "file", "-max_pixels", "64000000", "-i", "b.mp3", "out.mp4"]);
    // Every tool the renderer runs goes through it: a stand-in ffprobe records what it was given.
    const dir = mkdtempSync(path.join(tmpdir(), "fantasmai-fake-ffprobe-"));
    try {
        const log = path.join(dir, "args.txt");
        const tool = path.join(dir, "ffprobe");
        writeFileSync(tool, `#!/bin/sh\nprintf '%s\\n' "$@" > "${log}"\necho '{"format":{"duration":"1.5"},"streams":[{"codec_type":"audio"}]}'\n`, { mode: 0o755 });
        const renderer = new FfmpegRenderer({ ffmpeg: tool, ffprobe: tool, captions: false, tmpDir: dir });
        const measured = await renderer.measure(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]), "audio/mpeg", new AbortController().signal);
        assert.equal(measured?.durationSec, 1.5);
        const args = readFileSync(log, "utf8").trim().split("\n");
        const input = args.indexOf("-i");
        assert.deepEqual(args.slice(input - 4, input + 2), ["-protocol_whitelist", "file", "-max_pixels", "64000000", "-i", "in.mp3"]);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("previews are made two at a time, and a failed one lets the next go", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "fantasmai-fake-ffmpeg-"));
    try {
        const log = path.join(dir, "log.txt");
        const tool = path.join(dir, "ffmpeg");
        writeFileSync(tool, `#!/bin/sh\necho start >> "${log}"\nsleep 0.1\necho end >> "${log}"\n[ "$(wc -c < in.png)" -gt 1 ] || exit 1\necho poster > thumb.webp\n`, { mode: 0o755 });
        const renderer = new FfmpegRenderer({ ffmpeg: tool, ffprobe: tool, captions: false, tmpDir: dir });
        const made = await Promise.allSettled([1, 1, 2, 2, 2, 2, 2].map((size) => renderer.posterFrame(new Uint8Array(size), "image/png", new AbortController().signal)));
        assert.deepEqual(made.map((result) => result.status), ["rejected", "rejected", ...Array(5).fill("fulfilled")]);
        let running = 0, most = 0;
        for (const line of readFileSync(log, "utf8").trim().split("\n")) most = Math.max(most, running += line === "start" ? 1 : -1);
        assert.equal(most, 2);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

// ── A real render (needs FFmpeg) ─────────────────────────────────────────────

const ffmpeg = ffmpegRendererFromEnv(process.env);

test("a generated clip passes a moderation model that reads images but not video", { skip: !ffmpeg && "FFmpeg is not installed" }, async () => {
    type Part = { type: string; image_url?: { url: string } };
    const asked: Part[][] = [];
    const judge: ChatProvider = {
        provider: "openrouter", mode: "live",
        async complete(request) {
            const parts = request.messages.at(-1)!.content as Part[];
            asked.push(parts);
            if (parts.some((part) => part.type === "video_url")) throw new GatewayError("INVALID_INPUT", "No endpoints found that support input video", { status: 404 });
            return { id: "gen-1", object: "chat.completion", model: request.model, choices: [{ index: 0, message: { role: "assistant", content: "ALLOW" }, finish_reason: "stop" }] };
        },
        async *stream() { throw new Error("not used"); },
    };
    const s = setup({
        config: { signupCredits: 500 }, renderer: ffmpeg!.renderer,
        moderator: { ...createChatModerator({ provider: judge, model: "deepseek/deepseek-v4.1-flash-1017", log: quietLog }), checkPrompt: async () => ({ allowed: true }) },
        adapters: (now) => ({ minimax: createMockAdapter({ provider: "minimax", kinds: ["video"], delayMs: 0, now }) }),
    });
    const started = await job(await s.post("/v1/generations", { kind: "video", modelId: "minimax-h3", prompt: "slow push in", durationSec: 6, resolution: "768p" }));
    await s.advance();
    await s.advance(1000);
    assert.equal((await getJob(s, started.id)).status, "succeeded");
    assert.equal(asked.length, 1);
    const [parts] = asked;
    assert.deepEqual(parts!.map((part) => part.type), ["text", "image_url", "image_url"], "two stills of the mock's 2-second clip, no video");
    assert.match(parts![1]!.image_url!.url, /^data:image\/jpeg;base64,/);
});

test("FFmpeg measures generated videos: the mock's 2-second clip is stored as 2 s, whatever was asked", { skip: !ffmpeg && "FFmpeg is not installed" }, async () => {
    const s = setup({ config: { signupCredits: 500 }, renderer: ffmpeg!.renderer, adapters: (now) => ({ minimax: createMockAdapter({ provider: "minimax", kinds: ["video"], delayMs: 0, now }) }) });
    const started = await job(await s.post("/v1/generations", { kind: "video", modelId: "minimax-h3", prompt: "slow push in", durationSec: 10, resolution: "768p" }));
    await s.advance();
    await s.advance(1000);
    const [clip] = (await getJob(s, started.id)).results;
    assert.ok(clip && Math.abs(clip.durationSec! - 2) < 0.05, `got ${clip?.durationSec}`);
    assert.equal(await ffmpeg!.renderer.measure(new Uint8Array([1, 2, 3]), "video/mp4", new AbortController().signal).catch(() => "unreadable"), "unreadable");
});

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

test("FFmpeg holds stills with a zoom, lays voice lines over them and joins them with a clip", { skip: !ffmpeg && "FFmpeg is not installed" }, async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "fantasmai-render-test-"));
    try {
        const make = (file: string, args: string[]) => {
            const result = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args, path.join(dir, file)]);
            assert.equal(result.status, 0, result.stderr?.toString());
            return new Uint8Array(readFileSync(path.join(dir, file)));
        };
        const files = {
            wide: make("wide.png", ["-f", "lavfi", "-i", "testsrc2=size=680x384", "-frames:v", "1"]),
            square: make("square.jpg", ["-f", "lavfi", "-i", "testsrc2=size=400x400", "-frames:v", "1"]),
            line: make("line.wav", ["-f", "lavfi", "-i", "sine=frequency=330:duration=1.2"]),
            clip: make("clip.mp4", ["-f", "lavfi", "-i", "testsrc2=size=480x270:rate=25:duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p"]),
        };
        const asset = (id: keyof typeof files, kind: AssetKind, contentType: string): AssetRow => ({
            id, userId: "u", kind, contentType, storageKey: id, bytes: files[id].length, source: "generated", parentAssetIds: [], createdAt: "",
        });
        const assets = new Map([asset("wide", "image", "image/png"), asset("square", "image", "image/jpeg"), asset("line", "audio", "audio/wav"), asset("clip", "video", "video/mp4")]
            .map((row) => [row.id, row]));
        const request = renderRequestSchema.parse({
            kind: "render",
            aspectRatio: "16:9",
            clips: [
                { assetId: "wide", durationSec: 2, voiceAssetId: "line" },
                { assetId: "clip", voiceAssetId: "line" },
                { assetId: "square", durationSec: 1.5, motion: "none" },
            ],
            captions: ffmpeg!.renderer.captions ? [{ text: "A voice line", startSec: 0, endSec: 2 }] : [],
        });
        const video = await ffmpeg!.renderer.render({ request, assets, read: async (row) => files[row.id as keyof typeof files] }, new AbortController().signal);
        assert.deepEqual([video.width, video.height], [1280, 720]);
        assert.ok(Math.abs(video.durationSec - 4.5) < 0.15, `2 + 1 + 1.5 s, got ${video.durationSec}`);
        const out = path.join(dir, "out.mp4");
        writeFileSync(out, video.bytes);
        const probe = await ffmpeg!.renderer.probe(out, dir, new AbortController().signal);
        assert.deepEqual([probe.hasVideo, probe.hasAudio], [true, true]);
        // The voice line is heard over the first still, and the last still is silent.
        const loudness = (from: number, to: number) => {
            const result = spawnSync("ffmpeg", ["-hide_banner", "-ss", String(from), "-t", String(to - from), "-i", out, "-af", "volumedetect", "-f", "null", "-"]);
            return Number(/max_volume: (-?[\d.]+|-inf) dB/.exec(result.stderr.toString())?.[1] ?? -Infinity);
        };
        assert.ok(loudness(0.2, 1) > -30, "the line plays over the first still");
        assert.ok(!(loudness(3.2, 4.3) > -60), "the last still is silent");
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("FFmpeg dissolves clips into each other, ducks the music under a voice line, levels the mix, reads a clip's last frame and takes moderation stills", { skip: !ffmpeg && "FFmpeg is not installed" }, async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "fantasmai-render-test-"));
    try {
        const make = (file: string, args: string[]) => {
            const result = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args, path.join(dir, file)]);
            assert.equal(result.status, 0, result.stderr?.toString());
            return new Uint8Array(readFileSync(path.join(dir, file)));
        };
        const files = {
            red: make("red.mp4", ["-f", "lavfi", "-i", "color=c=red:size=320x180:rate=30:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p"]),
            blue: make("blue.mp4", ["-f", "lavfi", "-i", "color=c=blue:size=320x180:rate=30:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p"]),
            still: make("still.png", ["-f", "lavfi", "-i", "color=c=green:size=320x180", "-frames:v", "1"]),
            line: make("line.wav", ["-f", "lavfi", "-i", "sine=frequency=440:duration=1.5"]),
            music: make("music.wav", ["-f", "lavfi", "-i", "sine=frequency=220:duration=6"]),
        };
        const asset = (id: keyof typeof files, kind: AssetKind, contentType: string): AssetRow => ({
            id, userId: "u", kind, contentType, storageKey: id, bytes: files[id].length, source: "generated", parentAssetIds: [], createdAt: "",
        });
        const assets = new Map([asset("red", "video", "video/mp4"), asset("blue", "video", "video/mp4"), asset("still", "image", "image/png"),
            asset("line", "audio", "audio/wav"), asset("music", "audio", "audio/wav")].map((row) => [row.id, row]));
        const request = renderRequestSchema.parse({
            kind: "render",
            aspectRatio: "16:9",
            clips: [
                { assetId: "red", voiceAssetId: "line" },
                { assetId: "blue", crossfade: true },
                { assetId: "still", durationSec: 2, crossfade: true },
                { assetId: "red" },
            ],
            music: { assetId: "music", volume: 0.5, duck: true },
        });
        const video = await ffmpeg!.renderer.render({ request, assets, read: async (row) => files[row.id as keyof typeof files] }, new AbortController().signal);
        assert.ok(Math.abs(video.durationSec - 7) < 0.15, `2 + 2 + 2 + 2 s less two 0.5 s crossfades, got ${video.durationSec}`);
        const out = path.join(dir, "out.mp4");
        writeFileSync(out, video.bytes);
        // Halfway through the first dissolve the picture is a mix of red and blue.
        const pixel = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-ss", "1.75", "-i", out, "-frames:v", "1", "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).stdout;
        assert.ok(pixel[0]! > 40 && pixel[2]! > 40, `red and blue at once, got rgb(${[...pixel].join(", ")})`);
        // The whole mix is levelled to about -16 LUFS.
        const report = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", out, "-af", "loudnorm=print_format=json", "-f", "null", "-"]).stderr.toString();
        const measured = parseLoudness(report)!;
        assert.ok(Math.abs(measured.integrated + 16) < 1.5, `about -16 LUFS, got ${measured.integrated}`);
        // The music is quieter under the voice line than after it.
        const level = (from: number, to: number) => {
            const result = spawnSync("ffmpeg", ["-hide_banner", "-ss", String(from), "-t", String(to - from), "-i", path.join(dir, "music-only.wav"), "-af", "volumedetect", "-f", "null", "-"]);
            return Number(/mean_volume: (-?[\d.]+) dB/.exec(result.stderr.toString())?.[1]);
        };
        // Isolate the 220 Hz music from the 440 Hz voice line with a low-pass filter.
        assert.equal(spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", out, "-vn", "-af", "lowpass=f=300,lowpass=f=300,lowpass=f=300", path.join(dir, "music-only.wav")]).status, 0);
        assert.ok(level(0.5, 1.4) < level(3, 4.5) - 3, `ducked under the line: ${level(0.5, 1.4)} dB vs ${level(3, 4.5)} dB`);

        // The stills a render is moderated on: red at 0.5 s, blue at 2.5 s, none past the end; scaled to fit 768 px.
        const stills = await ffmpeg!.renderer.sampleFrames(video.bytes, "video/mp4", [0.5, 2.5, 30], new AbortController().signal);
        assert.equal(stills.length, 2);
        assert.deepEqual(imageDimensions(stills[0]!), { width: 768, height: 432 });
        const rgb = (still: Uint8Array) => {
            writeFileSync(path.join(dir, "still.jpg"), still);
            return spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", path.join(dir, "still.jpg"), "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).stdout;
        };
        const [first, second] = [rgb(stills[0]!), rgb(stills[1]!)];
        assert.ok(first[0]! > 200 && first[2]! < 60, `red first, got rgb(${[...first].join(", ")})`);
        assert.ok(second[2]! > 200 && second[0]! < 60, `then blue, got rgb(${[...second].join(", ")})`);

        const frame = await ffmpeg!.renderer.lastFrame(files.blue, "video/mp4", new AbortController().signal);
        assert.deepEqual([frame?.width, frame?.height], [320, 180]);
        writeFileSync(path.join(dir, "last.jpg"), frame!.bytes);
        const color = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", path.join(dir, "last.jpg"), "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).stdout;
        assert.ok(color[2]! > 200 && color[0]! < 60, `the blue clip's last frame, got rgb(${[...color].join(", ")})`);
        assert.equal(await ffmpeg!.renderer.lastFrame(new Uint8Array([1, 2, 3]), "video/mp4", new AbortController().signal), null, "unreadable: no frame");
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("FFmpeg turns a quiet video up although it has a bang, and turns only the bang down", { skip: !ffmpeg && "FFmpeg is not installed" }, async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "fantasmai-render-test-"));
    try {
        const make = (file: string, source: string, args: string[] = []) => {
            const result = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", source, ...args, path.join(dir, file)]);
            assert.equal(result.status, 0, result.stderr?.toString());
            return new Uint8Array(readFileSync(path.join(dir, file)));
        };
        const files: Record<string, Uint8Array> = {
            still: make("still.png", "color=c=blue:size=320x180", ["-frames:v", "1"]),
            line: make("line.wav", "aevalsrc='0.06*sin(2*PI*440*t)+0.85*between(t,2,2.02)*sin(2*PI*900*t)':s=48000:d=4"),
        };
        const assets = new Map(Object.keys(files).map((id): [string, AssetRow] => [id, {
            id, userId: "u", kind: id === "line" ? "audio" : "image", contentType: id === "line" ? "audio/wav" : "image/png", storageKey: id, bytes: files[id]!.length, source: "upload", parentAssetIds: [], createdAt: "",
        }]));
        const request = renderRequestSchema.parse({ kind: "render", aspectRatio: "16:9", clips: [{ assetId: "still", durationSec: 4, voiceAssetId: "line" }] });
        const video = await ffmpeg!.renderer.render({ request, assets, read: async (row) => files[row.id]! }, new AbortController().signal);
        const out = path.join(dir, "out.mp4");
        writeFileSync(out, video.bytes);
        const measured = parseLoudness(spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", out, "-af", "loudnorm=print_format=json", "-f", "null", "-"]).stderr.toString())!;
        assert.ok(Math.abs(measured.integrated + 16) < 1.5, `about -16 LUFS, got ${measured.integrated}`);
        // AAC may add a little to a peak.
        assert.ok(measured.truePeak < -0.5, `the bang stays within the limit, got ${measured.truePeak} dBTP`);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("FFmpeg puts the logo at the top left for the whole video, and leaves out one it can't read", { skip: !ffmpeg && "FFmpeg is not installed" }, async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "fantasmai-render-test-"));
    try {
        const make = (file: string, args: string[]) => {
            const result = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args, path.join(dir, file)]);
            assert.equal(result.status, 0, result.stderr?.toString());
            return new Uint8Array(readFileSync(path.join(dir, file)));
        };
        const files: Record<string, Uint8Array> = {
            still: make("still.png", ["-f", "lavfi", "-i", "color=c=blue:size=720x1280", "-frames:v", "1"]),
            logo: make("logo.png", ["-f", "lavfi", "-i", "color=c=red:size=300x100", "-frames:v", "1"]),
            music: make("music.wav", ["-f", "lavfi", "-i", "sine=frequency=330:duration=2"]), broken: new Uint8Array(200),
        };
        const assets = new Map(Object.keys(files).map((id): [string, AssetRow] => [id, {
            id, userId: "u", kind: id === "music" ? "audio" : "image", contentType: id === "music" ? "audio/wav" : "image/png", storageKey: id, bytes: files[id]!.length, source: "upload", parentAssetIds: [], createdAt: "",
        }]));
        const render = async (logoAssetId: string) => {
            const request = renderRequestSchema.parse({ kind: "render", aspectRatio: "9:16", clips: [{ assetId: "still", durationSec: 2 }], music: { assetId: "music", volume: 0.2 }, logoAssetId });
            const video = await ffmpeg!.renderer.render({ request, assets, read: async (row) => files[row.id]! }, new AbortController().signal);
            const out = path.join(dir, `${logoAssetId}.mp4`);
            writeFileSync(out, video.bytes);
            const { logo } = brandMark({ width: video.width, height: video.height }, true);
            /** How red a pixel is, at a time. */
            return (x: number, y: number, at: number) => {
                const { stdout } = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-ss", String(at), "-i", out, "-frames:v", "1", "-vf", `crop=2:2:${logo.x + x}:${logo.y + y}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
                return stdout[0]!;
            };
        };
        const red = await render("logo");
        for (const at of [0.1, 1.8]) assert.ok(red(20, 20, at) > 180, `the logo is there at ${at} s`);
        assert.ok(red(400, 20, 1) < 80, "and only there");
        assert.ok((await render("broken"))(20, 20, 1) < 80);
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

test("FFmpeg doesn't decode a small file that holds an enormous picture", { skip: !ffmpeg && "FFmpeg is not installed" }, async () => {
    const chunk = (type: string, data: Buffer) => {
        const body = Buffer.concat([Buffer.from(type), data]);
        const out = Buffer.alloc(body.length + 8);
        out.writeUInt32BE(data.length);
        body.copy(out, 4);
        out.writeUInt32BE(crc32(body), body.length + 4);
        return out;
    };
    const size = 9000, header = Buffer.alloc(13);
    header.writeUInt32BE(size, 0);
    header.writeUInt32BE(size, 4);
    header[8] = 1; // One bit a pixel, gray.
    const bytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.alloc(size * (size / 8 + 1)))), chunk("IEND", Buffer.alloc(0))]);
    assert.ok(bytes.length < 50_000, `${bytes.length} bytes`);
    const assets = new Map([["still", { id: "still", userId: "u", kind: "image", contentType: "image/png", storageKey: "still", bytes: bytes.length, source: "upload", parentAssetIds: [], createdAt: "" } satisfies AssetRow]]);
    const request = renderRequestSchema.parse({ kind: "render", clips: [{ assetId: "still", durationSec: 1 }] });
    await assert.rejects(ffmpeg!.renderer.render({ request, assets, read: async () => new Uint8Array(bytes) }, new AbortController().signal),
        (error: unknown) => error instanceof RenderError && !error.retryable && /too large/.test(error.message));
});

test("FFmpeg refuses an input it would have to fetch from the network", { skip: !ffmpeg && "FFmpeg is not installed" }, async () => {
    const hits: string[] = [];
    const server = http.createServer((req, res) => { hits.push(req.url ?? ""); res.writeHead(404).end(); });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
        const { port } = server.address() as AddressInfo;
        const args = safeInputs(["-hide_banner", "-nostdin", "-loglevel", "error", "-i", `http://127.0.0.1:${port}/clip.mp4`, "-f", "null", "-"]);
        const result = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
            const child = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
            let stderr = "";
            child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
            child.on("close", (code) => resolve({ code, stderr }));
        });
        assert.notEqual(result.code, 0);
        assert.match(result.stderr, /not on whitelist/);
        assert.deepEqual(hits, [], "no request reached the server");
    } finally {
        server.close();
    }
});

test("browser renders hold credits, settle on finish, release on cancel/expiry, stay idempotent, and record usage", async () => {
    // Runs without FFmpeg on the API server, and requires a user session (API keys are forbidden).
    const s = setup({ config: { admins: ["dev:boss01"] } });
    const start = async (body: Record<string, unknown>, { key, user = "alice01" }: { key?: string; user?: string } = {}) =>
        s.call("/v1/renders/browser", {
            method: "POST",
            user,
            body: JSON.stringify(body),
            headers: key ? { "Idempotency-Key": key } : undefined,
        });

    // 1. Hold + finish charges renderCredits(durationSec) and records a browser render job for admin usage.
    const startedRes = await start({ durationSec: 25, resolution: "1080p", title: "Fox Story", target: "render" }, { key: "br-key-1" });
    assert.equal(startedRes.status, 201);
    const started = browserRenderStartResponseSchema.parse(await startedRes.json()).render;
    assert.equal(started.credits, 3, "25s -> 3 credits");
    assert.deepEqual(await credits(s), { balance: 100, held: 3, available: 97 });

    // Retrying with the same Idempotency-Key while open returns 200 and the same hold; mismatched payload gets 409.
    const retryOpen = await start({ durationSec: 25, resolution: "1080p", title: "Fox Story", target: "render" }, { key: "br-key-1" });
    assert.equal(retryOpen.status, 200);
    assert.equal(browserRenderStartResponseSchema.parse(await retryOpen.json()).render.id, started.id);
    assert.equal((await error(await start({ durationSec: 35, resolution: "1080p", title: "Fox Story", target: "render" }, { key: "br-key-1" }))).code, "IDEMPOTENCY_KEY_REUSED");

    const finishRes = await s.post(`/v1/renders/browser/${started.id}/finish`, { durationSec: 25 });
    assert.equal(finishRes.status, 200);
    assert.deepEqual(browserRenderSettleResponseSchema.parse(await finishRes.json()).render, {
        id: started.id, status: "succeeded", chargedCredits: 3,
    });
    assert.deepEqual(await credits(s), { balance: 97, held: 0, available: 97 });

    // Retrying /finish or calling start again with the settled Idempotency-Key never double-charges.
    const finishAgain = await s.post(`/v1/renders/browser/${started.id}/finish`, {});
    assert.equal(finishAgain.status, 200);
    assert.deepEqual(await credits(s), { balance: 97, held: 0, available: 97 });
    const retrySettled = await start({ durationSec: 25, resolution: "1080p", title: "Fox Story", target: "render" }, { key: "br-key-1" });
    assert.equal(retrySettled.status, 200);
    assert.equal(browserRenderStartResponseSchema.parse(await retrySettled.json()).render.id, started.id);
    assert.equal((await error(await start({ durationSec: 15, resolution: "720p", title: "Other" }, { key: "br-key-1" }))).code, "IDEMPOTENCY_KEY_REUSED");

    // 2. Cancel releases the hold without charging.
    const toCancelRes = await start({ durationSec: 12, resolution: "720p", title: "Animatic", target: "animatic" }, { key: "br-key-2" });
    assert.equal(toCancelRes.status, 201);
    const toCancel = browserRenderStartResponseSchema.parse(await toCancelRes.json()).render;
    assert.equal(toCancel.credits, 2);
    assert.deepEqual(await credits(s), { balance: 97, held: 2, available: 95 });
    const cancelRes = await s.post(`/v1/renders/browser/${toCancel.id}/cancel`, {});
    assert.equal(cancelRes.status, 200);
    assert.deepEqual(browserRenderSettleResponseSchema.parse(await cancelRes.json()).render, {
        id: toCancel.id, status: "canceled", chargedCredits: 0,
    });
    assert.deepEqual(await credits(s), { balance: 97, held: 0, available: 97 });

    // 3. A hold left open past 2 hours drops out of held credits and cannot be finished/charged late.
    const toExpireRes = await start({ durationSec: 40, resolution: "720p", title: "Abandoned" });
    assert.equal(toExpireRes.status, 201);
    const toExpire = browserRenderStartResponseSchema.parse(await toExpireRes.json()).render;
    assert.deepEqual(await credits(s), { balance: 97, held: 4, available: 93 });
    await s.advance(BROWSER_RENDER_HOLD_TTL_MS + 1);
    assert.deepEqual(await credits(s), { balance: 97, held: 0, available: 97 });
    assert.equal((await s.post(`/v1/renders/browser/${toExpire.id}/finish`, {})).status, 404);
    assert.deepEqual(await credits(s), { balance: 97, held: 0, available: 97 });

    // 4. Insufficient credits refuses with 402; API keys get 403 FORBIDDEN.
    const poor = await s.call("/v1/me", { user: "charlie" });
    assert.equal(poor.status, 200);
    for (let i = 0; i < 3; i++) await start({ durationSec: 300 }, { user: "charlie" });
    // Charlie now has 10 credits left (100 - 90). A 110s render needs 11 credits -> refused.
    assert.equal((await error(await start({ durationSec: 110 }, { user: "charlie" }))).code, "INSUFFICIENT_CREDITS");

    const { secret } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "Agent" })).json());
    const keyRes = await s.app.request("/v1/renders/browser", {
        method: "POST",
        body: JSON.stringify({ durationSec: 10 }),
        headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    });
    assert.equal(keyRes.status, 403);

    // 5. Admin usage, jobs list, and overview include browser renders under provider "browser" and keep creditsSpent aligned.
    const usage = await (await s.call("/v1/admin/usage?groupBy=provider", { user: "boss01" })).json() as AdminUsage;
    const browserUsage = usage.rows.find((row) => row.key === BROWSER_RENDER_PROVIDER);
    assert.deepEqual(browserUsage && [browserUsage.requests, browserUsage.succeeded, browserUsage.outputs, browserUsage.credits, browserUsage.kinds],
        [2, 1, 1, 3, ["render"]]);
    const jobsPage = await (await s.call(`/v1/admin/jobs?provider=${BROWSER_RENDER_PROVIDER}`, { user: "boss01" })).json() as AdminPage<AdminJob>;
    assert.equal(jobsPage.items.length, 2);
    assert.equal(jobsPage.items[1]?.modelId, RENDER_MODEL_ID);
    const overview = await (await s.call("/v1/admin/overview?days=7&tz=UTC", { user: "boss01" })).json() as AdminOverview;
    assert.equal(overview.jobs.credits, 3);
    assert.equal(overview.days.reduce((sum, day) => sum + day.creditsSpent, 0), overview.jobs.credits + overview.text.credits);
});

/** Bytes that start like an MP4 (a size, then "ftyp"); the fake renderer below reads the rest. */
function mp4Bytes(size = 64): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(size).fill(7);
    bytes.set([0, 0, 0, 24], 0);
    bytes.set(new TextEncoder().encode("ftypisom"), 4);
    return bytes;
}

/** A renderer that "reads" uploads as a video of `durationSec`, with a still per moderation time. */
function inspectingRenderer(durationSec = 20): Renderer & { inspected: number[] } {
    const inspected: number[] = [];
    return {
        ...fakeRenderer(),
        inspected,
        async inspectVideoFile(file, times) {
            inspected.push(readFileSync(file).length);
            return {
                probe: { durationSec, hasVideo: true, hasAudio: true, width: 720, height: 1280 },
                frames: times(durationSec).map(() => new Uint8Array([0xff, 0xd8, 0xff])),
                poster: new Uint8Array([1, 2, 3]),
            };
        },
    };
}

test("a phone's render: the hold names its story and files, and its video uploads to the Library once, checked like a server render", async () => {
    const renderer = inspectingRenderer(20);
    const checked: Uint8Array[][] = [];
    let block = false;
    const moderator = {
        checkPrompt: async () => ({ allowed: true }),
        async checkFrames(_userId: string, frames: Uint8Array[]) {
            checked.push(frames);
            if (block) throw new ApiError("MODERATION_BLOCKED");
        },
    };
    const s = setup({ renderer, moderator, config: { assetQuotaBytes: 1000, paidAssetQuotaBytes: 1000 } });
    const clip = await addAsset(s, "video", { durationSec: 10 });
    const music = await addAsset(s, "audio");
    const story = storyResponseSchema.parse(await (await s.post("/v1/stories", { idea: "A fox crosses the snow" })).json()).story;
    const start = async (body: Record<string, unknown>, user?: string) => s.call("/v1/renders/browser", { method: "POST", user, body: JSON.stringify(body) });
    const upload = (id: string, bytes: Uint8Array<ArrayBuffer>, user?: string) => s.call(`/v1/renders/browser/${id}/file`, {
        method: "PUT", user, body: bytes, headers: { "Content-Type": "video/mp4", "Content-Length": String(bytes.length) },
    });
    const finished = async (body: Record<string, unknown>) => {
        const render = browserRenderStartResponseSchema.parse(await (await start(body)).json()).render;
        assert.equal((await s.post(`/v1/renders/browser/${render.id}/finish`, {})).status, 200);
        return render.id;
    };

    // The story and files a hold names must be the user's.
    assert.equal((await error(await start({ durationSec: 20, storyId: "st_nobody" }))).code, "NOT_FOUND");
    const bobs = await addAsset(s, "video", { user: "bobby01" });
    assert.deepEqual((await error(await start({ durationSec: 20, parentAssetIds: [clip.id, bobs.id] }))).fields, { parentAssetIds: ["not_found"] });

    // Until it is finished there is nothing to upload; a canceled render has nothing either.
    const open = browserRenderStartResponseSchema.parse(await (await start({ durationSec: 20 })).json()).render;
    assert.equal((await upload(open.id, mp4Bytes())).status, 404);
    await s.post(`/v1/renders/browser/${open.id}/cancel`, {});
    assert.deepEqual((await error(await upload(open.id, mp4Bytes()))).fields, { render: ["not_finished"] });

    // A finished story render keeps its lineage, and its upload is a generated video and the story's take.
    const id = await finished({ durationSec: 20, title: "Fox", target: "render", client: "phone", storyId: story.id, parentAssetIds: [clip.id, music.id, clip.id] });
    assert.deepEqual((await s.services.store.getJob(id))?.parentAssetIds, [clip.id, music.id, clip.id]);
    assert.equal((await error(await upload(id, mp4Bytes(), "bobby01"))).code, "NOT_FOUND", "another user's render");
    assert.deepEqual((await error(await upload(id, new Uint8Array(64).fill(1)))).fields, { file: ["unsupported_type"] });
    const first = await upload(id, mp4Bytes(300));
    assert.equal(first.status, 201, await first.clone().text());
    const asset = assetResponseSchema.parse(await first.json()).asset;
    assert.equal(asset.kind, "video");
    assert.equal(asset.modelId, RENDER_MODEL_ID);
    assert.equal(asset.durationSec, 20);
    assert.equal(asset.bytes, 300);
    assert.deepEqual(asset.parentAssetIds, [clip.id, music.id]);
    assert.ok(asset.thumbnailUrl, "the poster is its preview");
    assert.deepEqual(renderer.inspected, [300]);
    assert.equal(checked[0]?.length, 4, "moderated on its stills, one per 5 s");
    const library = assetListSchema.parse(await (await s.call("/v1/assets")).json());
    assert.ok(library.assets.some((item) => item.id === asset.id));
    const read = storyResponseSchema.parse(await (await s.call(`/v1/stories/${story.id}`)).json()).story;
    assert.equal(read.render?.assetId, asset.id);
    assert.equal(read.render?.status, "succeeded");

    // Uploading again answers the same file, without reading or storing it again.
    const again = await upload(id, mp4Bytes(300));
    assert.equal(again.status, 200);
    assert.equal(assetResponseSchema.parse(await again.json()).asset.id, asset.id);
    assert.deepEqual(renderer.inspected, [300]);

    // Longer than what was paid for, moderated, or past the quota: refused, and nothing is kept.
    const short = await finished({ durationSec: 10 });
    assert.deepEqual((await error(await upload(short, mp4Bytes()))).fields, { file: ["too_long"] });
    const flagged = await finished({ durationSec: 20 });
    block = true;
    assert.equal((await error(await upload(flagged, mp4Bytes()))).code, "MODERATION_BLOCKED");
    block = false;
    const big = await finished({ durationSec: 20 });
    assert.equal((await error(await upload(big, mp4Bytes(900)))).code, "STORAGE_QUOTA_EXCEEDED");
    const after = assetListSchema.parse(await (await s.call("/v1/assets")).json());
    assert.equal(after.assets.filter((item) => item.modelId === RENDER_MODEL_ID).length, 1);

    // API keys can't upload: the route is the user's own session only.
    const { secret } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "Agent" })).json());
    const keyRes = await s.app.request(`/v1/renders/browser/${big}/file`, { method: "PUT", body: mp4Bytes(), headers: { Authorization: `Bearer ${secret}` } });
    assert.equal(keyRes.status, 403);
});

test("a video made elsewhere uploads, is checked closely, and plays in a story's shot", async () => {
    const renderer = inspectingRenderer(8);
    const checked: number[] = [], opened: string[] = [];
    let block = false;
    const s = setup({
        renderer, config: { assetQuotaBytes: 2000, paidAssetQuotaBytes: 2000 },
        openRemote: async (url) => { opened.push(url); return new Blob([url.endsWith("big.mp4") ? mp4Bytes(1900) : mp4Bytes(200)]).stream(); },
        moderator: { checkPrompt: async () => ({ allowed: true }), async checkFrames(_user: string, frames: Uint8Array[]) { checked.push(frames.length); if (block) throw new ApiError("MODERATION_BLOCKED"); } },
    });
    const { secret } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "Agent" })).json());
    const send = (bytes: Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}) => s.app.request("/v1/assets/video", {
        method: "POST", body: bytes, headers: { Authorization: `Bearer ${secret}`, "Content-Type": "video/mp4", "Content-Length": String(bytes.length), ...headers },
    });
    const link = (body: unknown) => s.app.request("/v1/assets/video", { method: "POST", body: JSON.stringify(body), headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" } });

    const sent = await send(mp4Bytes(300), { "X-File-Name": encodeURIComponent("Títle 标题") });
    assert.equal(sent.status, 201, await sent.clone().text());
    const clip = assetResponseSchema.parse(await sent.json()).asset;
    assert.deepEqual([clip.kind, clip.source, clip.prompt, clip.durationSec, clip.agentMade, clip.modelId], ["video", "upload", "Títle 标题", 8, true, undefined]);
    assert.deepEqual(checked, [8], "one still a second, like a generated clip");
    const agentMade = assetListSchema.parse(await (await s.call("/v1/assets?agentMade=true")).json()).assets;
    assert.deepEqual(agentMade.map((asset) => asset.id), [clip.id], "the web app copies it to the Library");

    const linked = assetResponseSchema.parse(await (await link({ url: "https://example.com/a.mp4", name: "Chart" })).json()).asset;
    assert.deepEqual([linked.prompt, opened], ["Chart", ["https://example.com/a.mp4"]]);

    // Not an MP4, too long, unsafe, or no room: refused, and nothing is kept.
    assert.deepEqual((await error(await send(new Uint8Array(64).fill(1)))).fields, { file: ["unsupported_type"] });
    assert.equal((await error(await link({ url: "https://example.com/big.mp4" }))).code, "STORAGE_QUOTA_EXCEEDED", "a link's size is only known once it arrives");
    block = true;
    assert.equal((await error(await send(mp4Bytes()))).code, "MODERATION_BLOCKED");
    block = false;
    const long = setup({ renderer: inspectingRenderer(400) });
    assert.deepEqual((await error(await long.call("/v1/assets/video", { method: "POST", body: mp4Bytes(), headers: { "Content-Type": "video/mp4" } }))).fields, { file: ["too_long"] });
    assert.equal(assetListSchema.parse(await (await s.call("/v1/assets")).json()).assets.length, 2);

    // In a story: no keyframe, no version, part of it, and the render plays exactly that.
    let story = storyResponseSchema.parse(await (await s.post("/v1/stories", { idea: "How fast is light" })).json()).story;
    const shot = { description: "A chart of speeds", camera: "still", durationSec: 5, characterIds: [], transition: "cut" };
    const saved = await s.call(`/v1/stories/${story.id}/script`, { method: "PUT", body: JSON.stringify({ version: story.version, logline: "", scenes: [{ title: "One", summary: "x", shots: [shot, shot] }] }) });
    assert.equal(saved.status, 200, await saved.clone().text());
    story = storyResponseSchema.parse(await saved.json()).story;
    const [first] = story.scenes[0]!.shots;
    const use = (body: unknown, shotId = first!.id) => s.app.request(`/v1/stories/${story.id}/shots/${shotId}/clip`, { method: "PUT", body: JSON.stringify(body), headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" } });
    const used = await use({ assetId: clip.id, startSec: 1, endSec: 4 });
    assert.equal(used.status, 200, await used.clone().text());
    story = storyResponseSchema.parse(await used.json()).story;
    const playing = story.scenes[0]!.shots[0]!;
    assert.deepEqual([playing.clipAssetId, playing.clipSec, playing.clipTrim, playing.keyframeAssetId], [clip.id, 8, { startSec: 1, endSec: 4 }, undefined]);
    assert.deepEqual([shotNeedsKeyframe(playing), shotNeedsKeyframe(story.scenes[0]!.shots[1]!)], [false, true], "no paid keyframe for a shot that has its video");
    const plan = storyRenderPlan(story)!;
    assert.deepEqual([plan.durationSec, plan.clips, plan.skipped, plan.request.clips], [3, 1, 1, [{ assetId: clip.id, startSec: 1, endSec: 4 }]]);
    assert.equal(animaticPlan(story), null, "a preview is made of stills");
    const whole = storyResponseSchema.parse(await (await use({ assetId: linked.id })).json()).story.scenes[0]!.shots[0]!;
    assert.deepEqual([whole.clipAssetId, whole.clipTrim], [linked.id, undefined], "another video plays whole");
    const image = await addAsset(s, "image");
    assert.equal((await use({ assetId: image.id })).status, 422);
    assert.equal((await use({ assetId: clip.id }, "sh_nope")).status, 404);
    const bobs = await addAsset(s, "video", { user: "bobby01" });
    assert.equal((await use({ assetId: bobs.id })).status, 422, "another user's video");
});

test("without FFmpeg, a phone's render can't be uploaded: it couldn't be checked", async () => {
    const s = setup({ renderer: fakeRenderer() });
    const render = browserRenderStartResponseSchema.parse(await (await s.post("/v1/renders/browser", { durationSec: 12 })).json()).render;
    await s.post(`/v1/renders/browser/${render.id}/finish`, {});
    const res = await s.call(`/v1/renders/browser/${render.id}/file`, { method: "PUT", body: mp4Bytes(), headers: { "Content-Type": "video/mp4" } });
    assert.equal((await error(res)).code, "MODEL_UNAVAILABLE");
});

test("FFmpeg reads an uploaded video from disk: its length, size, moderation stills and poster", { skip: !ffmpeg && "FFmpeg is not installed" }, async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "fantasmai-inspect-test-"));
    try {
        const file = path.join(dir, "upload.mp4");
        const made = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=red:size=360x640:rate=30:duration=12",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=12", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", file]);
        assert.equal(made.status, 0, made.stderr?.toString());
        const inspection = await ffmpeg!.renderer.inspectVideoFile(file, moderationFrameTimes, AbortSignal.timeout(30_000));
        assert.ok(inspection);
        assert.equal(Math.round(inspection.probe.durationSec), 12);
        assert.deepEqual([inspection.probe.width, inspection.probe.height, inspection.probe.hasAudio], [360, 640, true]);
        assert.equal(inspection.frames.length, 3);
        assert.deepEqual([...inspection.frames[0].subarray(0, 2)], [0xff, 0xd8], "JPEG stills");
        // Homebrew's FFmpeg has no WebP encoder: then there's no poster, as there's no preview for other files either.
        const webp = spawnSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf8" }).stdout.includes("libwebp");
        assert.equal(inspection.poster && new TextDecoder().decode(inspection.poster.subarray(8, 12)), webp ? "WEBP" : null);
        writeFileSync(path.join(dir, "text.mp4"), "not a video");
        assert.equal(await ffmpeg!.renderer.inspectVideoFile(path.join(dir, "text.mp4"), moderationFrameTimes, AbortSignal.timeout(30_000)), null);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
