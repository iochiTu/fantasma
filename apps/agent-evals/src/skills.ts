import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { agentGuide } from "@fantasmai/contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { Cloud } from "../../local-agent/src/cloud";
import { LocalJobs } from "../../local-agent/src/jobs";
import { Library } from "../../local-agent/src/library";
import { createLocalServer } from "../../local-agent/src/server";
import { localTools } from "../../local-agent/src/tools";
import { startPractice } from "./practice";
import { ROOT } from "./tools";

/**
 * The skills in agent-plugins/fantasmai are written by hand, except the list of tools. That one is made here from the
 * servers themselves, and tests/skills.test.ts checks every tool and every example call in the others against them.
 *   pnpm agents:skills     writes the list again after a tool was added or changed
 */
export const PLUGIN_FOLDER = join(ROOT, "agent-plugins", "fantasmai");
export const SKILLS_FOLDER = join(PLUGIN_FOLDER, "skills");
export const TOOL_LIST = join(SKILLS_FOLDER, "fantasmai", "references", "tools.md");

export type ToolLists = { online: Tool[]; computer: Tool[] };

/** Every tool there is: with the online server alone, and those the app on the user's computer adds. */
export async function currentTools(): Promise<ToolLists> {
    const practice = await startPractice(undefined, { render: false }), home = await mkdtemp(join(tmpdir(), "fantasmai-tools-"));
    try {
        const cloud = Cloud.fromEnv({ FANTASMAI_API_URL: practice.url, FANTASMAI_API_KEY: practice.key });
        const library = await Library.open(home, async () => new Map());
        const server = createLocalServer(localTools({ library, jobs: new LocalJobs(), cloud, page: "", speech: { headers: {}, files: {}, downloads: {} } as never }), cloud);
        const client = new Client({ name: "skills", version: "1" }), [here, there] = InMemoryTransport.createLinkedPair();
        await Promise.all([server.connect(there), client.connect(here)]);
        const { tools } = await client.listTools();
        await client.close();
        const online = new Set(practice.tools.map((tool) => tool.name));
        online.delete("get_guide");
        return { online: practice.tools.filter((tool) => online.has(tool.name)), computer: tools.filter((tool) => !online.has(tool.name)) };
    } finally {
        await practice.close();
        await rm(home, { recursive: true, force: true });
    }
}

/** A description up to its first full stop, without the notes in brackets. */
export const firstSentence = (text = "") => (/^.*?[.!?](?=\s|$)/s.exec(text.replace(/\s*\([^()]*\)/g, ""))?.[0] ?? text).replace(/\s+/g, " ").trim();

export function toolList({ online, computer }: ToolLists): string {
    const lines = (tools: Tool[]) => tools.map((tool) => `- \`${tool.name}\`: ${firstSentence(tool.description)}`).join("\n");
    return `<!-- Made by \`pnpm agents:skills\` from the tools themselves. Don't edit it by hand. -->
# Every tool

Names and first lines only. The tools' own descriptions say what each input means. Prices and models change: \`list_models\` and \`estimate_cost\` have today's.

## On the user's computer (free)

\`save_to_computer\`, \`render_local_story\` and \`upload_local_file\` are there only with an API key.

${lines(computer)}

## Online (the user's account, some spend credits)

${lines(online)}

${agentGuide("limits", "both").replace(/^# /, "## ")}
`;
}

export type SkillFile = { path: string; text: string };
export type Skill = { folder: string; name: string; description: string; body: string; files: SkillFile[] };

export async function readSkills(): Promise<Skill[]> {
    const folders = (await readdir(SKILLS_FOLDER, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    return Promise.all(folders.map(async (folder) => {
        const inside = join(SKILLS_FOLDER, folder), text = (await readFile(join(inside, "SKILL.md"), "utf8")).replaceAll("\r\n", "\n");
        const [, front = "", body = ""] = /^---\n(.*?)\n---\n(.*)$/s.exec(text) ?? [];
        const field = (name: string) => new RegExp(`^${name}: (.*)$`, "m").exec(front)?.[1]?.trim() ?? "";
        const others = (await readdir(inside, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile() && entry.name !== "SKILL.md")
            .map((entry) => join(entry.parentPath, entry.name));
        return {
            folder, name: field("name"), description: field("description"), body,
            files: await Promise.all(others.map(async (path) => ({ path: relative(inside, path).split(sep).join("/"), text: (await readFile(path, "utf8")).replaceAll("\r\n", "\n") }))),
        };
    }));
}

/** The calls an example shows: blocks that start with ```json and the tool's name. */
export const exampleCalls = (text: string) => [...text.matchAll(/^```json ([a-z_]+)\n(.*?)^```$/gms)].map(([, tool, input]) => ({ tool: tool!, input: JSON.parse(input!) as Record<string, unknown> }));

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
    await writeFile(TOOL_LIST, toolList(await currentTools()));
    console.log(`Written: ${relative(ROOT, TOOL_LIST)}`);
    process.exit(0);
}
