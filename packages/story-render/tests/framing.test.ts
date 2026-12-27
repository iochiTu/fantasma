import assert from "node:assert/strict";
import test from "node:test";
import { WHOLE_PICTURE, cropAround, framingAt, type FramingPart } from "../src/framing";

test("a crop keeps the speaker in the middle until the picture ends", () => {
    const wide = { width: 1920, height: 1080 };
    assert.equal(cropAround(0.5, wide, 9 / 16), 0.5);
    assert.equal(cropAround(0.02, wide, 9 / 16), 0);
    assert.equal(cropAround(0.95, wide, 9 / 16), 1);
    assert.ok(Math.abs(cropAround(0.3, wide, 9 / 16) - 0.207) < 0.002);
    assert.equal(cropAround(0.1, { width: 1080, height: 1920 }, 9 / 16), 0.5);
});


test("the frame moves along its path, jumps from part to part and may show everything", () => {
    const parts: FramingPart[] = [{ startSec: 2, path: [[2, 0.2], [4, 0.2], [5, 0.6]] }, { startSec: 7, path: [], whole: true }, { startSec: 9, path: [[9, 0.8]] }];
    assert.deepEqual(framingAt(parts, 0), { x: 0.2, whole: false });
    assert.deepEqual(framingAt(parts, 3), { x: 0.2, whole: false });
    assert.ok(Math.abs(framingAt(parts, 4.5).x - 0.4) < 1e-9);
    assert.deepEqual(framingAt(parts, 6.9), { x: 0.6, whole: false });
    assert.equal(framingAt(parts, 7).whole, true);
    assert.deepEqual(framingAt(parts, 100), { x: 0.8, whole: false });
    assert.equal(framingAt(WHOLE_PICTURE, 12).whole, true);
});
