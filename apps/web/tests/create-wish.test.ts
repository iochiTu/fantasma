import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { agreeTo, answered, keyFor, needsConsent, pastedScript, pastedWish, saysTooLittle, sendOnce } from "../src/cloud/create/wish";

const stored = new Map<string, string>();
const storage = { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value), removeItem: (key: string) => void stored.delete(key) };
for (const name of ["sessionStorage", "localStorage"]) Object.defineProperty(globalThis, name, { configurable: true, value: storage });
beforeEach(() => { stored.clear(); answered(); });

test("a starter nobody finished isn't an idea yet", () => {
    const starters = ["An ad for my ", "A short story about "];
    for (const little of ["", "cat video", "An ad for my", "An ad for my  a"]) assert.ok(saysTooLittle(little, starters), little);
    for (const enough of ["An ad for my candle shop", "Three coffee mistakes"]) assert.ok(!saysTooLittle(enough, starters), enough);
});

test("the same wish keeps its key until it is answered, and another wish gets its own", () => {
    const wish = { brief: "An ad for my candle shop", targetSec: 30 }, key = keyFor(wish);
    assert.equal(keyFor({ ...wish }), key, "pressing again after a lost answer finds the same plan");
    assert.notEqual(keyFor({ ...wish, targetSec: 15 }), key);
    const later = keyFor(wish);
    answered();
    assert.notEqual(keyFor(wish), later, "asking for it once more is a new video");
});

test("the user is asked once, and again when their words would go to another company", () => {
    assert.ok(needsConsent(["MiniMax"]));
    agreeTo(["MiniMax", "OpenRouter"]);
    assert.ok(!needsConsent(["OpenRouter"]));
    assert.ok(needsConsent(["OpenRouter", "fal.ai"]));
});

test("agreeing for words doesn't forget what was agreed before", () => {
    agreeTo(["OpenRouter", "photos"]);
    agreeTo(["OpenRouter"]);
    assert.ok(!needsConsent(["OpenRouter", "photos"]));
});

test("a script from another chat becomes the plan's shots, with the user's own words", () => {
    const text = "Title: Three coffee mistakes\n\nShot 1\nPicture: a bitter espresso\nSays: Your coffee is bitter.\n\nShot 2\nPicture: a grinder\nSays: Grind it fresh.";
    const script = pastedScript(text);
    assert.ok(script.said && !script.tooMany);
    assert.deepEqual(pastedWish(script, "", text), { brief: "Three coffee mistakes", script: { title: "Three coffee mistakes", shots: [{ shows: "a bitter espresso", line: "Your coffee is bitter." }, { shows: "a grinder", line: "Grind it fresh." }] } });
    assert.equal(pastedWish(script, "Coffee for beginners", text).brief, "Coffee for beginners");
    assert.ok(!pastedScript("").said);
    assert.ok(pastedScript(Array.from({ length: 30 }, (_, i) => `Shot ${i + 1}\nPicture: a cup\nSays: Number ${i + 1} is here.`).join("\n\n")).tooMany);
});

test("what is paid for keeps its key while its answer is lost, and gets a new one once it was refused or done", async () => {
    const said = { ideas: "bakery" }, keys: string[] = [];
    const send = (error?: unknown) => sendOnce(said, async (key) => { keys.push(key); if (error) throw error; return "done"; });
    await assert.rejects(send(new TypeError("Failed to fetch")));
    await assert.rejects(send({ code: "MODERATION_BLOCKED" }));
    assert.equal(await send(), "done");
    await send();
    assert.equal(keys[0], keys[1], "a lost answer may have been paid for");
    assert.equal(new Set(keys).size, 3);
});
