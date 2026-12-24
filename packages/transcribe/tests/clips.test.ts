import assert from "node:assert/strict";
import { test } from "node:test";
import { captionLines, chooseMoments, clipCaptions, cropAround, hearAround, heardInside, momentWindows, momentsPrompt, parseMoments, replaceSentences, sentenceRange, sentencesInside } from "../src/clips.ts";
import type { TranscriptSentence } from "../src/transcript.ts";

/** One 5-second sentence after another, with 0.5 s between them. */
const talk = (count: number): TranscriptSentence[] => Array.from({ length: count }, (_, index) => ({ text: `Sentence number ${index}.`, startSec: index * 5.5, endSec: index * 5.5 + 5 }));
const pick = (from: number, to: number, score: number) => ({ from, to, score, title: `${from}`, reason: "" });

test("a long transcript is asked about in overlapping parts that cover all of it", () => {
    const sentences = talk(700), windows = momentWindows(sentences);
    assert.equal(windows[0]!.from, 0);
    assert.equal(windows.at(-1)!.to, 699);
    for (const [index, { from, to }] of windows.entries()) {
        assert.ok(sentences[to]!.endSec - sentences[from]!.startSec <= 600);
        if (index) assert.ok(from <= windows[index - 1]!.to && from > windows[index - 1]!.from);
    }
    assert.deepEqual(momentWindows([]), []);
    // Sentences longer than a window still move on.
    assert.equal(momentWindows([{ text: "a", startSec: 0, endSec: 900 }, { text: "b", startSec: 900, endSec: 1800 }]).length, 2);
});

test("the prompt numbers sentences by their place in the whole transcript", () => {
    const prompt = momentsPrompt(talk(30), { from: 20, to: 22 }, 3, { count: 5, length: "medium", focus: "pricing \"tips\"", language: "Spanish" });
    assert.match(prompt, /\n20 \[1:50\] Sentence number 20\.\n21 /);
    assert.ok(!prompt.includes("number 23") && prompt.includes(JSON.stringify("pricing \"tips\"")) && prompt.includes("in Spanish"));
});

test("answers are read leniently, but only with sentences that exist", () => {
    const reply = '```json\n{"moments":[{"from":2,"to":4,"title":" A\\n hook ","reason":"r","score":140},{"from":9,"to":99,"score":5},{"from":4,"to":2},{"from":"3","to":"3"},null]}\n```';
    assert.deepEqual(parseMoments(reply, { from: 0, to: 10 }), [
        { from: 2, to: 4, title: "A hook", reason: "r", score: 100 },
        { from: 3, to: 3, title: "", reason: "", score: 0 },
    ]);
    assert.equal(parseMoments("Sorry, I can't.", { from: 0, to: 10 }), null);
    assert.deepEqual(parseMoments('{"moments":[]}', { from: 0, to: 10 }), []);
});

test("moments get the wanted length on whole sentences, and don't overlap", () => {
    const sentences = talk(60);
    const found = chooseMoments([pick(0, 0, 50), pick(20, 50, 90), pick(22, 25, 80), pick(59, 59, 70)], sentences, { count: 5, length: "medium" });
    assert.deepEqual(found.map(({ title }) => title), ["20", "59", "0"]);
    for (const { startSec, endSec } of found) assert.ok(endSec - startSec >= 30 && endSec - startSec <= 60.5);
    assert.equal(chooseMoments([pick(0, 5, 1), pick(20, 26, 2)], sentences, { count: 1, length: "medium" }).length, 1);
    // Alone between long silences, it is too short to be a clip.
    assert.deepEqual(chooseMoments([pick(1, 1, 9)], [sentences[0]!, { text: "b", startSec: 60, endSec: 64 }, { text: "c", startSec: 120, endSec: 125 }], { count: 5, length: "short" }), []);
});

test("cuts leave a little air but never reach the neighbours' words", () => {
    const sentences: TranscriptSentence[] = [{ text: "a", startSec: 0.05, endSec: 2 }, { text: "b", startSec: 2.1, endSec: 4 }, { text: "c", startSec: 4.1, endSec: 6 }];
    assert.deepEqual(sentenceRange(sentences, 1, 1), { startSec: 2, endSec: 4.1 });
    assert.deepEqual(sentenceRange(sentences, 0, 2, 6.2), { startSec: 0, endSec: 6.2 });
    assert.deepEqual(sentencesInside(sentences, { startSec: 1.5, endSec: 5.5 }), { from: 1, to: 2 });
    assert.equal(sentencesInside(sentences, { startSec: 10, endSec: 12 }), null);
});

test("captions are short pieces of the sentences, in the clip's time, and lose no words", () => {
    const text = "When I started my first business, I charged far too little, because I thought a low price would bring more customers.";
    const lines = captionLines(text);
    assert.ok(lines.length >= 3 && lines.every((line) => line.length <= 46));
    assert.equal(lines.join(" "), text);
    assert.equal(lines[0], "When I started my first business,");
    const chinese = "今天我们来谈谈定价，以及为什么大多数小公司都做错了这件事情。";
    assert.equal(captionLines(chinese).join(""), chinese);
    assert.ok(captionLines(chinese).every((line) => line.length <= 18 && !/^[，。]/.test(line)));

    const cues = clipCaptions([{ text: "Before it.", startSec: 0, endSec: 9.9 }, { text, startSec: 10, endSec: 20 }, { text: "After.", startSec: 20.2, endSec: 22 }], { startSec: 9.85, endSec: 20.2 });
    assert.equal(cues.map((cue) => cue.text).join(" "), text);
    assert.equal(cues[0]!.startSec, 0.15);
    assert.equal(cues.at(-1)!.endSec, 10.15);
    for (const [index, cue] of cues.entries()) assert.ok(cue.endSec > cue.startSec && (!index || cue.startSec >= cues[index - 1]!.endSec - 0.011));
});

test("a crop keeps the speaker in the middle until the picture ends", () => {
    const wide = { width: 1920, height: 1080 };
    assert.equal(cropAround(0.5, wide, 9 / 16), 0.5);
    assert.equal(cropAround(0.02, wide, 9 / 16), 0);
    assert.equal(cropAround(0.95, wide, 9 / 16), 1);
    assert.ok(Math.abs(cropAround(0.3, wide, 9 / 16) - 0.207) < 0.002);
    assert.equal(cropAround(0.1, { width: 1080, height: 1920 }, 9 / 16), 0.5);
});

test("a part heard again takes the place of its old sentences only", () => {
    const sentences = talk(5), range = sentenceRange(sentences, 1, 2);
    const heard = [{ text: "Better one.", startSec: 4.8, endSec: 9 }, { text: "Better two.", startSec: 9.1, endSec: 17 }];
    const next = replaceSentences(sentences, range, heard);
    assert.deepEqual(next.map(({ text }) => text), ["Sentence number 0.", "Better one.", "Better two.", "Sentence number 3.", "Sentence number 4."]);
    // The sentences around it end earlier and start later instead of overlapping.
    assert.deepEqual(next.map(({ startSec, endSec }) => [startSec, endSec]), [[0, 4.8], [4.8, 9], [9.1, 17], [17, 21.5], [22, 27]]);
    assert.deepEqual(replaceSentences(sentences, range, []), sentences);
});

test("a clip heard again with some sound around it starts and ends where its own words do", () => {
    const range = { startSec: 100, endSec: 130 };
    assert.deepEqual(hearAround(range), { startSec: 98.5, endSec: 131.5 });
    assert.deepEqual(hearAround({ startSec: 1, endSec: 30 }, 30.4), { startSec: 0, endSec: 30.4 });
    const heard = [{ text: "really fun.", startSec: 98.5, endSec: 98.7 }, { text: "So this begins early.", startSec: 98.8, endSec: 110 }, { text: "And it ends late.", startSec: 110, endSec: 130.6 }, { text: "It's not", startSec: 130.8, endSec: 131.5 }];
    const found = heardInside(heard, range, [])!;
    assert.deepEqual(found.sentences.map(({ text }) => text), ["So this begins early.", "And it ends late."]);
    assert.deepEqual(found.range, { startSec: 98.7, endSec: 130.8 });
    // Sentences it missed at the ends don't shorten the clip by more than what was heard around it.
    assert.deepEqual(heardInside([{ text: "Only the middle.", startSec: 110, endSec: 120 }], range, [])!.range, { startSec: 101.5, endSec: 128.5 });
    assert.equal(heardInside([], range, []), null);
});

test("words of the sentences around a clip are left out when the model runs them into it", () => {
    const known = [
        { text: "Do not track covers third party web tracking.", startSec: 90, endSec: 100 },
        { text: "You're not some of it. Block tracking, block ads.", startSec: 100, endSec: 120 },
        { text: "Now I said I reserve the example for the end.", startSec: 120, endSec: 126 },
    ], range = { startSec: 100, endSec: 120 };
    const found = heardInside([
        { text: "third party web track, not some of it.", startSec: 98.5, endSec: 104 },
        { text: "If you want to block tracking you also have to block it Now I said I'd reserve the", startSec: 104, endSec: 121.5 },
    ], range, known)!;
    assert.deepEqual(found.sentences.map(({ text }) => text), ["not some of it.", "If you want to block tracking you also have to block it"]);
    assert.ok(found.range.startSec > 99 && found.range.startSec < 102 && found.range.endSec > 115 && found.range.endSec <= 118.5, JSON.stringify(found.range));
    // Ordinary words that both happen to use stay.
    assert.equal(heardInside([{ text: "Now I know that he said no.", startSec: 99, endSec: 121 }], range, known)!.sentences[0]!.text, "Now I know that he said no.");
    const chinese = [{ text: "前面的话。", startSec: 90, endSec: 100 }, { text: "中间的内容。", startSec: 100, endSec: 120 }, { text: "然后我们看下一个例子。", startSec: 120, endSec: 126 }];
    assert.equal(heardInside([{ text: "中间的内容然后我们看", startSec: 100, endSec: 121.5 }], range, chinese)!.sentences.map(({ text }) => text).join(""), "中间的内容");
});
