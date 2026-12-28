import { copyFile, mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { HERE, LOCAL_APP, plainEnv, run, seconds } from "./tools";

/**
 * Videos and photos the prompts talk about. They are made here, from drawn pages and the computer's own voice (macOS `say`),
 * so nobody's footage is in the repository. Kept in .cache; delete it to make them again.
 */
export type SampleName = "podcast" | "viral" | "documentary" | `mug-${"front" | "side" | "table"}` | `holiday-${1 | 2 | 3 | 4}`;

export const SAMPLES = join(HERE, ".cache/samples-1");
const CACHE = SAMPLES;
/** What the scene shows: a big picture sign, its colors and maybe words on it. */
type Scene = { sign: string; colors: [string, string]; words?: string; line?: string; seconds?: number };
type Video = { width: number; height: number; voice?: string; scenes: Scene[] };

const VIDEOS: Partial<Record<SampleName, Video>> = {
    podcast: {
        width: 1280, height: 720, voice: "Daniel", scenes: [{ sign: "🎙️", colors: ["#26323f", "#10161d"], words: "The Small Shop Podcast", line: [
            "Welcome back to the small shop podcast. Today we talk about prices, mistakes and why customers come back.",
            "Here is something nobody told me when I opened my shop. Cheap prices scare people away. I sold a candle for four euros and nobody bought it. I changed nothing but the price, to fourteen euros, and it sold out in a weekend. People thought four euros meant bad wax. A price is a promise.",
            "Let me tell you about my worst mistake. I ordered nine hundred umbrellas in the driest summer in forty years. Nine hundred. They stood in my kitchen. We ate dinner between umbrellas. Then in October it rained for three weeks, and I sold all of them from a cart at the station. So was it a mistake, or was I just early?",
            "And why do customers come back? It is not the discount card. I asked two hundred of them. The most common answer was, you remembered my name. That costs nothing. Write the name down, and say it the next time they walk in. That is the whole trick.",
            "That was our show for today. Thank you for listening, and see you next week.",
        ].join(" ") }],
    },
    viral: {
        width: 720, height: 1280, voice: "Samantha", scenes: [
            { sign: "⏰", colors: ["#1b1b3a", "#e94f37"], words: "3:58 AM", line: "Everyone is asleep. My day just started." },
            { sign: "🐟", colors: ["#06373a", "#0fa3b1"], words: "200 boxes", line: "Two hundred boxes of fish." },
            { sign: "🔪", colors: ["#3d0c11", "#d80032"], words: "2 hours", line: "Two hours to clean them all." },
            { sign: "🧊", colors: ["#0b4f6c", "#b7e3f4"], words: "-2°C", line: "My hands stopped feeling cold in 2019." },
            { sign: "👵", colors: ["#6b2d5c", "#f0a6ca"], words: "Rosa, 81", line: "But at six, Rosa comes. She is eighty one." },
            { sign: "🥹", colors: ["#7f4f24", "#ffb703"], words: "every single day", line: "She has bought one fish every day since my father stood here." },
            { sign: "⏰", colors: ["#1b1b3a", "#e94f37"], words: "3:58 AM", line: "So tomorrow, I get up again." },
        ],
    },
    documentary: {
        width: 1280, height: 720, voice: "Daniel", scenes: [
            { sign: "🌫️", colors: ["#2b2d42", "#8d99ae"], line: "Every morning, before the first bus, one man walks to the end of the pier and rings a bell. Nobody has asked him to. Nobody has asked him to stop." },
            { sign: "🗺️", colors: ["#3a5a40", "#a3b18a"], words: "1. The river that moved", line: "To understand the bell, you have to go back to seventeen eighty four. In one night the river left its bed and took the harbour with it. The town woke up with ships lying in a meadow." },
            { sign: "🧱", colors: ["#582f0e", "#a68a64"], words: "2. The wall", line: "They could have left. Instead every family carried stones for eleven years. If you look closely, you still find names scratched into the wall. The smallest ones are at the height of a child." },
            { sign: "🏭", colors: ["#212529", "#6c757d"], words: "3. The quiet years", line: "Then the factory came, and the river was only a pipe for warm water. For two generations nobody swam. My grandmother said the river had become a rumour." },
            { sign: "🐟", colors: ["#023e8a", "#48cae4"], words: "4. The first fish", line: "In two thousand and six a girl of nine caught a trout under the old bridge. She carried it to the town hall in a bucket. The mayor cancelled his meetings." },
            { sign: "🔔", colors: ["#2b2d42", "#ffb703"], words: "5. The bell", line: "So who is the man on the pier? He is the boy whose name is lowest on the wall's last stone. He rings once for the river, and once for everyone who stayed. And tomorrow, before the first bus, he will ring again." },
        ],
    },
    "holiday-1": { width: 1280, height: 720, scenes: [{ sign: "🏖️", colors: ["#00b4d8", "#ffe8a3"], seconds: 8 }] },
    "holiday-2": { width: 1280, height: 720, scenes: [{ sign: "🍦", colors: ["#ff99c8", "#fcf6bd"], seconds: 6 }] },
    "holiday-3": { width: 1280, height: 720, scenes: [{ sign: "⛵", colors: ["#0077b6", "#caf0f8"], seconds: 9 }] },
    "holiday-4": { width: 1280, height: 720, scenes: [{ sign: "🌅", colors: ["#f77f00", "#5f0f40"], seconds: 7 }] },
};
/** What is said in a video, to tell a new script from a copied one. */
export const spokenIn = (name: SampleName) => (VIDEOS[name]?.scenes ?? []).map(({ line }) => line ?? "").join(" ");
const PHOTOS: Partial<Record<SampleName, Scene>> = {
    "mug-front": { sign: "☕", colors: ["#f8f9fa", "#ced4da"] }, "mug-side": { sign: "☕", colors: ["#d8f3dc", "#74c69d"] }, "mug-table": { sign: "☕", colors: ["#e6ccb2", "#7f5539"] },
};

const page = ({ sign, colors, words }: Scene, width: number, height: number) => `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:linear-gradient(160deg,${colors[0]},${colors[1]});display:grid;place-content:center;justify-items:center;font-family:system-ui,sans-serif}
b{font-size:${Math.round(Math.min(width, height) * 0.45)}px;line-height:1.1;font-weight:400}p{margin:20px;font-size:${Math.round(Math.min(width, height) * 0.09)}px;font-weight:800;color:#fff;text-align:center;text-shadow:0 2px 12px #0009}</style><b>${sign}</b>${words ? `<p>${words}</p>` : ""}`;

const clock = (at: number) => new Date(Math.round(at * 1000)).toISOString().slice(11, 23).replace(".", ",");

async function drawer(folder: string) {
    const client = new Client({ name: "samples", version: "1" });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [LOCAL_APP], env: plainEnv({ FANTASMAI_HOME: join(folder, "home") }), stderr: "ignore" }));
    return {
        async draw(scene: Scene, width: number, height: number): Promise<string> {
            const result = await client.callTool({ name: "save_local_image", arguments: { html: page(scene, width, height), width, height } }, undefined, { timeout: 120_000 }) as { isError?: boolean; content: { text: string }[]; structuredContent?: { file: { path: string } } };
            if (result.isError) throw new Error(`A sample couldn't be drawn: ${result.content[0]?.text}`);
            return result.structuredContent!.file.path;
        },
        close: () => client.close(),
    };
}

/** One scene after another, each as long as its line, with subtitles beside the video when somebody speaks. */
async function makeVideo(video: Video, folder: string, target: string, draw: Awaited<ReturnType<typeof drawer>>["draw"]) {
    const { width, height, voice, scenes } = video, parts: string[] = [], cues: string[] = [];
    let at = 0;
    for (const [index, scene] of scenes.entries()) {
        const still = await draw(scene, width, height), part = join(folder, `part-${index}.mp4`), sound = join(folder, `line-${index}.aiff`);
        if (scene.line) await run("say", ["-v", voice!, "-r", "180", "-o", sound, scene.line]);
        const spoken = scene.line ? await seconds(sound) : 0, length = Math.max(scene.seconds ?? 0, spoken + (scenes.length > 1 ? 0.3 : 0)), frames = Math.round(length * 24);
        await run("ffmpeg", ["-y", "-v", "error", "-i", still, ...(scene.line ? ["-i", sound] : ["-f", "lavfi", "-i", "anoisesrc=a=0.02:c=pink"]),
            "-filter_complex", `[0]scale=${width * 2}:${height * 2},zoompan=z='1+0.12*on/${frames}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=${frames}:s=${width}x${height}:fps=24,format=yuv420p[v];[1]aresample=48000,apad[a]`,
            "-map", "[v]", "-map", "[a]", "-t", String(length), "-c:v", "libx264", "-preset", "veryfast", "-c:a", "aac", "-ac", "2", part]);
        // The computer's voice gives no word times: a sentence's share of the letters is close enough.
        const sentences = scene.line?.match(/[^.?!]+[.?!]+/g)?.map((text) => text.trim()) ?? [], letters = sentences.join("").length;
        let from = at;
        for (const text of sentences) {
            const until = from + spoken * text.length / letters;
            cues.push(`${cues.length + 1}\n${clock(from)} --> ${clock(until)}\n${text}\n`);
            from = until;
        }
        at += await seconds(part);
        parts.push(part);
    }
    const list = join(folder, "parts.txt");
    await writeFile(list, parts.map((part) => `file '${part}'`).join("\n"));
    await run("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", target]);
    if (cues.length) await writeFile(target.replace(/\.mp4$/, ".srt"), cues.join("\n"));
}

const exists = (path: string) => stat(path).then(() => true, () => false);
const fileOf = (name: SampleName) => `${name}.${PHOTOS[name] ? "png" : "mp4"}`;

/** Puts samples into the assistant's folder, making them first if need be. */
export async function putSamples(names: readonly SampleName[], target: string): Promise<void> {
    await mkdir(CACHE, { recursive: true });
    for (const name of names) {
        const kept = join(CACHE, fileOf(name));
        if (!await exists(kept)) {
            const folder = await mkdtemp(join(tmpdir(), "fantasmai-samples-")), pen = await drawer(folder);
            try {
                const photo = PHOTOS[name], video = VIDEOS[name], made = join(folder, fileOf(name));
                if (photo) await copyFile(await pen.draw(photo, 1200, 1200), made);
                else {
                    if (video!.voice && process.platform !== "darwin") throw new Error(`The sample "${name}" needs a Mac's voice (say). Make it there and copy ${CACHE} here.`);
                    await makeVideo(video!, folder, made, pen.draw);
                    if (await exists(made.replace(/\.mp4$/, ".srt"))) await copyFile(made.replace(/\.mp4$/, ".srt"), kept.replace(/\.mp4$/, ".srt"));
                }
                await copyFile(made, `${kept}.part`);
                await rename(`${kept}.part`, kept);
            } finally {
                await pen.close();
                await rm(folder, { recursive: true, force: true, maxRetries: 5 });
            }
        }
        await copyFile(kept, join(target, fileOf(name)));
        const subtitles = kept.replace(/\.mp4$/, ".srt");
        if (kept.endsWith(".mp4") && await exists(subtitles)) await copyFile(subtitles, join(target, `${name}.srt`));
    }
}
