import assert from "node:assert/strict";
import { test } from "node:test";
import type { Asset, Video } from "@fantasmai/contracts";
import { postText } from "../src/cloud/video/post-text";
import { asOne, changeRequest, chosenVersion, coverShots, coverStart, enoughFor, keepLinks, lookAgain, lookOf, makingPart, newsOf, versionName, understoodAs, languagesLeft, warningGroups, waysToChange, type ShotChange } from "../src/cloud/video/state";

const now = Date.parse("2026-12-30T12:00:00.000Z");
const asset = (id: string, url: string, minutes: number): Asset => ({ id, kind: "image", contentType: "image/png", url, urlExpiresAt: new Date(now + minutes * 60_000).toISOString(), bytes: 1, source: "generated", parentAssetIds: [], createdAt: new Date(now).toISOString() });
const shot = (id: string, picture?: Asset): Video["shots"][number] => ({ id, seconds: 4, shows: "A bee", as: "picture", ...(picture ? { picture } : {}) });
const video = (more: Partial<Video>): Video => ({ shots: [shot("sh_1")], status: "planned", ...more }) as Video;

test("a video that stopped before it had a plan is not a stopped video: there is nothing to go on with", () => {
    assert.equal(lookOf(video({ status: "failed", shots: [] })), "unwritten");
    assert.equal(lookOf(video({ status: "stopped", shots: [] })), "unwritten");
    assert.equal(lookOf(video({ status: "stopped" })), "stopped");
    assert.equal(lookOf(video({ status: "writing", shots: [] })), "writing");
    assert.deepEqual((["planned", "running", "waiting", "done", "failed"] as const).map((status) => lookOf(video({ status }))), ["plan", "making", "waiting", "finished", "failed"]);
});

test("what is being made says how far it is, and the last steps are one", () => {
    const made: Video["made"] = { pictures: [3, 4], voices: [1, 2], clips: [0, 1] };
    assert.deepEqual(makingPart({ step: "pictures", made }), { part: "pictures", done: 3, all: 4 });
    assert.deepEqual(makingPart({ step: "voice", made }), { part: "voice", done: 1, all: 2 });
    assert.deepEqual((["planned", "cast", "render", "check", "done"] as const).map((step) => makingPart({ step, made }).part), ["cast", "cast", "joining", "joining", "joining"]);
});

test("the cheapest version is chosen until the user picks another", () => {
    const versions: Video["versions"] = [{ version: "pictures", clips: 0, credits: 42, maxCredits: 47 }, { version: "some_clips", clips: 1, credits: 114, maxCredits: 119 }, { version: "all_clips", clips: 4, credits: 330, maxCredits: 335 }];
    assert.equal(chosenVersion(versions, -1)?.credits, 42);
    assert.equal(chosenVersion(versions, 2)?.credits, 330);
    assert.equal(chosenVersion([], 0), undefined);
    assert.deepEqual(versions.map(versionName), ["pictures", "some", "all"]);
});

test("the same change to several shots is said once", () => {
    const groups = warningGroups([{ code: "clip_failed", shot: 3 }, { code: "reworded", shot: 2, value: "A field" }, { code: "clip_failed", shot: 1 }, { code: "card_missing" }]);
    assert.deepEqual(groups.map(({ warning, shots }) => [warning.code, shots]), [["clip_failed", [1, 3]], ["reworded", [2]], ["card_missing", []]]);
});

test("links are kept while they work, so nothing that is shown loads again", () => {
    const before = video({ file: asset("a_v", "old", 10), shots: [shot("1", asset("a_1", "old", 10)), shot("2", asset("a_2", "old", 0.5))] });
    const after = keepLinks(before, video({ file: asset("a_v", "new", 60), shots: [shot("1", asset("a_1", "new", 60)), shot("2", asset("a_2", "new", 60)), shot("3", asset("a_3", "new", 60))] }), now);
    assert.deepEqual([after.file?.url, ...after.shots.map(({ picture }) => picture?.url)], ["old", "old", "new", "new"]);
    assert.equal(keepLinks(before, video({ file: asset("a_other", "new", 60) }), now).file?.url, "new", "another file is another file");
});

test("a cover is made from a picture of the video, and its form begins with the last one", () => {
    const made = video({ title: "Smoke and Honey", shots: [{ ...shot("1"), as: "own" }, shot("2", asset("a_2", "x", 9)), shot("3", asset("a_3", "x", 9)), { ...shot("4", asset("a_4", "x", 9)), as: "card" }] });
    assert.deepEqual(coverShots(made).map(({ id }) => id), ["2", "3"], "neither a video of the user's own nor the closing card");
    assert.deepEqual(coverStart(made), { shotId: "2", title: "Smoke and Honey" });
    const cover = { ...asset("a_c", "x", 9), prompt: "Why smoke?", parentAssetIds: ["a_3"] };
    assert.deepEqual(coverStart({ ...made, cover }), { shotId: "3", title: "Why smoke?" });
    assert.equal(coverStart({ ...made, cover: { ...cover, parentAssetIds: ["a_gone"] } }).shotId, "2", "its picture was drawn again since");
    assert.deepEqual(coverStart(video({ title: "x".repeat(200), shots: [] })), { shotId: undefined, title: "x".repeat(90) });
    assert.equal(keepLinks({ ...made, cover }, { ...made, cover: { ...cover, url: "new" } }, now).cover?.url, "x");
});

test("only what is being made is followed closely", () => {
    assert.deepEqual(lookAgain({ status: "running" }, true), { waitSec: 25 });
    assert.deepEqual(lookAgain({ status: "planned", askedIn: "Claude" }, false), { afterMs: 15_000 });
    assert.deepEqual(lookAgain({ status: "done" }, false), { afterMs: 60_000 });
});

test("the user hears of what they waited for, not of what was so already", () => {
    assert.equal(newsOf("running", "done"), "done");
    assert.equal(newsOf("writing", "planned"), "needs");
    assert.equal(newsOf(undefined, "done"), undefined);
    assert.equal(newsOf("running", "stopped"), undefined);
});

test("how many videos the credits are good for is rather too few, and nothing without a price", () => {
    assert.equal(enoughFor(200, { writing: 5, pictures: 61 }), 2);
    assert.equal(enoughFor(60, { writing: 5, pictures: 61 }), 0);
    assert.equal(enoughFor(1000, { writing: 5 }), 0);
});

test("the text to paste leaves out what is empty, and says it was made with AI when asked to", () => {
    assert.equal(postText({ title: "Salt", description: " ", tags: "#sea", sayAi: true }, "Made with AI"), "Salt\n\n#sea\n\nMade with AI");
    assert.equal(postText({ title: "Salt", description: "", tags: "", sayAi: false }, "Made with AI"), "Salt");
});

test("only what the user said about a shot is sent, and nothing without a change", () => {
    const shots = [{ id: "a", line: "Hello" }, { id: "b", line: "World" }, { id: "c" }, { id: "d" }], blank = { note: "", line: "" };
    const picks = new Map<string, ShotChange>([["a", { how: "picture", note: " darker ", line: "" }], ["b", { how: "words", note: "", line: " World " }], ["c", blank], ["d", { how: "leave", ...blank }]]);
    assert.deepEqual(changeRequest(shots, picks, {}), { shots: [{ id: "a", redraw: "darker" }, { id: "d", leaveOut: true }] });
    assert.deepEqual(changeRequest(shots, new Map([["b", { how: "words", note: "", line: "" }]]), {}), { shots: [{ id: "b", line: "" }] }, "a line can be taken away");
    assert.deepEqual(changeRequest(shots, new Map(), { captions: "off", look: undefined }), { captions: "off" });
    assert.equal(changeRequest(shots, new Map([["c", blank]]), {}), undefined);
});

test("a shot offers what can be done with it, and the last one stays", () => {
    assert.deepEqual(waysToChange({ as: "picture" }, 4), ["picture", "words", "move", "leave"]);
    assert.deepEqual(waysToChange({ as: "own" }, 4), ["words", "leave"]);
    assert.deepEqual(waysToChange({ as: "card" }, 4), ["picture", "leave"]);
    assert.ok(!waysToChange({ as: "clip" }, 1).includes("leave"));
});

test("versions are shown as one video", () => {
    const one = (id: string, createdAt: string, status: "done" | "planned", versionOf?: string) => ({ id, createdAt, status, versionOf });
    const rows = asOne([one("c", "3", "done", "a"), one("x", "2", "done"), one("a", "1", "done")]);
    assert.deepEqual(rows.map(({ shown, all }) => [shown.id, all.length]), [["c", 2], ["x", 1]]);
    assert.equal(asOne([one("c", "3", "done", "a"), one("b", "2", "planned", "a")])[0]!.shown.id, "b");
    // A version that was stopped or failed doesn't hide the finished video.
    for (const ended of ["stopped", "failed"] as const) assert.equal(asOne([one("b", "2", ended, "a"), one("a", "1", "done")])[0]!.shown.id, "a");
    assert.equal(asOne([one("b", "2", "stopped", "a"), one("a", "1", "failed")])[0]!.shown.id, "b");
});

test("a sentence that was understood is put where the user would have pointed, and asks for the same change", () => {
    const shots = [{ id: "a", line: "One" }, { id: "b", line: "Two" }, { id: "c" }, { id: "d", line: "Four" }];
    const change = { shots: [{ id: "a", redraw: "at night" }, { id: "b", line: "Zwei" }, { id: "c", move: true }, { id: "d", leaveOut: true }], voice: "deep-man" as const };
    const { picks, whole } = understoodAs(change, shots);
    assert.deepEqual([...picks].map(([id, { how }]) => [id, how]), [["a", "picture"], ["b", "words"], ["c", "move"], ["d", "leave"]]);
    assert.equal(picks.get("a")!.line, "One", "choosing other words instead begins with the line there is");
    assert.deepEqual(changeRequest(shots, picks, whole), change);
    assert.deepEqual(understoodAs({ music: "none" }, shots).picks.size, 0);
});

test("only languages the video isn't in are offered", () => {
    const all = ["en", "es", "ja", "pt-BR", "zh-CN"];
    assert.deepEqual(languagesLeft({ language: "en-GB", copies: [] }, all), ["es", "ja", "pt-BR", "zh-CN"]);
    assert.deepEqual(languagesLeft({ language: "en", copies: [{ language: "es" }, { language: "pt-PT" }, {}] as never }, all), ["ja", "zh-CN"]);
});
