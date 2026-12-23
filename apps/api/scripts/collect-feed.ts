// Collects Topics & news drafts on this computer with the Claude signed in here, and uploads them for review:
//   pnpm feed:collect                      once, now, and upload (the default, --mode manual)
//   pnpm feed:collect --mode review        once, saved to a file to read first; then: pnpm feed:collect --upload latest
//   pnpm feed:collect --mode daily|weekly  stays open and runs whenever a day or a week has passed
// Options: --max 8 (items from feeds a run), --ideas 6 (original ideas a run, 0 for none), --days 7 (how old items may be), --model sonnet, --again (also items looked at before).
// Settings (apps/api/.env): FEED_UPLOAD_TOKEN and FEED_UPLOAD_URL, see .env.example. Files: apps/api/.data/feed-collector.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { FEED_DRAFT_LIMITS, feedDraftUploadSchema, type FeedDraftInput } from "@fantasmai/contracts";
import {
    COLLECTOR_ANSWER_SCHEMA, COLLECTOR_MODES, COLLECTOR_SYSTEM_PROMPT, FEED_SOURCES, IDEA_SOURCE, collectorPrompt, draftsFromAnswer, freshItems, isDue, readSources, uploadDrafts, uploadUrl, type CollectorMode,
} from "../src/feed-collector.ts";

const DATA = path.resolve(".data/feed-collector");
const STATE = path.join(DATA, "state.json");
const CLAUDE_TIMEOUT_MS = 10 * 60_000;
const RETRY_AFTER_MS = 60 * 60_000;
const MAX_IDEAS = 10;
/** How many earlier ideas Claude is told not to repeat. */
const REMEMBERED_IDEAS = 100;
const SEEN_FOR_MS = 90 * 24 * 60 * 60_000;

const fail = (message: string): never => {
    console.error(message);
    process.exit(1);
};
const warn = (message: string) => console.warn(`  ! ${message}`);
const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

const { values: options } = (() => {
    try {
        return parseArgs({ options: {
            mode: { type: "string", default: "manual" }, upload: { type: "string" }, max: { type: "string", default: "8" }, ideas: { type: "string", default: "6" }, days: { type: "string", default: "7" },
            model: { type: "string", default: "sonnet" }, again: { type: "boolean", default: false },
        } });
    } catch (error) {
        return fail(reason(error));
    }
})();
const mode = COLLECTOR_MODES.find((value) => value === options.mode) ?? fail(`--mode must be one of ${COLLECTOR_MODES.join(", ")}, not "${options.mode}".`);
const whole = (name: "max" | "ideas" | "days", most: number, least = 1) => {
    const value = Number(options[name]);
    return Number.isInteger(value) && value >= least && value <= most ? value : fail(`--${name} must be a whole number from ${least} to ${most}.`);
};
const maxPicks = whole("max", FEED_DRAFT_LIMITS.perUpload - MAX_IDEAS), maxIdeas = whole("ideas", MAX_IDEAS, 0), maxAgeDays = whole("days", 60);

const server = process.env.FEED_UPLOAD_URL || "http://localhost:8787";
const token = process.env.FEED_UPLOAD_TOKEN;
const uploads = mode !== "review" || options.upload !== undefined;
// Checked before Claude is asked, so a run isn't spent on drafts that can't be sent.
if (uploads && !token) fail("Set FEED_UPLOAD_TOKEN in apps/api/.env to the API's (see .env.example), or use --mode review to only save the drafts here.");
if (uploads) {
    try { uploadUrl(server); } catch (error) { fail(reason(error)); }
}

// ── Files ────────────────────────────────────────────────────────────────────

type State = { lastRunAt?: number; seen: Record<string, number>; ideas?: string[] };
const readState = (): State => existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) as State : { seen: {} };
const writeState = (state: State) => {
    writeFileSync(`${STATE}.tmp`, JSON.stringify(state, null, 2));
    renameSync(`${STATE}.tmp`, STATE);
};
mkdirSync(DATA, { recursive: true });

const saveDrafts = (drafts: FeedDraftInput[], now: number) => {
    const file = path.join(DATA, `drafts-${new Date(now).toISOString().replace(/[:.]/g, "-")}.json`);
    writeFileSync(file, JSON.stringify({ drafts }, null, 2));
    return file;
};
const upload = async (drafts: FeedDraftInput[]) => {
    const { added, skipped } = await uploadDrafts(drafts, { url: server, token: token!, fetch });
    console.log(`Uploaded to ${new URL(server).host}: ${added} new${skipped ? `, ${skipped} there already` : ""}. Review them in the admin portal → Topics & news → Drafts.`);
};

// ── Claude ───────────────────────────────────────────────────────────────────

/** The claude program. npm's claude.cmd can't be started without a shell, so on Windows the program behind it is found instead. */
function claudeProgram(): string {
    if (process.env.CLAUDE_PATH) return process.env.CLAUDE_PATH;
    if (process.platform !== "win32") return "claude";
    for (const folder of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
        for (const candidate of [path.join(folder, "claude.exe"), path.join(folder, "node_modules/@anthropic-ai/claude-code/bin/claude.exe")]) if (existsSync(candidate)) return candidate;
    }
    return fail("Claude Code isn't installed here, or isn't on PATH. Install it, or set CLAUDE_PATH to the claude program.");
}

/**
 * Asks Claude Code for its picks. The prompt is untrusted text from the web, so it runs in an empty folder with no tools,
 * connectors, plugins or project settings: all it can do is answer.
 */
async function askClaude(prompt: string): Promise<unknown> {
    const folder = mkdtempSync(path.join(tmpdir(), "feed-collector-"));
    try {
        const output = await new Promise<string>((resolve, reject) => {
            const child = spawn(claudeProgram(), [
                "-p", "--safe-mode", "--strict-mcp-config", "--tools", "", "--no-session-persistence", "--model", options.model!,
                "--system-prompt", COLLECTOR_SYSTEM_PROMPT, "--output-format", "json", "--json-schema", JSON.stringify(COLLECTOR_ANSWER_SCHEMA),
            ], { cwd: folder, stdio: ["pipe", "pipe", "pipe"], timeout: CLAUDE_TIMEOUT_MS, windowsHide: true });
            const chunks: Buffer[] = [], errors: Buffer[] = [];
            child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
            child.stderr.on("data", (chunk: Buffer) => errors.push(chunk));
            child.on("error", reject);
            child.on("close", (code, signal) => {
                const text = Buffer.concat(chunks).toString("utf8");
                if (text.trim()) resolve(text);
                else reject(new Error(signal ? "Claude took too long." : `Claude stopped with code ${code}: ${Buffer.concat(errors).toString("utf8").slice(0, 500)}`));
            });
            child.stdin.on("error", () => {});
            child.stdin.end(prompt);
        });
        const result = JSON.parse(output) as { is_error?: boolean; result?: string; structured_output?: unknown };
        if (result.is_error || result.structured_output === undefined) {
            const message = result.result || "Claude gave no answer.";
            throw new Error(/not logged in|authenticat/i.test(message) ? "Claude Code isn't signed in on this computer. Run `claude auth login` once, then try again." : message);
        }
        return result.structured_output;
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}

// ── Runs ─────────────────────────────────────────────────────────────────────

async function collect(): Promise<void> {
    const now = Date.now(), state = readState();
    console.log(`Reading ${FEED_SOURCES.length} feeds…`);
    const read = await readSources(FEED_SOURCES, fetch, warn);
    if (!read.length) throw new Error("No feed could be read.");
    const items = freshItems(read, { now, maxAgeDays, seen: new Set(options.again ? [] : Object.keys(state.seen)) });
    const finish = (ideas: string[] = []) => writeState({
        lastRunAt: now,
        ideas: [...(state.ideas ?? []), ...ideas].slice(-REMEMBERED_IDEAS),
        seen: Object.fromEntries([...Object.entries(state.seen).filter(([, at]) => now - at < SEEN_FOR_MS), ...items.map((item) => [item.url, now] as const)]),
    });
    if (!items.length && !maxIdeas) {
        console.log("Nothing new since the last run.");
        return finish();
    }
    console.log(`Asking Claude (${options.model}) to pick up to ${maxPicks} of ${items.length} new items and think up ${maxIdeas} ideas…`);
    const drafts = draftsFromAnswer(await askClaude(collectorPrompt(items, { maxPicks, maxIdeas, usedIdeas: state.ideas })), items, { maxPicks, maxIdeas }, warn);
    if (!drafts.length) {
        console.log("Claude found nothing worth publishing.");
        return finish();
    }
    // Saved before anything is sent: if the upload fails, the run isn't lost.
    const file = saveDrafts(drafts, now);
    finish(drafts.filter((draft) => draft.source === IDEA_SOURCE).map((draft) => Object.values(draft.texts)[0]!.title));
    for (const draft of drafts) console.log(`  - [${draft.kind}${draft.genre ? `, ${draft.genre}` : ""}] ${Object.values(draft.texts)[0]?.title} (${draft.source}; ${Object.keys(draft.texts).join(", ")})`);
    console.log(`Saved: ${file}`);
    if (!uploads) return console.log("Not uploaded. Edit the file if you like, then run: pnpm feed:collect --upload latest");
    try {
        await upload(drafts);
    } catch (error) {
        throw new Error(`The drafts were not uploaded: ${reason(error)}\nSend them later with: pnpm feed:collect --upload latest`);
    }
}

async function uploadFile(name: string): Promise<void> {
    const latest = readdirSync(DATA).filter((file) => /^drafts-.*\.json$/.test(file)).sort().at(-1);
    const file = name === "latest" ? latest && path.join(DATA, latest) : path.resolve(process.env.INIT_CWD ?? ".", name);
    if (!file || !existsSync(file)) throw new Error(name === "latest" ? "There are no saved drafts yet." : `There is no file ${file}.`);
    await upload(feedDraftUploadSchema.parse(JSON.parse(readFileSync(file, "utf8"))).drafts);
}

async function keepCollecting(every: Extract<CollectorMode, "daily" | "weekly">): Promise<never> {
    console.log(`Collecting ${every} while this window stays open. Ctrl+C stops it.`);
    let retryAt = 0;
    for (;;) {
        if (Date.now() >= retryAt && isDue(every, readState().lastRunAt, Date.now())) {
            console.log(`\n${new Date().toLocaleString()}`);
            await collect().catch((error) => {
                console.error(`${reason(error)}\nTrying again in an hour if it is still due.`);
                retryAt = Date.now() + RETRY_AFTER_MS;
            });
        }
        await new Promise((resolve) => setTimeout(resolve, 60_000));
    }
}

try {
    if (options.upload !== undefined) await uploadFile(options.upload);
    else if (mode === "daily" || mode === "weekly") await keepCollecting(mode);
    else await collect();
} catch (error) {
    fail(reason(error));
}
