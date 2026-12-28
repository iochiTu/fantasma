import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DESKTOP_FILE, LOCAL_AGENT_FILE, PLUGIN_FILE, agentCommands, pluginBringsLocal } from "../src/cloud/agent-setup-commands.ts";

const apiUrl = "https://api.example.com";
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Claude Code gets everything in one command when this site has its own plugin list, else the online tools", () => {
    assert.equal(agentCommands({ apiUrl, webUrl: "https://app.example.com/" }).claudeCode, "claude plugin install fantasmai --marketplace https://app.example.com/claude-plugins.json");
    assert.equal(agentCommands({ apiUrl }).claudeCode, "claude mcp add --transport http fantasmai https://api.example.com/mcp");
    assert.deepEqual([pluginBringsLocal("claude-code", { webUrl: "https://app.example.com" }), pluginBringsLocal("claude-code", {}), pluginBringsLocal("codex", { webUrl: "https://app.example.com" })], [true, false, false]);
});

test("Codex installs the plugin only from a repository", () => {
    assert.equal(agentCommands({ apiUrl, pluginRepo: "acme/fantasmai-plugin" }).codex, "codex plugin marketplace add acme/fantasmai-plugin\ncodex plugin add fantasmai@fantasmai");
    assert.equal(agentCommands({ apiUrl }).codex, "codex mcp add fantasmai --url https://api.example.com/mcp");
});

test("a key just created is filled in where it belongs, and nowhere else", () => {
    const commands = agentCommands({ apiUrl, webUrl: "https://app.example.com", secret: "fm_secret" });
    const withKey = Object.entries(commands).filter(([, command]) => command.includes("fm_secret")).map(([name]) => name);
    assert.deepEqual(withKey.sort(), ["cursor", "curl", "localSettingsWithKey"].sort());
    assert.deepEqual(JSON.parse(commands.cursor), { mcpServers: { fantasmai: { url: `${apiUrl}/mcp`, headers: { Authorization: "Bearer fm_secret" } } } });
    assert.ok(Object.values(agentCommands({ apiUrl })).filter((command) => command.includes("fm_YOUR_KEY")).length === 3);
});

test("PowerShell keeps a quoted -- and the files the page links to are the ones the build makes", () => {
    const { claudeCodeLocal, codexLocal } = agentCommands({ apiUrl });
    for (const command of [claudeCodeLocal, codexLocal]) assert.match(command, / "--" node "\$HOME\/Downloads\/fantasmai-local\.mjs"$/);
    const config = read("../vite.config.ts");
    for (const file of [DESKTOP_FILE, LOCAL_AGENT_FILE, PLUGIN_FILE, "claude-plugins.json"]) assert.ok(config.includes(`"${file}"`), file);
});
