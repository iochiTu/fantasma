import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fingerprintsOf, type FormatDescription, type VideoStudy } from "@fantasmai/contracts";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { AccountVideos, ownAfter, type AccountVideosDeps } from "../src/account-videos";
import type { Cloud } from "../src/cloud";
import { Formats } from "../src/formats";
import type { FreeVideo } from "../src/free-videos";
import { LocalJobs } from "../src/jobs";
import { Library } from "../src/library";
import { OwnVideos, bestFirst, ownVideoWarnings, shotLengths, skipOpening, type OwnVideosDeps } from "../src/own-videos";
import type { LocalRenderInput } from "../src/plan";
import { png, wav } from "./fixtures";

/** A library with a 12 s video, a photo and a recording of 5 s. */
async function files(t: TestContext) {
    const folder = await mkdtemp(join(tmpdir(), "fantasmai-videos-"));
    t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 3 }));
    const library = await Library.open(join(folder, "home"), async (list) => new Map(list.map((file) => [file.id, file.contentType.startsWith("image/") ? { kind: "image", width: 8, height: 8, decodable: true }
        : file.contentType.startsWith("video/") ? { kind: "video", durationSec: 12, width: 1920, height: 1080, decodable: true } : { kind: "audio", durationSec: 5, decodable: true }])));
    const mp4 = (tag: string) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom\0\0\0\0isommp42", "latin1"), Buffer.from(tag)]);
    await writeFile(join(folder, "pier.mp4"), mp4("pier"));
    await writeFile(join(folder, "photo.png"), png(8, 8, [9, 9, 9]));
    await writeFile(join(folder, "voice.wav"), wav(5, 200));
    const { added, refused } = await library.add(["pier.mp4", "photo.png", "voice.wav"].map((name) => join(folder, name)));
    assert.deepEqual(refused, []);
    const [video, photo, voice] = added as [typeof added[0], typeof added[0], typeof added[0]];
    return { folder, library, mp4, video, photo, voice };
}
const until = async (test: () => boolean | Promise<boolean>) => { for (let i = 0; i < 200; i++) { if (await test()) return; await new Promise((resolve) => setTimeout(resolve, 10)); } assert.fail("it didn't happen"); };

test("shots last as long as their words need, stretched towards the length asked for but not past their video", () => {
    assert.deepEqual(shotLengths([{ caption: "Two words" }, { durationSec: 7 }, { voiceSec: 5 }, { trimmedSec: 3, most: 9 }]), [2.5, 7, 5.4, 3]);
    assert.deepEqual(shotLengths([{ caption: "a" }, { caption: "b" }, { durationSec: 5 }], 15), [5, 5, 5]);
    assert.deepEqual(shotLengths([{ caption: "a", most: 3 }, { voiceSec: 6 }], 8), [2.2, 6.4], "a voice is never cut to save time");
    assert.deepEqual([skipOpening(60, 4), skipOpening(7, 4), skipOpening(3, 4)], [5, 1, 0]);
    const found = [{ title: "tiny", durationSec: 30, width: 320, height: 240 }, { title: "short", durationSec: 2, width: 1920, height: 1080 }, { title: "good", durationSec: 30, width: 1920, height: 1080 }, { title: "a flash", durationSec: 0.4 }] as FreeVideo[];
    assert.deepEqual(bestFirst(found, 4).map((video) => video.title), ["good", "tiny", "short"]);
    assert.deepEqual(ownVideoWarnings([{ find: "x", found: [] }, { html: "<p>" }], [7, 3], 30).length, 4);
});

/** What a plan without an account needs from the rest of the app. */
function maker(library: Library, mp4: (tag: string) => Buffer, over: Partial<OwnVideosDeps> = {}) {
    const did = { searched: [] as string[], downloaded: [] as string[], pages: [] as { html?: string; durationSec: number }[], renders: [] as LocalRenderInput[] };
    const jobs = new LocalJobs();
    const add = async (name: string, more = {}) => { const path = join(library.home, name); await writeFile(path, mp4(name)); return (await library.add([path], { owned: true, ...more })).added[0]!; };
    const deps: OwnVideosDeps = {
        library, jobs, formats: new Formats(library.home, ""),
        find: async (query) => { did.searched.push(query); return query === "nothing" ? [] : [1, 2, 3].map((n) => ({ title: `${query} ${n}`, downloadUrl: `https://x/${query}${n}.webm`, pageUrl: "https://x", license: "CC BY 4.0", durationSec: 12, width: 1920, height: 1080 })); },
        download: async (video) => { did.downloaded.push(video.title); return add(`${video.title}.mp4`, { source: { url: video.downloadUrl } }); },
        codeClip: async ({ html, durationSec }) => { did.pages.push({ html, durationSec }); return { media: (await add(`page${did.pages.length}.mp4`)).id, problems: [] }; },
        aiReady: async () => ({ mostSec: 5, notReady: "not in this test" }), aiClip: async () => { throw new Error("not in this test"); },
        music: async () => ({ id: "m_music", volume: 0.2 }),
        render: async (input) => { did.renders.push(input); return { result: { media: "m_done", path: "/videos/done.mp4", durationSec: 14 }, warnings: [] }; },
        ...over,
    };
    return { did, jobs, videos: new OwnVideos(deps) };
}
test("shots made by AI on this computer are made once, no longer than the model can, and anew when asked", async (t) => {
    const { library, mp4 } = await files(t);
    const asked: { prompt: string; seconds: number }[] = [];
    const { did, videos } = maker(library, mp4, {
        aiReady: async () => ({ mostSec: 5 }),
        aiClip: async ({ prompt, seconds }) => { asked.push({ prompt, seconds }); const path = join(library.home, `ai${asked.length}.mp4`); await writeFile(path, mp4(`ai${asked.length}`)); return { media: (await library.add([path], { ai: true })).added[0]!.id }; },
    });
    const plan = await videos.plan({ title: "Foxes", shots: [{ ai: "A fox in snow", caption: "Foxes hear mice under the snow from forty metres away, all through the long winter" }, { html: "<p>", durationSec: 3 }] }) as View;
    assert.match(plan.warnings!.join(" "), /One AI clip is made on this computer/);
    const { id } = plan.video;
    assert.equal((await videos.start(id, 5) as View).video.status, "done");
    assert.deepEqual(asked, [{ prompt: "A fox in snow", seconds: 5 }]);
    assert.ok(did.renders[0]!.clips[0]!.endSec! <= 5);
    await videos.change({ id, shots: [{ shot: 2, durationSec: 4 }] });
    await videos.start(id, 5);
    assert.equal(asked.length, 1, "it isn't made a second time");
    await videos.change({ id, shots: [{ shot: 1, another: true }] });
    await videos.start(id, 5);
    assert.deepEqual([asked.length, did.renders.length], [2, 3]);
    await assert.rejects(videos.plan({ title: "x", shots: [{ ai: "x", find: "y" }] }), /exactly one of media, find, html, file or ai/);
});

type View = { video: { id: string; status: string; error?: string; file?: { path: string } }; script?: { shot: number; shows?: { title: string } }[]; warnings?: string[]; next: string };

test("without an account: found videos, own files and pages become one video, and a change makes only what changed", async (t) => {
    const { library, mp4, video, voice } = await files(t);
    const { did, videos } = maker(library, mp4);
    const plan = await videos.plan({ title: "Tides", targetSec: 15, shots: [
        { find: "waves", caption: "The sea never stops" }, { find: "waves", caption: "Twice a day it rises" }, { media: video.id, startSec: 2, endSec: 6, caption: "Our pier" }, { html: "<h1>6 hours</h1>", durationSec: 4 }, { media: video.id, voice: voice.id },
    ] }) as View;
    assert.equal(plan.video.status, "planned");
    assert.deepEqual(plan.script!.slice(0, 2).map((shot) => shot.shows?.title), ["waves 1", "waves 2"], "the same video isn't shown twice");
    assert.match(plan.next, /free/);
    assert.deepEqual(did.downloaded, [], "a plan downloads nothing");

    const done = await videos.start(plan.video.id, 5) as View;
    assert.equal(done.video.status, "done", JSON.stringify(done));
    assert.match(done.next, /m_done/);
    const [first] = did.renders;
    assert.deepEqual(first!.clips.map((clip) => [clip.sound, clip.caption]), [[false, "The sea never stops"], [false, "Twice a day it rises"], [true, "Our pier"], [undefined, undefined], [false, undefined]]);
    assert.deepEqual([first!.clips[2]!.startSec, first!.clips[2]!.endSec, first!.music!.media, first!.captionLook], [2, 6, "m_music", "viral"]);
    assert.ok(first!.clips[0]!.startSec! > 0, "past the opening of a found video");

    await assert.rejects(videos.start(plan.video.id), /finished/);
    const changed = await videos.change({ id: plan.video.id, shots: [{ shot: 2, another: true }, { shot: 5, remove: true }], add: [{ after: 4, find: "harbour", caption: "And it goes on" }], captions: "drama" }) as View;
    assert.deepEqual([changed.video.status, changed.script!.map((shot) => shot.shows).map((shows) => typeof shows === "object" ? shows.title : shows)], ["planned", ["waves 1", "waves 3", undefined, "your page", "harbour 1"]]);
    const again = await videos.start(plan.video.id, 5) as View;
    assert.equal(again.video.status, "done");
    assert.deepEqual([did.downloaded, did.pages.length], [["waves 1", "waves 2", "waves 3", "harbour 1"], 1]);
    // It is on disk: another start of the app finds it.
    const later = maker(library, mp4).videos;
    assert.equal(((await later.get(undefined)) as { videos: { id: string }[] }).videos[0]!.id, plan.video.id);
});

test("without an account: what is missing is said, a dead link makes room for the next video, and a stop keeps what is ready", async (t) => {
    const { library, mp4, video, photo } = await files(t);
    const { UserError } = await import("../src/library");
    const base = maker(library, mp4);
    const flaky = maker(library, mp4, { download: async (found, work) => { if (found.title.endsWith("1")) throw new UserError("Gone."); return (base as unknown as { videos: { deps: OwnVideosDeps } }).videos["deps"].download(found, work); } });
    const plan = await flaky.videos.plan({ title: "A", shots: [{ find: "nothing", caption: "x" }, { find: "hills", caption: "y" }] }) as View;
    assert.match(plan.warnings!.join(), /Shot 1: no free video was found for "nothing"/);
    await assert.rejects(flaky.videos.start(plan.video.id), /Shot 1 shows nothing yet/);
    await flaky.videos.change({ id: plan.video.id, shots: [{ shot: 1, media: photo.id }] });
    const done = await flaky.videos.start(plan.video.id, 5) as View;
    assert.equal(done.video.status, "done", JSON.stringify(done));
    assert.deepEqual([base.did.downloaded, flaky.did.renders[0]!.clips[0]!.durationSec], [["hills 2"], 2.5]);

    await assert.rejects(base.videos.plan({ title: "B", shots: [{ caption: "nothing to see" }] }), /Shot 1 needs exactly one of/);
    await assert.rejects(base.videos.plan({ title: "B", shots: [{ media: video.id, find: "x" }] }), /not media and find/);
    await assert.rejects(base.videos.plan({ title: "B", shots: [{ file: "/nowhere/index.html" }] }), /nothing is at/);
    await assert.rejects(base.videos.change({ id: plan.video.id, shots: [{ shot: 9, caption: "x" }] }), /no shot 9/);

    const slow = maker(library, mp4, { render: (_input, { signal }) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason as Error))) });
    const long = await slow.videos.plan({ title: "C", shots: [{ media: video.id }] }) as View;
    assert.equal((await slow.videos.start(long.video.id) as View).video.status, "running");
    await assert.rejects(slow.videos.change({ id: long.video.id, title: "D" }), /being made/);
    assert.equal((await slow.videos.stop(long.video.id) as View).video.status, "stopped");
});

test("without an account: when the free videos can't be searched it says so, not that there are none, and starting searches again", async (t) => {
    const { library, mp4 } = await files(t);
    const { SearchUnavailable } = await import("../src/free-videos");
    let online = false, asked = 0;
    const base = maker(library, mp4), { find } = (base.videos as unknown as { deps: OwnVideosDeps }).deps;
    const { videos, did } = maker(library, mp4, { find: async (query, limit) => { asked++; if (!online) throw new SearchUnavailable("Wikimedia can't be reached."); return find(query, limit); } });
    const plan = await videos.plan({ title: "Tides", shots: ["waves", "boats", "hills", "rain"].map((words) => ({ find: words, caption: "x" })) }) as View;
    assert.deepEqual([asked, plan.warnings!.length], [1, 1], "the others don't wait for it as well");
    assert.match(plan.warnings![0]!, /Shot 1, 2, 3, 4: the free videos couldn't be searched. Wikimedia can't be reached/);
    await assert.rejects(videos.start(plan.video.id), /can't be reached.*The plan is kept/);
    online = true;
    // Asked twice at once, as assistants do that stopped waiting for the first answer.
    const [done] = await Promise.all([videos.start(plan.video.id, 5), videos.start(plan.video.id, 5)]) as View[];
    assert.deepEqual([done!.video.status, did.renders.length], ["done", 1], JSON.stringify(done));
});

test("the user's files stay with their shots through a change and into a copy", () => {
    const before = { s2: { shot: 2, media: "m_a" }, s4: { shot: 4, media: "m_b" } };
    assert.deepEqual(ownAfter({ before, removed: [1], shots: [{ shot: 1, shotId: "s2" }, { shot: 3, shotId: "s4" }] }), { s2: { shot: 1, media: "m_a" }, s4: { shot: 3, media: "m_b" } });
    assert.deepEqual(ownAfter({ before, copied: true, removed: [1], shots: [{ shot: 1, shotId: "n1" }, { shot: 2 }, { shot: 3, shotId: "n3" }] }), { n1: { shot: 1, media: "m_a" }, n3: { shot: 3, media: "m_b" } });
    assert.deepEqual(ownAfter({ before, given: [{ shot: 2, own: null }, { shot: 5, own: { media: "m_c" } }, { shot: "s4", own: { media: "m_d" } }], shots: [{ shot: 4, shotId: "s4" }, { shot: 5, shotId: "s5" }] }), { s4: { shot: 4, media: "m_d" }, s5: { shot: 5, media: "m_c" } });
});

/** The server as the local app sees it. `state` is what get_video answers next. */
function account(t: TestContext, library: Library, over: Partial<AccountVideosDeps> = {}) {
    const calls: { name: string; args: Record<string, unknown> }[] = [], uploads: string[] = [];
    const now = { answer: { video: { id: "pv_1", storyId: "st_1", status: "planned" }, next: "" } as Record<string, unknown> };
    const cloud = {
        asset: async (id: string) => { if (!uploads.includes(id)) throw new Error("gone"); return { id }; },
        upload: async (path: string) => { uploads.push(`a_${uploads.length + 1}`); assert.match(path, /photo\.png|voice\.wav/); return { id: uploads.at(-1) }; },
        callTool: async (name: string, args: Record<string, unknown>): Promise<CallToolResult> => {
            calls.push({ name, args });
            await new Promise((resolve) => setTimeout(resolve, 5));
            if (name === "stop_video" && args.joinedOnComputerSec) now.answer = { video: { id: "pv_1", storyId: "st_1", status: "done", onUsersComputer: true } };
            return { content: [], structuredContent: now.answer };
        },
    } as unknown as Cloud;
    const jobs = new LocalJobs(), ended = new AbortController(), rendered: unknown[] = [];
    t.after(() => ended.abort());
    const videos = new AccountVideos({
        library, jobs, cloud, ended: ended.signal, timing: { heartbeatMs: 20, retryMs: 10 },
        renderStory: async (input) => {
            rendered.push(input);
            return { job: jobs.start("render", "x", async () => { await new Promise((resolve) => setTimeout(resolve, 60)); const path = join(library.home, "joined.mp4"); await writeFile(path, "x"); return { media: "m_j", path, durationSec: 21.5, attribution: ["\"Pier\" by A"] }; }), details: {} };
        },
        ...over,
    });
    return { videos, calls, now, uploads, rendered, ended, jobs, call: async (name: string, args: Record<string, unknown>) => (await videos.call(name, args)).structuredContent as Record<string, any> };
}
const joinable = (ownShots: { shot: number; shotId: string }[]) => ({ video: { id: "pv_1", storyId: "st_1", status: "running", step: "render" }, joinOnComputer: { storyId: "st_1", ownShots }, next: "" });

test("with an account: videos stay here, photos are sent once and said so, and the video is joined in the background", async (t) => {
    const { library, video, photo } = await files(t);
    const { videos, calls, now, rendered, call } = account(t, library);
    now.answer = { ...now.answer, script: [{ shot: 1 }, { shot: 2, shotId: "s2" }] };
    const input = { brief: "x", script: { cast: [{ name: "Toy", refAssetIds: [photo.id] }], scenes: [{ shots: [{ description: "a", pictureAssetId: photo.id }, { description: "b", videoAssetId: video.id, startSec: 2, endSec: 5 }] }] } };
    const plan = await call("plan_video", input);
    assert.deepEqual([plan.uploaded, calls[0]!.args.script], [["photo.png"], { cast: [{ name: "Toy", refAssetIds: ["a_1"] }], scenes: [{ shots: [{ description: "a", pictureAssetId: "a_1" }, { description: "b", videoOnComputer: true, durationSec: 3 }] }] }]);
    assert.equal((await call("plan_video", input)).uploaded, undefined, "sent once");
    await assert.rejects(call("plan_video", { script: { scenes: [{ shots: [{ description: "a", videoAssetId: photo.id }] }] } }), /pictureAssetId/);

    // A logo is sent the same way, and what names no file goes on as it is.
    await call("save_brand", { logoAssetId: photo.id, handle: "@a" });
    assert.deepEqual(calls.at(-1), { name: "save_brand", args: { logoAssetId: "a_1", handle: "@a" } });
    assert.equal((await call("make_cover", { id: "pv_1", title: "Our pier" })).uploaded, undefined);

    now.answer = joinable([{ shot: 2, shotId: "s2" }]);
    await call("start_video", { id: "pv_1", maxCredits: 50 });
    assert.deepEqual(calls.find((item) => item.name === "start_video")!.args, { joinOn: "computer", id: "pv_1", maxCredits: 50 });
    // Nobody asks: it is joined and reported all the same.
    await until(() => calls.some((item) => item.name === "stop_video"));
    assert.deepEqual(rendered, [{ storyId: "st_1", shotClips: [{ shotId: "s2", media: video.id, startSec: 2, endSec: 5 }] }]);
    assert.deepEqual(calls.find((item) => item.name === "stop_video")!.args, { id: "pv_1", joinedOnComputerSec: 21.5 });
    assert.ok(calls.filter((item) => item.args.joiningOnComputer).length >= 2, "it says that it is still at it");
    const done = await call("get_video", { id: "pv_1" });
    assert.deepEqual([done.video.file.media, done.video.file.attribution, /view_local_media \(id "m_j"\)/.test(done.next)], ["m_j", ["\"Pier\" by A"], true]);
    await until(async () => !(JSON.parse(await readFile(join(library.home, "account-videos", "pv_1.json"), "utf8")) as { following?: boolean }).following);
    assert.equal(rendered.length, 1);
    void videos;
});

test("with an account: two that want to join it at the same moment share one job", async (t) => {
    const { library } = await files(t), made = account(t, library);
    made.now.answer = joinable([]);
    const answers = await Promise.all([made.call("get_video", { id: "pv_1" }), made.call("get_video", { id: "pv_1" }), made.call("start_video", { id: "pv_1", maxCredits: 5 })]);
    assert.doesNotMatch(JSON.stringify(answers), /Another assistant/);
    assert.equal(made.rendered.length, 1);
});

test("with an account: a restarted app goes on, one that fails leaves it to the server, and a file from elsewhere is asked for", async (t) => {
    const { library } = await files(t);
    const first = account(t, library);
    first.now.answer = { video: { id: "pv_1", storyId: "st_1", status: "running", step: "clips" } };
    await first.call("start_video", { id: "pv_1", maxCredits: 5 });
    first.ended.abort();
    await until(() => first.calls.length >= 2);
    const second = account(t, library);
    second.now.answer = joinable([]);
    await second.videos.resume();
    await until(() => second.calls.some((item) => item.name === "stop_video"));
    assert.equal(first.rendered.length, 0);

    const broken = account(t, library, { renderStory: async () => ({ job: jobs.start("render", "x", async () => { throw new Error("no browser"); }), details: {} }) });
    const jobs = broken.jobs;
    broken.now.answer = { video: { ...joinable([]).video, id: "pv_2" }, joinOnComputer: { storyId: "st_1", ownShots: [] } };
    assert.match((await broken.call("get_video", { id: "pv_2", waitSeconds: 1 })).next, /The server does it in a few minutes/);
    broken.now.answer = { video: { ...joinable([]).video, id: "pv_2" }, joinOnComputer: { storyId: "st_1", ownShots: [{ shot: 3, shotId: "sx" }] } };
    assert.match((await broken.call("get_video", { id: "pv_2" })).next, /Shot 3 plays a file that was given on another computer/);

    const listed = second.videos.describe({ name: "stop_video", description: "Stops.", inputSchema: { type: "object", properties: { id: { type: "string" }, joinedOnComputerSec: { type: "number" }, shots: { type: "array", items: { type: "object", properties: { videoOnComputer: {}, note: {} } } } } } } as Tool);
    assert.deepEqual([Object.keys(listed.inputSchema.properties!), JSON.stringify(listed).includes("videoOnComputer")], [["id", "shots"], false]);
});

const ORIGINAL = "Everyone is asleep. My day just started. Two hundred boxes of fish. Two hours to clean them all.";
const measured = (more: Partial<VideoStudy> = {}): VideoStudy => ({ whose: "someone_else", durationSec: 20, width: 720, height: 1280, cuts: [3, 8, 12, 16], speech: { words: 17, spokenSec: 8 }, fingerprints: fingerprintsOf(ORIGINAL), marks: [], ...more });
const described: FormatDescription = {
    name: "Counting a small job", hook: { type: "surprise", shows: "one object that says how early it is" },
    parts: [{ role: "opens on the odd hour", untilSec: 3 }, { role: "counts the work in numbers", untilSec: 20 }], captions: { look: "karaoke" }, sound: { music: "none" },
};

test("a format is kept here without the original's words, and a plan follows it but may not repeat it", async (t) => {
    const { folder, library, mp4, video, photo } = await files(t);
    const formats = new Formats(library.home, ""), studyId = formats.idOf(video);
    await formats.saveStudy({ id: studyId, media: video.id, name: video.name, study: measured() });
    const saved = await formats.save(studyId, described);
    assert.equal((await formats.save(studyId, { ...described, look: "warm lamps" })).id, saved.id, "saved again under the same name, it is the same one");
    assert.doesNotMatch(await readFile(join(library.home, "formats", `${saved.id}.json`), "utf8"), /asleep|boxes/);
    await assert.rejects(formats.save(studyId, { ...described, parts: [{ role: "two hundred boxes of fish two hours to clean", untilSec: 20 }] }), /parts\.0\.role repeats the original/);
    await assert.rejects(formats.save("st_none", described), /study_video/);
    await assert.rejects(formats.get("../library"), /no format/);

    const { videos } = maker(library, mp4, { formats });
    const shots = ["The oven is hot at four", "Ninety loaves by six", "Flour in every pocket"].map((caption) => ({ media: photo.id, caption }));
    const plan = await videos.plan({ title: "Bread", formatId: saved.id, shots }) as View & { video: { aspectRatio?: string } };
    assert.equal(plan.video.status, "planned");
    assert.ok(JSON.stringify(plan).includes("9:16"), "the shape comes from the format");
    await assert.rejects(videos.plan({ title: "Bread", formatId: saved.id, shots: [{ media: photo.id, caption: "Everyone is asleep. My day" }, { media: photo.id, caption: "just started. Two hundred loaves" }] }), /shot 1 "Everyone is asleep/i);
    await writeFile(join(folder, "copy.html"), "<style>p{}</style><p>Two hours to <b>clean</b> them all.</p><p>Everyone</p>");
    await assert.rejects(videos.plan({ title: "Bread", formatId: saved.id, shots: [{ media: photo.id, caption: "Two hundred boxes of fish." }, { file: join(folder, "copy.html"), durationSec: 3 }] }), /repeats the video/);
    await assert.rejects(videos.plan({ title: "Bread", formatId: saved.id, shots: [{ html: "<p>My day just started. Two hundred boxes of fish.</p>", durationSec: 3 }] }), /shot 1 "/);
    await assert.rejects(videos.plan({ title: "Bread", formatId: saved.id, shots: [{ media: video.id, caption: "Look" }] }), /someone else's video/);
    await assert.rejects(videos.change({ id: plan.video.id, shots: [{ shot: 1, caption: "My day just started two hundred boxes of" }] }), /repeats the video/);

    // It turns out to be the user's own: then it may be used and said again.
    await formats.saveStudy({ id: studyId, media: video.id, name: video.name, study: measured({ whose: "mine", fingerprints: [] }) });
    const own = await formats.save(studyId, { ...described, name: "Mine" });
    await videos.plan({ title: "Bread", formatId: own.id, shots: [{ media: video.id, caption: "Everyone is asleep. My day just started. Two hundred boxes." }] });
    assert.deepEqual((await formats.list()).length, 2);
    await formats.delete(own.id);
    assert.deepEqual((await formats.list()).map(({ id }) => id), [saved.id]);
});

test("with an account, someone else's video stays out, and a format saved here goes along", async (t) => {
    const { library, video, photo } = await files(t), refused: string[] = [];
    const { call, calls } = account(t, library, { originals: {
        isOthers: async (item) => item.id === video.id, refusePictures: async (items) => { refused.push(...items.map(({ id }) => id)); if (refused.length > 1) throw new Error("someone else's picture"); }, formatInAccount: async (id) => `vf_${id}`,
    } });
    await call("plan_video", { brief: "x", formatId: "f_12", script: { cast: [{ name: "Omar", refAssetIds: [photo.id] }] } });
    assert.equal(calls.at(-1)!.args.formatId, "vf_f_12");
    assert.deepEqual(refused, [photo.id], "pictures are looked at before they are sent");
    await assert.rejects(call("plan_video", { brief: "x", script: { cast: [{ name: "Omar", refAssetIds: [photo.id] }] } }), /someone else's picture/);
    await assert.rejects(call("plan_video", { brief: "x", script: { scenes: [{ shots: [{ description: "y", videoAssetId: video.id }] }] } }), /studied as someone else's/);
    await call("plan_video", { brief: "x", formatId: "vf_9" });
    assert.equal(calls.at(-1)!.args.formatId, "vf_9");
});
