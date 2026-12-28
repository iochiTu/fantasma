import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { strFromU8, strToU8, unzipSync } from "fflate";
// @ts-expect-error A build script without types.
import * as untyped from "../pack.mjs";

type Settings = { agent: Uint8Array; apiUrl?: string };
type Files = Record<string, Uint8Array>;
const { claudeMarketplace, desktopFile, pluginFiles, pluginRepository, pluginZip } = untyped as {
    desktopFile(settings: Settings): Promise<Uint8Array>; pluginFiles(settings: Settings): Promise<Files>; pluginZip(settings: Settings): Promise<Uint8Array>; pluginRepository(settings: Settings): Promise<Files>;
    claudeMarketplace(settings: { plugin: Uint8Array; webUrl: string }): Promise<{ plugins: { name: string; version: string; source: { source: string; url: string; sha256: string } }[] }>;
};
const agent = strToU8("console.log('agent')"), apiUrl = "https://api.example.com/";
const read = (files: Files, path: string) => JSON.parse(strFromU8(files[path]!)) as Record<string, never>;

test("Claude Desktop's file brings the server's address and asks only for the key, in every language", async () => {
    const files = unzipSync(await desktopFile({ agent, apiUrl })), manifest = read(files, "manifest.json") as unknown as { version: string; localization: { resources: string }; server: { entry_point: string; mcp_config: { args: string[]; env: Record<string, string> } }; user_config: Record<string, { sensitive: boolean; required: boolean; default: string }> };
    assert.deepEqual(manifest.server.mcp_config.env, { FANTASMAI_API_URL: "https://api.example.com", FANTASMAI_API_KEY: "${user_config.api_key}" });
    assert.deepEqual([Object.keys(manifest.user_config), manifest.user_config.api_key!.sensitive, manifest.user_config.api_key!.required, manifest.user_config.api_key!.default], [["api_key"], true, false, ""]);
    assert.equal(strFromU8(files[manifest.server.entry_point]!), "console.log('agent')");
    assert.deepEqual(manifest.server.mcp_config.args, [`\${__dirname}/${manifest.server.entry_point}`]);
    for (const locale of ["es", "ja", "pt-BR", "zh-CN"]) {
        const text = read(files, manifest.localization.resources.replace("${locale}", locale)) as unknown as { description: string; user_config: { api_key: { title: string } } };
        assert.ok(text.description.length > 10 && text.user_config.api_key.title.length > 3, locale);
    }
    const alone = read(unzipSync(await desktopFile({ agent })), "manifest.json") as unknown as { user_config?: object; server: { mcp_config: { env: object } } };
    assert.deepEqual([alone.user_config, alone.server.mcp_config.env], [undefined, {}], "without a server there is nothing to ask for");
});

test("one plugin for Claude and Codex: the skills, both servers, and one version everywhere", async () => {
    const files = await pluginFiles({ agent, apiUrl }), { version } = read(files, "plugin.json") as unknown as { version: string };
    assert.equal((read(files, ".claude-plugin/plugin.json") as unknown as { version: string }).version, version);
    const claude = (read(files, ".mcp.json") as unknown as { mcpServers: Record<string, { type?: string; url?: string; args?: string[] }> }).mcpServers, codex = (read(files, "mcp.json") as unknown as { mcpServers: typeof claude }).mcpServers;
    assert.deepEqual([claude.fantasmai, codex.fantasmai], [{ type: "http", url: "https://api.example.com/mcp" }, { type: "streamable-http", url: "https://api.example.com/mcp" }]);
    assert.deepEqual([claude["fantasmai-local"]!.args, codex["fantasmai-local"]!.args], [["${CLAUDE_PLUGIN_ROOT}/server/fantasmai-local.mjs"], ["${PLUGIN_ROOT}/server/fantasmai-local.mjs"]]);
    assert.equal(Object.keys(files).filter((path) => /^skills\/[^/]+\/SKILL\.md$/.test(path)).length, 8);
    assert.ok(files["server/fantasmai-local.mjs"] && files["assets/icon.png"] && files["README.md"]);
    assert.equal(Object.keys(files).some((path) => /(^|\/)\.(env|DS_Store)/.test(path)), false);

    const repository = await pluginRepository({ agent, apiUrl });
    for (const list of [".claude-plugin/marketplace.json", ".agents/plugins/marketplace.json"]) assert.match(strFromU8(repository[list]!), /"\.\/plugins\/fantasmai"/);
    assert.deepEqual(repository["plugins/fantasmai/plugin.json"], files["plugin.json"]);
});

test("Claude Code's list names the zip by its checksum, and building twice gives the same file", async () => {
    const plugin = await pluginZip({ agent, apiUrl }), list = await claudeMarketplace({ plugin, webUrl: "https://app.example.com/" });
    assert.deepEqual(list.plugins[0]!.source, { source: "archive", url: "https://app.example.com/fantasmai-plugin.zip", sha256: createHash("sha256").update(plugin).digest("hex") });
    assert.deepEqual(await pluginZip({ agent, apiUrl }), plugin);
    assert.equal(list.plugins[0]!.version, (JSON.parse(await readFile(new URL("../../../agent-plugins/fantasmai/plugin.json", import.meta.url), "utf8")) as { version: string }).version);
});
