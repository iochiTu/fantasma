import { mkdir, readFile, rename, statfs, writeFile } from "node:fs/promises";
import { arch, availableParallelism, cpus, platform, totalmem } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { RenderResolution } from "@fantasmai/contracts";
import { SPEECH_QUALITIES, modelBytes, type SpeechQuality } from "@fantasmai/transcribe";
import { IMAGE_MODELS, LOCAL_IMAGE_MODELS, imageModelGb, type LocalImageModel } from "./image-models";
import { UserError } from "./library";
import { LOCAL_VIDEO_MODELS, VIDEO_MODELS, modelGb, type Graphics, type LocalVideoModel } from "./video-models";

/**
 * What this computer does well, and what the user wants it to do. It is tested once, in the background, when an assistant
 * first starts this app; real work then takes the place of the test's estimates. The user's choice is asked for before the
 * first long job and kept in `performance.json`. Nothing of it leaves the computer.
 */
export const LOCAL_CHOICES = {
    captions: ["accurate", "fast", "off"],
    clips: ["1080p", "720p", "off"],
    videos: ["1080p", "720p", "online"],
    aiPictures: [...LOCAL_IMAGE_MODELS, "off"],
    aiClips: [...LOCAL_VIDEO_MODELS, "off"],
} as const;
export type LocalService = keyof typeof LOCAL_CHOICES;
type Choice<Service extends LocalService> = (typeof LOCAL_CHOICES)[Service][number];
/** What needs a strong graphics card. It is only among the choices once the user was asked about it: few computers can do that. */
export const CARD_SERVICES = ["aiPictures", "aiClips"] as const satisfies readonly LocalService[];
type CardService = (typeof CARD_SERVICES)[number];
export const needsCard = (service: LocalService): service is CardService => (CARD_SERVICES as readonly LocalService[]).includes(service);
export type LocalChoices = { [Service in Exclude<LocalService, CardService>]: Choice<Service> } & { [Service in CardService]?: Choice<Service> };

export type ComputerFacts = { processor: string; cores: number; memoryGb: number; system: string; arch: string };
/** Of a picture model: pictures a second. */
export type Speed = SpeechQuality | RenderResolution | LocalVideoModel | LocalImageModel;
/** `processor`: billions of small multiplications a second, on as many cores as writing down speech uses. `videos`: seconds of video made in a second. */
export type ComputerTest = { version: number; facts: ComputerFacts; processor?: number; videos?: Partial<Record<RenderResolution, number>>; /** This browser can't make MP4 files. */ noVideos?: true };
type Saved = { test?: ComputerTest; /** Seconds of media done in a second of real work. */ measured?: Partial<Record<Speed, number>>; choices?: LocalChoices; /** When the user accepted the licence of a model that has conditions. */ licences?: Partial<Record<LocalVideoModel, string>> };

/** Raised when the test itself changes, so that computers are tested again. */
const TEST_VERSION = 1;
const FILE = "performance.json";
const TRY_AGAIN_MS = 5 * 60_000, MOST_ANSWER_MS = 35_000;
const STILL_TESTING = "This computer is still being tested, which takes long on a slow or busy one. check_computer has the result in a minute; until then the speeds aren't known.";

/**
 * How fast speech is written down for each unit of the processor test. An Apple M2 Pro (12.2) writes 17 seconds of speech
 * a second with the fast model and 6.9 with the accurate one; a Core i5-14400 (about 16) wrote 7.7 and 3, so other
 * processors get about a third for the same result.
 */
const SPEECH_PER_UNIT: Record<SpeechQuality, number> = { fast: 1.4, accurate: 0.57 };
const NOT_ARM = 0.35;
/** Finding whoever speaks: 13 s for a minute of video on the M2 Pro. */
const FACES_PER_UNIT = 0.38;
/** What the browser needs besides everything else that is open (measured: 1.8 GB, 2.6 to 3.4 GB). */
const LEAST_MEMORY_GB: Record<SpeechQuality, number> = { fast: 6, accurate: 12 };

export function computerFacts(): ComputerFacts {
    return { processor: cpus()[0]?.model.trim() || "unknown", cores: availableParallelism(), memoryGb: Math.round(totalmem() / 1024 ** 3), system: { darwin: "macOS", win32: "Windows" }[platform() as string] ?? platform(), arch: arch() };
}

// Multiplies small whole numbers, which is what a speech model does nearly all the time.
const PROCESSOR_TEST = `const { parentPort } = require("node:worker_threads");
const n = 256, a = new Int8Array(n * n).map((_, i) => (i * 31) % 127), b = new Int8Array(n * n).map((_, i) => (i * 17) % 113), out = new Int32Array(n * n);
const round = () => { for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) { const left = a[i * n + k], row = k * n, to = i * n; for (let j = 0; j < n; j++) out[to + j] = (out[to + j] + left * b[row + j]) | 0; } };
round(); round();
let best = 0;
for (let part = 0; part < 3; part++) { const start = performance.now(); let rounds = 0, spent = 0; do { round(); rounds++; spent = performance.now() - start; } while (spent < 150); best = Math.max(best, rounds * n ** 3 / spent / 1e6); }
parentPort.postMessage(best);`;

/** About half a second, on as many threads as the speech page uses (packages/transcribe/page/engine.ts). The best of three, since other programs start up too. */
export async function testProcessor(cores = availableParallelism()): Promise<number> {
    const threads = 2 * Math.max(1, Math.min(5, Math.floor(cores / 3)));
    const speeds = await Promise.all(Array.from({ length: threads }, () => new Promise<number>((resolve, reject) => {
        const worker = new Worker(PROCESSOR_TEST, { eval: true });
        worker.once("message", resolve);
        worker.once("error", reject);
        worker.once("exit", () => reject(new Error("The processor test stopped")));
    })));
    return Math.round(speeds.reduce((sum, speed) => sum + speed, 0) * 100) / 100;
}

export type Option<Choice extends string = string> = {
    choice: Choice;
    /** `well`: comfortable. `slow`: works, with patience. `no`: don't. */
    works: "well" | "slow" | "no";
    /** For the user, in plain words. */
    note: string;
};
export type Advice = { [Service in LocalService]: { recommended: Choice<Service>; options: Option<Choice<Service>>[] } };

const minutes = (value: number) => (value < 1.5 ? "about a minute" : `about ${value < 10 ? Math.round(value) : Math.round(value / 5) * 5} minutes`);
const seconds = (value: number) => (value < 90 ? `about ${Math.max(5, Math.round(value / 5) * 5)} seconds` : minutes(value / 60));
/** The model and what runs it (14 MB). */
const download = (quality: SpeechQuality) => `${Math.round((modelBytes(quality) + 14e6) / 1e6)} MB`;

/** The graphics card, and whether ComfyUI, which runs AI models on it, is open. */
export type Studio = { graphics?: Graphics; comfyui?: boolean };
/** `memoryGb`: this computer's now, whether it was tested or not. */
type Around = { cloud: boolean; freeDiskGb?: number; memoryGb?: number } & Studio;

/** AI pictures on the user's own graphics card. `measured`: pictures made in a second. */
function adviseAiPictures(memoryGb: number, { graphics, comfyui }: Studio, measured: NonNullable<Saved["measured"]>, freeDiskGb?: number): Advice["aiPictures"] {
    const options = LOCAL_IMAGE_MODELS.map((choice): Option<LocalImageModel> => {
        const model = IMAGE_MODELS[choice], speed = measured[choice], gb = imageModelGb(choice), full = !comfyui && freeDiskGb !== undefined && freeDiskGb < gb + 5;
        const works = speed ? (1 / speed < 90 ? "well" : "slow") : graphics ? model.works(graphics, memoryGb) : "no";
        const here = speed ? `A picture takes ${seconds(1 / speed)} here.` : works === "no" ? `This computer isn't strong enough for it: it needs ${model.needs}.`
            : `${works === "slow" ? "It should work here, but slowly." : "This graphics card is strong enough."} The first one shows how long a picture takes.`;
        return { choice, works: full && works !== "no" ? "slow" : works, note: `${model.name}. ${model.about} ${here}${full && works !== "no" ? ` The disk has too little room for its ${gb} GB.` : ""} Runs in ComfyUI, a free program; its files are ${gb} GB. Licence: ${model.licence}.` };
    });
    const best = options.find(({ works }) => works === "well");
    return { recommended: comfyui && best ? best.choice : "off", options: [...options, { choice: "off", works: "well", note: "No AI pictures are made on this computer. With a Fantasmai account they are made online, for credits." }] };
}

/** AI video on the user's own graphics card. `measured`: seconds of a clip in full size made in a second. */
function adviseAiClips(memoryGb: number, { graphics, comfyui }: Studio, measured: NonNullable<Saved["measured"]>, freeDiskGb?: number): Advice["aiClips"] {
    const options = LOCAL_VIDEO_MODELS.map((choice): Option<LocalVideoModel> => {
        const model = VIDEO_MODELS[choice], speed = measured[choice], gb = modelGb(choice), full = !comfyui && freeDiskGb !== undefined && freeDiskGb < gb + 5;
        const works = speed ? (5 / speed < 15 * 60 ? "well" : "slow") : graphics ? model.works(graphics, memoryGb) : "no";
        const here = speed ? `A ${model.leastSec > 5 ? model.leastSec : 5}-second clip takes ${seconds(5 / speed)} here.` : works === "no" ? `This computer isn't strong enough for it: it needs ${model.needs}.`
            : `${works === "slow" ? "It should work here, but slowly: count on many minutes for each clip." : "This graphics card is strong enough: count on some minutes for each clip."} The first one shows how long exactly.`;
        return { choice, works: full && works !== "no" ? "slow" : works, note: `${model.name}. ${model.about} ${here}${full && works !== "no" ? ` The disk has too little room for its ${gb} GB.` : ""} Runs in ComfyUI, a free program; its files are ${gb} GB. Licence: ${model.licence}.${model.notIn ? ` Not in ${model.notIn}, though: there neither the model nor its clips may be used.` : ""}` };
    });
    // Never the one with conditions: only the user knows where they are.
    const best = options.find(({ choice, works }) => works === "well" && !VIDEO_MODELS[choice].notIn);
    return { recommended: comfyui && best ? best.choice : "off", options: [...options, { choice: "off", works: "well", note: "No AI clips are made on this computer. With a Fantasmai account they are made online, for credits." }] };
}

/** What each service would be like here, and what suits this computer best. Pure. */
export function adviseServices({ test, measured = {} }: Pick<Saved, "test" | "measured">, { cloud, freeDiskGb, memoryGb: memoryNow, ...studio }: Around): Advice {
    const facts = test?.facts, memoryGb = facts?.memoryGb ?? 8, unit = (test?.processor ?? 0) * (facts?.arch === "arm64" ? 1 : NOT_ARM);
    const speech = (quality: SpeechQuality) => measured[quality] ?? (unit ? unit * SPEECH_PER_UNIT[quality] : undefined);
    const video = (resolution: RenderResolution) => measured[resolution] ?? test?.videos?.[resolution] ?? (resolution === "720p" ? measured["1080p"] ?? test?.videos?.["1080p"] : undefined);

    const writing = (quality: SpeechQuality, what: string): Option<SpeechQuality> => {
        const speed = speech(quality), little = memoryGb < LEAST_MEMORY_GB[quality], full = freeDiskGb !== undefined && freeDiskGb < 1;
        return {
            choice: quality, works: little || full || (speed !== undefined && speed < 1) ? "no" : speed !== undefined && speed < 4 ? "slow" : "well",
            note: `${what} ${little ? `This computer has little memory for it (${memoryGb} GB).` : full ? "The disk is nearly full." : speed === undefined ? "Its speed here isn't known yet." : `An hour of talk takes ${minutes(60 / speed)} here.`} Downloads ${download(quality)} once.`,
        };
    };
    const accurate = writing("accurate", "Best words, names and other languages."), fast = writing("fast", "Good for clear speech.");
    // Ten minutes for an hour of talk is what most people still wait for.
    const captions = accurate.works === "well" && (speech("accurate") ?? 0) >= 6 ? "accurate" : fast.works !== "no" ? "fast" : "off";

    const making = (resolution: RenderResolution, faces: boolean): Option<RenderResolution> => {
        const plain = video(resolution), looking = unit && faces ? 1 / (unit * FACES_PER_UNIT) : 0, speed = plain && 1 / (1 / plain + looking);
        const what = resolution === "1080p" ? "Full quality." : "Smaller picture, still fine on phones.";
        return {
            choice: resolution, // By the picture alone: a smaller one doesn't make finding faces faster.
            works: test?.noVideos ? "no" : plain !== undefined && (plain < 1 || memoryGb < 8) ? "slow" : "well",
            note: test?.noVideos ? "This computer's browser can't make MP4 videos. Update Chrome or Edge." : `${what} ${speed === undefined ? "Its speed here isn't known yet." : `A minute of video takes ${seconds(60 / speed)} here.`}`,
        };
    };
    const size = (options: Option<RenderResolution>[]) => (options[0]!.works === "well" ? "1080p" as const : "720p" as const);
    const clips = [making("1080p", true), making("720p", true)], videos = [making("1080p", false), making("720p", false)];
    /** Slower than this, a minute of video takes over five. */
    const crawls = (video("720p") ?? 1) < 0.2;
    return {
        captions: { recommended: captions, options: [accurate, fast, { choice: "off", works: "well", note: "Nothing is written down on this computer. Captions then come from a subtitle file or text of the user's." }] },
        clips: { recommended: test?.noVideos ? "off" : size(clips), options: [...clips, { choice: "off", works: "well", note: "No clips are cut out of long videos on this computer. Clipping has no online version: another computer with the Fantasmai web app open can do it." }] },
        videos: {
            recommended: cloud && (test?.noVideos || crawls) ? "online" : size(videos),
            options: [...videos, ...(cloud ? [{ choice: "online" as const, works: "well" as const, note: "Fantasmai's server joins videos made in the account: nothing runs here, it costs credits, at most 5 minutes a video. Videos with files that are only on this computer are still made here." }] : [])],
        },
        aiPictures: adviseAiPictures(memoryNow ?? memoryGb, studio, measured, freeDiskGb),
        aiClips: adviseAiClips(memoryNow ?? memoryGb, studio, measured, freeDiskGb),
    };
}

/** What to ask before a model with conditions is used. */
export const licenceQuestion = (model: LocalVideoModel) => {
    const { name, maker, notIn, licence, licenceUrl } = VIDEO_MODELS[model];
    return `${name} has conditions that only the user can answer for. ${maker}'s licence doesn't allow using it, or showing its clips, in ${notIn}. Tell the user that, with the licence (${licence}; ${licenceUrl}), and ask whether they are elsewhere and accept it. Never guess. If yes, call choose_local_services with aiClips "${model}" and acceptsLicence true; if not, offer "wan-2.2", which may be used everywhere.`;
};

export type ComputerDeps = {
    cloud: boolean;
    /** Looks for the graphics card and ComfyUI, each time: the user may just have opened it. */
    studio?: () => Promise<Studio>;
    /** Tests how fast this computer's browser makes video. */
    testVideos(signal?: AbortSignal): Promise<Pick<ComputerTest, "videos" | "noVideos">>;
    testProcessor?: () => Promise<number>;
    facts?: () => ComputerFacts;
};

export class Computer {
    private testing: Promise<string | undefined> | undefined;
    /** Why it couldn't be tested, so that the next question isn't kept waiting for the same. */
    private failed: { problem: string; at: number } | undefined;
    private writing: Promise<unknown> = Promise.resolve();

    constructor(private readonly home: string, private readonly deps: ComputerDeps) {}

    /** Read each time: two assistants may have this app open. */
    private async read(): Promise<Saved> {
        return readFile(join(this.home, FILE), "utf8").then((text) => JSON.parse(text) as Saved, () => ({})).catch(() => ({}));
    }

    private change(edit: (saved: Saved) => Saved): Promise<void> {
        const write = async () => {
            const path = join(this.home, FILE), temporary = `${path}.${process.pid}.tmp`;
            await mkdir(this.home, { recursive: true });
            await writeFile(temporary, JSON.stringify(edit(await this.read()), null, 1));
            await rename(temporary, path);
        };
        const written = this.writing.then(write);
        this.writing = written.catch(() => undefined);
        return written;
    }

    private get facts() { return (this.deps.facts ?? computerFacts)(); }

    /** Tests the computer unless that was done; answers what went wrong, if anything. Several calls share one test. */
    test({ again = false, signal }: { again?: boolean; signal?: AbortSignal } = {}): Promise<string | undefined> {
        return this.testing ??= this.runTest(again, signal).finally(() => { this.testing = undefined; });
    }

    private async runTest(again: boolean, signal?: AbortSignal): Promise<string | undefined> {
        if (!again && this.failed && Date.now() - this.failed.at < TRY_AGAIN_MS) return this.failed.problem;
        this.failed = undefined;
        const facts = this.facts, { test } = await this.read();
        if (!again && test?.version === TEST_VERSION && JSON.stringify(test.facts) === JSON.stringify(facts)) return undefined;
        try {
            // One after the other: each wants the whole processor.
            const processor = await (this.deps.testProcessor ?? testProcessor)().catch(() => undefined);
            const videos = await this.deps.testVideos(signal);
            // What was measured belongs to the computer as it was.
            await this.change(({ choices, licences }) => ({ test: { version: TEST_VERSION, facts, ...(processor ? { processor } : {}), ...videos }, ...(choices ? { choices } : {}), ...(licences ? { licences } : {}) }));
            return undefined;
        } catch (error) {
            if (!(error instanceof UserError) && !signal?.aborted) console.error("[fantasmai] the computer couldn't be tested", error);
            this.failed = { problem: error instanceof Error ? error.message : String(error), at: Date.now() };
            return this.failed.problem;
        }
    }

    /** The same, but answers in time for an assistant, which gives up on a tool after a minute; the test goes on. */
    async testSoon(again = false, mostMs = MOST_ANSWER_MS): Promise<string | undefined> {
        let timer: NodeJS.Timeout | undefined;
        const late = new Promise<string>((resolve) => { timer = setTimeout(() => resolve(STILL_TESTING), mostMs); });
        try { return await Promise.race([this.test({ again }), late]); } finally { clearTimeout(timer); }
    }

    /** What the user chose; undefined until they did. */
    async choices(): Promise<LocalChoices | undefined> {
        return (await this.read()).choices;
    }

    async accepted(model: LocalVideoModel): Promise<boolean> {
        return !VIDEO_MODELS[model].notIn || Boolean((await this.read()).licences?.[model]);
    }

    /** The user accepted it on the web, where they read the conditions themselves. */
    accept(model: LocalVideoModel): Promise<void> {
        return this.change((saved) => ({ ...saved, licences: { ...saved.licences, [model]: new Date().toISOString() } }));
    }

    /** Seconds one picture, or one second of a clip, last took. */
    async took(model: LocalImageModel | LocalVideoModel): Promise<number | undefined> {
        const speed = (await this.read()).measured?.[model];
        return speed ? Math.max(0.1, Number((1 / speed).toPrecision(2))) : undefined;
    }

    async advice(): Promise<{ computer: ComputerFacts & Studio & { freeDiskGb?: number }; services: Advice }> {
        const [saved, studio] = await Promise.all([this.read(), this.deps.studio?.() ?? {}]);
        const freeDiskGb = await statfs(this.home).then(({ bavail, bsize }) => Math.round((bavail * bsize) / 1024 ** 3), () => undefined);
        return { computer: { ...this.facts, ...studio, ...(freeDiskGb === undefined ? {} : { freeDiskGb }) }, services: adviseServices(saved, { cloud: this.deps.cloud, freeDiskGb, memoryGb: this.facts.memoryGb, ...studio }) };
    }

    /** Keeps what the user chose. What they didn't mention stays as it was, or gets what suits the computer. */
    async choose(given: Partial<LocalChoices>, acceptsLicence = false): Promise<LocalChoices> {
        if (given.videos === "online" && !this.deps.cloud) throw new UserError("Videos can only be joined online with a Fantasmai account (an API key from the web app, Agents & API). Choose 1080p or 720p.");
        const model = given.aiClips === "off" ? undefined : given.aiClips, terms = model && VIDEO_MODELS[model];
        if (terms?.notIn && !acceptsLicence && !await this.accepted(model!)) throw new UserError(licenceQuestion(model!));
        const { services } = await this.advice(), before = await this.choices(), aiPictures = given.aiPictures ?? before?.aiPictures, aiClips = given.aiClips ?? before?.aiClips;
        const choices: LocalChoices = {
            captions: given.captions ?? before?.captions ?? services.captions.recommended, clips: given.clips ?? before?.clips ?? services.clips.recommended, videos: given.videos ?? before?.videos ?? services.videos.recommended,
            ...(aiPictures ? { aiPictures } : {}), ...(aiClips ? { aiClips } : {}),
        };
        await this.change((saved) => ({ ...saved, choices, ...(terms?.notIn && acceptsLicence ? { licences: { ...saved.licences, [model!]: new Date().toISOString() } } : {}) }));
        return choices;
    }

    /** Real work says more than a test: the average of the last time and those before it. */
    async measured(speed: Speed, made: number, tookMs: number): Promise<void> {
        // Of something short, starting up is most of it.
        const least = SPEECH_QUALITIES.includes(speed as SpeechQuality) ? 60 : LOCAL_VIDEO_MODELS.includes(speed as LocalVideoModel) ? 0.5 : LOCAL_IMAGE_MODELS.includes(speed as LocalImageModel) ? 1 : 20;
        if (made < least || tookMs <= 0) return;
        const now = made / (tookMs / 1000);
        await this.change((saved) => ({ ...saved, measured: { ...saved.measured, [speed]: Number((saved.measured?.[speed] ? (saved.measured[speed] + now) / 2 : now).toPrecision(3)) } }))
            .catch((error: unknown) => console.error("[fantasmai] the speed couldn't be noted", error));
    }
}
