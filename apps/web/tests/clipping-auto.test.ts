import assert from "node:assert/strict";
import test from "node:test";
import { affordable, autoClips, mostCredits, sameVideo, type AutoHost } from "../src/cloud/clipping/auto";

/** A host that does every step at once, and notes what it was asked. */
function fake(change: Partial<AutoHost> = {}) {
    const asked: string[] = [];
    const host: AutoHost = {
        listen: async () => "video", find: async () => ["best", "good", "fair"], improve: async () => true,
        prices: async (_, ids) => ids.map((id) => ({ id, credits: 6 })), balance: async () => 100,
        make: async (_, ids) => { asked.push(`make ${ids.join()}`); return ids.length; },
        onStep: (step) => asked.push(step), ...change,
    };
    return { host, asked };
}
const run = ({ host }: ReturnType<typeof fake>, improve = false, signal = new AbortController().signal) => autoClips(host, { improve }, signal);

test("one go listens, finds and makes, strongest first", async () => {
    const all = fake();
    assert.deepEqual(await run(all), { end: "done", made: 3, unpaid: 0 });
    assert.deepEqual(all.asked, ["listen", "find", "make", "make best,good,fair"]);
    const improved = fake();
    await run(improved, true);
    assert.deepEqual(improved.asked, ["listen", "find", "improve", "make", "make best,good,fair"]);
});

test("nothing more is started once it was stopped, or a step ended early", async () => {
    const deaf = fake({ listen: async () => null });
    assert.deepEqual(await run(deaf), { end: "stopped" });
    assert.deepEqual(deaf.asked, ["listen"]);
    const half = fake({ improve: async () => false });
    assert.deepEqual(await run(half, true), { end: "stopped" });
    assert.ok(!half.asked.includes("make"));
    for (const step of ["listen", "find", "balance"] as const) {
        const controller = new AbortController(), results = { listen: "video", find: ["best"], balance: 100 };
        const stopped = fake({ [step]: async () => { controller.abort(); return results[step]; } });
        assert.deepEqual(await run(stopped, false, controller.signal), { end: "stopped" });
        assert.ok(!stopped.asked.some((asked) => asked.startsWith("make ")), step);
    }
});

test("without a good moment no clips are made", async () => {
    const dull = fake({ find: async () => [] });
    assert.deepEqual(await run(dull), { end: "none" });
    assert.deepEqual(dull.asked, ["listen", "find"]);
});

test("it never spends more than the user has", async () => {
    const few = fake({ balance: async () => 13 });
    assert.deepEqual(await run(few), { end: "done", made: 2, unpaid: 1 });
    assert.equal(few.asked.at(-1), "make best,good");
    const none = fake({ balance: async () => 5 });
    assert.deepEqual(await run(none), { end: "done", made: 0, unpaid: 3 });
    assert.equal(none.asked.at(-1), "make");
    assert.deepEqual(affordable([{ id: "long", credits: 9 }, { id: "short", credits: 3 }], 5), ["short"]);
    assert.deepEqual(affordable([{ id: "own-key", credits: 9 }], undefined), ["own-key"]);
});

test("a clip the user removed meanwhile is neither made nor called unpaid", async () => {
    const removed = fake({ prices: async () => [{ id: "good", credits: 6 }] });
    assert.deepEqual(await run(removed), { end: "done", made: 1, unpaid: 0 });
});

test("the price shown first is the most it can be", () => {
    // 60 s and the air around the words start a seventh ten seconds.
    assert.equal(mostCredits({ count: 5, length: "medium" }), 35);
    assert.equal(mostCredits({ count: 5, length: "medium" }, 3600), 35);
    // Five clips of a 73-second video: 8 credits for all of it, and each may be rounded up.
    assert.equal(mostCredits({ count: 5, length: "medium" }, 73), 12);
});

test("a video still shows its clip until something in the picture changes", () => {
    const sentences = [{ text: "Low prices scare customers.", startSec: 1, endSec: 4 }, { text: "Nobody trusts them.", startSec: 5, endSec: 8 }, { text: "Later.", startSec: 20, endSec: 22 }];
    const clip = { startSec: 0.8, endSec: 8.2, title: "Low prices" }, framing = { startSec: 0.8, endSec: 8.2, parts: [{ startSec: 0.8, x: 0.4 }] };
    const made = { clip, sentences, framing }, both = { hookTitle: true, captions: true };
    assert.ok(sameVideo(made, structuredClone(made), both));
    assert.ok(!sameVideo(made, { ...made, clip: { ...clip, endSec: 7 } }, both));
    assert.ok(!sameVideo(made, { ...made, clip: { ...clip, title: "Cheap" } }, both));
    assert.ok(sameVideo(made, { ...made, clip: { ...clip, title: "Cheap" } }, { ...both, hookTitle: false }));
    const cutaways = [{ id: "c", assetId: "boat", kind: "video" as const, ai: true, startSec: 2, endSec: 4 }];
    assert.ok(!sameVideo(made, { ...made, clip: { ...clip, cutaways } }, both));
    assert.ok(!sameVideo({ ...made, clip: { ...clip, cutaways } }, { ...made, clip: { ...clip, cutaways: [{ ...cutaways[0]!, ai: false }] } }, both), "it is no longer labelled as AI");
    assert.ok(!sameVideo(made, { ...made, framing: { ...framing, parts: [{ startSec: 0.8, x: 0.9 }] } }, both));
    const corrected = (index: number) => sentences.map((sentence, at) => (at === index ? { ...sentence, text: "Corrected words." } : sentence));
    assert.ok(!sameVideo(made, { ...made, sentences: corrected(1) }, both));
    assert.ok(sameVideo(made, { ...made, sentences: corrected(1) }, { ...both, captions: false }));
    // Another part of the video isn't in this clip.
    assert.ok(sameVideo(made, { ...made, sentences: corrected(2) }, both));
});
