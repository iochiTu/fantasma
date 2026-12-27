import assert from "node:assert/strict";
import { test } from "node:test";
import { momentsPrompt } from "../src/clips";
import { findReactions, parseReactions, reactionCaption, reactionClips, reactionFrames, reactionsPrompt, reallySaid, saysLittle, withoutVoice, type SoundLook, type SoundMoment } from "../src/sounds";

const STEP = 0.975;
/** Three minutes of a game: a crowd in the background, and what is heard at some seconds. */
function looks(events: { at: number; scores?: SoundLook["scores"]; level?: number }[], seconds = 180): SoundLook[] {
    return Array.from({ length: Math.floor(seconds / STEP) }, (_, index) => {
        const atSec = index * STEP, event = events.find(({ at }) => at >= atSec && at < atSec + STEP);
        return { atSec, level: event?.level ?? -24, scores: event?.scores ?? {}, voice: 0.8, music: 0 };
    });
}
const reactions = (list: SoundLook[]) => findReactions({ durationSec: list.length * STEP, stepSec: STEP, looks: list });

test("reactions are found even when speech drowns them, and joined when they go on", () => {
    const found = reactions(looks([{ at: 50, scores: { cheering: 0.06 }, level: -16 }, { at: 51, level: -15 }, { at: 53, scores: { cheering: 0.1, shouting: 0.05 }, level: -16 }, { at: 120, scores: { laughter: 0.3 } }]));
    assert.deepEqual(found.map(({ kind }) => kind), ["cheering", "laughter"]);
    assert.ok(found[0]!.startSec > 49 && found[0]!.endSec < 55 && found[0]!.endSec > 53);
    assert.ok(found[0]!.strength > found[1]!.strength, "louder than what is around it");
});

test("someone who speaks louder isn't a reaction, nor is a faint one", () => {
    assert.deepEqual(reactions(looks([{ at: 50, level: -12 }, { at: 51, level: -12 }, { at: 90, scores: { laughter: 0.05 } }])), []);
});

const cheer = (startSec: number, strength: number): SoundMoment => ({ startSec, endSec: startSec + 3, kind: "cheering", strength });

test("a clip shows what people react to, mostly before the reaction", () => {
    const [clip] = reactionClips([cheer(100, 0.5)], [], { count: 5, length: "short" }, 300);
    assert.ok(clip!.startSec < 92 && clip!.startSec > 85 && clip!.endSec > 103 && clip!.endSec < 110, JSON.stringify(clip));
    assert.equal(clip!.score, 50);
    // At the very start and end of the file it stays inside, and as long.
    for (const at of [1, 296]) {
        const [edge] = reactionClips([cheer(at, 0.5)], [], { count: 5, length: "short" }, 300);
        assert.ok(edge!.startSec >= 0 && edge!.endSec <= 300 && Math.abs(edge!.endSec - edge!.startSec - 18) < 0.01);
    }
});

test("clips don't overlap, the strongest come first, and nobody is cut off", () => {
    const found = reactionClips([cheer(100, 0.3), cheer(105, 0.8), cheer(200, 0.4)], [{ text: "He throws it.", startSec: 95.2, endSec: 97 }, { text: "What a catch!", startSec: 107, endSec: 111.5 }], { count: 5, length: "short" }, 300);
    assert.deepEqual(found.map(({ score }) => score), [80, 40]);
    assert.deepEqual([found[0]!.startSec, found[0]!.endSec], [95.05, 111.85]);
    assert.equal(reactionClips([cheer(100, 0.3), cheer(200, 0.4)], [], { count: 1, length: "short" }, 300)[0]!.score, 40);
});

test("a clip doesn't end with the reaction itself, whatever sentence is near", () => {
    const [clip] = reactionClips([cheer(100, 0.5)], [{ text: "Touchdown!", startSec: 102, endSec: 104 }], { count: 5, length: "short" }, 300);
    assert.ok(clip!.endSec > 106, JSON.stringify(clip));
});

test("a short file is one clip", () => {
    assert.deepEqual(reactionClips([cheer(5, 0.5)], [], { count: 5, length: "medium" }, 12).map(({ startSec, endSec }) => [startSec, endSec]), [[0, 12]]);
});

test("the transcript says where people laugh", () => {
    const sentences = ["Hi.", "So a man walks in.", "Bye."].map((text, index) => ({ text, startSec: index * 10, endSec: index * 10 + 5 }));
    const request = { count: 3, length: "short" as const, language: "English" }, whole = { from: 0, to: 2 };
    const prompt = momentsPrompt(sentences, whole, 1, request, [{ startSec: 16, endSec: 18, kind: "laughter", strength: 0.5 }]);
    assert.match(prompt, /1 \[0:10\] So a man walks in\.\n\(laughter\)\n2 \[0:20\] Bye\.$/);
    assert.match(prompt, /end after the reaction/);
    assert.doesNotMatch(momentsPrompt(sentences, whole, 1, request), /laughter/);
    // Once per line however often they laugh, and not for what comes long after it.
    const often = [16, 17.5, 19, 26, 31, 60, 90].map((startSec) => ({ startSec, endSec: startSec + 1, kind: "laughter" as const, strength: 0.5 }));
    assert.match(momentsPrompt(sentences, whole, 1, request, often), /man walks in\.\n\(laughter\)\n2 \[0:20\] Bye\.\n\(laughter\)$/);
    // In the next window it isn't said again.
    assert.doesNotMatch(momentsPrompt(sentences, { from: 2, to: 2 }, 2, request, [{ startSec: 16, endSec: 18, kind: "laughter", strength: 0.5 }]), /laughter/);
});

test("a model that sees them picks by number", () => {
    const [clip] = reactionClips([cheer(100, 0.5)], [], { count: 1, length: "short" }, 300);
    assert.match(reactionCaption(3, clip!, [{ text: "What a catch!", startSec: 100, endSec: 102 }]), /^Moment 3, 1:29-1:47, cheering\. Said: What a catch!$/);
    assert.match(reactionCaption(1, clip!, []), /Said: nothing$/);
    assert.match(reactionsPrompt({ count: 4, language: "Spanish", focus: "goals" }), /up to 4 [\s\S]*"goals"[\s\S]*Spanish/);
    assert.ok(reactionFrames(clip!).every((at) => at > clip!.startSec && at < clip!.endSec));
    const reply = 'Here: {"moments":[{"number":2,"title":" A  catch ","reason":"r","score":180},{"number":2,"title":"again"},{"number":9,"title":"no such"},null]}';
    assert.deepEqual(parseReactions(reply, 3), [{ number: 2, title: "A catch", reason: "r", score: 100 }]);
    assert.equal(parseReactions("Sorry, I can't.", 3), null);
});

test("a video with few words is found by its sound", () => {
    assert.equal(saysLittle([{ text: "Go!", startSec: 0, endSec: 2 }], 60), true);
    assert.equal(saysLittle([{ text: "A talk", startSec: 0, endSec: 30 }], 60), false);
    assert.equal(saysLittle([], 60), true);
});

test("a line that is written down where nobody speaks was made up", () => {
    const list = looks([], 30).map((look) => (look.atSec > 10 && look.atSec < 16 ? { ...look, voice: 0.08 } : look.atSec > 20 && look.atSec < 24 ? { ...look, voice: 0, music: 0.9 } : look));
    const silent = withoutVoice({ durationSec: 30, stepSec: STEP, looks: list });
    assert.equal(silent.length, 1);
    const said = [["He shoots.", 8, 11.5], ["Thank you.", 12, 12.4], ["La la la", 21, 23], ["Goal!", 17, 18]].map(([text, startSec, endSec]) => ({ text: text as string, startSec: startSec as number, endSec: endSec as number }));
    assert.deepEqual(reallySaid(said, silent).map(({ text }) => text), ["He shoots.", "La la la", "Goal!"], "one that begins with a voice stays, and so do songs");
    assert.deepEqual(reallySaid(said), said);
});
