import assert from "node:assert/strict";
import { test } from "node:test";
import { SPEECH_LANGUAGES, SPEECH_MODELS, modelBytes, modelUrl } from "../src/models.ts";
import { isStuck, repeats, shortClock, toPlainText, toSentences, toSrt, type SpeechSegment } from "../src/transcript.ts";

const segment = (text: string, startSec: number, endSec: number): SpeechSegment => ({ text, startSec, endSec });
const texts = (segments: SpeechSegment[], language: string) => toSentences(segments, language).map(({ text }) => text);

test("a sentence spread over phrases is joined, and phrases with several sentences are split", () => {
    const sentences = toSentences([segment(" Today we talk about", 0, 1), segment(" pricing. It is hard.", 1, 3), segment(" Really?", 3.2, 3.6)], "en");
    assert.deepEqual(sentences.map(({ text }) => text), ["Today we talk about pricing.", "It is hard.", "Really?"]);
    assert.equal(sentences[0]!.startSec, 0);
    assert.ok(sentences[0]!.endSec > 1 && sentences[0]!.endSec < 2);
    // Inside a phrase, times follow the letters.
    assert.ok(sentences[1]!.startSec > 1.5 && sentences[1]!.startSec < 2.5);
    assert.equal(sentences[1]!.endSec, 3);
    assert.equal(sentences[2]!.startSec, 3.2);
});

test("titles and decimals don't end a sentence", () => {
    assert.deepEqual(texts([segment("Dr. Smith paid 3.5 dollars. Then he left.", 0, 5)], "en"), ["Dr. Smith paid 3.5 dollars.", "Then he left."]);
    assert.deepEqual(texts([segment("La Sra. Gómez llegó. ¿Y luego?", 0, 4)], "es"), ["La Sra. Gómez llegó.", "¿Y luego?"]);
});

test("a long pause ends a sentence without a full stop", () => {
    assert.deepEqual(texts([segment("and then", 0, 1), segment("we went home", 4, 5)], "en"), ["and then", "we went home"]);
});

test("Chinese and Japanese: phrases without punctuation become lines, and nothing gets a space", () => {
    assert.deepEqual(texts([segment("欢迎回到我们的节目", 0, 2), segment("今天我们来谈谈定价", 2.4, 4)], "zh-Hans"), ["欢迎回到我们的节目", "今天我们来谈谈定价"]);
    assert.deepEqual(texts([segment("平和条約の問題を含む、", 0, 2), segment("二国間関係です。ありがとう。", 2, 4)], "ja"), ["平和条約の問題を含む、二国間関係です。", "ありがとう。"]);
});

test("a very long sentence is split between phrases, else after a comma, else between words, and loses nothing", () => {
    const long = Array.from({ length: 12 }, (_, index) => segment(`part ${index} of a sentence that never ends`, index * 3, index * 3 + 3));
    const sentences = toSentences(long, "en");
    assert.ok(sentences.length >= 3 && sentences.every(({ startSec, endSec }) => endSec - startSec <= 15));
    assert.ok(sentences.every(({ text }) => text.startsWith("part")));
    assert.equal(sentences.map(({ text }) => text).join(" "), long.map(({ text }) => text).join(" "));
    const words = texts([segment(Array.from({ length: 80 }, () => "word").join(" "), 0, 40)], "en");
    assert.equal(words.join(" ").split(" ").length, 80);
});

test("sentences are in order, last a moment, and marks without words are dropped", () => {
    const sentences = toSentences([segment("♪", 0, 5), segment("Hello.", 6, 6), segment("...", 7, 8)], "en");
    assert.deepEqual(sentences, [{ text: "Hello.", startSec: 6, endSec: 6.2 }]);
    assert.deepEqual(toSentences([], "en"), []);
});

test("recognition that repeats itself is noticed, normal speech isn't", async () => {
    assert.equal(await isStuck("ことができる".repeat(40)), true);
    assert.equal(await isStuck("thank you. ".repeat(30)), true);
    assert.equal(await isStuck("Welcome back to the show. Today we are talking about pricing, and why most small companies get it wrong."), false);
    assert.equal(await isStuck("no no no"), false);
});

test("a repeating end is noticed early", () => {
    const loop = (size: number, times: number) => Array.from({ length: size * times }, (_, index) => index % size);
    assert.equal(repeats([90, 91, 92, ...loop(5, 7)]), true);
    assert.equal(repeats([90, ...loop(1, 19)]), true);
    assert.equal(repeats([...loop(5, 7), 99]), false);
    assert.equal(repeats([1, 2, 1, 2, 1, 2]), false);
    assert.equal(repeats([]), false);
});

test("SubRip and plain text", () => {
    const sentences = [{ text: "One.", startSec: 0.5, endSec: 3 }, { text: " ", startSec: 1, endSec: 2 }, { text: "Two.", startSec: 2.75, endSec: 3661.2 }];
    assert.equal(toSrt(sentences), "1\n00:00:00,500 --> 00:00:02,750\nOne.\n\n2\n00:00:02,750 --> 01:01:01,200\nTwo.\n");
    assert.equal(toPlainText(sentences), "[0:00] One.\n[0:02] Two.");
    assert.equal(toPlainText(sentences, { times: false }), "One.\nTwo.");
    assert.equal(shortClock(3661.9), "1:01:01");
});

test("models are pinned to exact files", () => {
    for (const model of Object.values(SPEECH_MODELS)) {
        assert.match(model.url, /\/resolve\/[0-9a-f]{40}\/$/);
        for (const file of model.files) assert.match(file.sha256, /^[0-9a-f]{64}$/);
    }
    assert.ok(modelBytes("fast") < 85e6 && modelBytes("accurate") < 260e6);
    assert.equal(modelUrl("fast", "https://files.example.com/speech/"), "https://files.example.com/speech/whisper-base/");
    assert.equal(new Set(SPEECH_LANGUAGES).size, SPEECH_LANGUAGES.length);
});
