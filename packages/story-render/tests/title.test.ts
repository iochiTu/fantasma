import assert from "node:assert/strict";
import { test } from "node:test";
import { captionMetrics } from "../src/captions";
import { HOOK_TITLE_SEC, hookTitleBand, hookTitleOpacity, layoutHookTitle, type HookTitle } from "../src/title";

/** Letters half as wide as they are high; Chinese and Japanese ones as wide as high. */
const measure = (line: string, fontSize: number) => [...line].reduce((sum, letter) => sum + (letter > "\u2e80" ? 1 : 0.5), 0) * fontSize;
const portrait = { width: 1080, height: 1920 };
const layout = (text: string, frame = portrait, place: HookTitle["place"] = "top") => layoutHookTitle({ text, place }, frame, measure);

test("a hook title is as large as fits, in lines of about the same length, inside the frame", () => {
    const short = layout("Why cheap prices scare customers away")!;
    assert.equal(short.lines.join(" "), "Why cheap prices scare customers away");
    assert.equal(short.lines.length, 2);
    assert.ok(Math.min(...short.lines.map(({ length }) => length)) > 12, `one word isn't left by itself: ${short.lines}`);
    assert.ok(short.box.y >= 1920 * 0.11, "below the apps' top bar");

    const long = layout("word ".repeat(40))!;
    assert.ok(long.fontSize < short.fontSize);
    assert.equal(long.lines.join(" "), "word ".repeat(40).trim(), "nothing is cut off");
    for (const frame of [portrait, { width: 1080, height: 1080 }, { width: 1920, height: 1080 }]) {
        for (const text of ["Hi", "word ".repeat(40), "x".repeat(200), "为什么便宜的价格会吓跑顾客？".repeat(3)]) {
            const { box, lines, fontSize } = layout(text, frame)!;
            assert.ok(box.x >= frame.width * 0.05 && box.x + box.width <= frame.width * 0.95 && box.y + box.height < frame.height * 0.5, `${text.slice(0, 9)} in ${frame.width}x${frame.height}`);
            for (const line of lines) assert.ok(measure(line, fontSize) < box.width);
        }
    }
    assert.equal(layout("  "), null);
});

test("the lower place ends above two lines of large captions, however long the title", () => {
    for (const [frame, bottom] of [[portrait, 0.23], [{ width: 1080, height: 1080 }, undefined], [{ width: 1920, height: 1080 }, undefined]] as const) {
        const { marginV, lineHeight } = captionMetrics(frame.width, frame.height, { size: "large" }, bottom), captions = frame.height - marginV - lineHeight * 2;
        for (const text of ["Hi", "word ".repeat(40)]) {
            const { box } = layout(text, frame, "low")!;
            assert.ok(box.y > 0 && box.y + box.height < captions, `${text.length} letters in ${frame.width}x${frame.height}`);
        }
    }
    const { box } = layout("Why cheap prices scare customers away", portrait, "low")!, band = hookTitleBand("low", portrait);
    assert.ok(Math.abs(band.from - box.y / 1920) < 0.01 && Math.abs(band.to - (box.y + box.height) / 1920) < 0.01);
});

test("between two people, the title ends above two lines of large captions in the middle", () => {
    for (const frame of [portrait, { width: 720, height: 1280 }, { width: 1080, height: 1350 }]) {
        const { lineHeight } = captionMetrics(frame.width, frame.height, { size: "large", position: "center" });
        for (const text of ["Hi", "word ".repeat(12)]) {
            const { box, lines } = layout(text, frame, "between")!;
            assert.ok(lines.length <= 2);
            assert.ok(box.y > frame.height * 0.15 && box.y + box.height < frame.height / 2 - lineHeight, `${text.length} letters in ${frame.width}x${frame.height}`);
        }
    }
});

test("no line of a Chinese or Japanese title starts with a closing mark", () => {
    for (const text of ["为什么便宜的价格会把你的顾客全部都吓跑了？", "安い価格が、お客さまを遠ざけてしまう本当の理由とは？", "他说：“这根本不可能。”结果呢？"]) {
        const { lines } = layout(text)!;
        assert.equal(lines.join(""), text);
        for (const line of lines) assert.doesNotMatch(line, /^[、。，．！？：”]/, lines.join(" / "));
    }
});

test("a hook title is there from the first picture and fades out", () => {
    assert.equal(hookTitleOpacity(0), 1);
    assert.equal(hookTitleOpacity(HOOK_TITLE_SEC - 1), 1);
    assert.ok(hookTitleOpacity(HOOK_TITLE_SEC - 0.1) < 1);
    assert.equal(hookTitleOpacity(HOOK_TITLE_SEC), 0);
    assert.equal(hookTitleOpacity(60), 0);
});
