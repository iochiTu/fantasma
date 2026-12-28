import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Whether videos can be made and read here. */
export const hasFfmpeg = () => run("ffmpeg", ["-version"]).then(() => true, () => false);

type Shot = { source: string; seconds: number };
export type CutVideo = { name: string; size: string; fps: number; shots: Shot[]; /** How each shot after the first comes in. Default: a cut. */ dissolveSec?: number; through?: "fade" | "fadeblack"; /** Over the whole video. */ filter?: string; /** Seconds at which one frame is white. */ flashes?: number[] };

const mandelbrot = (x: number, y: number, scale: number) => `mandelbrot=start_x=${x}:start_y=${y}:start_scale=${scale}:end_scale=${scale * 0.8}:end_pts=400:maxiter=200`;
const color = (value: string, extra = "") => `color=c=${value}${extra ? `,${extra}` : ""}`;
const box = (x: string, y: string, size: number, fill: string) => `drawbox=x=${x}:y=${y}:w=${size}:h=${size}:color=${fill}:t=fill`;
/** A plain room with somebody in it, nearer or further away. */
const talker = (x: number, size: number, shirt = "0x335577") => color("0xb8b0a0", [box("0", "ih*0.8", 2000, "0x705840"), box(`iw*${x}`, "ih*0.25", size, "0xe0b090"), box(`iw*${x}-20`, `ih*0.25+${size}`, size + 40, shirt), "noise=alls=6:allf=t"].join(","));
const gradient = (first: string, second: string, seed: number) => `gradients=c0=${first}:c1=${second}:n=2:seed=${seed}:speed=0.01`;
const lengths = (source: string[], seconds: number[]) => source.map((one, index): Shot => ({ source: one, seconds: seconds[index % seconds.length]! }));

const SCENES = [mandelbrot(-0.74, -0.13, 0.05), "testsrc2", gradient("0x224466", "0xe0a060", 3), "smptebars", mandelbrot(-1.25, 0.02, 0.09), color("0x405030", box("iw*0.3", "ih*0.3", 200, "white")), gradient("0x801030", "0x103080", 9), "rgbtestsrc", mandelbrot(0.28, 0.01, 0.02)];

/** Ten videos whose cuts are known: what shorts, films, talks, sport and slides look like to something that only compares frames. */
export const CUT_VIDEOS: CutVideo[] = [
    { name: "calm film", size: "640x360", fps: 24, shots: lengths(SCENES.slice(0, 6), [2.5, 4, 3]) },
    { name: "fast short", size: "360x640", fps: 30, shots: lengths([...SCENES, ...SCENES.slice(0, 5)], [0.7, 0.5, 1.1, 0.4, 0.9]) },
    { name: "jump cuts of one person", size: "640x360", fps: 25, shots: lengths([talker(0.35, 90), talker(0.42, 150), talker(0.3, 90), talker(0.42, 160), talker(0.55, 100)], [2.2, 1.6, 2.7]) },
    { name: "shaking camera", size: "640x360", fps: 30, shots: lengths([SCENES[0]!, SCENES[4]!, SCENES[1]!, SCENES[8]!, SCENES[3]!], [2, 1.5]), filter: "scale=720:-2,crop=640:360:'40+30*sin(t*23)':'20+18*cos(t*31)'" },
    { name: "pans", size: "640x360", fps: 25, shots: lengths([SCENES[4]!, SCENES[7]!, SCENES[0]!, SCENES[1]!], [3, 2.5]), filter: "scale=1280:-2,crop=640:360:'640*abs(mod(t/2\\,2)-1)':180" },
    { name: "dissolves", size: "640x360", fps: 25, shots: lengths(SCENES.slice(0, 6), [3, 3.5]), dissolveSec: 0.8 },
    { name: "fades through black", size: "640x360", fps: 24, shots: lengths([SCENES[2]!, SCENES[1]!, SCENES[6]!, SCENES[4]!], [3, 4]), dissolveSec: 1, through: "fadeblack" },
    { name: "flashes", size: "360x640", fps: 30, shots: lengths([SCENES[0]!, SCENES[2]!, SCENES[4]!, SCENES[6]!], [2.4, 1.8]), flashes: [1.2, 3.1, 5.2] },
    { name: "dark film", size: "640x272", fps: 24, shots: lengths([SCENES[0]!, SCENES[2]!, SCENES[4]!, SCENES[1]!, SCENES[8]!], [2, 3]), filter: "eq=brightness=-0.28:contrast=0.6,noise=alls=10:allf=t" },
    { name: "slides with words that appear", size: "1280x720", fps: 30, shots: lengths([color("white", box("80", "80", 260, "0x3366cc")), color("0xf4f0e8", box("700", "200", 300, "0xcc4433")), color("0x18202c", box("300", "300", 220, "0x44cc88")), color("white", box("500", "120", 340, "0x222222"))], [3, 2.5]), filter: "drawbox=x=100:y=600:w=420:h=40:color=0x888888:t=fill:enable='gt(mod(t\\,1.7)\\,0.8)'" },
];

/** When its shots really change. FFmpeg's fade through black is quick to get dark: a fifth of the way in it is black. */
export function trueCuts({ shots, dissolveSec = 0, through }: CutVideo): number[] {
    let at = 0;
    return shots.slice(0, -1).map(({ seconds }) => { at += seconds - dissolveSec; return Math.round((at + dissolveSec * (through === "fadeblack" ? 0.22 : 0.5)) * 1000) / 1000; });
}

/** Makes one as an MP4. */
export async function makeCutVideo(video: CutVideo, output: string): Promise<void> {
    const { shots, size, fps, dissolveSec, through = "fade", filter, flashes = [] } = video;
    const inputs = shots.flatMap(({ source, seconds }) => ["-f", "lavfi", "-t", String(seconds), "-i", /^(testsrc2|smptebars|rgbtestsrc)$/.test(source) ? `${source}=s=${size}:r=${fps}` : source.replace(/^(mandelbrot|gradients|color)=/, `$1=s=${size}:r=${fps}:`)]);
    const steps = shots.map((_, index) => `[${index}:v]format=yuv420p,setsar=1,settb=1/${fps * 100}[s${index}]`);
    let last = "s0";
    if (dissolveSec) {
        let at = 0;
        shots.slice(1).forEach((_, index) => {
            at += shots[index]!.seconds - dissolveSec;
            steps.push(`[${last}][s${index + 1}]xfade=transition=${through}:duration=${dissolveSec}:offset=${at.toFixed(3)}[x${index}]`);
            last = `x${index}`;
        });
    } else {
        steps.push(`${shots.map((_, index) => `[s${index}]`).join("")}concat=n=${shots.length}:v=1:a=0[joined]`);
        last = "joined";
    }
    const flash = flashes.map((at) => `drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='between(t,${at},${at + 0.05})'`);
    steps.push(`[${last}]${[filter, ...flash, `scale=${size.replace("x", ":")}`, "format=yuv420p"].filter(Boolean).join(",")}[out]`);
    await run("ffmpeg", ["-y", "-v", "error", ...inputs, "-filter_complex", steps.join(";"), "-map", "[out]", "-r", String(fps), "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-movflags", "+faststart", output], { maxBuffer: 1 << 26 });
}

/** How many of the true cuts were found within `within` seconds, and how many others were. Each found one counts once. */
export function compareCuts(found: readonly number[], truth: readonly number[], within = 0.2): { hits: number; missed: number[]; wrong: number[] } {
    const left = [...found], missed: number[] = [];
    for (const cut of truth) {
        const best = left.map((at, index) => ({ index, off: Math.abs(at - cut) })).sort((a, b) => a.off - b.off)[0];
        if (best && best.off <= within) left.splice(best.index, 1); else missed.push(cut);
    }
    return { hits: truth.length - missed.length, missed, wrong: left };
}
