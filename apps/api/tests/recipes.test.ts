import { test } from "node:test";
import assert from "node:assert/strict";
import { createdApiKeySchema } from "@fantasmai/contracts";
import { agent, connect, type Refusal } from "./production-helpers.ts";

/** Recipes in the account (recipes.ts): a format saved in one chat, found and used from another. */

type Recipe = { title: string; description: string; steps: string; inputs?: { name: string; optional?: boolean }[]; defaults?: Record<string, unknown>; requires?: string[]; formatId?: string; exampleVideoId?: string };
type Saved = { id: string; version: number; title: string; next: string };
type Read = { version: number; currentVersion: number; summary: string; recipe: Recipe; revisions: { version: number; summary: string }[]; produced: boolean; latestVideoId?: string; next: string };

const city: Recipe = {
    title: "City in Three Clues", description: "A mystery city is guessed from three clues.",
    steps: "Open on a mystery. Show three clues, from hard to easy. Reveal the city at the end.",
    inputs: [{ name: "city" }], defaults: { aspectRatio: "9:16", targetSec: 20, version: "pictures" },
};

/** Another assistant on the same account: a key and a chat of its own. */
async function secondAssistant({ s }: Pick<Awaited<ReturnType<typeof agent>>, "s">, session?: Parameters<typeof s.post>[2]) {
    const { secret } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "ChatGPT" }, session)).json());
    const client = await connect(s, secret);
    const raw = async (name: string, args: Record<string, unknown> = {}) => await client.callTool({ name, arguments: args }) as unknown as { structuredContent?: unknown; isError?: boolean; content: { text?: string }[] };
    return {
        call: async <T>(name: string, args: Record<string, unknown> = {}) => {
            const result = await raw(name, args);
            assert.ok(!result.isError, `${name}: ${result.content[0]?.text}`);
            return result.structuredContent as T;
        },
        refused: async (name: string, args: Record<string, unknown>) => {
            const result = await raw(name, args);
            assert.ok(result.isError, `${name} should be refused`);
            return JSON.parse(result.content[0]!.text!) as Refusal;
        },
    };
}

test("a recipe is saved, changed and restored for free, and every version is kept", async () => {
    const first = await agent(), { call, refused, spent } = first, second = await secondAssistant(first);
    const { id, version } = await call<Saved>("save_account_recipe", { recipe: city, summary: "Three clues, then the city" });
    assert.equal(version, 1);

    // The other assistant has only the account to go by.
    const read = await second.call<Read>("read_account_recipe", { id });
    assert.deepEqual([read.recipe, read.version, read.currentVersion, read.produced], [city, 1, 1, false]);
    const asks = { ...city, steps: `${city.steps} End with a question.` };
    await second.call("save_account_recipe", { recipe: asks, summary: "Ends with a question", edit: { id, expectedVersion: 1 } });

    const stale = await refused("save_account_recipe", { recipe: { ...city, title: "Cities" }, summary: "Renamed", edit: { id, expectedVersion: 1 } });
    assert.deepEqual(stale.error.fields, { recipe: ["recipe_changed"] });

    const restored = await call<Saved>("save_account_recipe", { restoreVersion: 1, summary: "Without the question again", edit: { id, expectedVersion: 2 } });
    assert.equal(restored.version, 3);
    const now = await call<Read>("read_account_recipe", { id });
    assert.deepEqual(now.recipe, city);
    assert.deepEqual(now.revisions.map((item) => [item.version, item.summary]), [[3, "Without the question again"], [2, "Ends with a question"], [1, "Three clues, then the city"]]);
    assert.deepEqual((await call<Read>("read_account_recipe", { id, version: 2 })).recipe, asks);

    // Half a request says what is missing.
    assert.match((await refused("save_account_recipe", { restoreVersion: 1, summary: "Back" })).hint!, /restoreVersion, edit and summary/);
    assert.deepEqual((await refused("save_account_recipe", { summary: "Nothing" })).error.fields, { recipe: ["required"] });
    assert.deepEqual((await refused("read_account_recipe", { id, version: 9 })).error.fields, { recipe: ["no_such_recipe"] });
    assert.equal(await spent(), 0);
});
