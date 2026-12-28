import assert from "node:assert/strict";
import { test } from "node:test";
import { clock, isTooLong, isTooShort, linesInClips, rangeOf, tapped } from "../src/clipLines.ts";

const sentences = Array.from({ length: 50 }, (_, index) => ({ text: `Line ${index}`, startSec: index * 10, endSec: index * 10 + 9 }));

test("two taps choose the lines between them, in either order, and a third starts anew", () => {
    const one = tapped(undefined, 5);
    assert.deepEqual(one, { from: 5, to: 5 });
    assert.deepEqual(tapped(one, 8), { from: 5, to: 8 });
    assert.deepEqual(tapped(one, 2), { from: 2, to: 5 });
    assert.equal(tapped(one, 5), undefined);
    assert.deepEqual(tapped({ from: 2, to: 5 }, 3), { from: 3, to: 3 });
});

test("a clip can't be longer than five minutes or shorter than a second", () => {
    assert.deepEqual(rangeOf(sentences, { from: 1, to: 2 }), { startSec: 10, endSec: 29 });
    assert.equal(isTooLong(rangeOf(sentences, { from: 0, to: 28 })), false);
    assert.equal(isTooLong(rangeOf(sentences, { from: 0, to: 30 })), true);
    assert.equal(isTooShort({ startSec: 1, endSec: 1.5 }), true);
});

test("times read like a clock, and lines in a clip are marked", () => {
    assert.deepEqual([0, 9.7, 75, 3605].map(clock), ["0:00", "0:09", "1:15", "1:00:05"]);
    assert.deepEqual([...linesInClips(sentences, [{ startSec: 10, endSec: 29 }, { startSec: 20, endSec: 39 }])], [1, 2, 3]);
});
