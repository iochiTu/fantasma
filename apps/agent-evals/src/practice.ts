import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdApiKeySchema, generationJobListSchema, meResponseSchema, type GenerationJob } from "@fantasmai/contracts";
import { createMockAdapter, createMockChatProvider, type ProviderAdapter } from "@fantasmai/model-gateway";
import { serve } from "@hono/node-server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { createApp } from "../../api/src/app";
import { testConfig } from "../../api/src/config";
import { memoryDatabase } from "../../api/src/db";
import type { DrawnPicture } from "../../api/src/cards";
import { ffmpegRendererFromEnv, type Renderer } from "../../api/src/render";
import { createServices } from "../../api/src/services";
import type { EvalCase } from "./cases";
import type { MadeCanvas } from "./score";
import { run } from "./tools";
import { SAMPLES, putSamples } from "./samples";
import { freePort, openWebApp, type AppFile, type WebApp } from "./web-app";

/**
 * A Fantasmai of its own for one prompt: the real API with everything in memory, one account and one API key. Pictures,
 * clips and voices are placeholders of the right size and length, so nothing calls a provider or costs anything.
 */
export type Practice = {
    url: string;
    key: string;
    /** The online server's tools, as it lists them itself. */
    tools: Tool[];
    /** Jobs and credits since the assistant began, once nothing is running, and the canvases and new files of the open web app. */
    outcome(): Promise<{ jobs: GenerationJob[]; spent: number; canvases?: MadeCanvas[]; board?: Buffer; files?: AppFile[]; recipes: { title: string; version: number; produced: boolean }[] }>;
    close(): Promise<void>;
};

const USER = "practice1", CREDITS = 6000;
/** What went wrong inside the API is shown with EVAL_DEBUG=1. */
const quiet = { info: () => undefined, error: process.env.EVAL_DEBUG ? console.error : () => undefined };

const clips = new Map<string, Promise<string>>();
/** A moving gradient of the length and shape that was asked for; the gateway's own mock clip is always 2 seconds long. */
function placeholderClip(seconds: number, aspectRatio: string, sound: boolean, seed: number): Promise<string> {
    const [wide = 9, tall = 16] = aspectRatio.split(":").map(Number), scale = 512 / Math.max(wide, tall);
    const size = [wide, tall].map((side) => Math.round(side * scale / 2) * 2).join("x"), key = `${seconds}-${size}-${sound}-${seed % 6}`;
    if (!clips.has(key)) clips.set(key, (async () => {
        const folder = await mkdtemp(join(tmpdir(), "fantasmai-clip-")), file = join(folder, "clip.mp4");
        try {
            await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `gradients=s=${size}:d=${seconds}:r=24:speed=0.03:seed=${seed % 6 + 1}`,
                ...(sound ? ["-f", "lavfi", "-i", `sine=frequency=220:duration=${seconds}`, "-c:a", "aac"] : []), "-t", String(seconds), "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast", "-movflags", "+faststart", file]);
            return `data:video/mp4;base64,${(await readFile(file)).toString("base64")}`;
        } finally {
            await rm(folder, { recursive: true, force: true });
        }
    })());
    return clips.get(key)!;
}

function clipProvider(provider: string): ProviderAdapter {
    return {
        provider, mode: "mock", kinds: ["video"], maxConcurrent: 8, pollIntervalMs: 300,
        submit: async (task) => {
            if (task.kind !== "video") throw new Error("clips only");
            return { seconds: String(task.durationSec), aspectRatio: task.aspectRatio, sound: String(task.generateAudio), seed: String([...task.prompt].reduce((sum, letter) => sum + letter.charCodeAt(0), 0)) };
        },
        poll: async ({ seconds, aspectRatio, sound, seed }) => ({
            state: "succeeded", output: { url: await placeholderClip(Number(seconds), aspectRatio!, sound === "true", Number(seed)), contentType: "video/mp4", durationSec: Number(seconds) },
        }),
    };
}

/** The real FFmpeg renderer. Without libass it can't draw captions; here it leaves them out instead of refusing the video. */
function practiceRenderer(): Renderer {
    const found = ffmpegRendererFromEnv(process.env)?.renderer;
    if (!found) throw new Error("The test needs FFmpeg and ffprobe on PATH (brew install ffmpeg).");
    if (found.captions) return found;
    return new Proxy<Renderer>(found, {
        get(target, name) {
            if (name === "captions") return true;
            if (name === "render") return (input: Parameters<Renderer["render"]>[0], signal: AbortSignal) => target.render({ ...input, request: { ...input.request, captions: [], watermark: undefined } }, signal);
            // A closing card or cover is its color, without the words.
            if (name === "drawPicture") return async ({ width, height, background }: DrawnPicture) => {
                const folder = await mkdtemp(join(tmpdir(), "fantasmai-card-")), file = join(folder, "card.png");
                try {
                    await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${background === "picture" ? "gray" : background.replace("#", "0x")}:s=${width}x${height}`, "-frames:v", "1", file]);
                    return new Uint8Array(await readFile(file));
                } finally {
                    await rm(folder, { recursive: true, force: true });
                }
            };
            const value = Reflect.get(target, name) as unknown;
            return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        },
    });
}

/** `render: false`: enough to list the tools, on a computer without FFmpeg too. `tab`: the user has the web app open, for their canvas. */
export async function startPractice(seed?: EvalCase["seed"], { render = true, app: inApp, tab = Boolean(inApp) }: { render?: boolean; tab?: boolean; app?: EvalCase["app"] } = {}): Promise<Practice> {
    const port = tab ? await freePort() : undefined, webUrl = `http://localhost:${port ?? 3100}`;
    const database = memoryDatabase();
    const services = createServices({
        config: testConfig({ assetQuotaBytes: 2 * 1024 ** 3, webUrl, corsOrigins: tab ? [webUrl] : [] }), database, log: quiet, renderer: render ? practiceRenderer() : null, identities: null, pushSender: null,
        chat: { openrouter: createMockChatProvider({ provider: "openrouter" }) },
        adapters: {
            bfl: createMockAdapter({ provider: "bfl", delayMs: 300 }), minimax: clipProvider("minimax"),
            "minimax-speech": createMockAdapter({ provider: "minimax-speech", kinds: ["audio"], delayMs: 150 }),
        },
    });
    await services.catalog.refresh();
    const app = createApp(services);
    const server = await new Promise<ReturnType<typeof serve>>((resolve) => { const started = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(started)); });
    services.runner.start();
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const rest = async (path: string, init: RequestInit = {}) => {
        const response = await fetch(`${url}${path}`, { ...init, headers: { Authorization: `Bearer dev_${USER}`, "Content-Type": "application/json" } });
        if (!response.ok) throw new Error(`${path} answered ${response.status}: ${await response.text()}`);
        return await response.json() as unknown;
    };
    const me = async () => meResponseSchema.parse(await rest("/v1/me"));
    const before = await me();
    await services.store.grantCredits(before.user.id, CREDITS - before.credits.balance, "adjustment");
    const { secret } = createdApiKeySchema.parse(await rest("/v1/api-keys", { method: "POST", body: JSON.stringify({ name: "Practice" }) }));

    const client = new Client({ name: "seed", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${secret}` } } }));
    const call = async <T>(name: string, args: Record<string, unknown>) => {
        const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 }) as { isError?: boolean; structuredContent?: unknown; content: { text?: string }[] };
        if (result.isError) throw new Error(`Seeding failed at ${name}: ${result.content[0]?.text}`);
        return result.structuredContent as T;
    };
    const { tools } = await client.listTools();
    if (seed === "short") await seedShort(call);
    if (seed === "story") await seedStory(call);
    if (seed === "clips") await seedClips(rest);
    if (seed === "recipe" || seed === "graphics") await call("save_account_recipe", {
        summary: "First edition",
        recipe: seed === "recipe" ? {
            title: "What's on the shelf?", description: "My guessing game about an everyday object",
            inputs: [{ name: "object" }], steps: "Give three visual clues. Name the object only in the final shot.",
            defaults: { aspectRatio: "9:16", version: "pictures", targetSec: 20, language: "en" },
        } : {
            title: "Rail diary", description: "A narrated train trip with an animated route",
            steps: "Trace a real route on a moving map timed to the narrator.", requires: ["custom_graphics"],
        },
    });

    const webApp = port ? await openWebApp({ port, apiUrl: url, user: USER }) : undefined;
    type Projects = { projects?: { id: string; title: string }[] };
    // The first visit builds the whole app.
    for (let tries = 0; webApp && !(await call<Projects>("list_app_projects", {})).projects; tries++) {
        if (tries > 60) { await webApp.close(); throw new Error("The web app didn't open its canvas."); }
        await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    if (webApp && inApp === "podcast") await seedPodcast(webApp);
    if (webApp && inApp === "short") await seedAppShort(call);
    const earlier = new Set((await webApp?.files())?.map(({ id }) => id));

    const jobs = async () => generationJobListSchema.parse(await rest("/v1/generations?limit=100")).jobs;
    const old = new Set((await jobs()).map((job) => job.id)), had = (await me()).credits.balance;
    return {
        url, key: secret, tools,
        async outcome() {
            // What the assistant started and didn't wait for still counts: a render for a while, a whole video until the server has finished it.
            for (let waited = 0; waited < 600; waited++) {
                const whole = (await database.query("SELECT 1 FROM productions WHERE status = 'running'")).rows.length > 0;
                if (!whole && (waited >= 90 || !(await jobs()).some((job) => job.status === "queued" || job.status === "running"))) break;
                await new Promise((resolve) => setTimeout(resolve, 1000));
            }
            if (webApp && inApp) await idle(call);
            const { canvases, board } = webApp && !inApp ? await boards(client) : {}, files = webApp && inApp ? (await webApp.files()).filter(({ id }) => !earlier.has(id)) : undefined;
            const recipes = await Promise.all((await services.recipes.list(before.user.id)).map(async ({ id, title, version }) =>
                ({ title, version, produced: (await services.recipes.read(before.user.id, id)).produced })));
            return { canvases, board, files, recipes, jobs: (await jobs()).filter((job) => !old.has(job.id)), spent: had - (await me()).credits.balance };
        },
        async close() {
            await client.close().catch(() => undefined);
            await webApp?.close();
            services.runner.stop();
            if ("closeAllConnections" in server) server.closeAllConnections();
            await new Promise((resolve) => { server.close(resolve); });
            await services.runner.idle();
            await database.close();
        },
    };
}

type Box = { type: string; name: string; state?: string; versions?: number; x: number; y: number; width: number; height: number };
const crosses = (a: Box, b: Box) => a.x + a.width > b.x + 1 && b.x + b.width > a.x + 1 && a.y + a.height > b.y + 1 && b.y + b.height > a.y + 1;

/** Every canvas in the open web app, and a picture of the one with the most on it. */
async function boards(client: Client): Promise<{ canvases: MadeCanvas[]; board?: Buffer }> {
    const ask = async (name: string, args: Record<string, unknown>) => await client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 }) as { structuredContent?: unknown; content: { type: string; data?: string }[] };
    const { projects = [] } = (await ask("list_app_projects", {})).structuredContent as { projects?: { id: string; title: string }[] };
    const canvases: (MadeCanvas & { id: string })[] = [];
    for (const { id, title } of projects) {
        const { contents = [] } = (await ask("read_app_project", { id, waitSeconds: 45 })).structuredContent as { contents?: Box[] }, things = contents.filter(({ type }) => type !== "group");
        const made = things.filter(({ type, state }) => type === "image" && (state === "made" || state === "file"));
        canvases.push({
            id, title, pictures: made.reduce((sum, { versions }) => sum + (versions ?? 1), 0), names: made.map(({ name }) => name), texts: things.filter(({ type }) => type === "text").length,
            notMade: things.filter(({ state }) => state === "not_made" || state === "making" || state === "failed").length,
            covered: things.filter((item, index) => things.slice(index + 1).some((other) => crosses(item, other))).length,
        });
    }
    const [best] = [...canvases].sort((a, b) => b.pictures - a.pictures), seen = best && (await ask("view_app_project", { id: best.id })).content.find(({ type }) => type === "image")?.data;
    return { canvases, ...(seen ? { board: Buffer.from(seen, "base64") } : {}) };
}

type Call = <T>(name: string, args: Record<string, unknown>) => Promise<T>;
type JobAnswer = { job: { id: string; status: string; errorCode?: string; results: { id: string; durationSec?: number }[] } };

async function finished(call: Call, id: string): Promise<JobAnswer["job"]> {
    for (;;) {
        const { job } = await call<JobAnswer>("get_generation", { id, waitSeconds: 20 });
        if (job.status === "succeeded") return job;
        if (job.status !== "queued" && job.status !== "running") throw new Error(`Seeding failed: ${job.status} ${job.errorCode ?? ""}`);
    }
}

/** Until nothing is being made in the web app, for at most two minutes. */
async function idle(call: Call) {
    const { projects = [] } = await call<{ projects?: { id: string }[] }>("list_app_projects", {});
    for (const { id } of projects) for (let tries = 0, making = 1; making && tries < 4; tries++) ({ making = 0 } = await call<{ making?: number }>("read_app_project", { id, waitSeconds: 30 }));
}

const seconds = (time: string) => time.replace(",", ".").split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
/** What is said in the podcast. */
async function podcastSentences() {
    const folder = await mkdtemp(join(tmpdir(), "fantasmai-podcast-"));
    try {
        await putSamples(["podcast"], folder);
        return (await readFile(join(folder, "podcast.srt"), "utf8")).trim().split(/\n\s*\n/).map((cue) => {
            const [, times = "", ...text] = cue.split("\n"), [from = "", to = ""] = times.split(" --> ");
            return { text: text.join(" "), startSec: seconds(from), endSec: seconds(to) };
        });
    } finally { await rm(folder, { recursive: true, force: true }); }
}

/** The podcast in Assets of the web app, written down. */
async function seedPodcast(webApp: WebApp) {
    const sentences = await podcastSentences();
    await webApp.addVideo({ path: join(SAMPLES, "podcast.mp4"), title: "Podcast", durationSec: sentences.at(-1)!.endSec, sentences });
}

/** The words of the podcast in the account, as the web app keeps them; the video is in a browser that is closed. */
async function seedClips(rest: (path: string, init?: RequestInit) => Promise<unknown>) {
    const sentences = await podcastSentences();
    await rest("/v1/clipping/podcast1", { method: "PUT", body: JSON.stringify({ version: 0, content: { title: "Podcast", durationSec: sentences.at(-1)!.endSec, language: "en", quality: "fast", createdAt: new Date().toISOString(), sentences, clips: [] } }) });
}

/** A finished Short of three stills that is only in the web app. */
async function seedAppShort(call: Call) {
    const { id } = await call<{ id: string }>("create_app_project", { kind: "short", title: "Rain on the roof" });
    await call("edit_short", { id, music: "minimal", shots: [
        { shows: "rain running down a tin roof at dusk, close-up", says: "Some people pay for this sound.", picture: "still", seconds: 4 },
        { shows: "a smiling woman in bed listening, perfect skin, studio light", says: "My grandmother slept under it for free.", picture: "still", seconds: 4 },
        { shows: "a tin bucket on a wooden floor catching drops", says: "And she moved the bucket twice a night.", picture: "still", seconds: 4 },
    ] });
    const { credits } = await call<{ credits: number }>("run_app_project", { id });
    await call("run_app_project", { id, maxCredits: credits });
    await idle(call);
    const { videos } = await call<{ videos?: unknown[] }>("read_app_project", { id });
    if (!videos?.length) throw new Error("Seeding failed: the Short has no video");
}

/** A finished three-shot short in English, made as assistants make them. */
async function seedShort(call: Call) {
    const lines = ["Your cat isn't always happy when it purrs.", "Cats also purr when they are hurt, because it helps their bones heal.", "So the next time yours purrs, look at its ears."];
    const looks = ["close-up of a tabby cat purring on a windowsill, warm light", "x-ray style drawing of a cat's leg bones glowing softly", "a tabby cat's ears turning towards the camera"];
    type Video = { video: { id: string; status: string }; price: { total: number } };
    const plan = await call<Video>("plan_video", { brief: "Why cats purr", kind: "short", targetSec: 15, version: "pictures", script: { title: "Why cats purr", scenes: [{ shots: lines.map((voiceover, index) => ({ description: looks[index], voiceover })) }] } });
    await call("start_video", { id: plan.video.id, maxCredits: plan.price.total, joinOn: "server" });
    for (let status = "running"; status === "running";) {
        ({ video: { status } } = await call<Video>("get_video", { id: plan.video.id, waitSeconds: 20 }));
        if (status !== "running" && status !== "done") throw new Error(`Seeding failed: ${status}`);
    }
}

/** A finished first episode with one character, one place and three shots. */
async function seedStory(call: Call) {
    const { story: { id: storyId } } = await call<{ story: { id: string } }>("create_story", { idea: "A postwoman finds a letter addressed to herself, posted in 1962.", title: "The Last Letter", stylePreset: "cinematic" });
    type Written = { story: { cast: { id: string }[]; scenes: { shots: { id: string }[] }[] } };
    const { story } = await call<Written>("save_story_script", {
        storyId, mode: "replace_all", title: "The Last Letter",
        cast: [{ name: "Mia", description: "woman, 28, short black hair, green raincoat, tired eyes", voice: "wise-woman" }],
        locations: [{ name: "Post office", description: "1950s post office, brass counters, rain on tall windows, night" }],
        scenes: [{ title: "The letter", location: "Post office", shots: [
            { description: "Mia pushes the door open, soaked, a letter in her hand", camera: "wide, slow push in", durationSec: 6, characters: ["Mia"], voiceover: "The letter was posted in 1962." },
            { description: "Mia turns the envelope over at the counter, her hands shaking", camera: "close-up", durationSec: 6, characters: ["Mia"], dialogue: "Mia: This is my name." },
            { description: "The old clock on the wall stops; Mia looks up", camera: "medium", durationSec: 6, characters: ["Mia"], voiceover: "And the stamp was still wet." },
        ] }],
    });
    const mia = story.cast[0]!.id;
    const sheet = await finished(call, (await call<JobAnswer>("make_story_sheet", { storyId, target: "character", targetId: mia })).job.id);
    await call("update_story_cast", { storyId, kind: "character", id: mia, refAssetIds: [sheet.results[0]!.id] });
    for (const kind of ["keyframe", "voice", "clip"]) {
        const { batch } = await call<{ batch?: { id: string } }>("make_story_takes", { storyId, kind });
        for (let status = "running"; batch && (status === "running" || status === "queued");) ({ batch: { status } } = await call<{ batch: { status: string } }>("get_generation", { id: batch.id, waitSeconds: 20 }));
    }
    await finished(call, (await call<JobAnswer>("render_story", { storyId, renderOn: "server" })).job.id);
}
