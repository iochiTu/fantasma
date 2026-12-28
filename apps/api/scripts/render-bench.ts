// Measures renders with the real FFmpeg renderer (src/render.ts) on made-up story inputs: how long each takes, the CPU
// time it uses, how much memory FFmpeg and Node hold at the peak, and how much temporary disk it fills. No database,
// storage or credits are involved, so it is safe to run next to a live API (it competes with it for CPU, though).
//   pnpm --filter @fantasmai/api render-bench [--quick] [--only story-60,animatic-60] [--resolutions 720p,1080p]
//                                             [--concurrency 1,2] [--no-moderation] [--json results.json]
// The API image ships it next to the API: `fly ssh console -C "node /app/dist/render-bench.js --quick"`. On a shared
// CPU it spends the machine's burst balance, so the API slows down while it runs; prefer a quiet time.
//
// Story clips are 6 s of 768p video without sound (what story clips are made at), stills are 1080×1920 keyframes. Every
// shot has a 5 s voice line, music ducks under them, every third shot dissolves into the one before, and every shot has
// a caption (English and Chinese in turn) when FFmpeg has libass. The pictures are a moving test pattern with grain, so
// the encoder works roughly as hard as on real footage; compare the output bitrate with real renders before trusting sizes.
// After each render it takes the stills the job runner moderates it on and builds that request (jobs.ts moderateRender,
// moderation.ts framesContent) without sending it; --no-moderation leaves it out.
// CPU time is read from /proc, so it is only reported on Linux (the API image, Docker, Fly).
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { SERVER_RENDER_LIMITS, renderRequestSchema, renderTimeline, type RenderRequestInput, type RenderResolution } from "@fantasmai/contracts";
import { framesContent } from "../src/moderation.ts";
import { ffmpegRendererFromEnv, ffSeconds, moderationFrameTimes, type FfmpegRenderer } from "../src/render.ts";
import type { AssetRow } from "../src/store.ts";

// Collect garbage between runs, so one run's memory doesn't count towards the next one's peak.
setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;

/** A render job's deadline (DEADLINE_MS.render in src/jobs.ts): a render that takes longer fails in production. */
const DEADLINE_MS = 30 * 60_000;
const SAMPLE_MS = 100;
const CLIP_SEC = 6;
const STILL_SEC = 5;
const VOICE_SEC = 5;
const CLIP_VARIANTS = 3;

type ScenarioName = "story-60" | "story-300" | "animatic-60" | "animatic-300";
const SCENARIOS: Record<ScenarioName, { kind: "clips" | "stills"; shots: number }> = {
    /** A minute of finished story: ten clips. */
    "story-60": { kind: "clips", shots: 10 },
    /** The longest render allowed (SERVER_RENDER_LIMITS.maxDurationSec): fifty clips. */
    "story-300": { kind: "clips", shots: 50 },
    /** A minute of animatic: twelve keyframes held with a slow zoom. */
    "animatic-60": { kind: "stills", shots: 12 },
    /** The longest animatic: sixty keyframes (SERVER_RENDER_LIMITS.clips). */
    "animatic-300": { kind: "stills", shots: 60 },
};

type Run = { scenario: ScenarioName; resolution: RenderResolution; concurrency: number };

const CAPTIONS = [
    "The lighthouse keeper climbs the stairs one last time.",
    "灯塔看守人最后一次爬上楼梯。",
];

function option(name: string): string | undefined {
    const index = process.argv.indexOf(name);
    if (index < 0) return undefined;
    const value = process.argv[index + 1];
    if (!value || value.startsWith("--")) fail(`${name} needs a value.`);
    return value;
}

function fail(message: string): never {
    console.error(message);
    process.exit(2);
}

function list<T extends string>(name: string, allowed: readonly T[]): T[] | undefined {
    const value = option(name);
    if (value === undefined) return undefined;
    const items = value.split(",").map((item) => item.trim()).filter(Boolean);
    const unknown = items.filter((item) => !allowed.includes(item as T));
    if (unknown.length || !items.length) fail(`${name} takes ${allowed.join(", ")}; not ${unknown.join(", ") || "nothing"}.`);
    return items as T[];
}

/** What to run: every scenario at both resolutions one at a time, then the one-minute story at 720p two and three at a time. */
function plan(): Run[] {
    const names = Object.keys(SCENARIOS) as ScenarioName[];
    const only = list("--only", names);
    const resolutions = list("--resolutions", ["720p", "1080p"] as const);
    const concurrencyArg = option("--concurrency");
    const concurrency = concurrencyArg?.split(",").map(Number);
    if (concurrency && !concurrency.every((value) => Number.isInteger(value) && value > 0)) fail("--concurrency takes whole numbers, e.g. 1,2,3.");
    if (process.argv.includes("--quick") && !only && !resolutions && !concurrency) {
        return [
            { scenario: "story-60", resolution: "720p", concurrency: 1 },
            { scenario: "animatic-60", resolution: "720p", concurrency: 1 },
            { scenario: "story-60", resolution: "720p", concurrency: 2 },
        ];
    }
    const runs: Run[] = [];
    for (const scenario of only ?? names) {
        for (const resolution of resolutions ?? ["720p", "1080p"] as const) {
            for (const at of concurrency ?? [1]) runs.push({ scenario, resolution, concurrency: at });
        }
    }
    if (!only && !resolutions && !concurrency) {
        runs.push({ scenario: "story-60", resolution: "720p", concurrency: 2 }, { scenario: "story-60", resolution: "720p", concurrency: 3 });
    }
    return runs;
}

function ffmpeg(args: string[], cwd: string): Promise<void> {
    const command = process.env.FFMPEG_PATH || "ffmpeg";
    return new Promise((resolve, reject) => {
        const child = spawn(command, ["-hide_banner", "-nostdin", "-loglevel", "error", "-y", ...args], { cwd, stdio: ["ignore", "ignore", "pipe"] });
        let err = "";
        child.stderr.on("data", (chunk: Buffer) => { err += chunk.toString(); });
        child.on("error", reject);
        child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${args.at(-1)} exited with ${code}: ${err.trim()}`))));
    });
}

type Input = { contentType: string; kind: AssetRow["kind"]; bytes: Uint8Array };

/** The made-up inputs: a few clips, keyframes, one voice line and one music track, reused under a new asset id per shot. */
async function makeInputs(dir: string): Promise<{ clips: Input[]; stills: Input[]; voice: Input; music: Input }> {
    const grain = "noise=alls=12:allf=t+u";
    const jobs: Promise<void>[] = [];
    for (let index = 0; index < CLIP_VARIANTS; index += 1) {
        jobs.push(ffmpeg([
            "-f", "lavfi", "-i", `testsrc2=size=768x1366:rate=24:duration=${CLIP_SEC}`,
            "-vf", `hue=h=${index * 120},${grain},format=yuv420p`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-an", `clip-${index}.mp4`,
        ], dir));
        jobs.push(ffmpeg([
            "-f", "lavfi", "-i", `testsrc2=size=1080x1920:rate=1:duration=1`,
            "-vf", `hue=h=${index * 120},${grain}`, "-frames:v", "1", "-q:v", "3", `still-${index}.jpg`,
        ], dir));
    }
    jobs.push(ffmpeg([
        "-f", "lavfi", "-i", `sine=frequency=180:sample_rate=32000:duration=${VOICE_SEC}`,
        "-af", "tremolo=f=4:d=0.8,volume=0.5", "-ac", "1", "-c:a", "aac", "-b:a", "64k", "voice.m4a",
    ], dir));
    jobs.push(ffmpeg([
        "-f", "lavfi", "-i", "anoisesrc=color=pink:sample_rate=44100:duration=90:amplitude=0.1",
        "-ac", "2", "-c:a", "aac", "-b:a", "160k", "music.m4a",
    ], dir));
    await Promise.all(jobs);
    const load = async (file: string, contentType: string, kind: AssetRow["kind"]): Promise<Input> => ({ contentType, kind, bytes: await readFile(path.join(dir, file)) });
    return {
        clips: await Promise.all(Array.from({ length: CLIP_VARIANTS }, (_, index) => load(`clip-${index}.mp4`, "video/mp4", "video"))),
        stills: await Promise.all(Array.from({ length: CLIP_VARIANTS }, (_, index) => load(`still-${index}.jpg`, "image/jpeg", "image"))),
        voice: await load("voice.m4a", "audio/mp4", "audio"),
        music: await load("music.m4a", "audio/mp4", "audio"),
    };
}

/** A story render like storyRenderPlan / animaticPlan make, with its assets (one id per shot, as a real story has). */
function story(name: ScenarioName, resolution: RenderResolution, inputs: Awaited<ReturnType<typeof makeInputs>>, captions: boolean) {
    const { kind, shots } = SCENARIOS[name];
    const assets = new Map<string, Input>();
    const clips: RenderRequestInput["clips"] = [];
    for (let index = 0; index < shots; index += 1) {
        const picture = `${kind === "clips" ? "clip" : "still"}-${index}`;
        const voice = `voice-${index}`;
        assets.set(picture, (kind === "clips" ? inputs.clips : inputs.stills)[index % CLIP_VARIANTS]!);
        assets.set(voice, inputs.voice);
        clips.push({
            assetId: picture,
            ...(kind === "stills" ? { durationSec: STILL_SEC, motion: "zoom_in" as const } : {}),
            voiceAssetId: voice,
            crossfade: index % 3 === 2,
        });
    }
    assets.set("music", inputs.music);
    const seconds = clips.map(() => (kind === "clips" ? CLIP_SEC : STILL_SEC));
    const timeline = renderTimeline(clips, seconds);
    let start = 0;
    const cues = seconds.map((length, index) => {
        start -= timeline.overlaps[index]!;
        const cue = { text: CAPTIONS[index % CAPTIONS.length]!, startSec: start, endSec: start + Math.min(VOICE_SEC, length) };
        start += length;
        return cue;
    });
    const request = renderRequestSchema.parse({
        kind: "render", aspectRatio: "9:16", resolution, clips,
        captions: captions ? cues : [],
        music: { assetId: "music", volume: 0.25, duck: true },
    } satisfies RenderRequestInput);
    if (timeline.durationSec > SERVER_RENDER_LIMITS.maxDurationSec) throw new Error(`${name} runs ${timeline.durationSec} s, over the limit`);
    const rows = new Map([...assets].map(([id, input]) => [id, {
        id, userId: "bench", kind: input.kind, contentType: input.contentType, storageKey: id, bytes: input.bytes.length,
        source: "generated", parentAssetIds: [], createdAt: new Date().toISOString(),
    } satisfies AssetRow]));
    return { request, rows, assets, durationSec: timeline.durationSec };
}

/** The resident memory (bytes) of this process's descendants, by pid. */
function descendants(): Map<number, number> {
    const parents = new Map<number, number>();
    const rss = new Map<number, number>();
    if (existsSync("/proc/self/status")) {
        for (const entry of readdirSync("/proc")) {
            if (!/^\d+$/.test(entry)) continue;
            try {
                const status = readFileSync(`/proc/${entry}/status`, "utf8");
                const ppid = Number(/^PPid:\s+(\d+)/m.exec(status)?.[1]);
                const kb = Number(/^VmRSS:\s+(\d+)/m.exec(status)?.[1] ?? 0);
                parents.set(Number(entry), ppid);
                rss.set(Number(entry), kb * 1024);
            } catch {
                // It ended while being read.
            }
        }
    } else {
        const out = spawnSync("ps", ["-axo", "pid=,ppid=,rss=,comm="], { encoding: "utf8" }).stdout ?? "";
        for (const line of out.split("\n")) {
            const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
            if (!match || path.basename(match[4]!) === "ps") continue;
            parents.set(Number(match[1]), Number(match[2]));
            rss.set(Number(match[1]), Number(match[3]) * 1024);
        }
    }
    const found = new Map<number, number>();
    const queue = [process.pid];
    while (queue.length) {
        const parent = queue.pop()!;
        for (const [pid, ppid] of parents) {
            if (ppid === parent && !found.has(pid)) {
                found.set(pid, rss.get(pid) ?? 0);
                queue.push(pid);
            }
        }
    }
    return found;
}

/** Bytes in the renderer's working folders (fantasmai-render-*, -thumb-*, -frames-*) under the temp folder. */
function tempBytes(): number {
    let total = 0;
    const root = os.tmpdir();
    let entries: string[] = [];
    try {
        entries = readdirSync(root).filter((entry) => ["fantasmai-render-", "fantasmai-thumb-", "fantasmai-frames-"].some((prefix) => entry.startsWith(prefix)));
    } catch {
        return 0;
    }
    for (const entry of entries) {
        try {
            for (const file of readdirSync(path.join(root, entry))) total += statSync(path.join(root, entry, file)).size;
        } catch {
            // Removed while being read.
        }
    }
    return total;
}

/** CPU seconds used by this process and its finished children (Linux only). */
function cpuSeconds(): number | null {
    try {
        const stat = readFileSync("/proc/self/stat", "utf8");
        const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
        // utime, stime, cutime, cstime are fields 14–17 of the line; fields[0] is field 3. USER_HZ is 100 on Linux.
        return (Number(fields[11]) + Number(fields[12]) + Number(fields[13]) + Number(fields[14])) / 100;
    } catch {
        return null;
    }
}

class Peaks {
    ffmpeg = 0;
    node = 0;
    total = 0;
    disk = 0;
    private readonly timer: NodeJS.Timeout;
    constructor() {
        this.timer = setInterval(() => this.sample(), SAMPLE_MS);
        this.sample();
    }
    /** Also called directly at moments the timer can't see (while Node is busy with one long synchronous step). */
    sample() {
        const children = [...descendants().values()].reduce((sum, value) => sum + value, 0);
        const node = process.memoryUsage.rss();
        this.ffmpeg = Math.max(this.ffmpeg, children);
        this.node = Math.max(this.node, node);
        this.total = Math.max(this.total, children + node);
        this.disk = Math.max(this.disk, tempBytes());
    }
    stop() {
        this.sample();
        clearInterval(this.timer);
    }
}

type RenderResult = { seconds: number; bytes: number; durationSec: number; poster: boolean; moderation?: { bytes: number } | { error: string } } | { error: string };

/**
 * Media moderation as the job runner does it: the stills (moderationFrameTimes) in one request (framesContent), built
 * and encoded for fetch as the chat provider does, with memory sampled while it is alive. Returns the request's size,
 * or why it couldn't be built.
 */
async function moderationRequest(renderer: FfmpegRenderer, bytes: Uint8Array, durationSec: number, peaks: Peaks): Promise<{ bytes: number } | { error: string }> {
    try {
        const frames = await renderer.sampleFrames(bytes, "video/mp4", moderationFrameTimes(durationSec), AbortSignal.timeout(120_000));
        if (!frames.length) return { error: "no stills could be read" };
        const body = JSON.stringify({ model: "moderation", max_tokens: 400, stream: false, messages: [{ role: "user", content: framesContent(frames) }] });
        const sent = new TextEncoder().encode(body);
        peaks.sample();
        return { bytes: sent.length };
    } catch (error) {
        return { error: (error as Error).message };
    }
}

async function renderOnce(renderer: FfmpegRenderer, built: ReturnType<typeof story>, peaks: Peaks, moderate: boolean): Promise<RenderResult> {
    const started = performance.now();
    try {
        const video = await renderer.render({
            request: built.request,
            assets: built.rows,
            // A fresh copy each time, as a download from storage would be.
            read: async (asset) => Uint8Array.from(built.assets.get(asset.id)!.bytes),
        }, AbortSignal.timeout(DEADLINE_MS));
        peaks.sample();
        const moderation = moderate ? await moderationRequest(renderer, video.bytes, video.durationSec, peaks) : undefined;
        // The job runner then makes the library's poster frame from the same bytes (savePreview), and keeps the video if that fails.
        const poster = await renderer.posterFrame(video.bytes, "video/mp4", AbortSignal.timeout(20_000)).then(() => true, () => false);
        return { seconds: (performance.now() - started) / 1000, bytes: video.bytes.length, durationSec: video.durationSec, poster, moderation };
    } catch (error) {
        return { error: (error as Error).message };
    }
}

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(0)} MB`;

function linuxLimit(file: string): string | undefined {
    try {
        return readFileSync(file, "utf8").trim();
    } catch {
        return undefined;
    }
}

const runs = plan();
const moderate = !process.argv.includes("--no-moderation");
const found = ffmpegRendererFromEnv(process.env);
if (!found) fail("FFmpeg and ffprobe aren't on PATH (or FFMPEG_PATH / FFPROBE_PATH).");
const { renderer, version } = found;
const cpuMax = linuxLimit("/sys/fs/cgroup/cpu.max");
const memoryMax = linuxLimit("/sys/fs/cgroup/memory.max");
console.log(`FFmpeg ${version}, captions ${renderer.captions ? "on" : "off (no libass)"}; ${os.availableParallelism()} CPUs visible, ${mb(os.totalmem())} memory`
    + `${cpuMax ? `; cgroup cpu.max ${cpuMax}` : ""}${memoryMax ? `, memory.max ${memoryMax === "max" ? "max" : mb(Number(memoryMax))}` : ""}; ${os.platform()} ${os.arch()}`);

const workDir = await mkdtemp(path.join(os.tmpdir(), "fantasmai-bench-"));
const results: Record<string, unknown>[] = [];
try {
    const inputs = await makeInputs(workDir);
    console.log("scenario      res    at once  output  wall (each)         × real  CPU s  FFmpeg peak  Node peak  total peak  temp disk  file (Mbit/s)");
    for (const run of runs) {
        const built = story(run.scenario, run.resolution, inputs, renderer.captions);
        gc();
        const nodeAtStart = process.memoryUsage.rss();
        const cpuBefore = cpuSeconds();
        const peaks = new Peaks();
        const started = performance.now();
        const outcomes = await Promise.all(Array.from({ length: run.concurrency }, () => renderOnce(renderer, built, peaks, moderate)));
        const wall = (performance.now() - started) / 1000;
        peaks.stop();
        const cpuAfter = cpuSeconds();
        const cpu = cpuBefore !== null && cpuAfter !== null ? cpuAfter - cpuBefore : null;
        const done = outcomes.filter((outcome): outcome is Exclude<RenderResult, { error: string }> => !("error" in outcome));
        const errors = outcomes.flatMap((outcome) => ("error" in outcome ? [outcome.error] : []));
        const slowest = Math.max(0, ...done.map((outcome) => outcome.seconds));
        const bitrate = done[0] ? (done[0].bytes * 8) / done[0].durationSec / 1e6 : 0;
        console.log([
            run.scenario.padEnd(13),
            run.resolution.padEnd(6),
            String(run.concurrency).padStart(7),
            `${ffSeconds(built.durationSec).replace(/\.?0+$/, "")} s`.padStart(7),
            done.map((outcome) => `${outcome.seconds.toFixed(0)} s`).join(", ").padEnd(19),
            `${(slowest / built.durationSec).toFixed(2)}`.padStart(6),
            (cpu === null ? "–" : cpu.toFixed(0)).padStart(5),
            mb(peaks.ffmpeg).padStart(11),
            mb(peaks.node).padStart(9),
            mb(peaks.total).padStart(10),
            mb(peaks.disk).padStart(9),
            done[0] ? `${mb(done[0].bytes)} (${bitrate.toFixed(1)})` : "",
        ].join("  "));
        for (const error of errors) console.log(`  failed: ${error}`);
        if (done.some((outcome) => !outcome.poster)) console.log("  no poster frame (FFmpeg without a WebP encoder?); the API keeps the video without one");
        const moderation = done.find((outcome) => outcome.moderation)?.moderation;
        if (moderation && "error" in moderation) console.log(`  the job would fail: moderation ${moderation.error}`);
        else if (moderation) console.log(`  moderation request ${(moderation.bytes / 1024).toFixed(0)} KB (${moderationFrameTimes(built.durationSec).length} stills)`);
        results.push({
            ...run, outputSec: built.durationSec, clips: built.request.clips.length, captions: built.request.captions.length > 0,
            wallSec: wall, renderSec: done.map((outcome) => outcome.seconds), cpuSec: cpu,
            nodeAtStartBytes: nodeAtStart, peakFfmpegBytes: peaks.ffmpeg, peakNodeBytes: peaks.node, peakTotalBytes: peaks.total, peakTempBytes: peaks.disk,
            outputBytes: done[0]?.bytes ?? null, poster: done.every((outcome) => outcome.poster), moderated: moderate,
            moderationRequestBytes: moderation && "bytes" in moderation ? moderation.bytes : null,
            moderationError: moderation && "error" in moderation ? moderation.error : null, errors,
        });
    }
} finally {
    await rm(workDir, { recursive: true, force: true });
}
const jsonPath = option("--json");
if (jsonPath) {
    await writeFile(jsonPath, `${JSON.stringify({ ffmpeg: version, captions: renderer.captions, cpus: os.availableParallelism(), cpuMax, memoryMax, results }, null, 2)}\n`);
    console.log(`Wrote ${jsonPath}`);
}
