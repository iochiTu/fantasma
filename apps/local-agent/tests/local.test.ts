import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { AGENT_GUIDE_TOPICS, CAPTION_LOOKS, agentGuide, agentPrompts, type CaptionCue } from "@fantasmai/contracts";
import { speechLanguage, wordPlaces } from "@fantasmai/transcribe";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { mayRequest, devServerUrl } from "../src/capture";
import { Cloud } from "../src/cloud";
import { Handover, sequenceFiles } from "../src/code-clips";
import { servedFile } from "../src/content-server";
import { downloadFile } from "../src/download";
import { SearchUnavailable, categoryQueries, findFreeVideos, readCommons } from "../src/free-videos";
import { LocalJobs } from "../src/jobs";
import { clipCutaways, clipFraming, clipHookTitle, clipRequest, makeClipsSchema, planClips, secondsShown } from "../src/make-clips";
import { Library, safeName, type LocalMedia } from "../src/library";
import { findWebApp, mayOpenHere, openApp, openCommand, voiceAdvice, webAppAddress } from "../src/open-app";
import { localRenderSchema, planAttribution, planLocalRender, withStoryEnds, type LocalRenderInput } from "../src/plan";
import { createLocalServer } from "../src/server";
import { sniffMedia } from "../src/sniff";
import { fetchSpeechFiles } from "../src/speech";
import { parseSubtitles } from "../src/subtitles";
import { localTools } from "../src/tools";
import { readTranscript, saveTranscript } from "../src/transcripts";
import { png, wav } from "./fixtures";
import { z } from "zod";

async function library(t: TestContext) {
    const folder = await mkdtemp(join(tmpdir(), "fantasmai-local-unit-"));
    t.after(() => rm(folder, { recursive: true, force: true }));
    const opened = () => Library.open(join(folder, "home"), async (files) => new Map(files.map((file) => [file.id, file.contentType.startsWith("image/") ? { kind: "image", width: 8, height: 8, decodable: true } : { kind: "audio", durationSec: 2, decodable: true }])));
    return { folder, opened, library: await opened() };
}

const item = (id: string, kind: LocalMedia["kind"], more: Partial<LocalMedia> = {}): LocalMedia => ({ id, kind, name: `${id}.file`, path: `/x/${id}`, contentType: "", bytes: 1, modifiedMs: 0, usable: true, addedAt: "", ...more });
const plan = (input: Omit<LocalRenderInput, "hasAiMedia"> & { hasAiMedia?: boolean }, files: LocalMedia[], cues: Record<string, CaptionCue[]> = {}) =>
    planLocalRender(localRenderSchema.parse({ hasAiMedia: false, ...input }), new Map(files.map((file) => [file.id, file])), new Map(Object.entries(cues)));

/** The speech page's files; what it needs of them is tested in tests/browser. */
const speech = { headers: {}, files: {}, downloads: { "ort-wasm.wasm": { url: "https://example.com/runtime.wasm", bytes: 1, sha256: "" }, "vision.wasm": { url: "https://example.com/vision.wasm", bytes: 1, sha256: "" }, "audio.wasm": { url: "https://example.com/audio.wasm", bytes: 1, sha256: "" } } };

test("only media files are recognised, by their bytes", () => {
    const bytes = (text: string) => new Uint8Array(Buffer.from(text, "latin1"));
    assert.equal(sniffMedia(png(2, 2, [0, 0, 0]))?.kind, "image");
    assert.equal(sniffMedia(wav(0.1, 100))?.kind, "audio");
    assert.equal(sniffMedia(bytes("\0\0\0\x18ftypqt  "))?.extension, "mov");
    assert.equal(sniffMedia(bytes("\0\0\0\x18ftypisom"))?.extension, "mp4");
    assert.equal(sniffMedia(bytes("\x1a\x45\xdf\xa3....webm"))?.extension, "webm");
    assert.equal(sniffMedia(bytes("WEBVTT\n\n"))?.extension, "vtt");
    for (const other of ["<!doctype html>", "%PDF-1.7", "-----BEGIN PRIVATE KEY-----", "API_KEY=1", "\0\0\0\x18ftypheic", ""]) assert.equal(sniffMedia(bytes(other)), undefined, other);
});

test("captions keep pace with a voiceover, and a story moves over for a title card", () => {
    const talk = item("talk", "video", { durationSec: 6 }), line = item("line", "audio", { durationSec: 2.5 }), card = item("card", "image");
    const { request } = plan({ clips: [{ media: "talk", caption: "One two three", voice: "line" }, { media: "talk", caption: "No voice" }] }, [talk, line]);
    assert.deepEqual(request.captions.map((cue) => cue.spokenSec), [2.5, undefined]);

    const files = new Map([talk, card].map((file) => [file.id, file]));
    const moved = withStoryEnds(request, { intro: { media: "talk", startSec: 1, endSec: 3 }, outro: { media: "card" } }, files);
    assert.deepEqual(moved.clips.map((clip) => clip.assetId), ["talk", "talk", "talk", "card"]);
    assert.deepEqual(moved.captions.map((cue) => [cue.startSec, cue.endSec]), request.captions.map((cue) => [cue.startSec + 2, cue.endSec + 2]));
    assert.throws(() => withStoryEnds(request, { intro: { media: "talk", startSec: 9 } }, files), /6 s long/);
    assert.throws(() => withStoryEnds(request, { outro: { media: "line" } }, new Map([["line", line]])), /isn't a video or image/);
});

test("subtitles beside a video are pointed out, and a failed transcript says what to do", async (t) => {
    const { folder, library: lib } = await library(t);
    for (const name of ["talk.wav", "Other.wav"]) await writeFile(join(folder, name), wav(0.2, 100));
    for (const name of ["Talk.en.SRT", "talk.vtt", "talkative.srt"]) await writeFile(join(folder, name), "1\n00:00:00,000 --> 00:00:01,000\nHi\n");
    await writeFile(join(lib.home, "performance.json"), JSON.stringify({ choices: { captions: "fast", clips: "1080p", videos: "1080p" } }));
    const client = await connect(localTools({ library: lib, jobs: new LocalJobs(), page: "", speech, cloud: null }), null);
    const call = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args }) as unknown as { structuredContent: { next?: string; subtitlesBeside?: { media: string; path: string }[]; files: { id: string }[]; job: { status: string } } }).structuredContent;
    const talk = await call("add_local_files", { paths: [join(folder, "talk.wav")] }), place = await realpath(folder);
    assert.deepEqual(talk.subtitlesBeside?.map(({ media, path }) => [media, path.slice(place.length + 1)]), [[talk.files[0]!.id, "Talk.en.SRT"], [talk.files[0]!.id, "talk.vtt"]]);
    assert.match(talk.next!, /read_transcript/);
    assert.equal((await call("add_local_files", { paths: [join(folder, "Other.wav")] })).next, undefined);
    assert.equal((await call("add_local_files", { paths: [folder] })).subtitlesBeside, undefined, "they were added with the folder");
    const failed = await call("transcribe_media", { media: talk.files[0]!.id });
    assert.equal(failed.job.status, "failed");
    assert.match(failed.next!, /don't cut the video at equal lengths/);
});

test("subtitle files become captions", () => {
    assert.deepEqual(parseSubtitles("\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>Hi</i> there\r\nyou\r\n\r\n2\r\n01:00:00,000 --> 01:00:01,000\r\n\r\n"), [{ text: "Hi there\nyou", startSec: 1.5, endSec: 3 }]);
    assert.deepEqual(parseSubtitles("WEBVTT\n\nNOTE no\n\nintro\n00:02.000 --> 00:04.250 align:start\nA &amp; B"), [{ text: "A & B", startSec: 2, endSec: 4.25 }]);
});

test("a plan times captions, sound and stills from the clips themselves", () => {
    const files = [item("talk", "video", { durationSec: 40, hasSound: true }), item("ai", "video", { durationSec: 6, ai: true }), item("photo", "image"), item("line", "audio", { durationSec: 3 }), item("srt", "subtitles")];
    const made = plan({
        clips: [{ media: "talk", startSec: 10, endSec: 20, subtitles: "srt" }, { media: "ai", voice: "line", caption: "Two", crossfade: true }, { media: "photo", voice: "line", caption: "Three" }],
        captions: [{ text: "Late", startSec: 18, endSec: 99 }],
    }, files, { srt: [{ text: "before", startSec: 1, endSec: 9 }, { text: "cut", startSec: 9, endSec: 12 }, { text: "in", startSec: 15, endSec: 16 }] });
    assert.equal(made.durationSec, 10 + 6 - 0.5 + 3.4);
    assert.deepEqual(made.request.captions.map(({ text, startSec, endSec }) => [text, startSec, endSec]), [["cut", 0, 2], ["in", 5, 6], ["Two", 9.5, 15.5], ["Three", 15.5, 18.9], ["Late", 18, 18.9]]);
    assert.deepEqual(made.request.clips.map((clip) => clip.sound), [true, false, undefined], "a voice replaces the clip's own sound unless asked");
    assert.equal(made.ai, true, "AI media labels the file whatever the agent said");
    assert.equal(made.warnings.length, 1);
    assert.equal(made.request.frameMode, "fill");
});

test("a plan explains what is wrong with an edit", () => {
    const files = [item("a", "video", { durationSec: 200 }), item("odd", "video", { usable: false }), item("s", "audio", { durationSec: 9 }), item("p", "image")];
    assert.throws(() => plan({ clips: Array.from({ length: 8 }, () => ({ media: "a" })) }, files), /1600 s long; the most is 25 minutes/);
    assert.equal(plan({ clips: Array.from({ length: 6 }, () => ({ media: "a" })) }, files).warnings.length, 0, "twenty minutes are fine");
    assert.throws(() => plan({ clips: [{ media: "odd" }] }, files), /Convert it to MP4/);
    assert.throws(() => plan({ clips: [{ media: "s" }] }, files), /audio file, so it can't be a clip/);
    assert.throws(() => plan({ clips: [{ media: "a", startSec: 250 }] }, files), /nothing left to show/);
    assert.throws(() => plan({ clips: [{ media: "p", endSec: 3 }] }, files), /give it durationSec/);
    assert.match(plan({ clips: [{ media: "a", endSec: 5, voice: "s" }] }, files).warnings[0]!, /cut off/);
    assert.deepEqual(planAttribution([item("w", "video", { source: { author: "Ana", license: "CC BY 4.0", pageUrl: "https://e.org/w" } }), files[0]!]), ['"w.file" by Ana (CC BY 4.0) https://e.org/w']);
});

test("the library remembers files, refuses others and never deletes the user's own", async (t) => {
    const { folder, library: lib, opened } = await library(t);
    const photo = join(folder, "photo.png"), secret = join(folder, "id_rsa.png");
    await writeFile(photo, png(8, 8, [1, 2, 3]));
    await writeFile(secret, "-----BEGIN KEY-----");
    const { added, refused } = await lib.add([photo, secret, photo]);
    assert.equal(refused.length, 1);
    const id = added[0]!.id;
    assert.equal((await lib.add([photo])).added[0]!.id, id, "the same file keeps its id");
    assert.equal((await (await opened()).get(id)).name, "photo.png", "kept across restarts");
    await assert.rejects(lib.remove(id, true), /never deleted here/);
    await lib.remove(id, false);
    await stat(photo);
    await assert.rejects(lib.expand("photo.png"), /full path/);
    assert.equal(safeName('../a:b\\c*?".mp4 '), ".. a b c .mp4");
    assert.equal(safeName("CON"), "video");
});

test("downloads refuse private addresses, pages and other files, and clean up", async (t) => {
    const { library: lib } = await library(t);
    const signal = new AbortController().signal;
    const server = http.createServer((req, res) => {
        if (req.url === "/page") return void res.writeHead(200, { "Content-Type": "text/html" }).end("<html>");
        if (req.url === "/doc") return void res.writeHead(200).end("%PDF-1.7");
        if (req.url === "/to") return void res.writeHead(302, { Location: "/cat%20photo.png" }).end();
        res.writeHead(200).end(png(4, 4, [9, 9, 9]));
    }).listen(0, "127.0.0.1");
    t.after(() => server.close());
    await new Promise((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    for (const url of [base, "http://localhost/x", "http://192.168.1.1/x", "http://[::1]/x"]) await assert.rejects(downloadFile(lib, url, { signal }), /private network/, url);
    await assert.rejects(downloadFile(lib, "file:///etc/passwd", { signal }), /Only http/);
    await assert.rejects(downloadFile(lib, `${base}/page`, { signal, trusted: true }), /web page, not a file/);
    await assert.rejects(downloadFile(lib, `${base}/doc`, { signal, trusted: true }), /isn't a supported/);
    const path = await downloadFile(lib, `${base}/to`, { signal, trusted: true });
    assert.ok(path.endsWith("cat photo.png"));
    assert.deepEqual(await (await import("node:fs/promises")).readdir(lib.downloads), ["cat photo.png"]);
});

test("the speech model is downloaded once and only as the expected files", async (t) => {
    const folder = await mkdtemp(join(tmpdir(), "fantasmai-speech-"));
    t.after(() => rm(folder, { recursive: true, force: true }));
    const body = Buffer.from("model"), sha256 = createHash("sha256").update(body).digest("hex");
    let asked = 0;
    const server = http.createServer((_, res) => { asked++; res.end(body); });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => { server.close(); });
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/model.onnx`, path = join(folder, "onnx", "model.onnx"), { signal } = new AbortController();
    const shares: number[] = [];
    await fetchSpeechFiles([{ url, path, bytes: 5, sha256 }], signal, (share) => shares.push(share));
    await fetchSpeechFiles([{ url, path, bytes: 5, sha256 }], signal, () => undefined);
    assert.equal(asked, 1);
    assert.equal(shares.at(-1), 1);
    assert.equal(await readFile(path, "utf8"), "model");
    for (const wrong of [{ bytes: 5, sha256: "0".repeat(64) }, { bytes: 4, sha256 }]) {
        await assert.rejects(fetchSpeechFiles([{ url, path: join(folder, "wrong"), ...wrong }], signal, () => undefined), /couldn't be downloaded from 127\.0\.0\.1/);
    }
    assert.deepEqual(await readdir(folder), ["onnx"]);
});

test("a transcript is read in parts and searched, and deleting it takes its text along", async (t) => {
    const home = await mkdtemp(join(tmpdir(), "fantasmai-transcript-"));
    t.after(() => rm(home, { recursive: true, force: true }));
    const lib = await Library.open(home, async () => new Map());
    const sentences = Array.from({ length: 450 }, (_, index) => ({ text: index === 420 ? "Our price doubled." : `Sentence ${index}.`, startSec: index * 2, endSec: index * 2 + 2 }));
    await mkdir(lib.transcripts, { recursive: true });
    await saveTranscript(join(lib.transcripts, "talk.srt"), { sentences, pauses: [] });
    assert.deepEqual((await readdir(lib.transcripts)).sort(), ["talk.json", "talk.srt", "talk.txt"]);
    const { added: [item] } = await lib.add([join(lib.transcripts, "talk.srt")], { owned: true });
    const read = localTools({ library: lib, jobs: new LocalJobs(), cloud: null, page: "", speech }).find(({ name }) => name === "read_transcript")!;
    type Part = { lines: { text: string; startSec: number }[]; nextFromSec?: number };
    const ask = async (args: object) => (await read.run({ transcript: item!.id, ...args } as never)).structuredContent as Part;
    const first = await ask({});
    assert.equal(first.lines.length, 400);
    assert.equal(first.nextFromSec, 800);
    const rest = await ask({ fromSec: first.nextFromSec });
    assert.deepEqual([rest.lines.length, rest.lines[0]!.text, rest.nextFromSec], [50, "Sentence 400.", undefined]);
    assert.deepEqual((await ask({ search: "PRICE" })).lines.map(({ startSec }) => startSec), [840]);
    await lib.remove(item!.id, true);
    assert.deepEqual(await readdir(lib.transcripts), []);
});

test("a transcript says when each word is spoken, also after the user corrected it", async (t) => {
    const home = await mkdtemp(join(tmpdir(), "fantasmai-words-"));
    t.after(() => rm(home, { recursive: true, force: true }));
    const lib = await Library.open(home, async () => new Map()), path = join(lib.transcripts, "line.srt");
    await mkdir(lib.transcripts, { recursive: true });
    const said = (text: string, startSec: number, times: number[]) => ({ text, startSec, endSec: times.at(-1)!, words: wordPlaces(text).map(({ at }, index) => ({ at, startSec: times[index]!, endSec: times[index + 1]! })) });
    await saveTranscript(path, { pauses: [], sentences: [said("“Turn the kee, now.”", 0.1, [0.1, 0.404, 0.5, 0.9, 1.3]), said("咖啡很香。", 2, [2, 2.2, 2.4, 2.6, 3])] });
    await writeFile(join(lib.downloads, "plain.srt"), "1\n00:00:01,000 --> 00:00:02,000\nHello there.\n");
    const { added: [line] } = await lib.add([path], { owned: true }), { added: [plain] } = await lib.add([join(lib.downloads, "plain.srt")]);
    const read = localTools({ library: lib, jobs: new LocalJobs(), cloud: null, page: "", speech }).find(({ name }) => name === "read_transcript")!;
    const ask = async (transcript: string, words?: boolean) => (await read.run({ transcript, words } as never)).structuredContent as { note?: string; lines: { text: string; words?: [string, number, number][] }[] };
    assert.deepEqual((await ask(line!.id, true)).lines.map(({ words }) => words), [
        [["“Turn", 0.1, 0.4], ["the", 0.4, 0.5], ["kee,", 0.5, 0.9], ["now.”", 0.9, 1.3]], [["咖", 2, 2.2], ["啡", 2.2, 2.4], ["很", 2.4, 2.6], ["香。", 2.6, 3]],
    ]);
    assert.ok((await ask(line!.id)).lines.every((given) => !given.words), "only when asked for");
    await writeFile(path, (await readFile(path, "utf8")).replace("kee", "key"));
    const [word, from, to] = (await ask(line!.id, true)).lines[0]!.words![2]!;
    assert.deepEqual([word, from], ["key,", 0.5]);
    assert.ok(to > 0.5 && to <= 0.9);
    const without = await ask(plain!.id, true);
    assert.deepEqual([without.lines[0]!.text, without.lines[0]!.words], ["Hello there.", undefined]);
    assert.match(without.note!, /transcribe_media/);
});

test("a video clip's length may be given like a picture's", () => {
    const video = item("m_v", "video", { durationSec: 20, width: 1080, height: 1920 });
    const shown = (clip: Omit<LocalRenderInput["clips"][number], "media">) => { const { request, warnings } = plan({ aspectRatio: "9:16", clips: [{ media: "m_v", ...clip }] }, [video]), made = request.clips[0]!; return ["startSec" in made && made.startSec, "endSec" in made && made.endSec, warnings.length]; };
    assert.deepEqual([shown({ durationSec: 20 }), shown({ startSec: 4, durationSec: 5 }), shown({ endSec: 6, durationSec: 9 }), shown({ durationSec: 25 })], [[0, 20, 0], [4, 9, 0], [0, 6, 0], [0, 20, 1]]);
});

test("a finished voice says how to get the times of its words", () => {
    const job = { kind: "audio", status: "succeeded", results: [{ id: "a_1" }] };
    assert.match(voiceAdvice({ job })!, /transcribe_media with media "a_1".*words: true/);
    for (const other of [undefined, {}, { job: { ...job, status: "running" } }, { job: { ...job, kind: "image" } }, { job: { ...job, results: [] } }]) assert.equal(voiceAdvice(other), undefined);
    assert.deepEqual(["pt-BR", "zh", "zh-CN", "zh-TW", "zh-Hans", "EN", "xx"].map(speechLanguage), ["pt", "zh-Hans", "zh-Hans", "zh-Hant", "zh-Hans", "en", undefined]);
});

test("free videos keep the best copy a browser reads, and whom to credit", () => {
    const [video, ...rest] = readCommons({ query: { pages: [
        { title: "File:B.ogv", index: 2, videoinfo: [{ url: "https://u.org/b.ogv", descriptionurl: "https://c.org/b", mime: "video/ogg", width: 100, height: 100, size: 1 }] },
        { title: "File:Waves.webm", index: 1, videoinfo: [{ url: "https://u.org/w.webm", descriptionurl: "https://c.org/w", mime: "video/webm", width: 3840, height: 2160, size: 1, duration: 12.4, extmetadata: { Artist: { value: "<a href='x'>Ana</a>" }, LicenseShortName: { value: "CC BY 4.0" } },
            derivatives: [{ src: "https://u.org/w.webm", width: 3840, height: 2160 }, { src: "//u.org/w.1080p.vp9.webm?x=1", width: 1920, height: 1080 }, { src: "https://u.org/w.480p.webm", width: 854, height: 480 }] }] },
    ] } });
    assert.deepEqual([video!.title, video!.downloadUrl, video!.author, video!.license, video!.durationSec], ["Waves", "https://u.org/w.1080p.vp9.webm?x=1", "Ana", "CC BY 4.0", 12]);
    assert.equal(rest.length, 0, "Ogg Theora can't be read by today's browsers");
    assert.deepEqual(categoryQueries("ocean waves"), ["Videos of ocean waves", "Videos of ocean", "Videos of waves"]);
});

test("free videos are asked for one at a time, with the pauses Wikimedia wants", async (t) => {
    let now = 0, most = 0;
    const answers = [[429, "1"], [200], [200], [429, "60"]] as [number, string?][], at: number[] = [];
    t.mock.method(globalThis, "fetch", async () => {
        at.push(Date.now());
        most = Math.max(most, ++now);
        await new Promise((resolve) => setTimeout(resolve, 5));
        now--;
        const [status, wait] = answers.shift() ?? [500];
        return new Response(JSON.stringify({ query: {} }), { status, headers: wait ? { "retry-after": wait } : {} });
    });
    assert.deepEqual(await Promise.all([findFreeVideos("waves", 3), findFreeVideos("boats", 3)]), [[], []]);
    assert.deepEqual([at.length, most, at[1]! - at[0]! >= 990], [3, 1, true]);
    await assert.rejects(findFreeVideos("hills", 3), (error) => error instanceof SearchUnavailable && /asked too often and wants a pause of 60 seconds/.test(error.message));
    await assert.rejects(findFreeVideos("rain", 3), /asked too often/);
    assert.equal(at.length, 4, "nothing is asked during a long pause");
});

async function connect(tools: ReturnType<typeof localTools>, cloud: Cloud | null) {
    const [mine, theirs] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1.0.0" });
    await Promise.all([createLocalServer(tools, cloud).connect(theirs), client.connect(mine)]);
    return client;
}

test("overlays are timed from their clip and kept inside it", () => {
    const files = [item("ai", "video", { durationSec: 6 }), item("talk", "video", { durationSec: 4 }), item("title", "video", { durationSec: 3, transparent: true }), item("logo", "image")];
    const clips = [{ media: "ai" }, { media: "talk", crossfade: true }];
    const made = plan({ clips, overlays: [{ media: "title", overClip: 2, atSec: 2 }, { media: "title", startSec: 1, atSec: 1, fadeSec: 0.2 }, { media: "logo", box: { x: 0.8, y: 0, width: 0.2, height: 0.1 } }] }, files);
    assert.deepEqual(made.overlays.map(({ assetId, startSec, endSec, trimStartSec }) => [assetId, startSec, endSec, trimStartSec]), [["title", 7.5, 9.5, undefined], ["title", 1, 3, 1], ["logo", 0, 9.5, undefined]]);
    assert.deepEqual(made.warnings, []);
    assert.match(plan({ clips, overlays: [{ media: "talk" }] }, files).warnings[0]!, /covers the whole picture/);
    assert.match(plan({ clips, overlays: [{ media: "title", atSec: 60 }] }, files).warnings[0]!, /isn't shown/);
    assert.throws(() => plan({ clips, overlays: [{ media: "title", overClip: 3 }] }, files), /there are 2 clips/);
    assert.throws(() => plan({ clips, overlays: [{ media: "title", startSec: 9 }] }, files), /is 3 s long/);
});

test("a page reaches the internet and its own files, nothing else on this computer", async (t) => {
    const own = "http://127.0.0.1:5000/index.html";
    for (const url of [own, "http://127.0.0.1:5000/a.js", "https://cdn.jsdelivr.net/x.js", "data:text/plain,x", "blob:http://127.0.0.1:5000/1"]) assert.ok(mayRequest(url, own), url);
    for (const url of ["http://127.0.0.1:5001/", "http://localhost:5000/", "http://192.168.0.1/", "http://[::1]/", "http://[::ffff:7f00:1]/", "http://2130706433/", "http://printer/", "http://nas.local/", "http://app.localhost/", "http://localhost./", "file:///C:/x", "ftp://example.com/"]) assert.ok(!mayRequest(url, own), url);
    assert.equal(devServerUrl("http://localhost:5173/a"), "http://localhost:5173/a");
    for (const url of ["https://example.com/", "file:///C:/x.html", "http://localhost.example.com/"]) assert.throws(() => devServerUrl(url), /on this computer/);

    const { folder } = await library(t);
    const root = join(await realpath(folder), "page");
    await mkdir(join(root, "sub"), { recursive: true });
    await Promise.all([["index.html", "x"], ["sub/index.html", "x"], [".env", "x"], ["key.pem", "x"], ["../outside.js", "x"]].map(([name, text]) => writeFile(join(root, name!), text!)));
    // A link needs rights Windows may not give.
    const linked = await symlink(join(root, "..", "outside.js"), join(root, "link.js")).then(() => true, () => false);
    for (const path of ["/", "/index.html", "/sub/"]) assert.ok(await servedFile(root, path), path);
    for (const path of ["/.env", "/key.pem", "/../outside.js", "/%2e%2e/outside.js", "/..%5coutside.js", "/C:/Windows/win.ini", "/index.html:stream", "/none.js", "/%E0%A4%A", ...(linked ? ["/link.js"] : [])]) assert.equal(await servedFile(root, path), undefined, path);
});

test("frame sequences are put in number order, one set at a time", async (t) => {
    const { folder } = await library(t);
    const write = (dir: string, names: string[]) => mkdir(join(folder, dir)).then(() => Promise.all(names.map((name) => writeFile(join(folder, dir, name), "x"))));
    await write("ok", ["s2_f10.png", "s2_f9.png", "s2_f1.png", "notes.txt"]);
    await write("two", ["a1.png", "a2.png", "b1.png"]);
    await write("none", ["a1.exr", "a2.exr"]);
    assert.deepEqual((await sequenceFiles(join(folder, "ok"))).map((file) => file.slice(-7)), ["2_f1.png", "2_f9.png", "_f10.png"].map((name) => name.slice(-7)));
    await assert.rejects(sequenceFiles(join(folder, "two")), /more than one set/);
    await assert.rejects(sequenceFiles(join(folder, "none")), /no numbered PNG/);
});

test("pictures are handed over a few at a time, and a failure reaches both sides", async () => {
    const hand = new Handover(2);
    let put = 0;
    const making = (async () => { for (let i = 0; i < 5; i++) { await hand.put(i, new Uint8Array([i])); put++; } })();
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(put, 2);
    for (let i = 0; i < 5; i++) assert.equal((await hand.take(i))[0], i);
    await making;
    const waiting = hand.take(5);
    hand.fail(new Error("page crashed"));
    await assert.rejects(waiting, /page crashed/);
    await assert.rejects(hand.put(6, new Uint8Array()), /page crashed/);
});

test("the guide names every local tool, and unknown input is explained", async (t) => {
    const { library: lib } = await library(t);
    const deps = { library: lib, jobs: new LocalJobs(), page: "", speech };
    const client = await connect(localTools({ ...deps, cloud: null }), null);
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    assert.ok(!names.includes("save_to_computer"), "account tools need a key");
    const all = localTools({ ...deps, cloud: new Cloud("https://api.example.com", "k") }).map((tool) => tool.name);
    for (const [mode, tools] of [["local", names], ["both", all]] as const) for (const name of tools) if (name !== "get_guide") assert.match(agentGuide("overview", mode), new RegExp(`\\b${name}\\b`), `${mode} guide doesn't name ${name}`);
    for (const topic of AGENT_GUIDE_TOPICS) for (const mode of ["hosted", "local", "both"] as const) assert.ok(agentGuide(topic, mode).length > 100);

    // Without a key, nothing may send the assistant to a tool it doesn't have, and clients cut long texts off.
    const words = (text: string) => [...text.matchAll(/\b(?:get|list|make|render|update|save|draft|use|upload|add|view|generate|create|cancel|delete|estimate|transcribe|read|find|download|preview|remove|study)_[a-z_]+\b/g)].map((match) => match[0]);
    for (const topic of AGENT_GUIDE_TOPICS) for (const line of agentGuide(topic, "local").split("\n")) {
        for (const word of words(line)) assert.ok(names.includes(word) || /API key/.test(line), `the local guide's "${topic}" names ${word}`);
    }
    for (const prompt of agentPrompts({ cloud: false, local: true })) for (const word of words(prompt.text(Object.fromEntries(prompt.args.map((arg) => [arg.name, "x"])), true))) assert.ok(names.includes(word), `${prompt.name} names ${word}`);
    const texts = [client.getInstructions()!, (await connect(localTools({ ...deps, cloud: null }), new Cloud("https://api.example.com", "k"))).getInstructions()!];
    for (const text of texts) assert.ok(text.length < 4000 && /get_guide/.test(text));
    for (const tool of (await client.listTools()).tools) {
        assert.ok(tool.description!.length < 2000, tool.name);
        assert.doesNotMatch(JSON.stringify(tool), /\$\{|\bundefined\b/, `${tool.name} has text that wasn't filled in`);
        assert.doesNotMatch(JSON.stringify(tool.inputSchema), /"\$(ref|defs)"/, `${tool.name} points to a part of its own schema`);
    }
    const wrong = await client.callTool({ name: "render_local_video", arguments: { clips: [{ media: "x", caption: "" }] } }) as { isError: boolean; content: { text: string }[] };
    assert.ok(wrong.isError && /hasAiMedia/.test(wrong.content[0]!.text));
    const missing = await client.callTool({ name: "generate_video", arguments: {} }) as { isError: boolean; content: { text: string }[] };
    assert.match(missing.content[0]!.text, /FANTASMAI_API_KEY/);
});

test("the web app is opened in the user's browser, and no other address", async () => {
    for (const bad of [undefined, "", "javascript:alert(1)", "file:///etc/passwd", "http://fantasmai.example", "http://localhost.evil.example"]) assert.equal(webAppAddress(bad), undefined, bad);
    assert.equal(webAppAddress("https://app.example/anything?x=1"), "https://app.example");
    assert.equal(webAppAddress("http://device.localhost:3100/"), "http://device.localhost:3100");
    const account = (webApp?: string) => ({ webApp: () => (webApp ? Promise.resolve(webApp) : Promise.reject(new Error("offline"))) });
    assert.equal(await findWebApp(account("https://app.example"), {}), "https://app.example");
    assert.equal(await findWebApp(account("https://app.example"), { FANTASMAI_WEB_URL: "http://localhost:3100" }), "http://localhost:3100");
    await assert.rejects(findWebApp(account(), {}), /address isn't known/);

    const opened: string[] = [], open = (works: boolean) => (url: string) => { opened.push(url); return Promise.resolve(works); };
    const canvas = await openApp({ project: "canvas/abc" }, account("https://app.example"), open(true));
    assert.deepEqual([canvas.opened, canvas.link], [true, "https://app.example/canvas/abc"]);
    assert.match((await openApp({ page: "assistants" }, account("https://app.example"), open(true))).next, /Work on my projects here/);
    assert.deepEqual(opened, ["https://app.example/canvas/abc", "https://app.example/assistants#this-browser"]);
    assert.match((await openApp({}, account("https://app.example"), open(false))).next, /Give the user the link/);
    await assert.rejects(openApp({ page: "home", project: "canvas/abc" }, account("https://app.example"), open(true)), /not several/);
    await assert.rejects(openApp({ project: "../evil" }, account("https://app.example"), open(true)));

    // Something finished: its page, or the file itself in the user's own player.
    const page = await openApp({ made: "st_1-a" }, account("https://app.example"), open(true));
    assert.deepEqual([page.link, opened.at(-1)], ["https://app.example/made/st_1-a", "https://app.example/made/st_1-a"]);
    const files: Record<string, string> = { m_1: "/videos/tides.mp4", m_2: "/videos/tides.command", m_3: "/videos/tides.srt" };
    const library = { get: (id: string) => Promise.resolve({ name: id, path: files[id]! } as LocalMedia) };
    const film = await openApp({ file: "m_1" }, null, open(true), library);
    assert.deepEqual([film.opened, "path" in film && film.path, opened.at(-1)], [true, "/videos/tides.mp4", "/videos/tides.mp4"]);
    const before = opened.length;
    for (const file of ["m_2", "m_3"]) await assert.rejects(openApp({ file }, null, open(true), library), /can't be opened|isn't a video/, "the system might run it");
    assert.equal(opened.length, before);
    for (const platform of ["darwin", "win32", "linux"] as const) assert.equal(openCommand("https://app.example/?a=1&b=2", platform)[1].at(-1), "https://app.example/?a=1&b=2", "one argument, no shell");

    // The server's answer says to give the user a link; here the assistant can open it.
    assert.match(mayOpenHere({ status: "not_open", reason: "switched_off", link: "https://app.example/assistants#this-browser", next: "Then repeat." })!, /open_app \{ "page": "assistants" \}.*Then repeat\./);
    assert.match(mayOpenHere({ status: "not_open", reason: "closed", link: "https://app.example/canvas/a-1" })!, /"project": "canvas\/a-1"/);
    assert.equal(mayOpenHere({ status: "not_open", reason: "paused" }), undefined, "the user pressed Stop");
    assert.equal(mayOpenHere({ id: "canvas/a" }), undefined);
});

test("ready-made requests are offered as prompts, for what this server can do", async (t) => {
    const { library: lib } = await library(t);
    const deps = { library: lib, jobs: new LocalJobs(), page: "", speech };
    const alone = await connect(localTools({ ...deps, cloud: null }), null);
    assert.deepEqual((await alone.listPrompts()).prompts.map((prompt) => prompt.name), ["clip_long_video", "edit_my_footage", "remake_video", "what_can_you_do"]);
    const { messages } = await alone.getPrompt({ name: "clip_long_video", arguments: { video: "C:\\talks\\a.mp4", clips: "3" } });
    assert.match((messages[0]!.content as { text: string }).text, /about 3 short vertical clips.*a\.mp4/s);
    await assert.rejects(alone.getPrompt({ name: "clip_long_video", arguments: {} }), /"video" is needed/);
    await assert.rejects(alone.getPrompt({ name: "make_short", arguments: { idea: "x" } }), /no prompt/);
});

test("music is saved here once, and a caption look is a caption style", async (t) => {
    const { library: lib } = await library(t);
    const client = await connect(localTools({ library: lib, jobs: new LocalJobs(), page: "", speech, cloud: null }), null);
    const add = async () => (await client.callTool({ name: "add_local_music", arguments: { sound: "upbeat" } }) as unknown as { structuredContent: { file: { id: string; kind: string; path: string }; suggestedVolume: number } }).structuredContent;
    const [first, again] = [await add(), await add()];
    assert.deepEqual([again.file.id, first.file.kind], [first.file.id, "audio"]);
    assert.equal((await readFile(first.file.path)).subarray(0, 4).toString("latin1"), "RIFF");
    await client.callTool({ name: "remove_local_media", arguments: { id: first.file.id, deleteFile: true } });
    await assert.rejects(stat(first.file.path));

    const files = [item("a", "video", { durationSec: 5 })];
    assert.deepEqual(plan({ clips: [{ media: "a", caption: "Hi" }], captionLook: "drama" }, files).request.captionStyle, CAPTION_LOOKS.drama);
    const own = { position: "top", size: "small", color: "#FFFFFF", outlineColor: "#000000" } as const;
    assert.equal(plan({ clips: [{ media: "a", caption: "Hi" }], captionLook: "drama", captionStyle: own }, files).request.captionStyle?.position, "top", "a style of one's own wins");
});

test("with a key, the cloud's tools are passed through and its files saved here once", async (t) => {
    const { library: lib } = await library(t);
    let downloads = 0;
    const server = http.createServer((req, res) => void (async () => {
        if (req.url === "/file") { downloads++; return void res.end(png(4, 4, [1, 1, 1])); }
        if (req.headers.authorization !== "Bearer fm_ok") return void res.writeHead(401).end("{}");
        const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        if (req.url?.startsWith("/v1/assets/")) {
            return void res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ asset: { id: "a_1", kind: "image", contentType: "image/png", url: `${base}/file`, urlExpiresAt: "", bytes: 1, source: "generated", prompt: "A fox", createdAt: "" } }));
        }
        const hosted = new McpServer({ name: "fantasmai", version: "1.0.0" });
        hosted.registerTool("render_video", { description: "Render." }, () => ({ content: [{ type: "text", text: "cloud render" }] }));
        hosted.registerTool("get_guide", { description: "Cloud guide." }, () => ({ content: [{ type: "text", text: "cloud guide" }] }));
        hosted.registerTool("view_files", { description: "Shows files.", inputSchema: { ids: z.array(z.string()), frames: z.number().optional() } }, ({ ids }) => ({ content: [{ type: "text", text: `account: ${ids.join()}` }] }));
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        await hosted.connect(transport);
        await transport.handleRequest(req, res);
    })()).listen(0, "127.0.0.1");
    t.after(() => { server.close(); server.closeAllConnections(); });
    await new Promise((resolve) => server.once("listening", resolve));
    const env = (key: string) => ({ FANTASMAI_API_KEY: key, FANTASMAI_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp` });

    const cloud = Cloud.fromEnv(env("fm_ok"))!;
    const client = await connect(localTools({ library: lib, jobs: new LocalJobs(), cloud, page: "", speech }), cloud);
    const { tools } = await client.listTools();
    assert.equal(tools.filter((tool) => tool.name === "get_guide").length, 1);
    assert.match(tools.find((tool) => tool.name === "render_video")!.description!, /^Prefer render_local_video/);
    assert.deepEqual((await client.callTool({ name: "render_video", arguments: {} })).content, [{ type: "text", text: "cloud render" }]);
    // The account's own way to look also shows files that are here, and says so when it shows nothing.
    await writeFile(join(lib.home, "talk.srt"), "1\n00:00:01,000 --> 00:00:02,500\nHello from a file\n");
    const { added: [talk] } = await lib.add([join(lib.home, "talk.srt")]);
    const look = async (ids: string[]) => { const { isError, content } = await client.callTool({ name: "view_files", arguments: { ids } }) as { isError?: boolean; content: { text: string }[] }; return [Boolean(isError), content.map(({ text }) => text).join("\n")] as const; };
    assert.match(tools.find((tool) => tool.name === "view_files")!.description!, /^Shows files\. Here it also takes files on this computer/);
    assert.deepEqual(await look(["a_1"]), [false, "account: a_1"]);
    const [failed, both] = await look([talk!.id, "a_1"]);
    assert.match(both, /^account: a_1\n.*Hello from a file/s);
    assert.equal(failed, false);
    assert.equal((await look(["m_gone"]))[0], true);
    assert.match((await look(["m_1", "m_2", "m_3", "a_1", "a_2"]))[1], /At most 4/);
    for (let i = 0; i < 2; i++) {
        const { job } = (await client.callTool({ name: "save_to_computer", arguments: { assetIds: ["a_1"] } }) as unknown as { structuredContent: { job: { status: string; error?: string; result: { files: LocalMedia[] } } } }).structuredContent;
        assert.equal(job.status, "succeeded", job.error);
        assert.deepEqual([job.result.files[0]!.ai, job.result.files[0]!.assetId], [true, "a_1"]);
        assert.deepEqual(await readFile(job.result.files[0]!.path), png(4, 4, [1, 1, 1]));
    }
    assert.equal(downloads, 1);

    const refused = Cloud.fromEnv(env("fm_no"))!;
    const offline = await connect(localTools({ library: lib, jobs: new LocalJobs(), cloud: refused, page: "", speech }), refused);
    assert.ok((await offline.listTools()).tools.length > 8, "local tools work without the cloud");
    assert.match(((await offline.callTool({ name: "get_guide" })) as { content: { text: string }[] }).content[0]!.text, /API key was refused/);
    assert.throws(() => Cloud.fromEnv({ FANTASMAI_API_KEY: "k" }), /needs FANTASMAI_API_URL/);
    // The Claude Desktop file brings the address along; its key field may be empty, which arrives as the unfilled placeholder.
    for (const key of [undefined, "", " ", "${user_config.api_key}"]) assert.equal(Cloud.fromEnv({ FANTASMAI_API_KEY: key, FANTASMAI_API_URL: "https://api.example.com" }), null);
    assert.throws(() => Cloud.fromEnv({ FANTASMAI_API_KEY: "k", FANTASMAI_API_URL: "http://api.example.com" }), /https/);
});

test("clips land on whole sentences, crop around the speaker and carry their own captions", () => {
    const talk = item("talk", "video", { durationSec: 60, width: 1920, height: 1080 });
    const sentences = [{ text: "Hello there.", startSec: 0.5, endSec: 3 }, { text: "Cheap prices scare people.", startSec: 4, endSec: 9 }, { text: "They think it is bad.", startSec: 9.2, endSec: 14 }, { text: "Next topic.", startSec: 16, endSec: 20 }];
    const input = makeClipsSchema.parse({ media: "talk", transcript: "srt", hasAiMedia: false, clips: [{ startSec: 4.6, endSec: 13.1, title: "Prices", speakerX: 0 }, { startSec: 30, endSec: 40, title: "Quiet" }] });
    const { clips, warnings } = planClips(input, talk, sentences);
    assert.deepEqual(clips[0], { startSec: 3.85, endSec: 14.35, title: "Prices", cropX: 0, follow: false });
    assert.deepEqual([clips[1]!.startSec, clips[1]!.endSec, clips[1]!.cropX], [30, 40, 0.5]);
    assert.match(warnings.join(), /Clip 2 has no sentence/);
    const request = clipRequest(input, talk, clips[0]!, sentences);
    assert.equal(request.aspectRatio, "9:16");
    assert.deepEqual(request.captions?.map(({ text }) => text), ["Cheap prices scare people.", "They think it is bad."]);
    assert.equal(request.captionStyle?.position, "bottom", "under the speaker's face");
    assert.equal(clipRequest({ ...input, captionLook: "viral" }, talk, clips[0]!, sentences).captionStyle?.position, "center", "a look the agent chose stays as it is");
    assert.ok(!clipRequest({ ...input, captions: false }, talk, clips[0]!, sentences).captions?.length);
    assert.deepEqual(clipHookTitle(input, clips[0]!, null), { text: "Prices", place: "top" });
    assert.equal(clipHookTitle({ ...input, hookTitle: "low" }, clips[0]!, null)?.place, "low");
    assert.equal(clipHookTitle({ ...input, hookTitle: "off" }, clips[0]!, null), undefined);
    const onTop = { ...input, captionStyle: { ...CAPTION_LOOKS.minimal, position: "top" as const } };
    assert.equal(clipHookTitle(onTop, clips[0]!, null)?.place, "low", "never over the captions");
    assert.equal(clipHookTitle({ ...input, captionLook: "viral", hookTitle: "low" }, clips[0]!, null)?.place, "top", "captions in the middle");
    assert.equal(clipHookTitle({ ...onTop, captions: false }, clips[0]!, null)?.place, "top");
    assert.equal(planClips({ ...input, exactTimes: true }, talk, sentences).clips[0]!.startSec, 4.6);
    assert.throws(() => planClips({ ...input, clips: [{ startSec: 70, endSec: 80, title: "x" }] }, talk, sentences), /60 s long/);
    assert.throws(() => planClips(input, item("s", "audio"), sentences), /isn't a video/);
});

test("a clip follows the speaker unless the agent says where to look", () => {
    const talk = item("talk", "video", { durationSec: 60, width: 1920, height: 1080 });
    const base = { media: "talk", transcript: "srt", hasAiMedia: false, exactTimes: true, clips: [{ startSec: 10, endSec: 20, title: "Prices" }] };
    const plan = (change: object, media = talk) => { const input = makeClipsSchema.parse({ ...base, ...change }); return { input, clip: planClips(input, media, []).clips[0]! }; };
    assert.equal(plan({}).clip.follow, true);
    assert.equal(plan({ clips: [{ ...base.clips[0], speakerX: 0.3 }] }).clip.follow, false);
    for (const frameMode of ["fill", "blur", "fit"]) assert.equal(plan({ frameMode }).clip.follow, false);
    assert.equal(plan({ aspectRatio: "16:9" }).clip.follow, false, "nothing to crop");
    assert.equal(plan({}, item("phone", "video", { durationSec: 60, width: 1080, height: 1920 })).clip.follow, false);

    const { input, clip } = plan({}), looks = Array.from({ length: 60 }, (_, index) => ({ atSec: 10 + index / 6, faces: index < 36 ? [{ x: 0.3, y: 0.4, height: 0.3, talk: 0.2 }] : [] }));
    const framing = clipFraming(input, clip, { width: 1920, height: 1080, cuts: [16], looks })!;
    assert.deepEqual(framing.map(({ startSec, whole }) => [startSec, Boolean(whole)]), [[10, false], [16, true]]);
    assert.equal(secondsShown("whole", framing, [clip]), 4);
    assert.equal(secondsShown("whole", framing, [{ startSec: 10, endSec: 12 }, { startSec: 15, endSec: 17 }, { startSec: 19, endSec: 20 }]), 2, "only what is played counts");

    // Two people in a wide shot: a quick exchange for six seconds, then one of them alone.
    const wide = { width: 1920, height: 1080, cuts: [], looks: Array.from({ length: 180 }, (_, index) => { const first = index >= 36 || index % 18 < 9; return { atSec: 10 + index / 6, faces: [{ x: 0.2, y: 0.3, height: 0.15, talk: first ? 0.3 : 0 }, { x: 0.8, y: 0.3, height: 0.15, talk: first ? 0 : 0.3 }] }; }) };
    const two = (change: object) => { const { input, clip } = plan({ ...change, clips: [{ startSec: 10, endSec: 40, title: "Talk" }] }); return secondsShown("split", clipFraming(input, clip, wide)!, [clip]); };
    assert.ok(two({}) > 3 && two({}) < 9, `both for ${two({})} s`);
    assert.deepEqual([two({ twoPeople: "always" }), two({ twoPeople: "never" })], [30, 0]);
    const modes = (frameMode: string) => { const { input, clip } = plan({ frameMode }); return [clipRequest(input, talk, clip, []).frameMode, clipFraming(input, clip, null)?.[0]?.whole]; };
    assert.deepEqual([modes("fill"), modes("blur"), modes("fit")], [["fill", undefined], ["fill", true], ["fit", undefined]]);
});

test("a clip without its pauses plays the parts between them, with captions in step", () => {
    const talk = item("talk", "video", { durationSec: 60, width: 1920, height: 1080 });
    const sentences = [{ text: "Hello there.", startSec: 1, endSec: 2, words: [{ at: 0, startSec: 1, endSec: 1.5 }, { at: 6, startSec: 1.5, endSec: 2 }] }, { text: "Cheap prices.", startSec: 5, endSec: 6, words: [{ at: 0, startSec: 5, endSec: 5.5 }, { at: 6, startSec: 5.5, endSec: 6 }] }];
    const input = makeClipsSchema.parse({ media: "talk", transcript: "srt", hasAiMedia: false, removePauses: true, clips: [{ startSec: 1, endSec: 6, title: "Prices" }] });
    const { clips: [clip] } = planClips(input, talk, sentences), pauses = [{ startSec: 2, endSec: 5 }];
    const request = clipRequest(input, talk, clip!, sentences, pauses);
    assert.deepEqual(request.clips.map(({ assetId, startSec, endSec }) => [assetId, startSec, endSec]), [["talk", clip!.startSec, 2.18], ["talk", 4.88, clip!.endSec]]);
    const [first, second] = request.captions!;
    assert.ok(Math.abs(second!.startSec - first!.startSec - 1.3) < 0.011, "three seconds of pause became 0.3");
    assert.equal(second!.words![1]!.startSec, Math.round((second!.startSec + 0.5) * 100) / 100);
    for (const whole of [clipRequest(input, talk, clip!, sentences), clipRequest({ ...input, removePauses: false }, talk, clip!, sentences, pauses)]) assert.equal(whole.clips.length, 1);
});

test("a cutaway covers its line in the clip, and one outside it is named", () => {
    const files = new Map([["boat", item("boat", "video", { durationSec: 5 })], ["map", item("map", "image")]]), parts = [{ startSec: 100, endSec: 110 }, { startSec: 112, endSec: 130 }];
    const plan = (cutaways: Parameters<typeof clipCutaways>[0]) => clipCutaways(cutaways, parts, files, "Clip 1");
    assert.deepEqual(plan([{ media: "boat", startSec: 104, endSec: 116, fileStartSec: 1 }, { media: "map", startSec: 120, endSec: 123 }]).overlays, [
        { assetId: "boat", startSec: 4, endSec: 8, trimStartSec: 1, cover: true, zoom: false }, { assetId: "map", startSec: 18, endSec: 21, cover: true, zoom: true },
    ]);
    const { overlays, warnings } = plan([{ media: "map", startSec: 3, endSec: 6 }]);
    assert.deepEqual(overlays, []);
    assert.match(warnings.join(), /Clip 1, cutaway 1 isn't shown.*in the long video/);
    assert.throws(() => plan([{ media: "boat", startSec: 104, endSec: 108, fileStartSec: 9 }]), /5 s long/);
    assert.throws(() => plan([{ media: "map", startSec: 104, endSec: 108, fileStartSec: 1 }]), /is an image/);
});

test("a transcript keeps its words' times when its subtitle file is corrected", async (t) => {
    const home = await mkdtemp(join(tmpdir(), "fantasmai-words-"));
    t.after(() => rm(home, { recursive: true, force: true }));
    const path = join(home, "talk.srt"), srt = item("srt", "subtitles", { path, owned: true }), word = (at: number, startSec: number) => ({ at, startSec, endSec: startSec + 0.5 });
    const sentences = [{ text: "The prize doubled.", startSec: 1, endSec: 2.5, words: [word(0, 1), word(4, 1.5), word(10, 2)] }, { text: "Nobody left.", startSec: 4, endSec: 5, words: [word(0, 4), word(7, 4.5)] }];
    await saveTranscript(path, { sentences, pauses: [{ startSec: 2.5, endSec: 4 }] });
    assert.deepEqual(await readTranscript(srt), { sentences, pauses: [{ startSec: 2.5, endSec: 4 }] });
    const file = await readFile(path, "utf8");
    await writeFile(path, file.replace("The prize", "Our price").replace("00:00:05,000", "00:00:06,000"));
    const corrected = await readTranscript(srt);
    assert.deepEqual([corrected.sentences[0]!.text, corrected.sentences[0]!.words!.map(({ startSec }) => startSec)], ["Our price doubled.", [1, 1.5, 2]]);
    assert.equal(corrected.sentences[1]!.words, undefined, "its time was changed by hand");
    // A subtitle file from elsewhere, or a damaged note, is only a subtitle file.
    assert.equal((await readTranscript({ ...srt, owned: undefined })).pauses, undefined);
    await writeFile(join(home, "talk.json"), "{");
    assert.equal((await readTranscript(srt)).pauses, undefined);
});
