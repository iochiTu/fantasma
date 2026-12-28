/**
 * Fantasmai's local agent: an MCP server that Claude Code, Codex, Claude Desktop, Cursor, Antigravity, Grok Build or Muse Code starts on the user's computer
 * (stdio). Built into one file, `dist/fantasmai-local.mjs`, which the web app serves for download.
 *   node fantasmai-local.mjs          the MCP server
 *   node fantasmai-local.mjs setup [--api-url <url> --api-key <key>]
 *                                     prints the settings to paste into Claude Desktop or Cursor
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import page from "../dist/host/host.html";
import speech from "../dist/host/speech.json";
import { findBrowser, stopBrowsers } from "./browser";
import { Cloud } from "./cloud";
import { LocalJobs } from "./jobs";
import { Library } from "./library";
import { createLocalServer } from "./server";
import { browserProbe, localTools, thisComputer } from "./tools";

async function setup() {
    const { values } = parseArgs({ args: process.argv.slice(3), options: { "api-url": { type: "string" }, "api-key": { type: "string" } } });
    const given: Record<string, string | undefined> = {
        FANTASMAI_API_URL: values["api-url"] ?? process.env.FANTASMAI_API_URL, FANTASMAI_API_KEY: values["api-key"] ?? process.env.FANTASMAI_API_KEY,
        FANTASMAI_HOME: process.env.FANTASMAI_HOME, FANTASMAI_BROWSER: process.env.FANTASMAI_BROWSER,
    };
    const env = Object.fromEntries(Object.entries(given).filter(([, value]) => value));
    Cloud.fromEnv(env);
    const config = { mcpServers: { "fantasmai-local": { command: process.execPath, args: [fileURLToPath(import.meta.url)], ...(Object.keys(env).length ? { env } : {}) } } };
    console.log(JSON.stringify(config, null, 2));
    console.error(await findBrowser().then((path) => `\nBrowser found: ${path}`, (error: Error) => `\n${error.message}`));
}

async function serve() {
    // stdout is the MCP connection; anything else written there would break it.
    console.log = console.info = console.error;
    const library = await Library.open(process.env.FANTASMAI_HOME || join(homedir(), "Fantasmai"), browserProbe(page));
    const jobs = new LocalJobs();
    const cloud = Cloud.fromEnv(process.env), ended = new AbortController();
    const computer = thisComputer({ library, jobs, cloud, page });
    const server = createLocalServer(localTools({ library, jobs, cloud, page, speech, ended: ended.signal, computer }), cloud, async () => (await computer.choices())?.videos === "online");
    let stopping = false;
    const stop = () => {
        if (stopping) return;
        stopping = true;
        ended.abort();
        jobs.stopAll();
        stopBrowsers();
        // Long enough to remove the browser's temporary profile and half-written files.
        setTimeout(() => process.exit(0), 3_000);
    };
    server.onclose = stop;
    process.stdin.on("end", stop);
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    process.on("exit", stopBrowsers);
    await server.connect(new StdioServerTransport());
    // Once for each computer, and not while the assistant itself still starts.
    setTimeout(() => void computer.test({ signal: ended.signal }), 1_500).unref();
}

(process.argv[2] === "setup" ? setup() : serve()).catch((error: unknown) => {
    console.error("[fantasmai]", error instanceof Error ? error.message : error);
    process.exit(1);
});
