import assert from "node:assert/strict";
import { test } from "node:test";
import { overlayHides, overlayRect } from "../src/overlays";

const frame = { width: 1080, height: 1920 }, shot = { assetId: "a", startSec: 2, endSec: 6 };

test("an overlay is shown whole unless it covers", () => {
    assert.deepEqual(overlayRect(shot, 1920, 1080, frame), { x: 0, y: 656.25, width: 1080, height: 607.5 });
    const rect = overlayRect({ ...shot, cover: true }, 1920, 1080, frame);
    assert.equal(rect.height, 1920);
    assert.equal(rect.y, 0);
    assert.ok(Math.abs(rect.x + rect.width / 2 - 540) < 1e-6 && rect.width > 1080);
});

test("a covering picture moves closer and stays in the middle", () => {
    const zoomed = { ...shot, cover: true, zoom: true }, at = (sec: number) => overlayRect(zoomed, 1080, 1920, frame, sec);
    assert.equal(at(2).width, 1080);
    assert.ok(at(4).width > at(2).width && at(6).width > at(4).width);
    assert.ok(Math.abs(at(6).x + at(6).width / 2 - 540) < 1e-6);
});

test("only one that covers the whole frame hides what is under it", () => {
    assert.equal(overlayHides({ ...shot, cover: true }, 3), true);
    assert.equal(overlayHides({ ...shot, cover: true }, 6), false);
    assert.equal(overlayHides(shot, 3), false);
    assert.equal(overlayHides({ ...shot, cover: true, box: { x: 0, y: 0, width: 1, height: 0.5 } }, 3), false);
    assert.equal(overlayHides({ ...shot, cover: true, fadeSec: 1 }, 2.2), false);
});
