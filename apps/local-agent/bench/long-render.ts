/**
 * Renders a made-up story of any length as the local app does, and says what it took: time, memory of the browser, size, and
 * whether the sound stays level. `pnpm --filter @fantasmai/local-agent build` first; needs ffmpeg for the made-up files.
 *
 *     npx tsx bench/long-render.ts [--minutes 20] [--resolution 1080p] [--keep out.mp4]
 */
import { execFile } from "node:child_process";
import { readFile, rm, stat, mkdtemp } from "node:fs/promises";
import { cpus, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import type { RenderRequest } from "@fantasmai/contracts";
import { runInBrowser } from "../src/browser";
import type { HostFile, HostJob } from "../src/host-protocol";

const run = promisify(execFile), many = { maxBuffer: 64 * 1024 ** 2 };
const { values } = parseArgs({ options: { minutes: { type: "string", default: "20" }, resolution: { type: "string", default: "1080p" }, keep: { type: "string" } } });
const SHOT_SEC = 6, FADE_SEC = 0.5, minutes = Number(values.minutes), resolution = values.resolution as "720p" | "1080p";
const ffmpeg = (args: string[]) => run("ffmpeg", ["-y", "-v", "error", ...args], many);

const folder = await mkdtemp(join(tmpdir(), "fantasmai-bench-"));
try {
    const paths = new Map<string, string>(), files: (HostFile & { kind: "video" | "image" | "audio" })[] = [];
    const add = (id: string, name: string, contentType: string, kind: "video" | "image" | "audio") => { paths.set(id, join(folder, name)); files.push({ id, contentType, kind }); return join(folder, name); };
    const makers: Promise<unknown>[] = [];
    for (let n = 0; n < 8; n++) {
        makers.push(ffmpeg(["-f", "lavfi", "-i", `gradients=s=1080x1920:d=${SHOT_SEC}:r=24:speed=0.04:seed=${n + 1}`, "-f", "lavfi", "-i", `anoisesrc=d=${SHOT_SEC}:c=pink:a=0.02:seed=${n}`,
            "-vf", "noise=alls=8:allf=t", "-c:v", "libx264", "-preset", "veryfast", "-b:v", "8M", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", add(`clip${n}`, `clip${n}.mp4`, "video/mp4", "video")]));
        makers.push(ffmpeg(["-f", "lavfi", "-i", `gradients=s=1080x1920:seed=${n + 20}`, "-frames:v", "1", add(`still${n}`, `still${n}.png`, "image/png", "image")]));
        // Something like speech: a tone that comes and goes four times a second.
        makers.push(ffmpeg(["-f", "lavfi", "-i", `sine=f=${180 + n * 30}:d=5:r=44100`, "-af", "tremolo=f=4:d=0.9,volume=0.5", "-c:a", "libmp3lame", add(`voice${n}`, `voice${n}.mp3`, "audio/mpeg", "audio")]));
    }
    makers.push(ffmpeg(["-f", "lavfi", "-i", "anoisesrc=d=180:c=pink:a=0.3:r=44100", "-ac", "2", "-c:a", "libmp3lame", add("music", "music.mp3", "audio/mpeg", "audio")]));
    await Promise.all(makers);

    const crossfades = (index: number) => index % 3 === 2, length = minutes * 60;
    const clips: RenderRequest["clips"] = [], captions: RenderRequest["captions"] = [];
    let end = 0;
    for (let n = 0; end < length; n++) {
        const start = crossfades(n) ? end - FADE_SEC : end;
        end = start + SHOT_SEC;
        clips.push({ assetId: n % 2 ? `still${n % 8}` : `clip${n % 8}`, ...(n % 2 ? { durationSec: SHOT_SEC, motion: "zoom_in" as const } : {}), voiceAssetId: `voice${n % 8}`, ...(crossfades(n) ? { crossfade: true } : {}) });
        captions.push({ startSec: start + 0.2, endSec: start + 2.6, text: `Shot ${n + 1} says one thing` }, { startSec: start + 2.7, endSec: start + 5.2, text: "and then another one" });
    }
    const request = { clips, captions, resolution, aspectRatio: "9:16", clipAudio: true, music: { assetId: "music", volume: 0.3, duck: true, startSec: 0 } } as unknown as RenderRequest;
    const job: HostJob = { type: "render", request, files, comment: null };
    const outputPath = values.keep ?? join(folder, "out.mp4");

    /** Resident memory of the browser this script started, all its processes together, by what they are. */
    let most = 0, mostPage = 0;
    const sample = async () => {
        const { stdout } = await run("ps", ["-axo", "pid=,ppid=,rss=,command="], many), rows = stdout.trim().split("\n").map((row) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(row)!).filter(Boolean);
        const own = new Set([process.pid]);
        for (let grew = true; grew;) { grew = false; for (const [, pid, parent] of rows) if (own.has(Number(parent)) && !own.has(Number(pid))) { own.add(Number(pid)); grew = true; } }
        const browser = rows.filter(([, pid, , , command]) => own.has(Number(pid)) && Number(pid) !== process.pid && command!.includes("--"));
        most = Math.max(most, browser.reduce((sum, [, , , rss]) => sum + Number(rss), 0));
        mostPage = Math.max(mostPage, ...browser.filter(([, , , , command]) => command!.includes("--type=renderer")).map(([, , , rss]) => Number(rss)));
    };
    const watching = setInterval(() => void sample().catch(() => undefined), 500), from = performance.now();
    let soundReady = 0;
    const done = await runInBrowser({
        page: await readFile(fileURLToPath(new URL("../dist/host/host.html", import.meta.url)), "utf8"), job, paths, outputPath,
        onEvent: (event) => { if (event.type === "progress" && event.progress >= 0.15) soundReady ||= performance.now() - from; },
    });
    clearInterval(watching);
    const tookSec = (performance.now() - from) / 1000;

    const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", outputPath, "-map", "0:a", "-af", "ebur128=peak=true", "-f", "null", "-"], many);
    const summary = stderr.slice(stderr.lastIndexOf("Summary:")), loudness = /I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1], peak = /Peak:\s+(-?[\d.]+) dBFS/.exec(summary)?.[1];
    const mb = (kilobytes: number) => Math.round(kilobytes / 1024);
    console.log(JSON.stringify({
        computer: `${cpus()[0]?.model}, ${Math.round(totalmem() / 1024 ** 3)} GB`, minutes, resolution, clips: clips.length, lengthSec: done.durationSec, tookSec: Math.round(tookSec), soundSec: Math.round(soundReady / 1000),
        browserMb: mb(most), pageMb: mb(mostPage), fileMb: Math.round((await stat(outputPath)).size / 1024 ** 2), loudness, peak,
    }));
} finally { await rm(folder, { recursive: true, force: true }); }
