import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readClaude, readCodex } from "./agents";
import { CASES } from "./cases";
import { report, score, type Run, type Scored } from "./score";
import { HERE } from "./tools";

/** pnpm --filter @fantasmai/agent-evals rescore <folder in results/>: scores a finished run again after the checks changed. */
const folder = join(HERE, "results", process.argv[2] ?? ""), results: Scored[] = [];
for (const file of await readdir(folder)) {
    if (!/^\d+\.json$/.test(file)) continue;
    const kept = JSON.parse(await readFile(join(folder, file), "utf8")) as Run & { test: { id: number }; score: { inventedTools: string[] } }, test = CASES.find(({ id }) => id === kept.test.id)!;
    const events = (await readFile(join(folder, file.replace(".json", ".events.jsonl")), "utf8")).split("\n");
    const { calls, subtitles } = (folder.includes("claude") ? readClaude : readCodex)(events);
    let next = 0;
    const turns = kept.turns.map((turn) => ({ ...turn, subtitles, calls: turn.calls.map((call) => ({ ...call, ...calls[next++] })) }));
    const known = new Set(turns.flatMap((turn) => turn.calls.map((call) => call.tool)).filter((tool) => !kept.score.inventedTools.includes(tool)));
    results.push({ test, score: score(test, { ...kept, turns }, known) });
}
const table = report(results.sort((a, b) => a.test.id - b.test.id));
await writeFile(join(folder, "summary.md"), `${table}\n`);
console.log(table);
