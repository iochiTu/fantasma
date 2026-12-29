import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { studioHere } from "../src/ai-clips";
import { Comfy, comfyAddresses, failure } from "../src/comfy";
import { findGraphics, nvidiaCards, windowsCards } from "../src/graphics";
import { IMAGE_MODELS } from "../src/image-models";
import { LocalJobs } from "../src/jobs";
import { Library } from "../src/library";
import { Computer, adviseServices } from "../src/performance";
import { createLocalServer } from "../src/server";
import { localTools } from "../src/tools";
import { LOCAL_VIDEO_MODELS, VIDEO_MODELS, modelFiles, nearestShape, newEnough, type Graphics, type Graph, type ModelFile } from "../src/video-models";

const card = (memoryGb: number, maker: Graphics["maker"] = "nvidia"): Graphics => ({ name: "Card", memoryGb, maker });
const ALL = [...Object.values(VIDEO_MODELS), ...Object.values(IMAGE_MODELS)].flatMap(({ files }) => Object.values(files) as ModelFile[]);
const everything = (folder: string) => ALL.filter((file) => file.folder === folder).map(({ names }) => names[0]!);

test("a graphics card is found on each system, the one with the most memory first", async () => {
    assert.deepEqual(nvidiaCards("NVIDIA GeForce RTX 4090, 24564\r\nNVIDIA T400, 2048\n").map(({ name, memoryGb }) => [name, memoryGb]), [["NVIDIA GeForce RTX 4090", 24], ["NVIDIA T400", 2]]);
    assert.deepEqual(nvidiaCards("NVIDIA-SMI has failed because it couldn't communicate with the NVIDIA driver.\n"), []);
    const registry = `\r\nHKEY_LOCAL_MACHINE\\SYSTEM\\...\\0000\r\n    DriverDesc    REG_SZ    AMD Radeon RX 7900 XTX\r\n    HardwareInformation.qwMemorySize    REG_QWORD    0x5fd000000\r\n\r\nHKEY_LOCAL_MACHINE\\SYSTEM\\...\\0001\r\n    DriverDesc    REG_SZ    Microsoft Remote Display Adapter\r\n`;
    assert.deepEqual(windowsCards(registry), [{ name: "AMD Radeon RX 7900 XTX", memoryGb: 24, maker: "amd" }]);
    assert.equal((await findGraphics("win32", async (command) => command === "reg" ? registry : ""))?.maker, "amd");
    assert.equal((await findGraphics("linux", async () => "NVIDIA T400, 2048\nNVIDIA GeForce RTX 4090, 24564"))?.memoryGb, 24);
});

test("only a strong graphics card is offered AI clips, and never by itself the model with conditions", () => {
    const facts = (memoryGb: number) => ({ version: 1, facts: { processor: "x", cores: 16, memoryGb, system: "Windows", arch: "x64" } });
    const advice = (graphics: Graphics | undefined, ram: number, more = {}) => {
        const { recommended, options } = adviseServices({ test: facts(ram) }, { cloud: false, graphics, comfyui: true, ...more }).aiClips;
        return [recommended, ...options.slice(0, 2).map(({ works }) => works)];
    };
    assert.deepEqual(advice(card(24), 64), ["wan-2.2", "well", "well"]);
    assert.deepEqual(advice(card(24), 64, { comfyui: false }), ["off", "well", "well"], "nothing is recommended that isn't there yet");
    assert.deepEqual(advice(card(16), 64), ["wan-2.2", "well", "slow"]);
    assert.deepEqual(advice(card(12), 32), ["wan-2.2", "well", "no"]);
    assert.deepEqual(advice(card(8), 16), ["off", "slow", "no"]);
    assert.deepEqual(advice(card(4), 16), ["off", "no", "no"]);
    assert.deepEqual(advice(card(32, "apple"), 32), ["off", "slow", "no"]);
    assert.deepEqual(advice(undefined, 64), ["off", "no", "no"]);
    const measured = adviseServices({ test: facts(16), measured: { "wan-2.2": 5 / 240 } }, { cloud: false, graphics: card(8), comfyui: true }).aiClips;
    assert.match(measured.options[0]!.note, /A 5-second clip takes about 4 minutes here/);
    assert.equal(measured.recommended, "wan-2.2", "real work says more than the card's name");
});

test("pictures need less of a card than clips", () => {
    const works = (graphics: Graphics | undefined, memoryGb: number, more = {}) => {
        const { recommended, options } = adviseServices({ test: { version: 1, facts: { processor: "x", cores: 16, memoryGb, system: "Windows", arch: "x64" } } }, { cloud: false, graphics, comfyui: true, ...more }).aiPictures;
        return [recommended, options[0]!.works];
    };
    assert.deepEqual(works({ name: "NVIDIA GeForce RTX 4070 Ti SUPER", memoryGb: 16, maker: "nvidia" }, 32), ["flux-2-klein", "well"]);
    assert.deepEqual(works(card(8), 16), ["flux-2-klein", "well"]);
    assert.deepEqual(works(card(8), 16, { comfyui: false }), ["off", "well"]);
    assert.deepEqual(works(card(6), 16), ["off", "slow"]);
    assert.deepEqual(works(card(4), 32), ["off", "no"]);
    assert.deepEqual(works(card(32, "apple"), 32), ["off", "slow"]);
    assert.deepEqual(works(undefined, 64), ["off", "no"]);
});

test("clips get lengths and shapes their model can make", () => {
    assert.deepEqual([2, 3.3, 5].map(VIDEO_MODELS["wan-2.2"].frames), [49, 81, 121]);
    assert.deepEqual([5, 8, 15].map(VIDEO_MODELS["minimax-h3"].frames), [124, 192, 362]);
    for (const { sizes } of Object.values(VIDEO_MODELS)) for (const size of Object.values(sizes)) for (const sides of Object.values(size)) assert.ok(sides.every((side) => side % 32 === 0), String(sides));
    assert.deepEqual([nearestShape(3000, 2000), nearestShape(1080, 1920), nearestShape(1920, 1080), nearestShape(1000, 1100)], ["16:9", "9:16", "16:9", "1:1"]);
    assert.deepEqual([newEnough("0.50.0", "0.30.0"), newEnough("0.3.46", "0.30.0"), newEnough("0.30.0", "0.30.0"), newEnough("nightly", "0.30.0"), newEnough("1.0", "0.30.0")], [true, false, true, true, true]);
});

test("a graph names only its own nodes and the files that are there", () => {
    for (const model of LOCAL_VIDEO_MODELS) for (const pictures of [{}, { firstFrame: "a.png" }, { firstFrame: "a.png", ...(VIDEO_MODELS[model].lastFrame ? { lastFrame: "b.png" } : {}) }]) {
        const { files } = modelFiles(VIDEO_MODELS[model].files, { diffusion_models: everything("diffusion_models"), text_encoders: everything("text_encoders"), vae: everything("vae"), loras: everything("loras") });
        const graph = VIDEO_MODELS[model].graph({ prompt: "x", width: 704, height: 1280, frames: 121, seed: 1, ...pictures }, files);
        for (const [id, { inputs }] of Object.entries(graph)) for (const [name, value] of Object.entries(inputs)) {
            assert.notEqual(value, undefined, `${model} ${id}.${name}`);
            if (Array.isArray(value)) assert.ok(graph[value[0]], `${model} ${id}.${name} -> ${value[0]}`);
        }
        assert.equal(Object.values(graph).filter(({ class_type }) => class_type === "LoadImage").length, Object.keys(pictures).length);
    }
    for (const references of [[], ["a.png"], ["a.png", "b.png", "c.png"]]) {
        const { files, missing } = modelFiles(IMAGE_MODELS["flux-2-klein"].files, { diffusion_models: ["flux/flux-2-klein-4b.safetensors"], text_encoders: everything("text_encoders"), vae: everything("vae") });
        assert.equal(missing.length, 0, "the larger build does too");
        const graph = IMAGE_MODELS["flux-2-klein"].graph({ prompt: "x", width: 864, height: 1536, seed: 1, references }, files);
        for (const [id, { inputs }] of Object.entries(graph)) for (const [name, value] of Object.entries(inputs)) {
            assert.notEqual(value, undefined, `${id}.${name}`);
            if (Array.isArray(value)) assert.ok(graph[value[0]], `${id}.${name} -> ${value[0]}`);
        }
        // Back from the guide, each side passes every reference once.
        for (const [side, words] of [["positive", "wanted"], ["negative", "avoid"]] as const) {
            const passed: unknown[] = [];
            let at = (graph.guide!.inputs[side] as [string, number])[0];
            for (; graph[at]!.class_type === "ReferenceLatent"; at = (graph[at]!.inputs.conditioning as [string, number])[0]) passed.unshift((graph[at]!.inputs.latent as [string, number])[0]);
            assert.deepEqual([at, passed], [words, references.map((_, index) => `seen${index}`)]);
        }
    }
    const { files, missing } = modelFiles(VIDEO_MODELS["minimax-h3"].files, { diffusion_models: ["video\\minimax_h3_fl2va_pruned_w6a8.safetensors", "minimax_h3_fl2va_bf16.safetensors"], vae: everything("vae") });
    assert.equal(files.video, "video\\minimax_h3_fl2va_pruned_w6a8.safetensors", "another build does, also in a folder of its own");
    assert.deepEqual(missing.map(({ folder }) => folder), ["text_encoders"], "the quick mode isn't needed");
});

test("only an address of ComfyUI's is taken, and its errors are said in plain words", () => {
    assert.deepEqual(comfyAddresses("http://192.168.1.5:8188/"), ["http://192.168.1.5:8188"]);
    assert.throws(() => comfyAddresses("file:///etc"), /isn't an address/);
    assert.ok(comfyAddresses("").every((url) => url.startsWith("http://127.0.0.1:")));
    const said = (exception_message: string) => failure({ status: { messages: [["execution_error", { node_type: "KSampler", exception_type: "RuntimeError", exception_message }]] } });
    assert.match(said("Allocation on device 0 would exceed allowed memory"), /ran out of memory/);
    assert.match(said("bad shape"), /error in KSampler: RuntimeError bad shape/);
});

const body = async (request: IncomingMessage) => { const parts: Buffer[] = []; for await (const part of request) parts.push(part as Buffer); return Buffer.concat(parts); };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]);
/** Just enough of ComfyUI. */
async function fakeComfy(t: TestContext) {
    const state = { files: true, version: "0.50.0", never: false, error: "", graphs: [] as Graph[], uploads: 0, picture: false, stopped: [] as string[], running: "" };
    const server = createServer((request, response) => void (async () => {
        const url = new URL(request.url!, "http://x"), json = (value: unknown, status = 200) => response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
        if (url.pathname === "/system_stats") return json({ system: { comfyui_version: state.version, ram_total: 64e9 }, devices: [{ name: "cuda:0 NVIDIA GeForce RTX 4090 : cudaMallocAsync", type: "cuda", vram_total: 24 * 1024 ** 3 }] });
        if (url.pathname.startsWith("/models/")) return json(state.files ? everything(url.pathname.slice(8)) : []);
        if (url.pathname === "/upload/image") { await body(request); state.uploads++; return json({ name: "first.png", subfolder: "fantasmai", type: "input" }); }
        if (url.pathname === "/prompt") {
            state.graphs.push((JSON.parse(String(await body(request))) as { prompt: Graph }).prompt);
            if (state.error === "refused") return json({ error: { message: "Prompt outputs failed validation" }, node_errors: { made: { class_type: "KSampler", errors: [{ message: "Value not in list", details: "sampler_name" }] } } }, 400);
            state.running = `p${state.graphs.length}`;
            return json({ prompt_id: state.running });
        }
        if (url.pathname.startsWith("/history/")) {
            const id = url.pathname.slice(9);
            if (state.never) return json({});
            if (state.error) return json({ [id]: { status: { status_str: "error", messages: [["execution_error", { exception_message: state.error }]] } } });
            if (state.picture) return json({ [id]: { status: { status_str: "success", messages: [] }, outputs: { save: { images: [{ filename: "Fantasmai_00001_.png", subfolder: "", type: "output" }] } } } });
            return json({ [id]: { status: { status_str: "success", messages: [] }, outputs: { save: { images: [{ filename: "Fantasmai_00001_.mp4", subfolder: "video", type: "output" }], animated: [true] } } } });
        }
        if (url.pathname === "/queue" && request.method === "GET") return json({ queue_running: state.running ? [[0, state.running]] : [], queue_pending: [] });
        if (url.pathname === "/queue" || url.pathname === "/interrupt") { state.stopped.push(`${url.pathname} ${await body(request)}`); return json({}); }
        // The start of an MP4 file is all the library looks at.
        if (url.pathname === "/view" && state.picture) return response.writeHead(200).end(PNG);
        if (url.pathname === "/view") return response.writeHead(200).end(Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(200)]));
        return json({}, 404);
    })());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => { server.closeAllConnections(); server.close(); });
    const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { state, find: () => Comfy.find([address]) };
}

type Answer = { started?: boolean; needs?: unknown; next?: string; services?: { service: string }[]; chosen?: Record<string, string>; job?: { id: string; status: string; error?: string; result?: { file: Record<string, unknown> } }; video?: { id: string; status: string; error?: string }; warnings?: string[]; script?: { shows: string; seconds: number }[] };
async function agent(t: TestContext, find: () => Promise<Comfy | undefined>) {
    const home = await mkdtemp(join(tmpdir(), "fantasmai-ai-"));
    t.after(() => rm(home, { recursive: true, force: true }));
    const library = await Library.open(home, async (files) => new Map(files.map((file) => [file.id, { kind: file.contentType.startsWith("image") ? "image" : "video", durationSec: 5.04, width: 704, height: 1280, hasSound: false, decodable: true } as never])));
    const facts = () => ({ processor: "Intel", cores: 16, memoryGb: 64, system: "Windows", arch: "x64" });
    const computer = new Computer(home, { cloud: false, facts, testProcessor: async () => 16, testVideos: async () => ({ videos: { "1080p": 3 } }), studio: studioHere(find) });
    const client = new Client({ name: "test", version: "1" }), [here, there] = InMemoryTransport.createLinkedPair();
    await createLocalServer(localTools({ library, jobs: new LocalJobs(), cloud: null, page: "", speech: { headers: {}, files: {}, downloads: {} as never }, computer, findComfy: find }), null).connect(there);
    await client.connect(here);
    t.after(() => client.close());
    const call = async (name: string, args: Record<string, unknown> = {}) => {
        const result = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[]; structuredContent?: Answer };
        return { text: result.content[0]!.text, error: Boolean(result.isError), answer: result.structuredContent ?? {} };
    };
    return { home, library, call };
}

test("from the first question to a finished clip", async (t) => {
    const { state, find } = await fakeComfy(t);
    let open = false;
    const { home, library, call } = await agent(t, async () => open ? find() : undefined);
    const asked = await call("generate_local_video", { prompt: "A fox runs through snow", model: "wan-2.2" });
    assert.equal(asked.answer.started, false);
    assert.match(asked.answer.next!, /user's decision/);
    await call("choose_local_services", { userDecided: true, recommended: true });
    assert.equal((await call("generate_local_video", { prompt: "x" })).answer.started, false, "what nobody spoke about isn't chosen, nor turned off");
    assert.equal((await call("choose_local_services", { userDecided: true, aiClips: "wan-2.2" })).answer.chosen!.aiClips, "wan-2.2");
    assert.match((await call("generate_local_video", { prompt: "x" })).answer.next!, /ComfyUI isn't open.*comfy\.org\/download.*Wan 2\.2 5B Video Generation/s);
    open = true; state.version = "0.3.10";
    assert.match((await call("generate_local_video", { prompt: "x" })).answer.next!, /too old/);
    state.version = "0.50.0"; state.files = false;
    const empty = await call("generate_local_video", { prompt: "x" });
    assert.match(empty.answer.next!, /19 GB are missing.*Don't install programs or download/s);
    assert.equal((empty.answer.needs as unknown[]).length, 3);
    assert.equal(state.graphs.length, 0, "nothing was queued");
    state.files = true;

    await writeFile(join(home, "fox.png"), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]));
    const picture = (await library.add([join(home, "fox.png")])).added[0]!;
    const { answer, text } = await call("generate_local_video", { prompt: "A fox runs", image: picture.id, seconds: 4, seed: 7, waitSeconds: 20 });
    assert.equal(answer.job?.status, "succeeded", text);
    const file = answer.job!.result!.file, graph = state.graphs[0]!;
    assert.deepEqual([file.ai, file.seed, file.size, file.credit, state.uploads], [true, 7, "full", undefined, 1]);
    assert.deepEqual([graph.start!.inputs.width, graph.start!.inputs.height, graph.start!.inputs.length, graph.firstFile!.inputs.image], [704, 1280, 97, "fantasmai/first.png"]);
    assert.equal((await readFile(String(file.path))).subarray(4, 8).toString(), "ftyp");
    assert.ok(JSON.parse(await readFile(join(home, "performance.json"), "utf8")).measured["wan-2.2"] > 0);
    assert.match((await call("generate_local_video", { prompt: "x", seconds: 9 })).text, /at most 5 seconds/);
    assert.match((await call("generate_local_video", { prompt: "x", lastImage: picture.id })).text, /can't end on a given picture/);

    state.error = "refused";
    assert.match((await call("generate_local_video", { prompt: "x", waitSeconds: 20 })).answer.job!.error!, /didn't accept this.*KSampler: Value not in list \(sampler_name\)/);
    state.error = "CUDA out of memory";
    assert.match((await call("generate_local_video", { prompt: "x", waitSeconds: 20 })).answer.job!.error!, /ran out of memory/);
    state.error = ""; state.never = true;
    const { answer: started } = await call("generate_local_video", { prompt: "x", waitSeconds: 0 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal((await call("cancel_local_job", { id: started.job!.id })).answer.job!.status, "canceled");
    assert.deepEqual(state.stopped, [`/queue {"delete":["${state.running}"]}`, `/interrupt {"prompt_id":"${state.running}"}`], "only this one is stopped");
    await call("choose_local_services", { userDecided: true, aiClips: "off" });
    assert.match((await call("generate_local_video", { prompt: "x" })).text, /chose not to make AI clips/);
});

test("pictures are made here too, and a clip starts from one", async (t) => {
    const { state, find } = await fakeComfy(t), { home, call } = await agent(t, find);
    state.picture = true;
    const asked = await call("generate_local_image", { prompt: "A red fox in snow" });
    assert.deepEqual([asked.answer.started, state.graphs.length], [false, 0]);
    assert.match(asked.answer.next!, /user's decision.*aiPictures/s);
    assert.equal((await call("choose_local_services", { userDecided: true, recommended: true })).answer.chosen!.aiPictures, "flux-2-klein", "recommended where the card is good and ComfyUI is open");
    const first = await call("generate_local_image", { prompt: "A red fox in snow", seed: 5, waitSeconds: 20 }), fox = first.answer.job!.result!.file;
    assert.equal(first.answer.job!.status, "succeeded", first.text);
    assert.deepEqual([fox.kind, fox.ai, fox.seed, state.uploads], ["image", true, 5, 0]);
    assert.match(String(fox.path), /images.A red fox in snow\.png$/);
    assert.match(first.answer.next!, /view_local_media.*generate_local_video/s);
    assert.deepEqual([state.graphs[0]!.start!.inputs.width, state.graphs[0]!.start!.inputs.height], [864, 1536]);
    assert.ok(JSON.parse(await readFile(join(home, "performance.json"), "utf8")).measured["flux-2-klein"] > 0);

    const second = await call("generate_local_image", { prompt: "The fox from image 1 by a river", references: [fox.id, fox.id], aspectRatio: "16:9", waitSeconds: 20 });
    assert.equal(second.answer.job!.status, "succeeded", second.text);
    assert.deepEqual([state.uploads, state.graphs[1]!.start!.inputs.width], [2, 1536]);
    assert.match((await call("generate_local_image", { prompt: "x", references: ["m_none"] })).text, /no local file/);

    state.picture = false;
    await call("choose_local_services", { userDecided: true, aiClips: "wan-2.2" });
    const clip = await call("generate_local_video", { prompt: "The fox runs", image: fox.id, waitSeconds: 20 });
    assert.equal(clip.answer.job!.status, "succeeded", clip.text);
    // A picture is asked for, a video comes: said, not saved as a picture.
    assert.match((await call("generate_local_image", { prompt: "x", waitSeconds: 20 })).answer.job!.error!, /finished without a picture/);
    await call("choose_local_services", { userDecided: true, aiPictures: "off" });
    assert.match((await call("generate_local_image", { prompt: "x" })).text, /chose not to make AI pictures/);
});

test("MiniMax H3 is used only once the user has answered for its licence", async (t) => {
    const { state, find } = await fakeComfy(t), { call } = await agent(t, find);
    assert.match((await call("choose_local_services", { userDecided: true, aiClips: "minimax-h3" })).text, /doesn't allow using it, or showing its clips, in the United States.*South Korea.*Never guess/s);
    await call("choose_local_services", { userDecided: true, aiClips: "wan-2.2" });
    const other = await call("generate_local_video", { prompt: "x", model: "minimax-h3" });
    assert.deepEqual([other.answer.started, state.graphs.length], [false, 0], "nor by naming it");
    assert.match(other.answer.next!, /licence/);
    await call("choose_local_services", { userDecided: true, aiClips: "minimax-h3", acceptsLicence: true });
    const { answer, text } = await call("generate_local_video", { prompt: "She says \"Hello\"", seconds: 6, aspectRatio: "16:9", waitSeconds: 20 });
    assert.equal(answer.job?.status, "succeeded", text);
    assert.equal(answer.job!.result!.file.credit, "Powered by MiniMax H3");
    assert.deepEqual([state.graphs[0]!.start!.inputs.width, state.graphs[0]!.start!.inputs.length, state.graphs[0]!.steps!.inputs.steps], [1344, 158, 8]);
});

test("a whole video with shots made here says so when that can't be done yet", async (t) => {
    const { call } = await agent(t, async () => undefined);
    await call("choose_local_services", { userDecided: true, aiClips: "wan-2.2" });
    const planned = await call("plan_video", { title: "Foxes", shots: [{ ai: "A fox runs through snow", caption: "Foxes hear mice under the snow, from forty metres away, all winter long" }, { html: "<h1>Hi</h1>", caption: "Hi" }] });
    assert.match(planned.answer.warnings!.join(" "), /Shot 1: AI clips can't be made here yet. ComfyUI isn't open/);
    assert.ok(planned.answer.script![0]!.seconds <= 5, "no longer than its model can make");
    const id = planned.answer.video!.id;
    assert.match((await call("start_video", { id })).text, /plan is kept.*ComfyUI isn't open/s);
});
