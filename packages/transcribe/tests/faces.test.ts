import assert from "node:assert/strict";
import test from "node:test";
import { MOUTH, findCuts, mouthChange } from "../src/faces";

/** 25 frames a second that change by `usual`, but for the given ones. */
const changes = (count: number, usual: number, special: Record<number, number> = {}) =>
    Array.from({ length: count }, (_, index) => ({ atSec: index / 25, change: special[index] ?? usual }));

test("a cut is one large change between frames that hardly change", () => {
    assert.deepEqual(findCuts(changes(50, 0.004, { 20: 0.2, 40: 0.06 })), [0.8, 1.6]);
    assert.deepEqual(findCuts(changes(50, 0.004, { 20: 0.03 })), []);
    assert.deepEqual(findCuts([]), []);
});

test("a pan or a shaking camera has no cuts, two shots of a moment do", () => {
    assert.deepEqual(findCuts(changes(50, 0.06, { 20: 0.12 })), []);
    assert.deepEqual(findCuts(changes(50, 0.005, { 20: 0.3, 23: 0.3 })), [0.8, 0.92]);
});

/** A mouth as a dark spot on a face lit by `light`, `open` rows high, moved to the right. */
const mouth = ({ open = 2, right = 0, light = 1 } = {}) => Array.from({ length: MOUTH.width * MOUTH.height }, (_, index) => {
    const x = index % MOUTH.width - right, y = Math.floor(index / MOUTH.width);
    return (x >= 4 && x < 12 && Math.abs(y - 7) < open ? 40 : 150 + x * 3 + (y * 7 + x * 5) % 11) * light;
});

test("a mouth that opens counts, a head that moves or a light that changes doesn't", () => {
    const still = mouth();
    assert.ok(mouthChange(still, still) < 0.001);
    assert.ok(mouthChange(still, mouth({ light: 0.6 })) < 0.08);
    assert.ok(mouthChange(still, mouth({ right: 2 })) < 0.12);
    assert.ok(mouthChange(still, mouth({ open: 5 })) > 0.3);
});
