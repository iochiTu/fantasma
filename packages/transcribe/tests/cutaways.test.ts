import assert from "node:assert/strict";
import { test } from "node:test";
import { cutawayPrompt, cutawayTime, sentenceInClip } from "../src/cutaways";

const whole = [{ startSec: 100, endSec: 130 }];

test("a cutaway shows while its line is said, in the clip's own time", () => {
    assert.deepEqual(cutawayTime(whole, { startSec: 105, endSec: 109 }), { startSec: 5, endSec: 9 });
    // Its video is shorter than the line: the speaker is back after it.
    assert.deepEqual(cutawayTime(whole, { startSec: 105, endSec: 115, fileSec: 5.2 }), { startSec: 5, endSec: 10.2 });
});

test("pauses that are taken out don't count", () => {
    const parts = [{ startSec: 100, endSec: 106 }, { startSec: 108, endSec: 130 }];
    assert.deepEqual(cutawayTime(parts, { startSec: 105, endSec: 110 }), { startSec: 5, endSec: 8 });
});

test("one that has left the clip, or would only flash, isn't shown", () => {
    assert.equal(cutawayTime(whole, { startSec: 90, endSec: 99 }), null);
    assert.equal(cutawayTime(whole, { startSec: 131, endSec: 135 }), null);
    assert.equal(cutawayTime(whole, { startSec: 129.6, endSec: 135 }), null);
    // Half of it is still inside.
    assert.deepEqual(cutawayTime(whole, { startSec: 98, endSec: 103 }), { startSec: 0, endSec: 3 });
    assert.deepEqual(sentenceInClip({ startSec: 98, endSec: 103 }, whole[0]!), { startSec: 100, endSec: 103 });
});

test("the question names the line apart from those around it", () => {
    const lines = ["One.", "Two.", "We flew over the glacier.", "Four."].map((text, at) => ({ text, startSec: at, endSec: at + 1 }));
    const prompt = cutawayPrompt(lines, 2, "video");
    assert.match(prompt, /THE LINE: We flew over the glacier\.$/m);
    assert.match(prompt, /Before: One\. Two\.$/m);
    assert.match(prompt, /After: Four\.$/m);
    assert.match(cutawayPrompt(lines.slice(2, 3), 0, "image"), /Before: -\nTHE LINE: .*\nAfter: -$/m);
});
