import assert from "node:assert/strict";
import test from "node:test";
import { WHOLE_PICTURE, cropAround, framingAt, splitViews, type FramingPart } from "../src/framing";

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

test("two people get half of the frame each", () => {
    const parts: FramingPart[] = [{ startSec: 0, path: [], split: [{ path: [[0, 0.2], [2, 0.3]], y: 0.3, size: 0.5 }, { path: [[0, 0.95]], y: 0.1, size: 0.5 }] }];
    const { split } = framingAt(parts, 1), picture = { width: 1920, height: 1080 };
    assert.deepEqual(split!.map(({ x }) => x), [0.25, 0.95]);
    const [upper, lower] = splitViews(split!, picture, { width: 1080, height: 1920 }) as [ReturnType<typeof splitViews>[number], ReturnType<typeof splitViews>[number]];
    assert.deepEqual([upper.to, lower.to], [{ x: 0, y: 0, width: 1080, height: 960 }, { x: 0, y: 960, width: 1080, height: 960 }]);
    assert.deepEqual(upper.from, { x: 176.25, y: 54, width: 607.5, height: 540 });
    // As far as the picture reaches.
    assert.deepEqual(lower.from, { x: 1920 - 607.5, y: 0, width: 607.5, height: 540 });
    for (const { from, to } of [upper, lower]) assert.ok(Math.abs(from.width / from.height - to.width / to.height) < 1e-9, "nobody is stretched");

    // A frame that isn't taller than wide has them side by side, over its whole height.
    const beside = splitViews(split!, picture, { width: 1080, height: 1080 });
    assert.deepEqual(beside.map(({ to }) => to.x), [0, 540]);
    assert.deepEqual(beside[0]!.from, { x: 210, y: 0, width: 540, height: 1080 });
    // A picture too narrow for a half as wide as this.
    const narrow = splitViews(split!, { width: 1080, height: 1080 }, { width: 1200, height: 1280 })[0]!.from;
    assert.ok(narrow.width <= 1080 && narrow.height <= 1080);
});
