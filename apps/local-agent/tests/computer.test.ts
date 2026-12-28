import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { AccountVideos } from "../src/account-videos";
import type { Cloud } from "../src/cloud";
import { LocalJobs } from "../src/jobs";
import { Library, UserError } from "../src/library";
import { Computer, adviseServices, testProcessor, type ComputerDeps, type ComputerFacts, type ComputerTest } from "../src/performance";
import { createLocalServer } from "../src/server";
import { localTools } from "../src/tools";
import { wav } from "./fixtures";

const mac: ComputerFacts = { processor: "Apple M2 Pro", cores: 12, memoryGb: 32, system: "macOS", arch: "arm64" };
const tested = (more: Partial<ComputerTest> = {}, facts: Partial<ComputerFacts> = {}): ComputerTest => ({ version: 1, facts: { ...mac, ...facts }, processor: 12.2, videos: { "1080p": 3.5 }, ...more });
const recommended = (test: ComputerTest | undefined, { cloud = true, measured = {}, freeDiskGb = 100 } = {}) => {
    const { captions, clips, videos } = adviseServices({ test, measured }, { cloud, freeDiskGb });
    return [captions.recommended, clips.recommended, videos.recommended];
};

test("a strong computer does everything, a weak one less, and nothing is promised that isn't there", () => {
    assert.deepEqual(recommended(tested()), ["accurate", "1080p", "1080p"]);
    // An ordinary PC: the fast model writes down an hour in about 8 minutes, the accurate one takes 20.
    const pc = { processor: 16, videos: { "1080p": 1.4 } }, x64 = { arch: "x64", memoryGb: 16, cores: 16 };
    assert.deepEqual(recommended(tested(pc, x64)), ["fast", "1080p", "1080p"]);
    assert.match(adviseServices({ test: tested(pc, x64) }, { cloud: true }).captions.options[1]!.note, /An hour of talk takes about 8 minutes/);
    // An old laptop: two cores, little memory.
    const old = tested({ processor: 1.5, videos: { "1080p": 0.4, "720p": 0.7 } }, { arch: "x64", memoryGb: 4, cores: 2 });
    assert.deepEqual(recommended(old), ["off", "720p", "720p"]);
    const crawling = tested({ videos: { "1080p": 0.05, "720p": 0.1 } });
    assert.deepEqual([recommended(crawling)[2], recommended(crawling, { cloud: false })[2]], ["online", "720p"]);
    // A browser that can't make MP4 files.
    const none = tested({ videos: undefined, noVideos: true });
    assert.deepEqual([recommended(none).slice(1), recommended(none, { cloud: false })[2]], [["off", "online"], "720p"]);
    assert.equal(adviseServices({ test: none }, { cloud: false }).videos.options.some(({ choice }) => choice === "online"), false, "without an account there is nothing online");
    assert.equal(recommended(tested(), { freeDiskGb: 0 })[0], "off", "no room for a model");
    // Not tested yet: careful, not refused.
    assert.deepEqual(recommended(undefined), ["fast", "1080p", "1080p"]);
});

test("real work takes the place of the estimate", () => {
    assert.deepEqual(recommended(tested(), { measured: { accurate: 2, "1080p": 0.5, "720p": 1.5 } }), ["fast", "720p", "720p"]);
});

test("the processor test gives a number, on this computer too", async () => {
    assert.ok(await testProcessor(2) > 0);
});

async function computer(t: TestContext, { videos = async () => ({ videos: { "1080p": 3.5 } }), cloud = false, facts = () => mac }: { videos?: ComputerDeps["testVideos"]; cloud?: boolean; facts?: () => ComputerFacts } = {}) {
    const home = await mkdtemp(join(tmpdir(), "fantasmai-computer-"));
    t.after(() => rm(home, { recursive: true, force: true }));
    let tests = 0;
    const open = () => new Computer(home, { cloud, facts, testProcessor: async () => 12.2, testVideos: async (signal) => { tests++; return videos(signal); } });
    return { home, open, tests: () => tests };
}

test("a computer is tested once, again when it changed, and one that couldn't be is tried the next time", async (t) => {
    let facts = mac, broken = true;
    const { home, open, tests } = await computer(t, { facts: () => facts, videos: async () => { if (broken) throw new UserError("No Chrome or Edge was found."); return { videos: { "1080p": 3.5 } }; } });
    const first = open();
    assert.match((await first.test())!, /No Chrome/);
    broken = false;
    assert.match((await first.test())!, /No Chrome/, "the next question isn't kept waiting for the same");
    await first.test({ again: true });
    assert.deepEqual(await Promise.all([first.test(), first.test()]), [undefined, undefined]);
    assert.equal(tests(), 2);
    await open().test();
    assert.equal(tests(), 2, "kept for the next start");
    await first.measured("accurate", 600, 400_000);
    await first.measured("accurate", 5, 10);
    assert.equal(JSON.parse(await readFile(join(home, "performance.json"), "utf8")).measured.accurate, 1.5, "something short says nothing about speed");
    await first.choose({ captions: "off" });
    facts = { ...mac, memoryGb: 64 };
    await open().test();
    const saved = JSON.parse(await readFile(join(home, "performance.json"), "utf8"));
    assert.deepEqual([tests(), saved.measured, saved.choices.captions], [3, undefined, "off"], "another computer's speeds go, the user's choice stays");
    await writeFile(join(home, "performance.json"), "{broken");
    assert.equal(await open().choices(), undefined);
});

test("an answer doesn't wait for a test that takes long, and two that ask at once share it", async (t) => {
    let finish!: () => void;
    const { open, tests } = await computer(t, { videos: () => new Promise((resolve) => { finish = () => resolve({ videos: { "1080p": 3 } }); }) }), one = open();
    const [first, second] = await Promise.all([one.testSoon(false, 30), one.testSoon(false, 30)]);
    assert.match(`${first} ${second}`, /still being tested.*still being tested/);
    finish();
    assert.deepEqual([await one.testSoon(), tests()], [undefined, 1]);
});

type Answer = { started?: boolean; services?: { service: string; recommended: string; chosen?: string }[]; chosen?: Record<string, string>; warnings?: string[]; next?: string; job?: { status: string } };

test("the first long job asks what runs here, and the tools follow the answer", async (t) => {
    const { home, open } = await computer(t), library = await Library.open(home, async (files) => new Map(files.map((file) => [file.id, { kind: "audio", durationSec: 2, decodable: true } as never])));
    const jobs = new LocalJobs(), started: string[] = [];
    jobs.start = ((kind: string, title: string) => { started.push(`${kind} ${title}`); return { id: "l_1", kind, title, status: "succeeded", progress: 1 }; }) as never;
    jobs.get = (async () => ({ id: "l_1", kind: "transcript", title: "", status: "succeeded", progress: 1 })) as never;
    const client = new Client({ name: "test", version: "1" }), [here, there] = InMemoryTransport.createLinkedPair();
    await createLocalServer(localTools({ library, jobs, cloud: null, page: "", speech: { headers: {}, files: {}, downloads: {} as never }, computer: open() }), null).connect(there);
    await client.connect(here);
    t.after(() => client.close());
    const call = async (name: string, args: Record<string, unknown> = {}) => {
        const result = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[]; structuredContent?: Answer };
        return { text: result.content[0]!.text, error: Boolean(result.isError), answer: result.structuredContent ?? {} };
    };
    await writeFile(join(home, "talk.wav"), wav(2, 200));
    const media = (await library.add([join(home, "talk.wav")])).added[0]!.id;

    type Plan = { video?: { id: string }; thisComputer?: { services: unknown[] }; next?: string };
    const planned = (await call("plan_video", { title: "Tides", shots: [{ html: "<h1>Hi</h1>", durationSec: 3, caption: "Hi" }] }));
    const plan = planned.answer as Plan;
    assert.ok(plan.thisComputer?.services.length === 3 && /start_video.*If you can start at once, start/s.test(plan.next!), planned.text);

    const first = await call("transcribe_media", { media });
    assert.deepEqual([first.answer.started, started.length], [false, 0]);
    assert.deepEqual(first.answer.services!.map(({ service, recommended: best }) => [service, best]), [["captions", "accurate"], ["clips", "1080p"], ["videos", "1080p"]]);
    assert.match(first.answer.next!, /user's decision, not yours.*wait for the answer.*choose_local_services.*call transcribe_media again/s);

    assert.match((await call("choose_local_services", { userDecided: true })).text, /Say what was chosen/);
    assert.match((await call("choose_local_services", { userDecided: true, videos: "online" })).text, /API key/);
    assert.deepEqual((await call("choose_local_services", { userDecided: true, recommended: true, clips: "off" })).answer.chosen, { captions: "accurate", clips: "off", videos: "1080p" });
    assert.ok(!(await call("transcribe_media", { media })).error);
    assert.equal(started.length, 1, "once chosen, it starts");
    assert.match((await call("make_clips", { media, clips: [{ startSec: 0, endSec: 1, title: "x" }], hasAiMedia: false })).text, /chose not to cut clips/);

    assert.deepEqual((await call("choose_local_services", { userDecided: true, captions: "off" })).answer.chosen, { captions: "off", clips: "off", videos: "1080p" }, "the others stay");
    assert.match((await call("transcribe_media", { media })).text, /no online version/);
    assert.ok(!(await call("transcribe_media", { media, quality: "fast" })).error, "asked for by name, it is done all the same");
    assert.match((await call("choose_local_services", { captions: "off", userDecided: false })).answer.next!, /you chose for them/, "one nobody asked about is asked at the end");
    assert.equal((await call("check_computer")).answer.services![0]!.chosen, "off");
});

test("a user who prefers the server gets it for what it can join", async (t) => {
    const { home } = await computer(t), library = await Library.open(home, async () => new Map());
    let lengthSec = 30, online = true;
    const joinOn: unknown[] = [];
    const cloud = { callTool: async (name: string, args: { joinOn?: string }) => {
        if (name === "start_video") joinOn.push(args.joinOn);
        return { content: [], structuredContent: { video: { id: "pv_1", status: "planned", lengthSec } } };
    } } as unknown as Cloud;
    const videos = new AccountVideos({ library, jobs: new LocalJobs(), cloud, renderStory: async () => { throw new Error("not here"); }, joinsOnline: async () => online });
    await videos.call("start_video", { id: "pv_1" });
    lengthSec = 400;
    await videos.call("start_video", { id: "pv_1" });
    await videos.call("start_video", { id: "pv_1", joinOn: "device" });
    online = false;
    await videos.call("start_video", { id: "pv_1" });
    assert.deepEqual(joinOn, ["server", "computer", "device", "computer"]);
});
