import assert from "node:assert/strict";
import test from "node:test";
import { framingAt, splitViews } from "@fantasmai/story-render/framing";
import { LOOKS_PER_SEC, type Face, type FacesResult } from "../src/faces";
import { changeFraming, findPairs, followSpeaker, framingCovers, keepChanges, shownParts, titlePlace, type Framing, type TwoPeople } from "../src/framing";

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

/** Two people far apart in a wide shot; `turns` says who speaks, 0 or 1. */
const talking = (turns: (sec: number) => 0 | 1) => (sec: number): Seen[] => [{ x: 0.2, y: 0.3, height: 0.15, talk: turns(sec) ? 0.05 : 0.3 }, { x: 0.8, y: 0.3, height: 0.15, talk: turns(sec) ? 0.3 : 0.05 }];
const framing = (found: FacesResult, endSec: number): Framing => ({ startSec: 0, endSec, parts: follow(found, endSec), pairs: findPairs(found, { startSec: 0, endSec }) });
const outline = (framing: Framing, twoPeople: TwoPeople) => shownParts(framing, twoPeople).map(({ startSec, split, whole }) => [Math.round(startSec), split ? "both" : whole ? "whole" : "one"]);

test("two people share the frame while they take turns quickly", () => {
    // A long answer, a quick exchange, and another long answer.
    const exchange = framing(video(40, talking((sec) => (sec < 15 || (sec >= 18 && sec < 20) || sec >= 23 ? 0 : 1))), 40);
    assert.deepEqual(outline(exchange, "turns"), [[0, "one"], [15, "both"], [23, "one"]]);
    assert.deepEqual(outline(exchange, "never"), [[0, "one"], [15, "one"], [18, "one"], [20, "one"], [23, "one"]]);
    assert.deepEqual(outline(exchange, "always"), [[0, "both"]]);
    // Turns too short for the frame to jump to are a conversation all the same.
    const rapid = framing(video(20, talking((sec) => (sec < 8 && sec % 3 < 1.5 ? 0 : 1))), 20);
    assert.deepEqual(outline(rapid, "turns"), [[0, "both"], [8, "one"]]);
    // One question isn't a conversation.
    assert.deepEqual(outline(framing(video(30, talking((sec) => (sec >= 12 && sec < 15 ? 1 : 0))), 30), "turns").map(([, what]) => what), ["one", "one", "one"]);
    // Cut to someone alone and back.
    const cut = framing(video(20, (sec) => (sec >= 6 && sec < 12 ? [{ x: 0.5 }] : talking(() => 1)(sec)), [6, 12]), 20);
    assert.deepEqual(outline(cut, "always"), [[0, "both"], [6, "one"], [12, "both"]]);
});

test("a split starts and ends where the picture changes anyway, never a moment before or after", () => {
    const people = findPairs(video(20, talking(() => 0)), { startSec: 0, endSec: 20 })[0]!.people, still = (startSec: number): Framing["parts"][number] => ({ startSec, path: [[startSec, 0.2]] });
    const around = (parts: number[], turn: [number, number], shot: [number, number] = [2, 18]) => shownParts({ startSec: 0, endSec: 20, parts: parts.map(still), pairs: [{ startSec: shot[0], endSec: shot[1], people, turns: [turn] }] }, "turns").map(({ startSec, split }) => `${startSec}${split ? " both" : ""}`);
    assert.deepEqual(around([0, 5, 12], [5.4, 11.5]), ["0", "5 both", "12"], "the next change is near");
    assert.deepEqual(around([0], [2.5, 17.5]), ["0", "2 both", "18"], "the cut is near");
    assert.deepEqual(around([0], [7, 11]), ["0", "7 both", "11"], "nothing is near");
    assert.deepEqual(around([0, 2.1], [2.1, 11], [2.1, 18]), ["0", "2.1 both", "11"], "the shot before keeps its own picture");
    assert.deepEqual(around([0, 1.95], [2.1, 11], [2.1, 18]), ["0", "1.95 both", "11"], "but for a few frames");
});

test("each of two people fills half of a narrow frame, the left one first", () => {
    const [{ people: [left, right] }] = findPairs(video(8, talking(() => 0)), { startSec: 0, endSec: 8 }) as [ReturnType<typeof findPairs>[number]];
    near(left.path[0]![1], 0.2);
    near(right.path[0]![1], 0.8);
    assert.equal(left.size, 0.5, "never nearer than a crop of the whole height");
    // The lower one sits a little lower: the captions are above them.
    const at = ({ y, size }: typeof left) => (0.3 - (y - size / 2)) / size;
    near(at(left), 0.4);
    near(at(right), 0.47);
    // In a call with one beside the other, neither half shows any of the other one's picture, however large the faces.
    for (const [x, height] of [[0.25, 0.35], [0.2, 0.3], [0.32, 0.43]] as const) {
        const [{ people }] = findPairs(video(8, () => [{ x, height }, { x: 1 - x, height }]), { startSec: 0, endSec: 8 }) as [ReturnType<typeof findPairs>[number]];
        const [upper, lower] = splitViews(framingAt([{ startSec: 0, path: [], split: people }], 1).split!, { width: 1920, height: 1080 }, { width: 1080, height: 1920 });
        assert.ok(upper!.from.x + upper!.from.width <= 961 && lower!.from.x >= 959, `faces at ${x}: ${upper!.from.x + upper!.from.width} and ${lower!.from.x}`);
        assert.ok(upper!.from.x < (x - height * 0.3) * 1920 && height * 1080 / upper!.from.height < 0.6, "the head is in it, with room around it");
        // Down to the chin, above a title of three lines.
        assert.ok(((0.4 + height / 2) * 1080 - upper!.from.y) / upper!.from.height < 0.62);
    }
});

test("people who fit in one frame, pass by or aren't two get no halves", () => {
    const pairs = (at: (sec: number) => Seen[], cuts: number[] = []) => findPairs(video(8, at, cuts), { startSec: 0, endSec: 8 }).length;
    assert.equal(pairs(() => [{ x: 0.42, height: 0.15 }, { x: 0.58, height: 0.15 }]), 0, "side by side");
    assert.equal(pairs((sec) => [{ x: 0.2 }, ...(sec < 3.5 ? [{ x: 0.8 }] : [])]), 0, "there for less than half of it");
    assert.equal(pairs(() => [{ x: 0.15 }, { x: 0.5 }, { x: 0.85 }]), 0, "three");
    assert.equal(pairs(() => [{ x: 0.2 }, { x: 0.8, height: 0.1 }]), 0, "someone in the background");
    assert.equal(pairs((sec) => (sec < 1.5 ? [{ x: 0.2 }, { x: 0.8 }] : [{ x: 0.5 }]), [1.5]), 0, "a glimpse");
});

test("the title's place doesn't depend on faces it isn't put near", () => {
    const seen = video(20, (sec) => (sec < 4 ? [{ x: 0.2, y: 0.45, height: 0.15 }, { x: 0.8, y: 0.45, height: 0.15 }] : [{ x: 0.5, y: 0.18, height: 0.15 }]), [4]);
    const both = framing(seen, 20);
    assert.equal(titlePlace(seen, 0, NARROW, shownParts(both, "always")), "low");
    // Side by side, they are where they were in the picture.
    const beside = (y: number) => { const wide = video(8, () => [{ x: 0.2, y, height: 0.15 }, { x: 0.8, y, height: 0.15 }]); return titlePlace(wide, 0, 1, shownParts(framing(wide, 8), "always")); };
    assert.deepEqual([beside(0.25), beside(0.55)], ["low", "top"]);
});

const found: Framing = { startSec: 0, endSec: 10, parts: [{ startSec: 0, path: [[0, 0.3]] }, { startSec: 4, path: [[4, 0.7], [6, 0.8]] }, { startSec: 8, path: [], whole: true }], pairs: [] };
const change = (framing: Framing, atSec: number, to: Parameters<typeof changeFraming>[2], twoPeople: TwoPeople = "turns") => changeFraming(framing, atSec, to, twoPeople);

test("the user changes the part on screen only", () => {
    const moved = change(found, 5, { x: 0.5 });
    assert.deepEqual(moved.parts, [found.parts[0], { startSec: 4, path: [[4, 0.5]], byHand: true }, found.parts[2]]);
    const whole = change(found, 5, { show: "whole" });
    assert.equal(framingAt(whole.parts, 5).whole, true);
    // Turned off again, it stays about where the speaker was.
    assert.deepEqual(framingAt(change(whole, 5, { show: "speaker" }).parts, 5), { x: 0.75, whole: false });
    assert.equal(framingAt(change(found, 9, { show: "speaker" }).parts, 9).whole, false);
});

test("the user decides about two people, part by part", () => {
    const exchange = framing(video(40, talking((sec) => (sec < 15 || (sec >= 18 && sec < 20) || sec >= 23 ? 0 : 1))), 40);
    // Not here: the speaker again, with all of their turns.
    const one = change(exchange, 17, { show: "speaker" });
    assert.deepEqual(outline(one, "turns").map(([, what]) => what), ["one", "one", "one", "one", "one"]);
    assert.deepEqual(one.parts.map(({ path }) => path), exchange.parts.map(({ path }) => path));
    assert.deepEqual(outline(one, "always"), [[0, "both"], [15, "one"], [18, "one"], [20, "one"], [23, "both"]], "the rest still follows the choice for the video");
    // Here too, where they were found.
    const both = change(exchange, 30, { show: "both" });
    assert.deepEqual(outline(both, "never").at(-1), [23, "both"]);
    near(framingAt(both.parts, 30).split![1].x, 0.8);
    // One half moved, and the other left alone.
    const moved = change(exchange, 17, { x: 0.7, half: 1 }), { split } = framingAt(shownParts(moved, "turns"), 17);
    near(split![0].x, 0.2);
    assert.equal(split![1].x, 0.7);
    near(framingAt(change(moved, 17, { show: "speaker" }).parts, 17).x, 0.8, 0.05);
    // The speaker is in the same place before the cut to both: only that shot changes.
    const closer = framing(video(16, (sec) => (sec < 6 ? [{ x: 0.8 }] : talking(() => 1)(sec)), [6]), 16);
    assert.deepEqual(outline(closer, "turns"), [[0, "one"]]);
    assert.deepEqual(outline(change(closer, 9, { show: "both" }), "turns"), [[0, "one"], [6, "both"]]);
    // Nobody else was found: the other side of the picture.
    const guess = framingAt(change(found, 1, { show: "both" }).parts, 1).split!;
    assert.deepEqual(guess.map(({ x }) => x), [0.3, 0.7]);
});

test("looking again keeps what the user changed", () => {
    const before = change(found, 5, { x: 0.5 });
    const longer: Framing = { startSec: 0, endSec: 14, parts: [{ startSec: 0, path: [[0, 0.31]] }, { startSec: 5, path: [[5, 0.72]] }, { startSec: 11, path: [[11, 0.2]] }], pairs: [] };
    assert.deepEqual(keepChanges(longer, before).parts, [longer.parts[0], { startSec: 4, path: [[4, 0.5]], byHand: true }, { startSec: 8, path: [[5, 0.72]] }, longer.parts[2]]);
    const later: Framing = { startSec: 6, endSec: 14, parts: [{ startSec: 6, path: [[6, 0.9]] }], pairs: [] };
    assert.deepEqual(keepChanges(later, before).parts, [{ startSec: 6, path: [[4, 0.5]], byHand: true }, { startSec: 8, path: [[6, 0.9]] }]);
    assert.equal(keepChanges(longer, found).parts, longer.parts);
    assert.equal(keepChanges(longer, undefined).parts, longer.parts);
});

test("a framing holds while the clip stays inside it", () => {
    // Kept in the browser since before two people were looked for.
    assert.ok(!framingCovers({ ...found, pairs: undefined } as unknown as Framing, { startSec: 1, endSec: 2 }));
    assert.ok(framingCovers(found, { startSec: 1, endSec: 10 }));
    assert.ok(!framingCovers(found, { startSec: 1, endSec: 12 }));
    assert.ok(!framingCovers(undefined, { startSec: 1, endSec: 2 }));
});
