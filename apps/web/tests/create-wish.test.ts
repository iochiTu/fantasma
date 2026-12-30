import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { agreeTo, answered, keyFor, needsConsent, saysTooLittle } from "../src/cloud/create/wish";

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
