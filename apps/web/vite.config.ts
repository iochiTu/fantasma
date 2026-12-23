import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tsImport } from "tsx/esm/api";
import type { Plugin } from "vite";
import { SPEECH_HEADERS, buildSpeechPage, speechFileType } from "../../packages/transcribe/build.mjs";
import { workbenchViteConfig } from "../../packages/workbench/vite";

/**
 * Fantasmai: files for AI agents. `/fantasmai-local.mjs` is the local agent (apps/local-agent), downloaded from Agents &
 * API; `/llms.txt` is what Fantasmai can do, for assistants that read the site.
 */
function agentFiles(): Plugin {
    const localAgent = () => {
        execFileSync(process.execPath, [fileURLToPath(new URL("../local-agent/build.mjs", import.meta.url))], { stdio: ["ignore", "ignore", "inherit"] });
        return readFileSync(fileURLToPath(new URL("../local-agent/dist/fantasmai-local.mjs", import.meta.url)), "utf8");
    };
    const guide = async () => {
        const { agentGuide } = await tsImport("@fantasmai/contracts", import.meta.url) as typeof import("@fantasmai/contracts");
        const api = process.env.VITE_API_URL;
        const connect = `# Connect\n- On the user's computer: save /fantasmai-local.mjs from this site and add it as an MCP server run with Node.js (\`node fantasmai-local.mjs\`).\n- Hosted MCP server: ${api ? `${api.replace(/\/$/, "")}/mcp` : "the address is in the app"} (sign in, or an API key).\n- Both are explained in the app: account menu, Agents & API.`;
        return `${agentGuide("all", "both")}\n\n${connect}\n`;
    };
    return {
        name: "fantasmai-agent-files",
        async generateBundle() {
            this.emitFile({ type: "asset", fileName: "fantasmai-local.mjs", source: localAgent() });
            this.emitFile({ type: "asset", fileName: "llms.txt", source: await guide() });
        },
        configureServer(server) {
            const serve = (path: string, type: string, read: () => string | Promise<string>) => server.middlewares.use(`${server.config.base}${path}`, (_req, res, next) => {
                void (async () => { const body = await read(); res.setHeader("Content-Type", type); res.end(body); })().catch(next);
            });
            serve("fantasmai-local.mjs", "text/javascript; charset=utf-8", localAgent);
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
