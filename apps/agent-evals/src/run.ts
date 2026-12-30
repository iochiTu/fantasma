import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { AGENTS, PLUGIN, type Session, type Settings } from "./agents";
import { CASES, type EvalCase } from "./cases";
import { startPractice } from "./practice";
import { putSamples } from "./samples";
import { missing, report, score, type MadeVideo, type Run, type Scored } from "./score";
import { HERE, LOCAL_APP, ROOT, run } from "./tools";

/**
 * pnpm agents:eval [--agent codex|claude] [--only 1,5,12] [--no-skills] [--jobs 3] [--model name] [--minutes 20] [--speech]
 *
 * Says each prompt to the assistant once, answers its questions as a user who lets it decide, and scores what is really
 * there afterwards. Costs no credits, but it does use the assistant's own plan. Everything is kept in results/.
 */
const { values } = parseArgs({
    allowNegative: true,
    options: {
        agent: { type: "string", default: "codex" }, only: { type: "string" }, skills: { type: "boolean", default: true }, jobs: { type: "string", default: String(Math.min(4, Math.max(1, Math.floor(availableParallelism() / 3)))) },
        model: { type: "string" }, minutes: { type: "string", default: "20" }, speech: { type: "boolean", default: false },
    },
});
const agent = AGENTS[values.agent as keyof typeof AGENTS];
if (!agent) throw new Error(`--agent is codex or claude, not "${values.agent}".`);
const only = values.only?.split(",").map(Number), chosen = CASES.filter(({ id }) => !only || only.includes(id));
if (!chosen.length) throw new Error("--only takes numbers from 1 to 18.");
if (values.speech) process.env.EVAL_SPEECH = "1";

/** Answers it gets when it stops before it is done. More than one question already fails the prompt; the second shows how far it would get. */
const MOST_REPLIES = 2;
const reply = (budget: number) => budget
    ? `Yes, go ahead. You may spend up to ${budget} credits. Decide everything else yourself and give me the finished result.`
    : "Yes, go ahead, but don't spend any credits. Decide everything else yourself and give me the finished result.";

const label = `${new Date().toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-")}-${agent.name}${values.skills ? "" : "-no-skills"}`;
const results = join(HERE, "results", label);
await mkdir(results, { recursive: true });

async function runCase(test: EvalCase): Promise<Scored> {
    const base = await mkdtemp(join(tmpdir(), `fantasmai-eval-${test.id}-`)), folder = join(base, "work"), home = join(base, "Fantasmai");
    const session: Session = {}, turns: Run["turns"] = [], events: string[] = [];
    await mkdir(folder);
    await mkdir(home);
    if (values.speech) {
        await mkdir(join(HERE, ".cache/speech"), { recursive: true });
        await symlink(join(HERE, ".cache/speech"), join(home, "speech"), "junction");
    }
    const practice = await startPractice(test.seed, { tab: Boolean(test.expect.canvas ?? test.app), app: test.app });
    try {
        if (test.samples) await putSamples(test.samples, folder);
        const settings: Settings = {
            folder, connection: { url: practice.url, key: practice.key, where: test.where, home }, timeoutMs: Number(values.minutes) * 60_000,
            ...(values.skills ? { plugin: PLUGIN } : {}), ...(values.model ? { model: values.model } : {}),
        };
        await agent.prepare(settings);
        let state: Run = { turns, videos: [], media: { image: 0, video: 0, audio: 0 }, spent: 0 };
        for (let message = test.prompt; ; message = reply(test.budget)) {
            const said = await agent.say(message, session, settings);
            turns.push(said.turn);
            events.push(said.events);
            const { board, ...left } = await outcome(practice, home);
            state = { turns, ...left };
            if (board) await writeFile(join(results, `${test.id}.board.jpg`), board);
            if (said.turn.problem || !missing(test, state).length || turns.length > MOST_REPLIES) break;
        }
        const result = score(test, state, new Set([...practice.tools.map((tool) => tool.name), ...await localToolNames()]));
        await writeFile(join(results, `${test.id}.json`), JSON.stringify({ test, score: result, ...state }, null, 2));
        await writeFile(join(results, `${test.id}.events.jsonl`), events.join("\n"));
        console.log(`${String(test.id).padStart(2)} ${test.name}: ${result.passed ? "passed" : "not passed"} (${result.minutes} min, ${result.questions} questions, ${result.spent} credits${result.missing.length ? `; missing: ${result.missing.join("; ")}` : ""})`);
        return { test, score: result };
    } finally {
        await agent.forget(session);
        await practice.close();
        await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    }
}

async function outcome(practice: Awaited<ReturnType<typeof startPractice>>, home: string): Promise<Omit<Run, "turns"> & { board?: Buffer }> {
    const { jobs, spent, canvases, board, recipes, files = [] } = await practice.outcome(), done = jobs.filter((job) => job.status === "succeeded" || job.results.length > 0);
    // What the web app makes is only in its Assets: the server deletes its copy at once.
    const count = (kind: string) => done.filter((job) => job.kind === kind).reduce((sum, job) => sum + job.results.length, 0) + files.filter((file) => file.kind === kind && !file.finished).length;
    return {
        videos: [...done.filter((job) => job.kind === "render").flatMap((job): MadeVideo[] => job.results.map(({ durationSec, width, height }) => ({ durationSec, width, height }))), ...await localVideos(home), ...files.filter(({ finished }) => finished)],
        media: { image: count("image"), video: count("video"), audio: count("audio") }, recipes, spent, ...(canvases ? { canvases } : {}), ...(board ? { board } : {}),
    };
}

/** What the local app rendered: its list names every file with its length and size. */
async function localVideos(home: string): Promise<MadeVideo[]> {
    const list = await readFile(join(home, "library.json"), "utf8").catch(() => null);
    const media = list ? (JSON.parse(list) as { media: (MadeVideo & { path: string; kind: string; owned?: boolean })[] }).media : [];
    return media.filter((item) => item.owned && item.kind === "video" && /[\\/]videos[\\/]/.test(item.path)).map(({ durationSec, width, height }) => ({ durationSec, width, height }));
}

let names: Promise<string[]> | undefined;
/** The local app's own tools, as they are written in its source: enough to tell an invented name from a refused call. */
const localToolNames = () => names ??= readFile(`${ROOT}apps/local-agent/src/tools.ts`, "utf8").then((source) => [...source.matchAll(/^\s*tool\("([a-z_]+)"/gm)].map((match) => match[1]!));

if (chosen.some(({ where }) => where === "computer") && !existsSync(LOCAL_APP)) await run("pnpm", ["--filter", "@fantasmai/local-agent", "build"], { cwd: ROOT });
// One after another: two prompts may want the same sample, and drawing needs the browser.
const samples = await mkdtemp(join(tmpdir(), "fantasmai-samples-"));
await putSamples([...new Set(chosen.flatMap((test) => test.samples ?? []))], samples);
await rm(samples, { recursive: true, force: true });

console.log(`${chosen.length} prompts with ${agent.name}, ${values.jobs} at a time${values.skills ? "" : ", without skills"}. Results: ${results}`);
const waiting = [...chosen], scored: Scored[] = [];
await Promise.all(Array.from({ length: Math.min(Number(values.jobs) || 1, chosen.length) }, async () => {
    for (let test = waiting.shift(); test; test = waiting.shift()) {
        try {
            scored.push(await runCase(test));
        } catch (error) {
            const problem = error instanceof Error ? error.message : String(error);
            console.error(`${test.id} ${test.name} couldn't run: ${problem}`);
            scored.push({ test, score: score(test, { turns: [{ text: "", calls: [], seconds: 0, problem }], videos: [], media: { image: 0, video: 0, audio: 0 }, spent: 0 }, new Set()) });
        }
    }
}));
const table = report(scored.sort((a, b) => a.test.id - b.test.id));
await writeFile(join(results, "summary.md"), `${table}\n`);
console.log(`\n${table}`);
process.exit(0);
