import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tsImport } from "tsx/esm/api";
import type { Plugin } from "vite";
import { SPEECH_HEADERS, buildSpeechPage, speechFileType } from "../../packages/transcribe/build.mjs";
import { workbenchViteConfig } from "../../packages/workbench/vite";

/** What people install from Agents & API: the local agent, and the same packed for Claude Desktop, as a plugin with the skills, and as one skill for Gemini. */
const AGENT_DOWNLOADS = {
    "fantasmai-local.mjs": "text/javascript; charset=utf-8",
    "Fantasmai.mcpb": "application/octet-stream",
    "fantasmai-plugin.zip": "application/zip",
    "fantasmai-gemini-skill.zip": "application/zip",
    "claude-plugins.json": "application/json; charset=utf-8",
};

/**
 * Fantasmai: files for AI agents, packed by apps/local-agent/pack.mjs for this site (VITE_API_URL and VITE_WEB_URL);
 * `/llms.txt` is what Fantasmai can do, for assistants that read the site.
 */
function agentFiles(): Plugin {
    let env: Record<string, string | undefined> = {};
    const pack = () => {
        const urls = [["--api-url", env.VITE_API_URL], ["--web-url", env.VITE_WEB_URL], ["--contact-url", env.VITE_AGENT_CONTACT_URL]].flatMap(([name, url]) => (url ? [name!, url] : []));
        execFileSync(process.execPath, [fileURLToPath(new URL("../local-agent/pack.mjs", import.meta.url)), ...urls], { stdio: ["ignore", "ignore", "inherit"] });
    };
    // Claude Code's list names the plugin by its full address, so there is none without VITE_WEB_URL.
    const downloads = () => Object.entries(AGENT_DOWNLOADS).filter(([name]) => name !== "claude-plugins.json" || env.VITE_WEB_URL);
    const packed = (name: string) => readFileSync(fileURLToPath(new URL(`../local-agent/dist/${name}`, import.meta.url)));
    const guide = async () => {
        const { agentGuide } = await tsImport("@fantasmai/contracts", import.meta.url) as typeof import("@fantasmai/contracts");
        const api = env.VITE_API_URL;
        const connect = `# Connect\n- Hosted MCP server, nothing to install: ${api ? `${api.replace(/\/$/, "")}/mcp` : "the address is in the app"} (sign in, or an API key).\n- On the user's computer, in Claude Desktop (optional; it warns before installing an extension from a file): open /Fantasmai.mcpb from this site.\n- On the user's computer, in other assistants: save /fantasmai-local.mjs from this site and add it as an MCP server run with Node.js (\`node fantasmai-local.mjs\`).\n- All are explained in the app: account menu, Agents & API.`;
        return `${agentGuide("all", "both")}\n\n${connect}\n`;
    };
    return {
        name: "fantasmai-agent-files",
        configResolved(resolved) { env = resolved.env as typeof env; },
        async generateBundle() {
            pack();
            for (const [name] of downloads()) this.emitFile({ type: "asset", fileName: name, source: packed(name) });
            this.emitFile({ type: "asset", fileName: "llms.txt", source: await guide() });
        },
        configureServer(server) {
            const serve = (path: string, type: string, read: () => string | Uint8Array | Promise<string>) => server.middlewares.use(`${server.config.base}${path}`, (_req, res, next) => {
                void (async () => { const body = await read(); res.setHeader("Content-Type", type); res.end(body); })().catch(next);
            });
            for (const [name, type] of downloads()) serve(name, type, () => { pack(); return packed(name); });
            serve("llms.txt", "text/plain; charset=utf-8", guide);
        },
    };
}

/** Fantasmai: the page that writes down speech (packages/transcribe), at `/speech/` with headers of its own (deploy/fly/web-nginx.conf has the same). */
function speechPage(): Plugin {
    let page: ReturnType<typeof buildSpeechPage> | undefined;
    return {
        name: "fantasmai-speech-page",
        async generateBundle() {
            const { files } = await buildSpeechPage();
            for (const [name, source] of Object.entries(files)) this.emitFile({ type: "asset", fileName: `speech/${name}`, source });
        },
        configureServer(server) {
            server.middlewares.use(`${server.config.base}speech/`, (req, res, next) => {
                void (async () => {
                    const name = (req.url ?? "").split("?")[0]!.slice(1);
                    if (name === "index.html") page = undefined;
                    const body = (await (page ??= buildSpeechPage())).files[name];
                    if (!body) return next();
                    for (const [header, value] of Object.entries(SPEECH_HEADERS)) res.setHeader(header, value);
                    res.setHeader("Content-Type", speechFileType(name));
                    res.setHeader("Cache-Control", "no-cache");
                    res.end(body);
                })().catch(next);
            });
        },
    };
}

const config = workbenchViteConfig(new URL("./", import.meta.url));
export default { ...config, plugins: [...config.plugins ?? [], agentFiles(), speechPage()] };
