import assert from "node:assert/strict";
import { test } from "node:test";
import { copiedWords, fingerprintsOf, formatOutline, formatWarnings, makeFormat, nearestAspect, shotsBetween, studyFacts, subtitleWords, videoStudySchema, type FormatDescription, type VideoStudy } from "../src";

const ORIGINAL = "Most people water their plants every single day, and that is exactly why they die. Here's what the roots of a plant are really telling you.";

test("eight words in a row are a copy, seven aren't, whatever the case and punctuation", () => {
    const marks = fingerprintsOf(ORIGINAL);
    assert.deepEqual(copiedWords(["Remember: water their plants every single day, and THAT is a mistake."], marks), [{ text: 0, words: "water their plants every single day, and THAT is" }]);
    assert.deepEqual(copiedWords(["People love to water their plants every single day and wonder."], marks), []);
    assert.deepEqual(copiedWords(["heres what the roots of a plant are, really"], marks), [{ text: 0, words: "heres what the roots of a plant are, really" }]);
    // The marks don't hold the words.
    assert.ok(marks.every((mark) => /^[0-9a-z]{4,11}$/.test(mark)));
});

test("a sentence that is split over two shots is still a copy, and the shot it begins in is named", () => {
    const found = copiedWords(["Something new to begin with.", "Most people water their plants", "every single day, and that is it."], fingerprintsOf(ORIGINAL));
    assert.deepEqual(found, [{ text: 1, words: "Most people water their plants every single day, and that is" }]);
    assert.deepEqual(copiedWords(["Anything"], []), []);
});

test("in Chinese and Japanese sixteen characters in a row are a copy", () => {
    const marks = fingerprintsOf("大多数人每天都给植物浇水，而这正是它们枯死的原因。");
    assert.equal(copiedWords(["你知道吗？大多数人每天都给植物浇水而这正是错误。"], marks).length, 1);
    assert.deepEqual(copiedWords(["大多数人每天都给植物浇水，其实不对。"], marks), []);
    assert.equal(copiedWords(["昨日、毎日水をやることが植物を枯らす理由だと知りました。"], fingerprintsOf("毎日水をやることが植物を枯らす理由だと知りました")).length, 1);
});

test("subtitles give the words and how long somebody speaks; plain text only the words", () => {
    assert.deepEqual(subtitleWords("1\n00:00:01,000 --> 00:00:03,500\n<i>Hello</i> there\n\n2\n00:00:04,000 --> 00:00:05,000\n2026 was a good year\n"), { text: "Hello there 2026 was a good year", spokenSec: 3.5 });
    assert.deepEqual(subtitleWords("Just words"), { text: "Just words" });
});

const study: VideoStudy = videoStudySchema.parse({
    whose: "someone_else", durationSec: 20, width: 720, height: 1280, cuts: [1.5, 3, 5, 8, 11, 14, 17], speech: { words: 50, spokenSec: 16 }, fingerprints: fingerprintsOf(ORIGINAL), marks: [],
});
const description: FormatDescription = {
    name: "The mistake, then the fix", hook: { type: "bold_claim", shows: "the ruined thing in close-up", untilSec: 3 },
    parts: [{ role: "says what everybody does wrong", untilSec: 3 }, { role: "shows why", untilSec: 11 }, { role: "the right way, step by step", untilSec: 20 }],
    captions: { look: "viral" }, sound: { voice: "one quick, friendly voice", music: "upbeat" },
};

test("a study says how a video is built, and a description of it becomes a format with those numbers", () => {
    assert.deepEqual(studyFacts(study), {
        durationSec: 20, aspectRatio: "9:16", shots: { count: 8, averageSec: 2.5, middleSec: 3, shortestSec: 1.5, longestSec: 3, inFirst3Sec: 2 },
        speech: { words: 50, wordsPerSecond: 2.5, whileSpeaking: 3.13, share: 0.8 },
    });
    const made = makeFormat(study, description);
    assert.ok("format" in made);
    assert.deepEqual(made.format.parts.map(({ share, shots }) => ({ share, shots })), [{ share: 0.15, shots: 2 }, { share: 0.4, shots: 3 }, { share: 0.45, shots: 3 }]);
    assert.deepEqual([made.format.hook.seconds, made.format.pace], [3, { averageShotSec: 2.5, wordsPerSecond: 2.5 }]);
    assert.equal(JSON.stringify(made.format).includes("water"), false);
    assert.deepEqual([nearestAspect(1920, 1080), nearestAspect(1080, 1080), nearestAspect(1080, 1920)], ["16:9", "1:1", "9:16"]);
});

test("a format with the original's words, or parts in the wrong order, is refused by field", () => {
    const copied = makeFormat(study, { ...description, hook: { type: "bold_claim", shows: "Most people water their plants every single day, and that kills them" } });
    assert.ok("problems" in copied);
    assert.deepEqual(copied.problems, [{ field: "hook.shows", issue: "copied_words", words: "Most people water their plants every single day, and that" }]);
    const mixed = makeFormat(study, { ...description, parts: [{ role: "a", untilSec: 9 }, { role: "b", untilSec: 4 }, { role: "c", untilSec: 40 }, { role: "d", untilSec: 41 }] });
    assert.ok("problems" in mixed);
    assert.deepEqual(mixed.problems.map(({ field, issue }) => [field, issue]), [["parts.1.untilSec", "out_of_order"], ["parts.2.untilSec", "past_end"], ["parts.3.untilSec", "out_of_order"]]);
});

test("a format at another length keeps its parts, and never asks for more shots than fit", () => {
    const made = makeFormat(study, description);
    assert.ok("format" in made);
    const short = formatOutline(made.format, 20, 4), long = formatOutline(made.format, 60, 4);
    assert.deepEqual(short.map(({ seconds, shots, words }) => [seconds, shots, words]), [[3, 1, 8], [8, 2, 20], [9, 2, 23]]);
    assert.equal(long.reduce((sum, { seconds }) => sum + seconds, 0), 60);
    assert.ok(long.reduce((sum, { shots }) => sum + shots, 0) <= 15);
    const many = { ...made.format, parts: Array.from({ length: 12 }, (_, index) => ({ role: `${index}`, share: 1 / 12, shots: 1 })) };
    assert.equal(formatOutline(many, 20, 4).reduce((sum, { shots }) => sum + shots, 0), 5);
    assert.deepEqual(formatWarnings(made.format, { lengthSec: 20, shots: 5, words: 48, firstSec: 4 }, 4), []);
    assert.equal(formatWarnings(made.format, { lengthSec: 20, shots: 2, words: 10, firstSec: 9 }, 4).length, 3);
});

test("shots of a long video that was only looked at in parts are estimated", () => {
    const long = { durationSec: 3600, cuts: Array.from({ length: 60 }, (_, index) => (index < 30 ? index * 4 + 2 : 1800 + (index - 30) * 4 + 2)), seen: [{ startSec: 0, endSec: 120 }, { startSec: 1800, endSec: 1920 }] };
    assert.ok(Math.abs(shotsBetween(long, 0, 3600) - 900) < 40);
    assert.ok(Math.abs(shotsBetween(long, 600, 1200) - 150) < 10);
});
