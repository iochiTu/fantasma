import assert from "node:assert/strict";
import { test } from "node:test";
import { parseChange, parseFormatDescription, parseIdeas, parseKeptFormat, parseOpenings, parseTranslation, resemblance } from "../src/index";

const shots = [
    { id: "a", shows: "A loaf", line: "Fresh bread.", as: "picture" as const }, { id: "b", shows: "The shop", line: "Since 1990.", as: "clip" as const },
    { id: "c", shows: "The baker", as: "own" as const }, { id: "d", shows: "Open from 7", as: "card" as const },
];

test("only changes a shot can have are taken from what a model understood", () => {
    const said = { shots: [{ n: 1, move: true, redraw: "warmer" }, { n: 2, move: true }, { n: 3, redraw: "darker" }, { n: 4, line: "Come in" }, { n: 9, leaveOut: true }], voice: "somebody", music: "none", left: "No longer film." };
    assert.deepEqual(parseChange(`Sure: ${JSON.stringify(said)}`, shots), { change: { shots: [{ id: "a", redraw: "warmer" }], music: "none" }, left: "No longer film." });
    assert.deepEqual(parseChange(JSON.stringify({ shots: [{ n: 1, line: "Fresh bread." }] }), shots), {}, "the same words are no change");
    assert.deepEqual(parseChange(JSON.stringify({ shots: shots.map((_, index) => ({ n: index + 1, leaveOut: true })) }), shots), {}, "a video keeps a shot");
    assert.equal(parseChange("I can't do that.", shots), null);
});

test("a translation has every line or is none", () => {
    assert.deepEqual(parseTranslation(JSON.stringify({ title: "Pan", lines: [{ n: 2, line: "Dos" }, { n: 1, line: "Uno" }] }), 2), { title: "Pan", lines: ["Uno", "Dos"] });
    assert.equal(parseTranslation(JSON.stringify({ title: "Pan", lines: [{ n: 1, line: "Uno" }] }), 2), null);
});

test("ideas, beginnings and formats are read tidily", () => {
    assert.deepEqual(parseIdeas(JSON.stringify({ ideas: ["Too short", "Why bread sings when it cools", "Why bread sings when it cools", 4] })), ["Why bread sings when it cools"]);
    assert.equal(parseIdeas("{}"), null);
    assert.deepEqual(parseOpenings(JSON.stringify({ openings: [{ line: "Ann: Wait!", shows: "A door" }, { line: "" }, { line: "Two" }] }), { dialogue: true }), [{ dialogue: "Ann: Wait!", description: "A door" }, { voiceover: "Two" }]);
    assert.deepEqual(parseKeptFormat(JSON.stringify({ title: "One mistake", description: "A mistake and its fix.", steps: ["Show it", "Fix it"] })), { title: "One mistake", description: "A mistake and its fix.", steps: "Show it\nFix it" });
    assert.equal(parseKeptFormat(JSON.stringify({ title: "One mistake" })), null);
});

test("the parts of a described format rise and end with the video", () => {
    const parts = [{ role: "Hook", untilSec: 3 }, { role: "Back", untilSec: 2 }, { role: "Middle", untilSec: 12 }, { role: "Past", untilSec: 90 }, { role: "End", untilSec: 25 }];
    const described = parseFormatDescription(JSON.stringify({ name: "Quick tip", hook: { type: "nonsense", shows: "A close view" }, parts, captions: { look: "none of ours" }, sound: { music: "suspense" } }), 20);
    assert.deepEqual(described?.parts, [{ role: "Hook", untilSec: 3 }, { role: "Middle", untilSec: 12 }, { role: "End", untilSec: 20 }]);
    assert.deepEqual([described?.hook.type, described?.captions, described?.sound?.music], ["other", undefined, "suspense"]);
});

test("two scripts resemble each other when they share their words in a row, in any script", () => {
    const one = "Basil dies in most kitchens because it stands too wet. Lift the pot, feel its weight, and water it only when it is light. It likes the sun at the window.";
    assert.equal(resemblance(one, one), 1);
    assert.ok(resemblance(one.replace("Basil", "Mint"), one) > 0.8, "one word changed");
    assert.ok(resemblance("A bicycle chain wears out after two thousand kilometres, and nobody tells you when. Measure it with a ruler, then change it before it eats the gears behind it.", one) < 0.1);
    assert.equal(resemblance("Basil dies in most", one), 0, "a few words say nothing");
    const zh = "\u7f57\u52d2\u5728\u5927\u591a\u6570\u53a8\u623f\u91cc\u6b7b\u6389\uff0c\u56e0\u4e3a\u571f\u592a\u6e7f\u4e86\u3002\u62ff\u8d77\u82b1\u76c6\uff0c\u611f\u89c9\u5b83\u7684\u91cd\u91cf\uff0c\u8f7b\u4e86\u518d\u6d47\u6c34\u3002";
    assert.equal(resemblance(zh, zh), 1);
});
