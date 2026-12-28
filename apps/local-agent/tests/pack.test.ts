import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { strFromU8, strToU8, unzipSync } from "fflate";
// @ts-expect-error A build script without types.
import * as untyped from "../pack.mjs";

type Settings = { agent: Uint8Array; apiUrl?: string };
type Files = Record<string, Uint8Array>;
const { chatGptDirectory, claudeMarketplace, desktopFile, geminiSkill, pluginFiles, pluginRepository, pluginZip } = untyped as {
    desktopFile(settings: Settings): Promise<Uint8Array>; geminiSkill(): Promise<Uint8Array>; pluginFiles(settings: Settings): Promise<Files>; pluginZip(settings: Settings): Promise<Uint8Array>; pluginRepository(settings: Settings): Promise<Files>;
    chatGptDirectory(settings: Partial<Record<"apiUrl" | "webUrl" | "supabaseUrl" | "recordingUrl", string>>): Promise<Uint8Array>;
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

test("Gemini CLI finds both servers in the same plugin", async () => {
    const extension = read(await pluginFiles({ agent, apiUrl }), "gemini-extension.json") as unknown as { name: string; version: string; mcpServers: Record<string, object> };
    assert.deepEqual(extension.mcpServers, { fantasmai: { httpUrl: "https://api.example.com/mcp" }, "fantasmai-local": { command: "node", args: ["${extensionPath}/server/fantasmai-local.mjs"] } });
    assert.ok(extension.name === "fantasmai" && extension.version);
});

test("Gemini's app gets all skills as one, within what it takes", async () => {
    const files = unzipSync(await geminiSkill()), paths = Object.keys(files), text = (path: string) => strFromU8(files[path]!);
    assert.deepEqual(paths.filter((path) => path.endsWith("SKILL.md")), ["SKILL.md"]);
    assert.equal(paths.filter((path) => path.endsWith("/guide.md")).length, 7);
    assert.ok(paths.length <= 100 && paths.every((path) => path.endsWith(".md")), "at most 100 files, and no kinds it refuses");
    const [, name, description] = /^---\nname: ([a-z0-9-]{1,64})\ndescription: (.+)\n---\n/.exec(text("SKILL.md"))!;
    assert.ok(name === "fantasmai" && description!.length <= 1024);
    for (const path of paths) {
        if (path !== "SKILL.md") assert.doesNotMatch(text(path), /^---/, `${path} has a skill's heading of its own`);
        for (const [, link] of text(path).matchAll(/\]\((?!https?:)([^)#]+)\)/g)) assert.ok(files[new URL(link!, `http://x/${path}`).pathname.slice(1)], `${path} links to ${link}`);
    }
    assert.doesNotMatch(text("SKILL.md"), /\| Skill \||shows no such skills/, "the main page speaks of guides");
    // Every other skill can be reached from the first page.
    for (const guide of paths.filter((path) => path.endsWith("/guide.md"))) assert.ok(text("SKILL.md").includes(`](${guide})`), guide);
});

test("Claude Code's list names the zip by its checksum, and building twice gives the same file", async () => {
    const plugin = await pluginZip({ agent, apiUrl }), list = await claudeMarketplace({ plugin, webUrl: "https://app.example.com/" });
    assert.deepEqual(list.plugins[0]!.source, { source: "archive", url: "https://app.example.com/fantasmai-plugin.zip", sha256: createHash("sha256").update(plugin).digest("hex") });
    assert.deepEqual(await pluginZip({ agent, apiUrl }), plugin);
    assert.equal(list.plugins[0]!.version, (JSON.parse(await readFile(new URL("../../../agent-plugins/fantasmai/plugin.json", import.meta.url), "utf8")) as { version: string }).version);
});

test("what goes to ChatGPT's directory has only the online server, keeps to its limits and holds no secret", async () => {
    const settings = { apiUrl, webUrl: "https://app.example.com/", supabaseUrl: "https://auth.example.com", recordingUrl: "https://app.example.com/demo.mp4" };
    const files = unzipSync(await chatGptDirectory(settings));
    assert.deepEqual(Object.keys(files).sort(), ["assets/icon.png", "mcp.json", "plugin.json"]);
    const { mcpServers } = read(files, "mcp.json") as unknown as { mcpServers: Record<string, { type: string; url: string; headers?: object; extensions: { "com.openai": { auth: Record<string, unknown> } } }> };
    assert.deepEqual(Object.keys(mcpServers), ["fantasmai"]);
    assert.deepEqual([mcpServers.fantasmai!.url, mcpServers.fantasmai!.headers], ["https://api.example.com/mcp", undefined]);
    assert.equal(mcpServers.fantasmai!.extensions["com.openai"].auth.registrationUrl, "https://auth.example.com/auth/v1/oauth/clients/register");
    type Listing = { interface: Record<string, string> & { defaultPrompt: string[] }; review: { test_cases: { positive: Record<string, unknown>[]; negative: Record<string, unknown>[] }; demo_recording_url: string }; publication: { release_notes: string; translations: Record<string, { subtitle: string; description: string }> } };
    const { interface: shown, review, publication } = (read(files, "plugin.json") as unknown as { extensions: { "com.openai": Listing } }).extensions["com.openai"];
    assert.ok(shown.displayName!.length <= 30 && shown.shortDescription!.length <= 30 && shown.longDescription!.length <= 4000);
    for (const name of ["websiteURL", "supportURL", "privacyPolicyURL", "termsOfServiceURL"]) assert.match(shown[name]!, /^https:\/\//, name);
    assert.ok(shown.defaultPrompt.length <= 3 && shown.defaultPrompt.every((prompt) => prompt.length <= 128));
    assert.deepEqual([review.test_cases.positive.length, review.test_cases.negative.length], [5, 3]);
    assert.ok(review.test_cases.positive.every((item) => item.description && item.prompt && item.expected_behavior && (item.tools_triggered as string[]).length));
    assert.deepEqual([Object.keys(publication.translations), publication.release_notes.length > 20], [["es-ES", "ja-JP", "pt-BR", "zh-CN"], true]);
    // It would promise what only works on the user's computer, and there nothing of ours runs.
    assert.doesNotMatch(shown.longDescription!, /computer|your own footage/i);
    await assert.rejects(chatGptDirectory({ ...settings, recordingUrl: undefined }), /--recording-url/);
});
