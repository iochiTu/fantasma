import assert from "node:assert/strict";
import test from "node:test";
import { framingAt } from "@fantasmai/story-render/framing";
import { LOOKS_PER_SEC, type Face, type FacesResult } from "../src/faces";
import { changeFraming, followSpeaker, framingCovers, keepChanges, titlePlace, type Framing } from "../src/framing";

const NARROW = 9 / 16;
type Seen = Partial<Face> & { x: number };
/** A wide video of `seconds`, with the faces that `at` gives for each moment. */
const video = (seconds: number, at: (sec: number) => Seen[], cuts: number[] = []): FacesResult => ({
    width: 1920, height: 1080, cuts,
    looks: Array.from({ length: Math.round(seconds * LOOKS_PER_SEC) }, (_, index) => {
        const atSec = index / LOOKS_PER_SEC;
        return { atSec, faces: at(atSec).map((face) => ({ y: 0.4, height: 0.3, talk: 0.1, ...face })) };
    }),
});
const follow = (found: FacesResult, endSec: number, startSec = 0) => followSpeaker(found, { startSec, endSec }, NARROW);
const near = (value: number, wanted: number, within = 0.02) => assert.ok(Math.abs(value - wanted) <= within, `${value} isn't ${wanted}`);

test("one person who sits still gets one still frame", () => {
    const parts = follow(video(10, (sec) => [{ x: 0.7 + Math.sin(sec * 3) * 0.02 }]), 10);
    assert.equal(parts.length, 1);
    assert.equal(parts[0]!.path.length, 1);
    near(parts[0]!.path[0]![1], 0.7);
});

test("the frame jumps to whoever speaks, but not for a word in between", () => {
    const turns = (sec: number) => (sec < 5 || sec >= 9 ? [0.4, 0.1] : [0.1, 0.4]);
    const parts = follow(video(14, (sec) => [{ x: 0.25, talk: turns(sec)[0] }, { x: 0.75, talk: turns(sec)[1] }]), 14);
    assert.deepEqual(parts.map(({ path }) => Math.round(path[0]![1] * 100)), [25, 75, 25]);
    near(parts[1]!.startSec, 5, 0.5);
    near(parts[2]!.startSec, 9, 0.5);

    const yes = follow(video(10, (sec) => [{ x: 0.25, talk: 0.3 }, { x: 0.75, talk: sec >= 5 && sec < 5.5 ? 0.4 : 0.1 }]), 10);
    assert.equal(yes.length, 1);
});

test("a clip's title goes where it covers less of the faces", () => {
    const place = (found: FacesResult, startSec = 0) => titlePlace(found, startSec, NARROW, follow(found, 20, startSec));
    assert.equal(place(video(20, () => [{ x: 0.5, y: 0.45, height: 0.4 }])), "top", "a face that fills the middle");
    assert.equal(place(video(20, () => [{ x: 0.5, y: 0.18, height: 0.15 }])), "low", "someone further back");
    assert.equal(place(video(20, (sec) => [{ x: 0.5, y: sec < 8 ? 0.45 : 0.18, height: 0.15 }]), 10), "low", "only the clip's own first seconds count");
    assert.equal(place(video(20, () => [{ x: 0.2, y: 0.4, height: 0.3, talk: 0.4 }, { x: 0.8, y: 0.18, height: 0.2, talk: 0 }])), "top", "someone outside the frame doesn't count");
    assert.equal(place(video(20, (sec) => [sec < 1.5 ? { x: 0.5, y: 0.18, height: 0.12 } : { x: 0.5, y: 0.42, height: 0.4 }], [1.5])), "low", "a face hidden whole on the opening picture is worse than a chin after it");
    assert.equal(place(video(20, () => [])), "top");
});

test("a cut moves the frame at once, and the same place needs no new part", () => {
    const parts = follow(video(9, (sec) => [{ x: sec < 3 ? 0.3 : 0.6 }], [3, 6]), 9);
    assert.deepEqual(parts.map(({ startSec }) => startSec), [0, 3]);
    near(framingAt(parts, 2.99).x, 0.3);
    near(framingAt(parts, 3).x, 0.6);
});

test("someone who walks is followed softly", () => {
    const parts = follow(video(12, (sec) => [{ x: 0.3 + 0.4 * Math.min(1, Math.max(0, (sec - 4) / 3)) }]), 12);
    assert.equal(parts.length, 1);
    near(framingAt(parts, 1).x, 0.3, 0.07);
    near(framingAt(parts, 11).x, 0.7, 0.07);
    let before = framingAt(parts, 0).x;
    for (let sec = 0; sec < 12; sec += 1 / 30) {
        const { x } = framingAt(parts, sec), face = 0.3 + 0.4 * Math.min(1, Math.max(0, (sec - 4) / 3));
        assert.ok(Math.abs(x - before) < 0.02, `jumps at ${sec}`);
        assert.ok(Math.abs(x - face) < 0.13, `loses the face at ${sec}`);
        before = x;
    }
});

test("a shot without a face is shown whole, a glimpse of one isn't", () => {
    const parts = follow(video(9, (sec) => (sec >= 3 && sec < 6 ? [] : [{ x: 0.3 }]), [3, 6]), 9);
    assert.deepEqual(parts.map(({ startSec, whole }) => [startSec, Boolean(whole)]), [[0, false], [3, true], [6, false]]);
    assert.equal(follow(video(9, (sec) => (sec >= 3 && sec < 3.4 ? [] : [{ x: 0.3 }]), [3, 3.4]), 9).length, 1);
    assert.deepEqual(follow(video(5, () => []), 5), [{ startSec: 0, path: [], whole: true }]);
    // A clip that starts a few frames before a cut.
    const opening = follow(video(5, (sec) => (sec < 0.1 ? [] : [{ x: 0.3 }]), [0.1]), 5);
    assert.deepEqual(opening.map(({ startSec, whole }) => [startSec, Boolean(whole)]), [[0, false]]);
    near(framingAt(opening, 0).x, 0.3);
});

test("a small camera in a corner leaves the screen whole", () => {
    assert.ok(follow(video(5, () => [{ x: 0.9, y: 0.85, height: 0.12, talk: 0.3 }]), 5)[0]!.whole);
    assert.ok(!follow(video(5, () => [{ x: 0.6, y: 0.4, height: 0.12, talk: 0.3 }]), 5)[0]!.whole);
});

test("people in the background and faces seen once are left out", () => {
    const parts = follow(video(8, (sec) => [{ x: 0.3, talk: 0.12 }, { x: 0.8, height: 0.08, talk: 0.4 }, ...(sec === 2 ? [{ x: 0.55, talk: 0.4 }] : [])]), 8);
    assert.equal(parts.length, 1);
    near(parts[0]!.path[0]![1], 0.3);
});

test("times are the file's own", () => {
    const found = video(10, (sec) => [{ x: sec < 6 ? 0.3 : 0.7 }], [6]);
    assert.deepEqual(follow({ ...found, looks: found.looks.filter(({ atSec }) => atSec >= 4) }, 9, 4).map(({ startSec }) => startSec), [4, 6]);
});

const found: Framing = { startSec: 0, endSec: 10, parts: [{ startSec: 0, path: [[0, 0.3]] }, { startSec: 4, path: [[4, 0.7], [6, 0.8]] }, { startSec: 8, path: [], whole: true }] };

test("the user changes the part on screen only", () => {
    const moved = changeFraming(found, 5, { x: 0.5 });
    assert.deepEqual(moved.parts, [found.parts[0], { startSec: 4, path: [[4, 0.5]], byHand: true }, found.parts[2]]);
    const whole = changeFraming(found, 5, { whole: true });
    assert.equal(framingAt(whole.parts, 5).whole, true);
    // Turned off again, it stays about where the speaker was.
    assert.deepEqual(framingAt(changeFraming(whole, 5, { whole: false }).parts, 5), { x: 0.75, whole: false });
    assert.equal(framingAt(changeFraming(found, 9, { whole: false }).parts, 9).whole, false);
});

test("looking again keeps what the user changed", () => {
    const before = changeFraming(found, 5, { x: 0.5 });
    const longer: Framing = { startSec: 0, endSec: 14, parts: [{ startSec: 0, path: [[0, 0.31]] }, { startSec: 5, path: [[5, 0.72]] }, { startSec: 11, path: [[11, 0.2]] }] };
    assert.deepEqual(keepChanges(longer, before).parts, [longer.parts[0], { startSec: 4, path: [[4, 0.5]], byHand: true }, { startSec: 8, path: [[5, 0.72]] }, longer.parts[2]]);
    const later: Framing = { startSec: 6, endSec: 14, parts: [{ startSec: 6, path: [[6, 0.9]] }] };
    assert.deepEqual(keepChanges(later, before).parts, [{ startSec: 6, path: [[4, 0.5]], byHand: true }, { startSec: 8, path: [[6, 0.9]] }]);
    assert.equal(keepChanges(longer, found).parts, longer.parts);
    assert.equal(keepChanges(longer, undefined).parts, longer.parts);
});

test("a framing holds while the clip stays inside it", () => {
    assert.ok(framingCovers(found, { startSec: 1, endSec: 10 }));
    assert.ok(!framingCovers(found, { startSec: 1, endSec: 12 }));
    assert.ok(!framingCovers(undefined, { startSec: 1, endSec: 2 }));
});
