// What people install to use Fantasmai from their assistant, made from the built local agent (build.mjs):
//   Fantasmai.mcpb        Claude Desktop: opened with a double click; brings the local agent and a form for the key
//   fantasmai-plugin.zip  Claude (upload), Claude Code, Antigravity, Gemini CLI: the skills with the online and the local server
//   fantasmai-gemini-skill.zip  the Gemini app (upload), which takes one skill at a time: all of ours as one
//   claude-plugins.json   the list Claude Code installs that zip from (`claude plugin install … --marketplace <its address>`)
//   chatgpt-directory.zip what is sent to ChatGPT's directory: the online server and the listing (agent-plugins/chatgpt-directory.json); deploy/fly/README.md
//   dist/plugin-repo/     the same plugin as a repository, for Codex and claude.ai, which take only Git (`pnpm agents:pack`)
// agent-plugins/fantasmai/plugin.json is the only manifest written by hand; the web app's build serves them, except the last two.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { strToU8, zipSync } from "fflate";
import { buildLocalAgent } from "./build.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const PLUGIN = join(HERE, "../../agent-plugins/fantasmai");
const LOCALES = join(HERE, "../../packages/i18n/locales");
const SERVER = "server/fantasmai-local.mjs";

const json = (value) => strToU8(`${JSON.stringify(value, null, 2)}\n`);
const withoutSlash = (url) => url?.replace(/\/+$/, "");
/** The same files give the same bytes, so an unchanged build keeps its checksum. */
const zip = (files) => zipSync(files, { level: 9, mtime: new Date("2026-01-01T00:00:00") });

const manifest = async () => JSON.parse(await readFile(join(PLUGIN, "plugin.json"), "utf8"));

async function folder(root) {
    const entries = (await readdir(root, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile() && !entry.name.startsWith(".")).map((entry) => join(entry.parentPath, entry.name)).sort();
    return Object.fromEntries(await Promise.all(entries.map(async (path) => [relative(root, path).split(sep).join("/"), new Uint8Array(await readFile(path))])));
}

/** Claude Desktop's file. Without an API address it works on this computer only, and doesn't ask for a key. */
export async function desktopFile({ agent, apiUrl }) {
    const plugin = await manifest(), texts = Object.fromEntries(await Promise.all((await readdir(LOCALES)).map(async (locale) => [locale, JSON.parse(await readFile(join(LOCALES, locale, "common.json"), "utf8")).desktopFile])));
    const url = withoutSlash(apiUrl);
    const described = ({ description, longDescription, keyTitle, keyDescription }) => ({
        description, long_description: longDescription, ...(url ? { user_config: { api_key: { title: keyTitle, description: keyDescription } } } : {}),
    });
    const { en, ...others } = texts, english = described(en);
    return zip({
        "manifest.json": json({
            manifest_version: "0.3", name: plugin.name, display_name: "Fantasmai", version: plugin.version, ...english,
            author: plugin.author, icon: "icon.png", license: plugin.license, keywords: plugin.keywords,
            localization: { resources: "mcpb-resources/${locale}.json", default_locale: "en" },
            server: {
                type: "node", entry_point: SERVER,
                mcp_config: { command: "node", args: [`\${__dirname}/${SERVER}`], env: url ? { FANTASMAI_API_URL: url, FANTASMAI_API_KEY: "${user_config.api_key}" } : {} },
            },
            tools_generated: true, prompts_generated: true,
            compatibility: { platforms: ["darwin", "win32"], runtimes: { node: ">=22.0.0" } },
            ...(url ? { privacy_policies: [`${url}/legal/privacy`], user_config: { api_key: { type: "string", ...english.user_config.api_key, sensitive: true, required: false, default: "" } } } : {}),
        }),
        ...Object.fromEntries(Object.entries(others).map(([locale, text]) => [`mcpb-resources/${locale}.json`, json(described(text))])),
        "icon.png": new Uint8Array(await readFile(join(PLUGIN, "assets/icon.png"))),
        [SERVER]: agent,
    });
}

/** The plugin with everything in it. Claude reads .claude-plugin and .mcp.json; Codex, ChatGPT and Antigravity read plugin.json and mcp.json; Gemini CLI reads gemini-extension.json. */
export async function pluginFiles({ agent, apiUrl }) {
    const plugin = await manifest(), url = withoutSlash(apiUrl), { name, version, description, author, license, keywords } = plugin;
    const servers = (type, root, local) => ({
        ...(url ? { fantasmai: { type, url: `${url}/mcp` } } : {}),
        "fantasmai-local": { ...local, command: "node", args: [`\${${root}}/${SERVER}`] },
    });
    return {
        ...await folder(PLUGIN),
        ".claude-plugin/plugin.json": json({ name, displayName: plugin.extensions["com.openai"].interface.displayName, version, description, author, license, keywords }),
        ".mcp.json": json({ mcpServers: servers("http", "CLAUDE_PLUGIN_ROOT", {}) }),
        "mcp.json": json({ $schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json", mcpServers: servers("streamable-http", "PLUGIN_ROOT", { type: "stdio" }) }),
        "gemini-extension.json": json({ name, version, description, mcpServers: {
            ...(url ? { fantasmai: { httpUrl: `${url}/mcp` } } : {}), "fantasmai-local": { command: "node", args: [`\${extensionPath}/${SERVER}`] },
        } }),
        [SERVER]: agent,
    };
}

/**
 * The skills as the one skill Gemini's app takes per upload: the main one, and beside it each of the others in a folder of its name,
 * where its SKILL.md is called guide.md, since there may be only one.
 */
export async function geminiSkill() {
    const files = Object.entries(await folder(join(PLUGIN, "skills"))), text = (body) => new TextDecoder().decode(body);
    return zip(Object.fromEntries(files.map(([path, body]) => {
        if (path === "fantasmai/SKILL.md") {
            const main = text(body).replace(/^\| (.+) \| `(fantasmai-[a-z]+)` \|$/gm, "| $1 | [$2]($2/guide.md) |");
            return ["SKILL.md", strToU8(main.replace("| The user wants | Skill |", "Read the guide of the way you choose before you begin. Where a guide names another skill, it means the guide in the folder of that name.\n\n| The user wants | Guide |")
                .replace("If your assistant shows no such skills, use", "If you can't open a guide, use"))];
        }
        if (path.startsWith("fantasmai/")) return [path.slice("fantasmai/".length), body];
        return path.endsWith("/SKILL.md") ? [path.replace("SKILL.md", "guide.md"), strToU8(text(body).replace(/^---\n[\s\S]*?\n---\n+/, ""))] : [path, body];
    })));
}

export const pluginZip = async (settings) => zip(await pluginFiles(settings));

const claudeList = ({ name, version, description }, source) => ({ name, description, owner: { name: "Fantasmai" }, plugins: [{ name, version, description, source }] });

/** The list Claude Code reads from the web app. Its zip must be on https. */
export const claudeMarketplace = async ({ plugin, webUrl }) =>
    claudeList(await manifest(), { source: "archive", url: `${withoutSlash(webUrl)}/fantasmai-plugin.zip`, sha256: createHash("sha256").update(plugin).digest("hex") });

/** The files of a repository that holds nothing but the plugin. */
export async function pluginRepository(settings) {
    const plugin = await manifest(), files = await pluginFiles(settings), place = `plugins/${plugin.name}`;
    return {
        ".claude-plugin/marketplace.json": json(claudeList(plugin, `./${place}`)),
        ".agents/plugins/marketplace.json": json({
            name: plugin.name, interface: { displayName: "Fantasmai" },
            plugins: [{ name: plugin.name, source: { source: "local", path: `./${place}` }, policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" }, category: plugin.extensions["com.openai"].interface.category }],
        }),
        "README.md": files["README.md"],
        ...Object.fromEntries(Object.entries(files).map(([path, body]) => [`${place}/${path}`, body])),
    };
}

/** The places a directory shows a listing in, by our languages. */
const DIRECTORY_LOCALES = { es: "es-ES", ja: "ja-JP", "pt-BR": "pt-BR", "zh-CN": "zh-CN" };

/**
 * What is sent to ChatGPT's directory. Only the online server: a listed plugin can't bring a program for the computer, and the server's own
 * guide teaches everything about its tools, so our skills, which speak about both, stay out. Nothing secret goes in: the reviewers' password
 * is typed into OpenAI's form. Refuses what the directory would refuse, as far as its rules say.
 */
export async function chatGptDirectory({ apiUrl, webUrl, supabaseUrl, recordingUrl }) {
    const [api, web, supabase, recording] = [["--api-url", apiUrl], ["--web-url", webUrl], ["--supabase-url", supabaseUrl], ["--recording-url", recordingUrl]].map(([name, value]) => {
        if (!value?.startsWith("https://")) throw new Error(`ChatGPT's directory needs ${name} with an https address.`);
        return withoutSlash(value);
    });
    const plugin = await manifest(), listing = JSON.parse(await readFile(join(PLUGIN, "../chatgpt-directory.json"), "utf8")), own = plugin.extensions["com.openai"].interface;
    const text = async (locale) => JSON.parse(await readFile(join(LOCALES, locale, "common.json"), "utf8")).chatgptDirectory;
    const english = await text("en"), auth = `${supabase}/auth/v1/oauth`;
    const translations = Object.fromEntries(await Promise.all(Object.entries(DIRECTORY_LOCALES).map(async ([locale, place]) => [place, await text(locale)])));
    for (const [place, { subtitle, description }] of Object.entries({ en: english, ...translations })) if (subtitle.length > 30 || description.length > 4000) throw new Error(`The listing's text for ${place} is too long.`);
    if (listing.defaultPrompt.length > 3 || listing.defaultPrompt.some((prompt) => prompt.length > 128)) throw new Error("At most three example prompts of 128 characters.");
    return zip({
        "plugin.json": json({
            ...plugin, description: english.subtitle,
            extensions: { "com.openai": {
                interface: {
                    displayName: own.displayName, shortDescription: english.subtitle, longDescription: english.description, developerName: own.developerName, category: listing.category, capabilities: listing.capabilities,
                    websiteURL: web, supportURL: `${api}/legal/terms`, privacyPolicyURL: `${api}/legal/privacy`, termsOfServiceURL: `${api}/legal/terms`,
                    defaultPrompt: listing.defaultPrompt, brandColor: own.brandColor, composerIcon: own.composerIcon, logo: own.logo,
                },
                review: { test_cases: listing.testCases, demo_recording_url: recording, commerce: false, commerce_description: listing.commerceDescription },
                publication: { release_notes: listing.releaseNotes, translations },
            } },
        }),
        "mcp.json": json({
            $schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
            mcpServers: { fantasmai: { type: "streamable-http", url: `${api}/mcp`, extensions: { "com.openai": { auth: { type: "oauth", authorizationUrl: `${auth}/authorize`, tokenUrl: `${auth}/token`, registrationUrl: `${auth}/clients/register`, client: { mode: "dcr" } } } } } },
        }),
        "assets/icon.png": new Uint8Array(await readFile(join(PLUGIN, "assets/icon.png"))),
    });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const { values } = parseArgs({ options: { "api-url": { type: "string", default: process.env.VITE_API_URL }, "web-url": { type: "string", default: process.env.VITE_WEB_URL }, "contact-url": { type: "string" }, "supabase-url": { type: "string", default: process.env.VITE_SUPABASE_URL }, "recording-url": { type: "string" }, out: { type: "string", default: join(HERE, "dist") } } });
    const settings = { agent: new Uint8Array(await readFile(await buildLocalAgent({ contactUrl: values["contact-url"], webUrl: values["web-url"] }))), apiUrl: values["api-url"] }, repository = join(values.out, "plugin-repo");
    const plugin = await pluginZip(settings);
    await mkdir(values.out, { recursive: true });
    await writeFile(join(values.out, "Fantasmai.mcpb"), await desktopFile(settings));
    await writeFile(join(values.out, "fantasmai-plugin.zip"), plugin);
    await writeFile(join(values.out, "fantasmai-gemini-skill.zip"), await geminiSkill());
    if (values["web-url"]) await writeFile(join(values.out, "claude-plugins.json"), JSON.stringify(await claudeMarketplace({ plugin, webUrl: values["web-url"] }), null, 2));
    // Only when somebody is about to send it: the recording is made for it.
    if (values["recording-url"]) await writeFile(join(values.out, "chatgpt-directory.zip"), await chatGptDirectory({ apiUrl: values["api-url"], webUrl: values["web-url"], supabaseUrl: values["supabase-url"], recordingUrl: values["recording-url"] }));
    await rm(repository, { recursive: true, force: true });
    for (const [path, body] of Object.entries(await pluginRepository(settings))) {
        await mkdir(dirname(join(repository, path)), { recursive: true });
        await writeFile(join(repository, path), body);
    }
    console.log(`Written to ${values.out}: Fantasmai.mcpb, fantasmai-plugin.zip, fantasmai-gemini-skill.zip${values["web-url"] ? ", claude-plugins.json" : ""}${values["recording-url"] ? ", chatgpt-directory.zip" : ""}, plugin-repo/${settings.apiUrl ? "" : "\nWithout --api-url they work on this computer only."}`);
}
