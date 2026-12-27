import assert from "node:assert/strict";
import { test } from "node:test";
import { clipCaptions, clipTime, heardInside, keptParts, partsSeconds } from "../src/clips.ts";
import { joinPauses, placeWords, quietRanges, replacePauses } from "../src/pauses.ts";
import { retimed, toSentences, withWords, type TranscriptSentence } from "../src/transcript.ts";

const RATE = 16_000;
/** Sound made of [seconds, loudness] stretches of noise. */
function sound(...stretches: [number, number][]): Float32Array {
    let seed = 7;
    const noise = () => { seed = (seed * 16_807) % 2_147_483_647; return (seed / 2_147_483_647) * 2 - 1; };
    return Float32Array.from(stretches.flatMap(([seconds, level]) => Array.from({ length: Math.round(seconds * RATE) }, () => noise() * level)));
}
const near = (range: { startSec: number; endSec: number }, startSec: number, endSec: number) => assert.ok(Math.abs(range.startSec - startSec) <= 0.021 && Math.abs(range.endSec - endSec) <= 0.021, JSON.stringify(range));

test("pauses are found in the sound, over a quiet room's noise", () => {
    const found = quietRanges(sound([2, 0.2], [0.8, 0.002], [1, 0.2], [0.2, 0.002], [1, 0.2], [1.5, 0.002], [0.02, 0.05], [0.5, 0.002], [2, 0.2]), RATE);
    assert.equal(found.length, 2, "a short gap in speech isn't a pause, and a tick doesn't end one");
    near(found[0]!, 2, 2.8);
    near(found[1]!, 5, 7.02);
});

test("nothing is a pause where music plays under the voice, and everything is where there is no sound", () => {
    assert.deepEqual(quietRanges(sound([2, 0.2], [1, 0.08], [2, 0.2]), RATE), []);
    assert.deepEqual(quietRanges(new Float32Array(RATE * 3), RATE), [{ startSec: 0, endSec: 3 }]);
    assert.deepEqual(quietRanges(new Float32Array(0), RATE), []);
});

test("a pause cut in two by the end of a piece is one again, and short ones are left out", () => {
    const [first, second] = [quietRanges(sound([2, 0.2], [0.3, 0.002]), RATE), quietRanges(sound([0.3, 0.002], [2, 0.2]), RATE)];
    const joined = joinPauses([...first, ...second.map(({ startSec, endSec }) => ({ startSec: startSec + 2.3, endSec: endSec + 2.3 }))]);
    assert.equal(joined.length, 1);
    near(joined[0]!, 2, 2.6);
    assert.deepEqual(joinPauses([{ startSec: 1, endSec: 1.2 }]), []);
});

test("words end where a pause starts and begin where it ends", () => {
    const words = [{ at: 0, startSec: 0.5, endSec: 1 }, { at: 4, startSec: 1, endSec: 3.1 }, { at: 8, startSec: 2.85, endSec: 3.5 }];
    const { segments, pauses } = placeWords([{ text: "one two three", startSec: 0.5, endSec: 3.5, words }], [{ startSec: 1.4, endSec: 3 }]);
    assert.deepEqual(segments[0]!.words, [{ at: 0, startSec: 0.5, endSec: 1 }, { at: 4, startSec: 1, endSec: 1.4 }, { at: 8, startSec: 3, endSec: 3.5 }]);
    assert.equal(pauses.length, 1);
    // A word heard in the middle of it may have been said softly: only the quiet before and after it is a pause.
    const softly = (at: number) => placeWords([{ text: "one", startSec: 0, endSec: 6, words: [{ at: 0, startSec: at, endSec: at + 0.3 }] }], [{ startSec: 1.4, endSec: 3.5 }]).pauses;
    assert.deepEqual(softly(2).map(({ startSec, endSec }) => [startSec, Math.round(endSec * 10) / 10]), [[1.4, 1.9], [2.6, 3.5]]);
    assert.deepEqual(softly(3).map(({ startSec, endSec }) => [startSec, Math.round(endSec * 10) / 10]), [[1.4, 2.9]]);
});

test("words find their phrase and then their sentence, also without spaces between them", () => {
    const word = (text: string, startSec: number, endSec: number) => ({ text, startSec, endSec });
    const phrases = withWords([word(" It did not. So", 0, 2), word(" we left.", 2, 3)], [word(" It", 0.1, 0.4), word(" did", 0.4, 0.7), word(" not.", 0.7, 1), word(" So", 1.6, 1.9), word(" we", 2, 2.2), word(" left.", 2.2, 2.8)]);
    const sentences = toSentences(phrases, "en");
    assert.deepEqual(sentences.map(({ text, startSec, endSec }) => [text, startSec, endSec]), [["It did not.", 0.1, 1], ["So we left.", 1.6, 2.8]]);
    assert.deepEqual(sentences[1]!.words!.map(({ at }) => at), [0, 3, 6]);
    const chinese = toSentences(withWords([word("价格,太低了。", 0, 2)], [word("价格", 0.2, 0.6), word(",", 0.6, 0.7), word("太", 0.8, 1), word("低", 1, 1.3), word("了。", 1.3, 1.6)]), "zh");
    assert.deepEqual(chinese[0]!.words!.map(({ at }) => at), [0, 3, 4, 5]);
    // Without a match it is better to have no word times than wrong ones.
    assert.equal(withWords([word("a b", 0, 1)], [word("a", 0, 1)])[0]!.words, undefined);
});

const spoken = (text: string, from: number, each = 0.5): TranscriptSentence => {
    const words = [...text.matchAll(/\S+/g)].map((match, index) => ({ at: match.index, startSec: from + index * each, endSec: from + (index + 1) * each }));
    return { text, startSec: from, endSec: words.at(-1)!.endSec, words };
};

test("a corrected sentence keeps the times of the words that stayed", () => {
    const before = spoken("we doubled the prize in one knight", 10), after = retimed(before, "We doubled the price, in one single night");
    assert.deepEqual(after.words!.map(({ at }) => after.text.slice(at).split(" ")[0]), ["We", "doubled", "the", "price,", "in", "one", "single", "night"]);
    assert.deepEqual(after.words!.slice(0, 6).map(({ startSec }) => startSec), [10, 10.5, 11, 11.5, 12, 12.5]);
    for (const [index, { startSec, endSec }] of after.words!.entries()) assert.ok(endSec >= startSec && endSec <= 13.5 && (!index || startSec >= after.words![index - 1]!.endSec), JSON.stringify(after.words));
    assert.deepEqual(retimed({ text: "a", startSec: 0, endSec: 1 }, "b"), { text: "b", startSec: 0, endSec: 1 });
});

test("long pauses are taken out of a clip, and its captions follow", () => {
    const sentences = [spoken("One two three.", 100), spoken("Four five.", 103)], range = { startSec: 99.9, endSec: 104.3 };
    const parts = keptParts(range, [{ startSec: 90, endSec: 100 }, { startSec: 101.5, endSec: 103 }, { startSec: 103.4, endSec: 103.8 }]);
    assert.deepEqual(parts, [{ startSec: 99.9, endSec: 101.68 }, { startSec: 102.88, endSec: 104.3 }]);
    assert.equal(partsSeconds(parts), 3.2);
    assert.deepEqual([99, 100.9, 102, 103.88, 200].map((sec) => Math.round(clipTime(parts, sec) * 100) / 100), [0, 1, 1.78, 2.78, 3.2]);
    const cues = clipCaptions(sentences, range, parts);
    assert.deepEqual(cues.map(({ text, startSec, endSec }) => [text, startSec, endSec]), [["One two three.", 0.1, 1.9], ["Four five.", 1.9, 3.2]]);
    assert.deepEqual(cues[1]!.words, [{ at: 0, startSec: 1.9, endSec: 2.4 }, { at: 5, startSec: 2.4, endSec: 2.9 }]);
    // The same clip with its pause: the caption goes soon after the words.
    assert.equal(clipCaptions(sentences, range)[0]!.endSec, 1.9);
    assert.deepEqual(keptParts(range, []), [range]);
    // More pauses than parts a video may have: the longest go.
    const many = Array.from({ length: 80 }, (_, index) => ({ startSec: index * 3 + 1, endSec: index * 3 + 2 + (index % 2) * 0.5 })), kept = keptParts({ startSec: 0, endSec: 300 }, many);
    assert.equal(kept.length, 60);
    assert.ok(partsSeconds(kept) > 0 && kept.every((part, index) => part.endSec > part.startSec && (!index || part.startSec > kept[index - 1]!.endSec)));
});

test("a part heard again brings its own words and pauses", () => {
    const heard = heardInside([spoken("Before it all. One two three four five six", 98, 0.5)], { startSec: 99.4, endSec: 102.6 }, [{ text: "Before it all.", startSec: 97, endSec: 99.4 }, { text: "One two three four five six", startSec: 99.4, endSec: 102.6 }])!;
    assert.deepEqual(heard.sentences.map(({ text, startSec }) => [text, startSec]), [["One two three four five six", 99.5]]);
    assert.deepEqual(heard.sentences[0]!.words!.map(({ at }) => at), [0, 4, 8, 14, 19, 24]);
    assert.deepEqual(replacePauses([{ startSec: 1, endSec: 2 }, { startSec: 9, endSec: 11 }, { startSec: 12, endSec: 13 }], { startSec: 10, endSec: 20 }, [{ startSec: 10, endSec: 11 }, { startSec: 15, endSec: 16 }]),
        [{ startSec: 1, endSec: 2 }, { startSec: 9, endSec: 11 }, { startSec: 15, endSec: 16 }]);
});
