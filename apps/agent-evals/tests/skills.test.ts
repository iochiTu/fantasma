import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { before, test } from "node:test";
import { ASK_AGAIN_ABOVE_CREDITS, STORY_LIMITS, agentGuide } from "@fantasmai/contracts";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv-provider.js";
import { TOOL_LIST, currentTools, exampleCalls, readSkills, toolList, type Skill, type ToolLists } from "../src/skills";

let tools: ToolLists, skills: Skill[];
before(async () => { [tools, skills] = await Promise.all([currentTools(), readSkills()]); });

const EXPECTED = ["fantasmai", "fantasmai-ads", "fantasmai-canvas", "fantasmai-clips", "fantasmai-edit", "fantasmai-remake", "fantasmai-short", "fantasmai-story"];
const texts = (skill: Skill) => [{ path: "SKILL.md", text: skill.body }, ...skill.files];

test("every skill says when to use it, is short, and its files are linked and exist", () => {
    assert.deepEqual(skills.map((skill) => skill.name), EXPECTED);
    for (const skill of skills) {
        assert.equal(skill.name, skill.folder);
        assert.match(skill.description, /Use (when|for)|Start here/, `${skill.name} doesn't say when to use it`);
        assert.ok(skill.description.length <= 1024 && !/[<>]/.test(skill.description), `${skill.name}'s description is too long, or has a tag in it`);
        assert.ok(skill.body.split(/\s+/).length < 900, `${skill.name} is too long for something read before every job; move details to references/`);
        assert.ok(skill.files.some((file) => file.path.startsWith("examples/")), `${skill.name} has no example`);
        const linked = [...skill.body.matchAll(/\]\(([^)#]+)\)/g)].map((match) => match[1]!);
        assert.deepEqual(linked.filter((path) => !skill.files.some((file) => file.path === path)), [], `${skill.name} links to files that don't exist`);
        assert.deepEqual(skill.files.map((file) => file.path).filter((path) => !linked.includes(path)), [], `${skill.name} never mentions these files`);
        for (const { path, text } of texts(skill)) for (const [name] of text.matchAll(/\bfantasmai-[a-z]+\b/g)) assert.ok(EXPECTED.includes(name), `${skill.name}/${path} sends the reader to ${name}`);
    }
});

test("every tool a skill names exists, and every example call is one the tool accepts", () => {
    const all = new Map([...tools.online, ...tools.computer].map((tool) => [tool.name, tool])), ajv = new AjvJsonSchemaValidator();
    const inputs = new Set<string>();
    const collect = (schema: unknown): void => {
        if (Array.isArray(schema)) return schema.forEach(collect);
        if (!schema || typeof schema !== "object") return;
        for (const [key, value] of Object.entries(schema)) {
            if (key === "enum" || key === "const") for (const word of [value].flat()) inputs.add(String(word));
            if (key === "properties") for (const word of Object.keys(value as object)) inputs.add(word);
            collect(value);
        }
    };
    for (const tool of all.values()) collect(tool.inputSchema);
    let calls = 0;
    const problems: string[] = [];
    for (const skill of skills) for (const { path, text } of texts(skill)) {
        const where = `${skill.name}/${path}`;
        assert.doesNotMatch(text, /\$\{|undefined|\bNaN\b/, where);
        for (const [, word] of text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)) if (!all.has(word!) && !inputs.has(word!)) problems.push(`${where} names ${word}, which is no tool and no input`);
        for (const { tool, input } of exampleCalls(text)) {
            calls++;
            const schema = all.get(tool)?.inputSchema;
            if (!schema) { problems.push(`${where} calls ${tool}, which doesn't exist`); continue; }
            const checked = ajv.getValidator(schema as never)(input), known = Object.keys((schema.properties ?? {}) as object);
            if (!checked.valid) problems.push(`${where}: ${tool} would refuse this call: ${checked.errorMessage}`);
            for (const key of Object.keys(input)) if (!known.includes(key)) problems.push(`${where}: ${tool} has no input "${key}"`);
        }
    }
    assert.deepEqual(problems, []);
    assert.ok(calls > 60, `only ${calls} example calls were found`);
});

test("the examples and the guide say nothing about the test's own subjects, or the score would mean nothing", () => {
    const subjects = /octopus|three hearts|long-lost|umbrella|candle|baker|sourdough|lindau|lake constance|\bmug\b|kanne|noir|detective|holiday-\d|fish market/i;
    for (const skill of skills) for (const { path, text } of texts(skill)) assert.doesNotMatch(text, subjects, `${skill.name}/${path}`);
    assert.doesNotMatch(agentGuide("all", "both") + agentGuide("all", "hosted") + agentGuide("all", "local"), subjects);
});

test("the test cases for ChatGPT's directory name only online tools", async () => {
    const online = new Set(tools.online.map((tool) => tool.name)), { testCases } = JSON.parse(await readFile(new URL("../../../agent-plugins/chatgpt-directory.json", import.meta.url), "utf8")) as { testCases: { positive: { tools_triggered: string[] }[] } };
    assert.deepEqual(testCases.positive.flatMap((item) => item.tools_triggered).filter((name) => !online.has(name)), []);
});

test("the list of tools and the numbers in the skills are today's", async () => {
    assert.equal((await readFile(TOOL_LIST, "utf8")).replaceAll("\r\n", "\n"), toolList(tools), "Run `pnpm agents:skills` and commit the result.");
    const body = (name: string) => skills.find((skill) => skill.name === name)!.body;
    for (const name of ["fantasmai", "fantasmai-story"]) assert.match(body(name), new RegExp(`[Aa]bove ${ASK_AGAIN_ABOVE_CREDITS} credits`), name);
    assert.match(body("fantasmai-remake"), new RegExp(`at most ${STORY_LIMITS.maxTargetSec / 60} minutes`));
});
