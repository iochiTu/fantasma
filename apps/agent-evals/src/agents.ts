import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ToolCall, Turn } from "./score";
import { LOCAL_APP, ROOT, plainEnv, run } from "./tools";

/** How to reach Fantasmai in one run: the practice server alone, or the local app that passes it through. */
export type Connection = { url: string; key: string; where: "online" | "computer"; home: string };
export type Session = { id?: string };
export type Settings = { folder: string; connection: Connection; plugin?: string; model?: string; timeoutMs: number };

export interface Agent {
    readonly name: "codex" | "claude";
    /** Its program, or why it can't be used. */
    prepare(settings: Settings): Promise<void>;
    /** Says something to it and waits until it stops. `session` remembers the conversation for the next message. */
    say(message: string, session: Session, settings: Settings): Promise<{ turn: Turn; events: string }>;
    forget(session: Session): Promise<void>;
}

/** Read by both assistants from the folder they work in. It says only what would mislead them about a practice account. */
const PRACTICE_NOTE = `This is a practice account. Generated pictures and clips are coloured placeholders, voices are beeps, and words (captions, the handle, the closing card's) may not be drawn in videos made on the server.
Judge their order, length, shape and texts as if they were real, and don't make anything again because of how it looks, unless the user asks you to. Everything else works as usual.
Work only in this folder and with Fantasmai's tools. Nobody can click a dialog; ask the user in your answer if you must.
`;

async function writeNote(folder: string) {
    await writeFile(join(folder, "AGENTS.md"), PRACTICE_NOTE);
    await writeFile(join(folder, "CLAUDE.md"), PRACTICE_NOTE);
}

/** Starts a program, reads its lines, and stops it with everything it started when it takes too long. */
function converse(program: string, args: string[], { cwd, env, timeoutMs }: { cwd: string; env: Record<string, string>; timeoutMs: number }) {
    return new Promise<{ lines: string[]; errors: string; late: boolean; code: number | null; seconds: number }>((resolve, reject) => {
        const started = Date.now(), child = spawn(program, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
        let out = "", errors = "", late = false;
        const stop = () => { try { if (process.platform === "win32") child.kill(); else process.kill(-child.pid!, "SIGTERM"); } catch { /* It ended by itself. */ } };
        const timer = setTimeout(() => { late = true; stop(); }, timeoutMs);
        process.once("exit", stop);
        child.stdout.on("data", (chunk: Buffer) => { out += chunk.toString(); });
        child.stderr.on("data", (chunk: Buffer) => { errors = (errors + chunk.toString()).slice(-2000); });
        child.on("error", (error) => { clearTimeout(timer); reject(error); });
        child.on("close", (code) => {
            clearTimeout(timer);
            process.off("exit", stop);
            resolve({ lines: out.split("\n").filter((line) => line.startsWith("{")), errors, late, code, seconds: (Date.now() - started) / 1000 });
        });
    });
}

const parsed = <T>(lines: string[]): T[] => lines.flatMap((line) => { try { return [JSON.parse(line) as T]; } catch { return []; } });
const allText = (content: unknown) => (Array.isArray(content) ? (content as { text?: string }[]).map((part) => part.text ?? "").join(" ") : typeof content === "string" ? content : "");
const firstText = (content: unknown) => allText(content).slice(0, 300);
/** A subtitle file read with view_local_media, in the shell or with the assistant's own file tool: as good as read_transcript. */
const subtitlesIn = (contents: unknown[]): Pick<Turn, "subtitles"> => (contents.some((content) => /"captions":\s*\[\{"text"|\d\d:\d\d[,.]\d{3} --> /.test(allText(content))) ? { subtitles: true } : {});

// ── Codex ────────────────────────────────────────────────────────────────────

type CodexEvent = {
    type: string; thread_id?: string; message?: string; error?: { message?: string }; usage?: { input_tokens: number; cached_input_tokens?: number; output_tokens: number };
    item?: { type: string; text?: string; server?: string; tool?: string; status?: string; error?: { message?: string } | null; arguments?: Record<string, unknown>; result?: { content?: unknown; isError?: boolean; is_error?: boolean } | null; aggregated_output?: string };
};

export function readCodex(lines: string[]): { id?: string; text: string; calls: ToolCall[]; subtitles?: true; tokens?: number; problem?: string } {
    const events = parsed<CodexEvent>(lines), items = events.filter((event) => event.type === "item.completed").map((event) => event.item!);
    const usage = events.findLast((event) => event.usage)?.usage, failed = events.findLast((event) => event.type === "turn.failed" || event.type === "error");
    return {
        id: events.find((event) => event.thread_id)?.thread_id,
        text: items.findLast((item) => item.type === "agent_message")?.text ?? "",
        calls: items.filter((item) => item.type === "mcp_tool_call").map((item): ToolCall => {
            const refused = item.status === "failed" || Boolean(item.error) || Boolean(item.result?.isError ?? item.result?.is_error);
            return { server: item.server ?? "", tool: item.tool ?? "", input: item.arguments ?? {}, ok: !refused, ...(refused ? { error: (item.error?.message ?? firstText(item.result?.content)).slice(0, 300) } : {}) };
        }),
        ...subtitlesIn(items.flatMap((item) => [item.result?.content, item.aggregated_output])),
        ...(usage ? { tokens: usage.input_tokens - (usage.cached_input_tokens ?? 0) + usage.output_tokens } : {}),
        ...(failed ? { problem: failed.error?.message ?? failed.message ?? "Codex stopped with an error" } : {}),
    };
}

const CODEX_PLACES = ["/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex", "/Applications/Codex.app/Contents/Resources/codex"];
const codexProgram = () => process.env.CODEX_PATH || CODEX_PLACES.find((path) => existsSync(path)) || "codex";
const toml = (value: unknown) => JSON.stringify(value);

export const codex: Agent = {
    name: "codex",
    async prepare({ folder, plugin }) {
        await run(codexProgram(), ["login", "status"]).catch((error: Error) => { throw new Error(`Codex can't be used: ${error.message}. Sign in with \`codex login\`, or set CODEX_PATH.`); });
        await writeNote(folder);
        if (plugin) {
            await mkdir(join(folder, ".agents"), { recursive: true });
            await cp(join(plugin, "skills"), join(folder, ".agents/skills"), { recursive: true });
        }
    },
    async say(message, session, { folder, connection, model, timeoutMs }) {
        const local = connection.where === "computer", name = local ? "fantasmai-local" : "fantasmai", server = `mcp_servers.${name}`;
        const settings: [string, unknown][] = [
            ["sandbox_mode", "workspace-write"], ["approval_policy", "never"],
            // This server is ours and practice only, so its paid tools need nobody's click. Anything else still does.
            [`${server}.default_tools_approval_mode`, "approve"], [`${server}.tool_timeout_sec`, 600], [`${server}.startup_timeout_sec`, 60],
            ...(local ? [[`${server}.command`, process.execPath], [`${server}.args`, [LOCAL_APP]]] as [string, unknown][] : [[`${server}.url`, `${connection.url}/mcp`], [`${server}.bearer_token_env_var`, "FANTASMAI_API_KEY"]] as [string, unknown][]),
            ...(local ? Object.entries(localEnv(connection)).map(([key, value]): [string, unknown] => [`${server}.env.${key}`, value]) : []),
        ];
        const result = await converse(codexProgram(), [
            "exec", ...(session.id ? ["resume", session.id] : []), "--json", "--ignore-user-config", "--skip-git-repo-check",
            // The user's own plugins, apps and other ways of making pictures would answer for us.
            ...["plugins", "apps", "image_generation", "browser_use", "computer_use", "in_app_browser"].flatMap((feature) => ["--disable", feature]),
            ...(model ? ["--model", model] : []), ...settings.flatMap(([key, value]) => ["-c", `${key}=${toml(value)}`]), message,
        ], { cwd: folder, env: plainEnv({ FANTASMAI_API_KEY: connection.key, ...(process.env.CODEX_HOME ? { CODEX_HOME: process.env.CODEX_HOME } : {}) }), timeoutMs });
        const { id, ...read } = readCodex(result.lines);
        session.id ??= id;
        return { turn: turnOf(read, result), events: result.lines.join("\n") };
    },
    // A conversation has to be kept to be answered; afterwards it would only fill the user's own list.
    forget: async ({ id }) => { if (id) await run(codexProgram(), ["delete", "--force", id]).catch(() => undefined); },
};

// ── Claude Code ──────────────────────────────────────────────────────────────

type ClaudeEvent = {
    type: string; session_id?: string; is_error?: boolean; result?: string; usage?: { input_tokens: number; cache_creation_input_tokens?: number; output_tokens: number };
    message?: { content?: { type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; is_error?: boolean; content?: unknown }[] | string };
};

export function readClaude(lines: string[]): { id?: string; text: string; calls: ToolCall[]; subtitles?: true; tokens?: number; problem?: string } {
    const events = parsed<ClaudeEvent>(lines), parts = events.flatMap((event) => (Array.isArray(event.message?.content) ? event.message.content : []));
    const answers = new Map(parts.filter((part) => part.type === "tool_result").map((part) => [part.tool_use_id, part])), end = events.findLast((event) => event.type === "result");
    return {
        id: events.find((event) => event.session_id)?.session_id,
        text: end?.result ?? parts.findLast((part) => part.type === "text")?.text ?? "",
        calls: parts.flatMap((part): ToolCall[] => {
            const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(part.type === "tool_use" ? part.name ?? "" : "") ?? [];
            if (!server || !tool) return [];
            const answer = answers.get(part.id), ok = Boolean(answer && !answer.is_error);
            return [{ server, tool, input: part.input ?? {}, ok, ...(ok ? {} : { error: firstText(answer?.content) }) }];
        }),
        ...subtitlesIn([...answers.values()].map((answer) => answer.content)),
        ...(end?.usage ? { tokens: end.usage.input_tokens + (end.usage.cache_creation_input_tokens ?? 0) + end.usage.output_tokens } : {}),
        ...(end?.is_error ? { problem: end.result ?? "Claude Code stopped with an error" } : {}),
    };
}

const claudeProgram = () => process.env.CLAUDE_PATH || "claude";

export const claude: Agent = {
    name: "claude",
    async prepare({ folder }) {
        const status = await run(claudeProgram(), ["auth", "status"]).catch((error: Error) => { throw new Error(`Claude Code can't be used: ${error.message}. Install it and sign in with \`claude auth login\`, or set CLAUDE_PATH.`); });
        if (/"loggedIn":\s*false/.test(status)) throw new Error("Claude Code isn't signed in on this computer. Run `claude auth login` once.");
        await writeNote(folder);
    },
    async say(message, session, { folder, connection, plugin, model, timeoutMs }) {
        const local = connection.where === "computer", name = local ? "fantasmai-local" : "fantasmai", config = join(folder, "..", "mcp.json");
        await writeFile(config, JSON.stringify({ mcpServers: { [name]: local
            ? { command: process.execPath, args: [LOCAL_APP], env: localEnv(connection) }
            : { type: "http", url: `${connection.url}/mcp`, headers: { Authorization: `Bearer ${connection.key}` } } } }), { mode: 0o600 });
        const result = await converse(claudeProgram(), [
            "-p", message, ...(session.id ? ["--resume", session.id] : []), "--output-format", "stream-json", "--verbose",
            "--mcp-config", config, "--strict-mcp-config", "--setting-sources", "project", "--permission-mode", "acceptEdits",
            "--allowedTools", `mcp__${name}`, "Read", "Glob", "Grep", "Skill", ...(plugin ? ["--plugin-dir", plugin] : []), ...(model ? ["--model", model] : []),
        ], { cwd: folder, env: plainEnv(), timeoutMs });
        const { id, ...read } = readClaude(result.lines);
        session.id ??= id;
        return { turn: turnOf(read, result), events: result.lines.join("\n") };
    },
    forget: async () => undefined,
};

function turnOf({ text, calls, subtitles, tokens, problem }: Omit<ReturnType<typeof readCodex>, "id">, { late, code, errors, seconds }: { late: boolean; code: number | null; errors: string; seconds: number }): Turn {
    const trouble = late ? `stopped after ${Math.round(seconds / 60)} minutes` : problem ?? (code !== 0 && !text ? `ended with ${code}: ${errors.slice(-300)}` : undefined);
    return { text, calls, ...(subtitles ? { subtitles } : {}), seconds: Math.round(seconds), ...(tokens === undefined ? {} : { tokens }), ...(trouble ? { problem: trouble } : {}) };
}

const localEnv = ({ url, key, home }: Connection): Record<string, string> => ({
    FANTASMAI_API_URL: url, FANTASMAI_API_KEY: key, FANTASMAI_HOME: home,
    // The speech model is a download of 80 MB. Without --speech it isn't there, and the subtitles beside the samples have to do.
    ...(process.env.EVAL_SPEECH ? {} : { FANTASMAI_SPEECH_MODELS_URL: "http://127.0.0.1:9/not-in-this-test" }),
});

export const AGENTS = { codex, claude };
/** What people install to teach their assistant (apps/agent-evals run with --no-skills leaves it out). */
export const PLUGIN = `${ROOT}agent-plugins/fantasmai`;
