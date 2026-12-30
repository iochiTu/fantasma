import assert from "node:assert/strict";
import { test } from "node:test";
import { framingPartAt } from "../src/framing";
import { overlayOpacity, overlaySampleTimes } from "../src/overlays";
import { segmentReadTime, segmentSampleTimestamps, type ScheduledSegment } from "../src/schedule";

const RATES = [24, 25, 30, 60], SECONDS = 4;
const toMs = (sec: number) => Math.round(sec * 1000) / 1000;
/** When each frame of a file starts, as the file keeps it: exactly in an MP4, in whole milliseconds in a WebM. */
const stored = (fps: number, container: "mp4" | "webm") => Array.from({ length: fps * (SECONDS + 2) }, (_, frame) => (container === "webm" ? toMs(frame / fps) : frame / fps));
/** Mediabunny's answer (`samplesAtTimestamps`): the last frame that starts by then. */
const frameAt = (starts: readonly number[], atSec: number) => starts.filter((start) => start - atSec <= 1e-10).length - 1;

const segment = (part: Partial<ScheduledSegment>): ScheduledSegment => ({ index: 0, assetId: "a", kind: "video", startSec: 0, durationSec: SECONDS, trimStartSec: 0, overlapInSec: 0, overlapOutSec: 0, width: 720, height: 1280, ...part });
/** When a file is read as a clip and as an overlay that play the same part of it at the same time, after a clip of `startSec` and before another. */
const readings = (fps: number, { startSec = 0, trimStartSec = 0, durationSec = SECONDS }) => {
    const endSec = startSec + durationSec, before = startSec ? [segment({ durationSec: startSec })] : [], totalFrames = Math.round((endSec + 1) * fps);
    const segments = [...before, segment({ index: before.length, startSec, trimStartSec, durationSec }), segment({ index: before.length + 1, startSec: endSec, durationSec: 1 })];
    return {
        clip: segmentSampleTimestamps({ segments, totalFrames, fps }, before.length),
        overlay: overlaySampleTimes({ assetId: "a", startSec, endSec, trimStartSec }, { totalFrames, fps }),
    };
};

for (const container of ["webm", "mp4"] as const) for (const fps of RATES) {
    test(`each frame of a ${fps} fps ${container} is shown at its own time`, () => {
        const starts = stored(fps, container);
        // At its own rate and at that of finished videos; from its beginning, from a frame, and from that frame's time in whole milliseconds.
        for (const renderFps of new Set([fps, 30])) for (const [first, trimStartSec] of [[0, 0], [7, 7 / fps], [7, toMs(7 / fps)]] as const) {
            const wanted = Array.from({ length: SECONDS * renderFps }, (_, frame) => first + Math.floor(frame * fps / renderFps + 1e-6));
            for (const [use, times] of Object.entries(readings(renderFps, { trimStartSec }))) {
                assert.deepEqual(times.map((time) => frameAt(starts, time)), wanted, `${use} from ${trimStartSec} at ${renderFps} fps`);
            }
        }
    });
}

test("an overlay placed at a time in whole milliseconds moves evenly", () => {
    const starts = stored(30, "webm"), startSec = 0.067;
    const seen = overlaySampleTimes({ assetId: "a", startSec, endSec: 2 }, { fps: 30, totalFrames: 90 }).map((time) => frameAt(starts, time));
    assert.deepEqual(seen, seen.map((_, index) => seen[0]! + index));
});

test("the frame at the end of a trimmed part is never shown", () => {
    // The last picture is half a millisecond before the end, so reading later has to stop short of the next frame.
    const part = { startSec: 1.0005, durationSec: 2 }, last = 3 - part.startSec;
    for (const container of ["webm", "mp4"] as const) for (const times of Object.values(readings(30, part))) {
        assert.ok(times.at(-1)! >= last && times.at(-1)! < 2);
        assert.equal(frameAt(stored(30, container), times.at(-1)!), 59);
        assert.equal(frameAt(stored(30, container), last + 0.001), 60);
    }
});

test("an overlay is read once for each frame it shows on", () => {
    const overlay = { assetId: "a", startSec: 0.5, endSec: 2.2 }, frames = Array.from({ length: 90 }, (_, frame) => frame / 30);
    assert.equal(overlaySampleTimes(overlay, { fps: 30, totalFrames: 90 }).length, frames.filter((at) => overlayOpacity(overlay, at) > 0).length);
});

test("the framing changes at the same frame as the picture", () => {
    // A cut at frame 38, noted in whole milliseconds, in a clip that starts at one of those too.
    const cut = 38, parts = [{ startSec: 0, path: [] }, { startSec: toMs(cut / 30), path: [] }], clip = segment({ trimStartSec: toMs(37 / 30) });
    for (const container of ["webm", "mp4"] as const) for (let frame = 0; frame < 6; frame++) {
        const time = segmentReadTime(clip, frame / 30);
        assert.equal(framingPartAt(parts, time) === parts[1], frameAt(stored(30, container), time) >= cut, `${container} frame ${frame}`);
    }
});
