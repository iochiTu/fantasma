import { MCP_PATH } from "@fantasmai/contracts";

/** What Agents & API gives people to paste, for each assistant. Commands and settings are the same in every language. */

export const LOCAL_AGENT_FILE = "fantasmai-local.mjs";
export const DESKTOP_FILE = "Fantasmai.mcpb";
export const PLUGIN_FILE = "fantasmai-plugin.zip";
/** All skills as the one skill Gemini takes at a time. */
export const GEMINI_SKILL_FILE = "fantasmai-gemini-skill.zip";
/** Lets this site, and no other, use the graphics card of the computer it runs on (this-computer/). */
export const websiteCommand = (origin: string) => `node "$HOME/Downloads/${LOCAL_AGENT_FILE}" website --web-url ${origin}`;
const KEY_PLACEHOLDER = "fm_YOUR_KEY";

export type AgentSetupPlace = {
    apiUrl: string;
    /** This site's https address, when the build made the list Claude Code installs from. */
    webUrl?: string;
    /** The public repository with the plugin (owner/name), for Codex. */
    pluginRepo?: string;
    /** A key just created, filled in everywhere. */
    secret?: string;
};

const json = (value: unknown) => JSON.stringify(value, null, 2);

export function agentCommands({ apiUrl, webUrl, pluginRepo, secret }: AgentSetupPlace) {
    const mcpUrl = `${apiUrl}${MCP_PATH}`, key = secret ?? KEY_PLACEHOLDER;
    // $HOME works in PowerShell and in macOS's and Linux's shells, and so does "--"; PowerShell drops a bare -- before an npm-installed CLI sees it.
    const file = `"$HOME/Downloads/${LOCAL_AGENT_FILE}"`, plugin = `"$HOME/Downloads/${PLUGIN_FILE.replace(/\.zip$/, "")}"`;
    return {
        mcpUrl,
        /** The online tools, the tools for this computer and the skills at once; without our own list, the online tools alone. */
        claudeCode: webUrl ? `claude plugin install fantasmai --marketplace ${webUrl.replace(/\/+$/, "")}/claude-plugins.json` : `claude mcp add --transport http fantasmai ${mcpUrl}`,
        codex: pluginRepo ? [`codex plugin marketplace add ${pluginRepo}`, "codex plugin add fantasmai@fantasmai"].join("\n") : `codex mcp add fantasmai --url ${mcpUrl}`,
        /** Google's assistants on a computer take the unpacked plugin: online tools, tools for this computer and skills at once. */
        antigravity: `agy plugin install ${plugin}`,
        geminiCli: `gemini extensions install ${plugin}`,
        grokBuild: `grok mcp add --transport http fantasmai ${mcpUrl}`,
        /** Both servers, since Muse Code keeps them in one file. Optional ones: a required server that doesn't start would stop all of Muse Code. */
        museCode: json({ schema_version: 1, mcp_servers: {
            fantasmai: { transport: "streamable_http", url: mcpUrl, mode: "optional" },
            "fantasmai-local": { transport: "stdio", command: "node", args: [`\${HOME}/Downloads/${LOCAL_AGENT_FILE}`], mode: "optional" },
        } }),
        museCodeLogin: "muse mcp login fantasmai",
        /** The tools for this computer, once the local agent is downloaded. They need no key: the online tools are connected apart. */
        claudeCodeLocal: `claude mcp add fantasmai-local "--" node ${file}`,
        codexLocal: `codex mcp add fantasmai-local "--" node ${file}`,
        grokBuildLocal: `grok mcp add fantasmai-local "--" node ${file}`,
        /** Prints the settings for an app that takes JSON, with this computer's full paths. */
        localSettings: `node ${file} setup`,
        /** The same with the account's tools passed through, for an assistant that gets only this one server. */
        localSettingsWithKey: `node ${file} setup --api-url ${apiUrl} --api-key ${key}`,
        cursor: json({ mcpServers: { fantasmai: { url: mcpUrl, headers: { Authorization: `Bearer ${key}` } } } }),
        openApi: `${apiUrl}/v1/openapi.json`,
        curl: [
            `curl ${apiUrl}/v1/generations \\`,
            `  -H "Authorization: Bearer ${key}" -H "Content-Type: application/json" \\`,
            `  -H "Idempotency-Key: $(uuidgen)" \\`,
            `  -d '{"kind":"video","modelId":"minimax-h3","prompt":"A fox runs through fresh snow at sunrise","durationSec":6,"resolution":"768p","aspectRatio":"9:16"}'`,
            "",
            `curl "${apiUrl}/v1/generations/JOB_ID?wait=50" -H "Authorization: Bearer ${key}"`,
        ].join("\n"),
    };
}

/** Whether the plugin brings the local tools along, so there is nothing more to download. */
export const pluginBringsLocal = (assistant: "claude-code" | "codex", { webUrl, pluginRepo }: Pick<AgentSetupPlace, "webUrl" | "pluginRepo">) => Boolean(assistant === "codex" ? pluginRepo : webUrl);
