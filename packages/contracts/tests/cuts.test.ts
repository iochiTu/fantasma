import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CutFinder, SMALL_FRAME, findCuts, isSamePicture, markDistance, mayBeCut, pictureMark } from "../src";
import { CUT_VIDEOS, compareCuts, hasFfmpeg, makeCutVideo, trueCuts } from "./helpers/cut-videos";

const changes = (count: number, usual: number, large: Record<number, number>, fps = 25) => Array.from({ length: count }, (_, index) => ({ atSec: index / fps, change: large[index] ?? usual }));

test("a cut stands alone; fades, jerks and small changes in a moving picture aren't cuts", () => {
    assert.deepEqual(findCuts(changes(50, 0.004, { 20: 0.2, 40: 0.06 })), [0.8, 1.6]);
    // The same person a little nearer, in a room that stands still.
    assert.deepEqual(findCuts(changes(50, 0.001, { 20: 0.03 })), [0.8]);
    assert.deepEqual(findCuts(changes(50, 0.004, { 20: 0.03 })), []);
    // A fade changes several frames in a row.
    assert.deepEqual(findCuts(changes(50, 0.001, { 20: 0.08, 21: 0.13, 22: 0.13, 23: 0.06 })), []);
    // The two halves of one cut in a converted video.
    assert.deepEqual(findCuts(changes(50, 0.001, { 20: 0.09, 21: 0.2 })), [0.84]);
    // Stop motion: a new picture eight times a second.
    const jerks = Object.fromEntries(Array.from({ length: 24 }, (_, index) => [index * 3 + 1, 0.06 + (index % 3) * 0.01]));
    assert.deepEqual(findCuts(changes(75, 0, jerks)), []);
    assert.equal(mayBeCut(changes(21, 0.001, { 20: 0.03 })), true);
});

/** Pictures as a camera would see them: smooth shapes that differ from scene to scene. */
const scene = (seed: number, shift = 0) => {
    const frame = new Uint8Array(SMALL_FRAME.width * SMALL_FRAME.height * 3);
    for (let y = 0; y < SMALL_FRAME.height; y++) for (let x = 0; x < SMALL_FRAME.width; x++) for (let color = 0; color < 3; color++) {
        frame[(y * SMALL_FRAME.width + x) * 3 + color] = 128 + 60 * Math.sin((x + shift) * (0.2 + seed * 0.13) + color) + 60 * Math.cos(y * (0.3 + seed * 0.17) + seed);
    }
    return frame;
};
const blend = (a: Uint8Array, b: Uint8Array, share: number) => a.map((value, index) => value * (1 - share) + b[index]! * share);

test("a dissolve counts once, in its middle, and a flash not at all", () => {
    const finder = new CutFinder(3), white = new Uint8Array(scene(1).length).fill(250);
    for (let index = 0; index < 200; index++) {
        const share = Math.min(1, Math.max(0, (index - 90) / 20));
        finder.add(index / 25, index === 40 || index === 41 ? white : blend(scene(1), scene(3), share));
    }
    const cuts = finder.cuts();
    assert.equal(cuts.length, 1);
    assert.ok(Math.abs(cuts[0]! - 4) < 0.12, `found at ${cuts[0]}`);
    const marks = finder.marks();
    assert.ok(isSamePicture(pictureMark(scene(3), 3)!, marks) && isSamePicture(pictureMark(scene(1), 3)!, marks));
    assert.ok(finder.marks(1).length === 1);
});

test("a picture is known again when it was saved smaller or lighter, and not taken for another", () => {
    const mark = pictureMark(scene(2), 3)!, lighter = pictureMark(scene(2).map((value) => Math.min(255, value * 0.9 + 20)), 3)!, others = [1, 3, 4, 5].map((seed) => pictureMark(scene(seed), 3)!);
    assert.match(mark, /^[0-9a-f]{66}$/);
    assert.equal(markDistance(mark, mark), 0);
    assert.equal(isSamePicture(lighter, [others[0]!, mark]), true);
    assert.equal(isSamePicture(mark, others), false);
    assert.equal(pictureMark(new Uint8Array(SMALL_FRAME.width * SMALL_FRAME.height * 4).fill(200), 4), null);
});

/** Its frames as our server reads them. */
function read(path: string): Promise<CutFinder> {
    return new Promise((resolve, reject) => {
        const child = spawn("ffmpeg", ["-v", "error", "-i", path, "-an", "-vf", `fps=25,scale=${SMALL_FRAME.width}:${SMALL_FRAME.height}:flags=area`, "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]);
        const size = SMALL_FRAME.width * SMALL_FRAME.height * 3, finder = new CutFinder(3);
        let rest = Buffer.alloc(0), count = 0;
        child.stdout.on("data", (chunk: Buffer) => { for (rest = Buffer.concat([rest, chunk]); rest.length >= size; rest = rest.subarray(size)) finder.add(count++ / 25, rest.subarray(0, size)); });
        child.on("close", (code) => (code ? reject(new Error(`FFmpeg ended with ${code}`)) : resolve(finder)));
    });
}

test("in ten kinds of video at least 9 of 10 cuts are found within 0.2 s, and hardly any that aren't there", { skip: await hasFfmpeg() ? false : "FFmpeg isn't installed" }, async () => {
    const folder = await mkdtemp(join(tmpdir(), "fantasmai-cuts-"));
    try {
        const results = await Promise.all(CUT_VIDEOS.map(async (video, index) => {
            const path = join(folder, `${index}.mp4`), truth = trueCuts(video);
            await makeCutVideo(video, path);
            return { name: video.name, cuts: truth.length, ...compareCuts((await read(path)).cuts(), truth) };
        }));
        const sum = (pick: (result: (typeof results)[number]) => number) => results.reduce((total, result) => total + pick(result), 0), found = JSON.stringify(results.filter(({ missed, wrong }) => missed.length || wrong.length));
        assert.ok(sum(({ hits }) => hits) >= sum(({ cuts }) => cuts) * 0.9, found);
        assert.ok(sum(({ wrong }) => wrong.length) <= 3, found);
    } finally {
        await rm(folder, { recursive: true, force: true });
    }
});
