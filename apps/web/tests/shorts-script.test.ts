import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SHORT_LIMITS } from "@fantasmai/contracts";
import { SUPPORTED_LOCALES } from "@fantasmai/i18n";
import {
    SHOT_DURATIONS, fillTopic, projectShots, scriptProblem, shotLengthFor, shotVisualPrompt, shotVoiceId, splitScript, topicIsTyped,
} from "../src/cloud/shorts/script";
import { makeShortProject, newShortShot } from "../src/cloud/shorts/store";

const captions = (text: string) => splitScript(text).shots.map((shot) => shot.caption);
const pairs = (text: string) => splitScript(text).shots.map((shot) => [shot.prompt, shot.caption]);

test("a script without blank lines has a shot per line; numbering and bullets are dropped", () => {
    assert.deepEqual(captions("The alarm rings.\nCoffee first.\n\n"), ["The alarm rings.", "Coffee first."]);
    assert.deepEqual(captions("1. Wake up\n2) Stretch\n- Drink water"), ["Wake up", "Stretch", "Drink water"]);
    assert.deepEqual(captions("3 habits changed my life.\n10:30 is too late."), ["3 habits changed my life.", "10:30 is too late."]);
});

test("blank lines separate shots, and a paragraph's lines stay together", () => {
    assert.deepEqual(captions("Morning light\nfills the room.\n\nCoffee drips.\r\n\r\nDay begins."), ["Morning light fills the room.", "Coffee drips.", "Day begins."]);
    assert.deepEqual(captions("Three habits:\n\n1. Walk\n2. Read\n\nThat's it."), ["Three habits:", "Walk", "Read", "That's it."]);
});

test("visual lines describe the picture, whichever comes first", () => {
    const expected = [["Sunrise", "It begins."], ["A cup", "Then coffee."]];
    assert.deepEqual(pairs("Visual: Sunrise\nNarration: It begins.\nVisual: A cup\nNarration: Then coffee."), expected);
    assert.deepEqual(pairs("Narration: It begins.\nVisual: Sunrise\nNarration: Then coffee.\nVisual: A cup"), expected);
    assert.deepEqual(pairs("Visual: Sunrise\n\nNarration: It begins.\n\nVisual: A cup\n\nNarration: Then coffee."), expected);
    assert.deepEqual(pairs("[Sunrise]\nIt begins.\n\n[A cup]\nThen coffee."), expected);
    assert.deepEqual(pairs("[Sunrise]\nIt begins.\n[A cup]\nThen coffee."), expected);
    assert.deepEqual(pairs("It begins.\n\n[A cup]\nThen coffee."), [["", "It begins."], ["A cup", "Then coffee."]]);
    assert.deepEqual(splitScript("Visual: Only a picture").shots, [{ caption: "", prompt: "Only a picture", durationSec: 5 }]);
});

test("scripts as chat assistants write them: headings, timings, bold labels, quotes", () => {
    const script = splitScript([
        "**Title: Better mornings**", "",
        "### Shot 1 (0-3s): The Hook", "- **Visual:** A phone buzzes", "- **Voiceover (calm):** “Still tired?”", "",
        "### Shot 2 (3-8s)", "- **Visual:** Curtains open", "- **Voiceover:** Try sunlight.",
    ].join("\n"));
    assert.equal(script.title, "Better mornings");
    assert.deepEqual(script.shots.map((shot) => [shot.prompt, shot.caption]), [["A phone buzzes", "Still tired?"], ["Curtains open", "Try sunlight."]]);
    assert.deepEqual(pairs("Scene 1: A quiet street\nVO: Nobody is awake.\nScene 2: Doors open."), [["A quiet street", "Nobody is awake."], ["", "Doors open."]]);
    assert.deepEqual(captions("[0:00-0:03] Wake up\n[0:03-0:06] Stretch"), ["Wake up", "Stretch"]);
    assert.deepEqual(captions("Scene 3 is where it begins."), ["Scene 3 is where it begins."], "not a heading");
    assert.deepEqual(pairs("镜头1：清晨的街道\n旁白：城市还没醒。\n镜头2：咖啡馆开门\n旁白：第一杯咖啡。"), [["清晨的街道", "城市还没醒。"], ["咖啡馆开门", "第一杯咖啡。"]]);
});

test("long text is divided at sentences, then clauses, then words, without losing any", () => {
    const paragraph = "Most people reach for their phone first. That is a mistake. Sunlight in the first hour sets your body clock, lifts your mood and helps you fall asleep at night. Step outside for ten minutes.";
    const parts = captions(paragraph);
    assert.ok(parts.length >= 3);
    assert.equal(parts.join(" "), paragraph);
    for (const part of parts) assert.ok(part.length <= SHORT_LIMITS.captionChars, part);
    assert.equal(parts[0], "Most people reach for their phone first. That is a mistake.");

    const chinese = "大多数人醒来第一件事就是看手机，这其实是个错误。清晨第一个小时的阳光会校准你的生物钟，让你白天更有精神，晚上也更容易入睡。出门走十分钟就够了。";
    const lines = captions(chinese);
    assert.equal(lines.join(""), chinese);
    for (const line of lines) assert.ok([...line].length <= SHORT_LIMITS.captionChars / 2, line);

    const endless = "a".repeat(200);
    assert.equal(captions(endless).join(""), endless);
    assert.deepEqual(splitScript(" \n \n"), { title: "", shots: [] });
});

test("a shot's length fits its narration and is one the studio offers", () => {
    assert.equal(shotLengthFor("Hi."), 3);
    assert.equal(shotLengthFor("x".repeat(90)), 8);
    assert.ok(shotLengthFor("城市还没醒来，第一杯咖啡已经煮好了。") > shotLengthFor("The city sleeps."));
    for (const shot of splitScript("One.\n\nTwo is a little longer than one.").shots) assert.ok((SHOT_DURATIONS as readonly number[]).includes(shot.durationSec));
});

test("the example in every language splits into a picture and its narration", () => {
    for (const locale of SUPPORTED_LOCALES) {
        const texts = JSON.parse(readFileSync(new URL(`../../../packages/i18n/locales/${locale}/workbench.json`, import.meta.url), "utf8"));
        const { shots } = splitScript(texts.cloud.shorts.script.manualPlaceholder);
        assert.equal(shots.length, 2, locale);
        for (const shot of shots) assert.ok(shot.prompt && shot.caption, `${locale}: ${JSON.stringify(shot)}`);
    }
});

test("a hand-written shot pictures its prompt, or its narration, in the chosen style", () => {
    const manual = { ...makeShortProject("en"), scriptMode: "manual" as const, stylePreset: "custom" as const, customStyle: "watercolor" };
    assert.equal(shotVisualPrompt(manual, { prompt: " A cup ", caption: "Coffee." }), "A cup\nStyle: watercolor.");
    assert.equal(shotVisualPrompt(manual, { prompt: "", caption: "Coffee." }), "Coffee.\nStyle: watercolor.");
    assert.equal(shotVisualPrompt(manual, { prompt: "", caption: " " }), "");
    assert.equal(shotVisualPrompt({ ...manual, customStyle: "" }, { prompt: "A cup", caption: "" }), "A cup");
    assert.equal(shotVisualPrompt({ ...manual, scriptMode: undefined }, { prompt: "A cup", caption: "" }), "A cup", "a drafted prompt already has the style");
    assert.deepEqual(projectShots({ visualSource: "ai-image" }, [{ caption: "Hi", prompt: "", durationSec: 4 }]).map(({ visualKind, caption, durationSec }) => [visualKind, caption, durationSec]), [["image", "Hi", 4]]);
});

test("changed narration needs a new voice line, and changing it back doesn't", () => {
    const shot = { caption: "Coffee.", voiceText: "Coffee.", voiceLocalAssetId: "a1" };
    assert.equal(shotVoiceId(shot), "a1");
    assert.equal(shotVoiceId({ ...shot, caption: "Tea." }), undefined);
    assert.equal(shotVoiceId({ ...shot, caption: " Coffee. " }), "a1");
    assert.equal(shotVoiceId({ caption: "Tea.", voiceLocalAssetId: "a1" }), "a1", "made before the text was noted");
});

test("what is missing is found before anything is generated", () => {
    const project = { ...makeShortProject("en"), scriptMode: "manual" as const };
    const shot = (text: Partial<ReturnType<typeof newShortShot>>) => newShortShot("video", 5, text);
    assert.deepEqual(scriptProblem(project), { key: "noShots" });
    assert.equal(scriptProblem({ ...project, scriptMode: "ai" }), null, "the topic still becomes shots");
    assert.deepEqual(scriptProblem({ ...project, shots: [shot({ caption: "Hi" }), shot({})] }), { key: "shotEmpty", number: 2 });
    assert.equal(scriptProblem({ ...project, shots: [shot({ caption: "Hi" }), shot({ localAssetId: "a1" })] }), null);
    assert.equal(scriptProblem({ ...project, visualSource: "library", shots: [shot({})] }), null);
    assert.deepEqual(scriptProblem({ ...project, shots: Array.from({ length: 25 }, () => shot({ caption: "Hi", durationSec: 15 })) }), { key: "tooLong", max: 300 });
});

test("a suggested topic may be replaced freely, typed words may not", () => {
    const project = makeShortProject("en");
    assert.equal(topicIsTyped(project), false);
    const filled = fillTopic(project, "Why cats nap");
    assert.equal(filled.topic, "Why cats nap");
    assert.equal(topicIsTyped(filled), false);
    assert.equal(topicIsTyped({ ...filled, topic: "Why cats nap so much" }), true);
    assert.equal(topicIsTyped({ ...project, topic: "Mine" }), true);
    assert.equal(fillTopic(project, "x".repeat(2000)).topic.length, SHORT_LIMITS.ideaChars);
});
