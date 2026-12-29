/**
 * Fantasmai's local agent: an MCP server that Claude Code, Codex, Claude Desktop, Cursor, Antigravity, Grok Build or Muse Code starts on the user's computer
 * (stdio). Built into one file, `dist/fantasmai-local.mjs`, which the web app serves for download.
 *   node fantasmai-local.mjs          the MCP server
 *   node fantasmai-local.mjs setup [--api-url <url> --api-key <key>]
 *                                     prints the settings to paste into Claude Desktop or Cursor
 *   node fantasmai-local.mjs website [--web-url <url>]
 *                                     lets the web app make pictures and clips on this computer's graphics card
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { THIS_COMPUTER_PORT } from "@fantasmai/contracts";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import page from "../dist/host/host.html";
import speech from "../dist/host/speech.json";
import { findBrowser, stopBrowsers } from "./browser";
import { Cloud } from "./cloud";
import { LocalJobs } from "./jobs";
import { Library, UserError } from "./library";
import { BUILT_FOR } from "./open-app";
import { createLocalServer } from "./server";
import { browserProbe, localTools, thisComputer } from "./tools";
import { Website, websiteOrigins } from "./website";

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
    const server = createLocalServer(localTools({ library, jobs, cloud, page, speech, ended: ended.signal, computer }), cloud, () => computer.choices());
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

/** For the web app's "This computer", without an assistant: runs in a terminal window until it is closed. */
async function website() {
    const { values } = parseArgs({ args: process.argv.slice(3), options: { "web-url": { type: "string" } } });
    const origins = websiteOrigins([values["web-url"], process.env.FANTASMAI_WEB_URL, BUILT_FOR]), jobs = new LocalJobs();
    const library = { home: process.env.FANTASMAI_HOME || join(homedir(), "Fantasmai") };
    const site = new Website({ computer: thisComputer({ library, jobs, cloud: null, page }), jobs, origins });
    const { close } = await site.listen(THIS_COMPUTER_PORT).catch((error: NodeJS.ErrnoException) => {
        throw error.code === "EADDRINUSE" ? new UserError("It is already running in another window. Use that one, or close it first.") : error;
    });
    let stopping = false;
    const stop = () => {
        if (stopping) return;
        stopping = true;
        jobs.stopAll();
        // Long enough to tell ComfyUI to stop.
        setTimeout(() => void close().finally(() => process.exit(0)), 2_500);
    };
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, stop);
    console.log(`Fantasmai is ready. Go back to ${origins[0]} and press Connect.\nLeave this window open while you use it. To stop, press Ctrl+C or close it.`);
}

(process.argv[2] === "setup" ? setup() : process.argv[2] === "website" ? website() : serve()).catch((error: unknown) => {
    console.error("[fantasmai]", error instanceof Error ? error.message : error);
    process.exit(1);
});
